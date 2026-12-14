/**
 * The common first half of every image upload function: read the image the
 * app sent, refuse what can't be accepted, and run it through `moderateImage`.
 * What happens to an accepted image (which bucket, which row to update) is up
 * to the calling function.
 *
 * The app sends `{ imageBase64, contentType, source? }`, where `source` is the
 * page the image was picked on (older app versions leave it out).
 */

import { json } from './cors.ts';
import { ImageModerationResult, moderateImage, recordUncheckedAttempt } from './imageModeration.ts';
import { readUploadSource } from './moderationRules.ts';

/**
 * Image types accepted, with their file extension. The app always sends JPEG;
 * SVG and other types a browser could run script from are never stored.
 */
export const ALLOWED_CONTENT_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** Defensive upper bound on the decoded image size accepted. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

/** An image that passed moderation, ready to store. */
export interface AcceptedImage {
  bytes: Uint8Array;
  contentType: string;
  /** File extension for the content type, e.g. `jpg`. */
  extension: string;
  /** The moderation result; pass `attemptId` to `recordUploadResult` once stored. */
  moderation: ImageModerationResult;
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
 * Reads, checks and moderates the image in a request body. Returns the
 * accepted image, or the error Response to send back:
 * - 400 `bad_request`: no image, invalid base64, wrong type or too large,
 * - 403 `not_allowed`: the caller passed `blocked` (this user may not upload
 *   this kind of image); the image is not sent to Sightengine,
 * - 422 `nsfw_detected`: flagged by moderation (the image is not kept),
 * - 503 `moderation_unavailable`: Sightengine could not check it. Fails
 *   closed unless ALLOW_UNMODERATED_UPLOADS=true (local development only).
 * Every attempt with an image in it is logged in `image_uploads`.
 */
export async function receiveModeratedImage(
  body: unknown,
  userId: string,
  blocked?: { reason: string; message: string },
): Promise<{ image: AcceptedImage } | { response: Response }> {
  const { imageBase64, contentType, source } = (body ?? {}) as Record<string, unknown>;
  if (typeof imageBase64 !== 'string' || typeof contentType !== 'string' || !imageBase64) {
    return { response: json({ error: 'bad_request', message: 'imageBase64 and contentType are required.' }, 400) };
  }

  let bytes: Uint8Array;
  try {
    bytes = base64ToUint8Array(imageBase64.replace(/^data:image\/\w+;base64,/, ''));
  } catch {
    return { response: json({ error: 'bad_request', message: 'imageBase64 is not valid base64.' }, 400) };
  }

  const attempt = { bytes, contentType: contentType.slice(0, 64), userId, source: readUploadSource(source) };

  if (blocked) {
    await recordUncheckedAttempt(attempt, blocked.reason);
    return { response: json({ error: 'not_allowed', message: blocked.message }, 403) };
  }

  // Images that can't be accepted whatever Sightengine says are refused
  // without spending a check on them, but still logged.
  const extension = ALLOWED_CONTENT_TYPES[contentType];
  if (!extension) {
    await recordUncheckedAttempt(attempt, `content type ${attempt.contentType} is not accepted`);
    return {
      response: json({ error: 'bad_request', message: 'contentType must be image/jpeg, image/png or image/webp.' }, 400),
    };
  }
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) {
    await recordUncheckedAttempt(attempt, bytes.byteLength === 0 ? 'image is empty' : 'image is over 5 MB');
    return { response: json({ error: 'bad_request', message: 'Image is empty or exceeds the size limit.' }, 400) };
  }

  const moderation = await moderateImage(attempt);

  if (moderation.verdict === 'flagged') {
    return {
      response: json(
        { error: 'nsfw_detected', message: 'This image was flagged by our content filter. Please choose a different photo.' },
        422,
      ),
    };
  }
  if (moderation.verdict === 'error') {
    if (Deno.env.get('ALLOW_UNMODERATED_UPLOADS') !== 'true') {
      return {
        response: json(
          { error: 'moderation_unavailable', message: 'Could not verify this image right now. Please try again.' },
          503,
        ),
      };
    }
    console.warn(`${moderation.summary}; ALLOW_UNMODERATED_UPLOADS=true, so uploading unchecked.`);
  }

  return { image: { bytes, contentType, extension, moderation } };
}
