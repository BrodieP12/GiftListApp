// moderation
// ---------------------------------------------------------------------------
// Supabase Edge Function for item photos. Given a base64-encoded image from
// the app (already resized/compressed client-side by ImageUploadService), this:
//   1. Verifies the caller is a signed-in user (via their JWT).
//   2. Sends the image to Sightengine through the shared `moderateImage`
//      (_shared/imageModeration.ts) BEFORE anything else is done with it.
//      That logs the attempt in `image_uploads` and, if the image is flagged,
//      keeps a copy in the private `moderation-flagged` bucket for review.
//   3. If the image is flagged, rejects the request: nothing is stored in
//      `item-images`.
//   4. If the image passed (or ALLOW_UNMODERATED_UPLOADS=true is set for
//      local development without keys), uploads it to the `item-images`
//      bucket using the service_role key, records the result on the
//      attempt and returns the public URL.
//
// This check runs server-side for security: the Sightengine API secret is never
// exposed to mobile clients, and the `item-images` bucket intentionally has no
// client-writable RLS policy — the only way an image reaches storage is
// through this function, ensuring every stored image is verified.
//
// Body: { imageBase64, contentType, source? } — `source` is the app page the
// photo was picked on (e.g. `AddItem`); older app versions leave it out.
//
// Required secrets (set via `supabase secrets set`):
//   SIGHTENGINE_API_USER, SIGHTENGINE_API_SECRET  - from sightengine.com
// Auto-provided by the Supabase platform:
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY

import { json, preflight } from '../_shared/cors.ts';
import { adminClient, getUser } from '../_shared/supabase.ts';
import { moderateImage, recordUncheckedAttempt, recordUploadResult } from '../_shared/imageModeration.ts';
import { readUploadSource } from '../_shared/moderationRules.ts';

const BUCKET = 'item-images';

// Image types accepted. The app always sends JPEG; SVG and other types that a
// browser could run script from are never stored in the public bucket.
const ALLOWED_CONTENT_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

// Defensive upper bound on the decoded image size this function will accept.
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

/** The request body the app sends. */
interface RequestBody {
  /** Base64-encoded image bytes (with or without `data:` URI prefix). */
  imageBase64: string;
  /** MIME type of the image, e.g. `image/jpeg`. */
  contentType: string;
  /** The app page the photo was uploaded from, e.g. `AddItem`. */
  source?: string;
}

/** Decodes base64 text into raw bytes. Throws on invalid base64 (from `atob`). */
function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Request handler: checks the caller, moderates the image, then stores it
 * under `<userId>/<uuid>.<ext>` and returns `{ url }`.
 */
export async function handleImageModerationAndUpload(req: Request): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;

  if (req.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405);
  }

  // Identify caller using shared auth resolver
  const user = await getUser(req);
  if (!user) {
    return json({ error: 'unauthorized', message: 'Missing Authorization header or invalid session.' }, 401);
  }
  const userId = user.id;

  let body: RequestBody;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad_request', message: 'Expected a JSON body.' }, 400);
  }

  if (typeof body?.imageBase64 !== 'string' || typeof body?.contentType !== 'string' || !body.imageBase64) {
    return json({ error: 'bad_request', message: 'imageBase64 and contentType are required.' }, 400);
  }

  let imageBytes: Uint8Array;
  try {
    const cleanBase64 = body.imageBase64.replace(/^data:image\/\w+;base64,/, '');
    imageBytes = base64ToUint8Array(cleanBase64);
  } catch {
    return json({ error: 'bad_request', message: 'imageBase64 is not valid base64.' }, 400);
  }

  const attempt = {
    bytes: imageBytes,
    contentType: body.contentType.slice(0, 64),
    userId,
    source: readUploadSource(body.source),
  };

  // Images that can't be accepted whatever Sightengine says are refused
  // without spending a check on them, but still logged.
  const extension = ALLOWED_CONTENT_TYPES[body.contentType];
  if (!extension) {
    await recordUncheckedAttempt(attempt, `content type ${attempt.contentType} is not accepted`);
    return json({ error: 'bad_request', message: 'contentType must be image/jpeg, image/png or image/webp.' }, 400);
  }
  if (imageBytes.byteLength === 0 || imageBytes.byteLength > MAX_IMAGE_BYTES) {
    await recordUncheckedAttempt(attempt, imageBytes.byteLength === 0 ? 'image is empty' : 'image is over 5 MB');
    return json({ error: 'bad_request', message: 'Image is empty or exceeds the size limit.' }, 400);
  }

  const moderation = await moderateImage(attempt);

  if (moderation.verdict === 'flagged') {
    return json(
      { error: 'nsfw_detected', message: 'This image was flagged by our content filter. Please choose a different photo.' },
      422,
    );
  }
  // Fail closed: an image Sightengine couldn't judge is refused, unless
  // ALLOW_UNMODERATED_UPLOADS=true is set, which is meant for local
  // development without keys only.
  if (moderation.verdict === 'error') {
    if (Deno.env.get('ALLOW_UNMODERATED_UPLOADS') !== 'true') {
      return json(
        { error: 'moderation_unavailable', message: 'Could not verify this image right now. Please try again.' },
        503,
      );
    }
    console.warn(`${moderation.summary}; ALLOW_UNMODERATED_UPLOADS=true, so uploading unchecked.`);
  }

  // Upload using service role adminClient so it bypasses RLS on item-images bucket
  const db = adminClient();
  const path = `${userId}/${crypto.randomUUID()}.${extension}`;

  const { error: uploadError } = await db.storage
    .from(BUCKET)
    .upload(path, imageBytes, { contentType: body.contentType, upsert: false });

  if (uploadError) {
    console.error('Storage upload failed:', uploadError);
    await recordUploadResult(moderation.attemptId, { succeeded: false });
    return json({ error: 'upload_failed', message: 'Failed to store the image.' }, 500);
  }

  const { data: publicUrlData } = db.storage.from(BUCKET).getPublicUrl(path);
  await recordUploadResult(moderation.attemptId, { succeeded: true, imageUrl: publicUrlData.publicUrl });
  return json({ url: publicUrlData.publicUrl }, 200);
}

Deno.serve(handleImageModerationAndUpload);
