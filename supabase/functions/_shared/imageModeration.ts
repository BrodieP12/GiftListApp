/**
 * Image moderation for every upload, in one place.
 *
 * Any Edge Function that receives an image calls `moderateImage` first, before
 * it does anything else with the image, then decides what to do from the
 * result (store it, refuse it, ...). Afterwards it calls `recordUploadResult`
 * to say whether the image was stored.
 *
 * `moderateImage`:
 *   1. Sends the image to Sightengine (models and thresholds: moderationRules.ts).
 *   2. If it is flagged, saves a copy in the private `moderation-flagged`
 *      bucket (`<userId>/<attemptId>.<ext>`), so a person can look at it in
 *      the Supabase dashboard (Storage) and judge whether it should have passed.
 *   3. Logs the attempt in `public.image_uploads` (migration 015): who, image
 *      SHA-256, size, source page, Sightengine's full answer and a summary.
 *
 * Logging and saving flagged copies never change the verdict: if either fails,
 * the error is logged and the result is still returned.
 *
 * Required secrets: SIGHTENGINE_API_USER, SIGHTENGINE_API_SECRET.
 * Auto-provided: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
 */

import { adminClient } from './supabase.ts';
import {
  DEFAULT_MODERATION_RULES,
  evaluateModeration,
  ModerationFlag,
  ModerationRule,
  ModerationVerdict,
  modelsFor,
  summarizeModeration,
} from './moderationRules.ts';

export type { ModerationFlag, ModerationRule, ModerationVerdict } from './moderationRules.ts';

/** Private bucket holding copies of flagged images for review (migration 015). */
export const FLAGGED_BUCKET = 'moderation-flagged';

const SIGHTENGINE_URL = 'https://api.sightengine.com/1.0/check.json';

/** File extension per image type, for flagged copies. */
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

/** An image to check, and who sent it from where. */
export interface ImageModerationInput {
  /** The image bytes, exactly as received. */
  bytes: Uint8Array;
  /** MIME type, e.g. `image/jpeg`. */
  contentType: string;
  /** The signed-in user who sent it. */
  userId: string;
  /** The page it was sent from (see `readUploadSource`). */
  source: string;
  /** Rules to apply; defaults to DEFAULT_MODERATION_RULES. */
  rules?: readonly ModerationRule[];
}

/** What `moderateImage` found. */
export interface ImageModerationResult {
  /** `passed`, `flagged`, or `error` when Sightengine could not judge it. */
  verdict: ModerationVerdict;
  /** True only when Sightengine checked the image and it broke no rule. */
  passed: boolean;
  /** The rules it broke, highest score first (empty unless flagged). */
  flags: ModerationFlag[];
  /** Plain words, e.g. `Flagged: erotica (0.82)`. */
  summary: string;
  /** Sightengine's full JSON answer, or null if there was none. */
  response: unknown;
  /** Hex SHA-256 of the image bytes. */
  sha256: string;
  /** Size of the image in bytes. */
  sizeBytes: number;
  /** The `image_uploads` row for this attempt; null if logging failed. */
  attemptId: string | null;
  /** Where the flagged copy was saved in FLAGGED_BUCKET, if it was. */
  flaggedImagePath: string | null;
}

/** Hex SHA-256 of some bytes. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Sends the image to Sightengine. Returns its JSON answer, or an error reason. */
async function callSightengine(
  bytes: Uint8Array,
  contentType: string,
  rules: readonly ModerationRule[],
): Promise<{ response: unknown; error?: string }> {
  const apiUser = Deno.env.get('SIGHTENGINE_API_USER');
  const apiSecret = Deno.env.get('SIGHTENGINE_API_SECRET');
  if (!apiUser || !apiSecret) {
    return { response: null, error: 'Sightengine keys are not configured' };
  }

  const form = new FormData();
  form.append('media', new Blob([bytes as BlobPart], { type: contentType }), 'upload');
  form.append('models', modelsFor(rules));
  form.append('api_user', apiUser);
  form.append('api_secret', apiSecret);

  let res: Response;
  try {
    res = await fetch(SIGHTENGINE_URL, { method: 'POST', body: form });
  } catch (err) {
    return { response: null, error: `could not reach Sightengine (${err instanceof Error ? err.message : err})` };
  }

  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // keep null: a non-JSON answer is reported by status below
  }
  if (!res.ok) {
    return { response: body, error: `Sightengine answered with status ${res.status}` };
  }
  const status = (body as { status?: string } | null)?.status;
  if (status !== 'success') {
    const message = (body as { error?: { message?: string } } | null)?.error?.message;
    return { response: body, error: `Sightengine returned an error${message ? `: ${message}` : ''}` };
  }
  return { response: body };
}

/** Saves a flagged image for review. Returns its path, or null if saving failed. */
async function saveFlaggedCopy(
  db: ReturnType<typeof adminClient>,
  input: ImageModerationInput,
  attemptId: string,
): Promise<string | null> {
  const path = `${input.userId}/${attemptId}.${EXTENSIONS[input.contentType] ?? 'bin'}`;
  const { error } = await db.storage
    .from(FLAGGED_BUCKET)
    .upload(path, input.bytes, { contentType: input.contentType, upsert: false });
  if (error) {
    console.error('Saving flagged image for review failed:', error);
    return null;
  }
  return path;
}

/** Inserts an `image_uploads` row. Returns false (after logging) if it failed. */
async function insertAttempt(db: ReturnType<typeof adminClient>, row: Record<string, unknown>): Promise<boolean> {
  const { error } = await db.from('image_uploads').insert(row);
  if (error) {
    console.error('Logging image upload attempt failed:', error);
    return false;
  }
  return true;
}

/**
 * Checks an image with Sightengine, saves a copy if it is flagged and logs
 * the attempt. Never throws: problems reaching Sightengine come back as
 * verdict `error` (the caller should refuse the image unless it allows
 * unchecked images on purpose).
 */
export async function moderateImage(input: ImageModerationInput): Promise<ImageModerationResult> {
  const rules = input.rules ?? DEFAULT_MODERATION_RULES;
  const attemptId = crypto.randomUUID();
  const [sha256, sightengine] = await Promise.all([
    sha256Hex(input.bytes),
    callSightengine(input.bytes, input.contentType, rules),
  ]);

  const flags = sightengine.error ? [] : evaluateModeration(sightengine.response, rules);
  const verdict: ModerationVerdict = sightengine.error ? 'error' : flags.length > 0 ? 'flagged' : 'passed';
  const summary = summarizeModeration(verdict, flags, sightengine.error);

  const db = adminClient();
  const flaggedImagePath = verdict === 'flagged' ? await saveFlaggedCopy(db, input, attemptId) : null;

  const logged = await insertAttempt(db, {
    id: attemptId,
    user_id: input.userId,
    image_sha256: sha256,
    size_bytes: input.bytes.byteLength,
    content_type: input.contentType,
    source_page: input.source,
    sightengine_response: sightengine.response,
    moderation_result: summary,
    passed_moderation: verdict === 'error' ? null : verdict === 'passed',
    upload_succeeded: false,
    flagged_image_path: flaggedImagePath,
  });

  if (verdict !== 'passed') {
    console.log(`Image from user ${input.userId} (${input.source}): ${summary}`);
  }

  return {
    verdict,
    passed: verdict === 'passed',
    flags,
    summary,
    response: sightengine.response,
    sha256,
    sizeBytes: input.bytes.byteLength,
    attemptId: logged ? attemptId : null,
    flaggedImagePath,
  };
}

/**
 * Logs an attempt that was refused before moderation, e.g. an image that was
 * too large or of a type that is not accepted, so every attempt is tracked.
 */
export async function recordUncheckedAttempt(
  input: Omit<ImageModerationInput, 'rules'>,
  reason: string,
): Promise<void> {
  await insertAttempt(adminClient(), {
    user_id: input.userId,
    image_sha256: input.bytes.byteLength > 0 ? await sha256Hex(input.bytes) : null,
    size_bytes: input.bytes.byteLength,
    content_type: input.contentType,
    source_page: input.source,
    sightengine_response: null,
    moderation_result: summarizeModeration('error', [], reason),
    passed_moderation: null,
    upload_succeeded: false,
  });
}

/**
 * Records whether the image from a `moderateImage` attempt was stored, and
 * where. Does nothing if the attempt was not logged.
 */
export async function recordUploadResult(
  attemptId: string | null,
  result: { succeeded: boolean; imageUrl?: string | null },
): Promise<void> {
  if (!attemptId) return;
  const { error } = await adminClient()
    .from('image_uploads')
    .update({ upload_succeeded: result.succeeded, image_url: result.imageUrl ?? null })
    .eq('id', attemptId);
  if (error) console.error('Recording image upload result failed:', error);
}
