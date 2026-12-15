// moderation
// ---------------------------------------------------------------------------
// Supabase Edge Function for item photos and list cover photos. Given a base64-encoded image from
// the app (already resized/compressed client-side by ImageUploadService), this:
//   1. Verifies the caller is a signed-in user (via their JWT).
//   2. Reads the image and sends it to Sightengine BEFORE anything else is
//      done with it (receiveModeratedImage in _shared/imageUpload.ts, which
//      logs the attempt in `image_uploads`).
//   3. If the image is flagged, rejects the request: the image is not stored
//      anywhere.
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
// Body: { imageBase64, contentType, source?, purpose? } — `source` is the app
// page the photo was picked on (e.g. `AddItem`); `purpose` is `item_photo`
// (the default; older app versions leave both out) or `list_cover`.
//
// Accounts of children under 13 may upload each purpose only while its
// PostHog flag is on for them (_shared/minorPhotoFlags.ts); otherwise the
// request is refused with 403 `not_allowed` before the photo is sent anywhere.
//
// Required secrets (set via `supabase secrets set`):
//   SIGHTENGINE_API_USER, SIGHTENGINE_API_SECRET  - from sightengine.com
//   POSTHOG_PROJECT_TOKEN, POSTHOG_HOST           - for the under-13 flags
// Auto-provided by the Supabase platform:
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY

import { json, preflight } from '../_shared/cors.ts';
import { adminClient, getUser } from '../_shared/supabase.ts';
import { recordUploadResult } from '../_shared/imageModeration.ts';
import { receiveModeratedImage } from '../_shared/imageUpload.ts';
import { minorPhotoBlock } from '../_shared/minorPhotoAccess.ts';
import { readUploadPurpose } from '../_shared/minorPhotoFlags.ts';

const BUCKET = 'item-images';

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

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad_request', message: 'Expected a JSON body.' }, 400);
  }

  // Service role client: reads the profile and writes the item-images bucket.
  const db = adminClient();
  const blocked = await minorPhotoBlock(db, userId, readUploadPurpose(body));
  const received = await receiveModeratedImage(body, userId, blocked);
  if ('response' in received) return received.response;
  const { image } = received;

  const path = `${userId}/${crypto.randomUUID()}.${image.extension}`;

  const { error: uploadError } = await db.storage
    .from(BUCKET)
    .upload(path, image.bytes, { contentType: image.contentType, upsert: false });

  if (uploadError) {
    console.error('Storage upload failed:', uploadError);
    await recordUploadResult(image.moderation.attemptId, { succeeded: false });
    return json({ error: 'upload_failed', message: 'Failed to store the image.' }, 500);
  }

  const { data: publicUrlData } = db.storage.from(BUCKET).getPublicUrl(path);
  await recordUploadResult(image.moderation.attemptId, { succeeded: true, imageUrl: publicUrlData.publicUrl });
  return json({ url: publicUrlData.publicUrl }, 200);
}

Deno.serve(handleImageModerationAndUpload);
