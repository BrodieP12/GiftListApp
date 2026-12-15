/**
 * minorPhotoFlags.ts
 *
 * Which photo uploads accounts of children under 13 (profiles.is_minor) may
 * use. Each kind of photo has its own PostHog feature flag; an under-13
 * account may upload that kind only while its flag is on for them. Accounts
 * that aren't under 13 never check these flags.
 *
 * Pure (no Deno APIs) so Jest can test it. The app keeps the same flag keys
 * in src/hooks/useFlag.ts; a test checks the two lists match.
 */

/** The kinds of photo a user can upload. */
export type PhotoPurpose = 'profile_photo' | 'item_photo' | 'list_cover';

/** PostHog flag that lets under-13 accounts upload each kind of photo. */
export const MINOR_PHOTO_FLAGS: Record<PhotoPurpose, string> = {
  profile_photo: 'under-13-profile-photos',
  item_photo: 'under-13-item-photos',
  list_cover: 'under-13-list-covers',
};

/** What an under-13 account is told when that kind of photo is off for them. */
export const MINOR_PHOTO_MESSAGES: Record<PhotoPurpose, string> = {
  profile_photo: "Profile photos aren't available for accounts of children under 13.",
  item_photo: "Item photos aren't available for accounts of children under 13.",
  list_cover: "List photos aren't available for accounts of children under 13.",
};

/**
 * The purpose of a `moderation` upload: `list_cover` when the app says so,
 * otherwise `item_photo` (older app versions send no purpose).
 */
export function readUploadPurpose(body: unknown): 'item_photo' | 'list_cover' {
  const purpose = (body as { purpose?: unknown } | null)?.purpose;
  return purpose === 'list_cover' ? 'list_cover' : 'item_photo';
}

/**
 * Whether PostHog's `/flags?v=2` answer turns `flag` on. Anything else (the
 * flag missing, failed or off, or an answer in another shape) means off.
 */
export function flagEnabledIn(response: unknown, flag: string): boolean {
  const detail = (response as { flags?: Record<string, { enabled?: unknown; failed?: unknown }> } | null)
    ?.flags?.[flag];
  return detail?.enabled === true && detail.failed !== true;
}
