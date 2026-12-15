/**
 * minorPhotoAccess.ts
 *
 * Server-side check that an under-13 account may upload a kind of photo (see
 * minorPhotoFlags.ts). The answer is passed to receiveModeratedImage as its
 * `blocked` argument, so a refused photo is logged as not checked and is
 * never sent to Sightengine or stored.
 *
 * Fails closed: if the profile can't be read, PostHog isn't configured
 * (POSTHOG_PROJECT_TOKEN, POSTHOG_HOST) or doesn't answer in time, the
 * under-13 account is refused.
 */

import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { flagEnabledIn, MINOR_PHOTO_FLAGS, MINOR_PHOTO_MESSAGES, type PhotoPurpose } from './minorPhotoFlags.ts';

const FLAGS_TIMEOUT_MS = 3000;

/** Whether PostHog turns `flag` on for this user (their PostHog id is their user id). */
export async function isFlagEnabledFor(flag: string, userId: string): Promise<boolean> {
  const token = Deno.env.get('POSTHOG_PROJECT_TOKEN');
  const host = Deno.env.get('POSTHOG_HOST');
  if (!token || !host) {
    console.warn(`PostHog isn't configured, so feature flag ${flag} reads as off.`);
    return false;
  }
  try {
    const res = await fetch(`${host.replace(/\/+$/, '')}/flags/?v=2`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, distinct_id: userId }),
      signal: AbortSignal.timeout(FLAGS_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error(`PostHog flags request failed (${res.status}); ${flag} reads as off.`);
      return false;
    }
    return flagEnabledIn(await res.json(), flag);
  } catch (err) {
    console.error(`PostHog flags request failed; ${flag} reads as off.`, err);
    return false;
  }
}

/**
 * Why this user may not upload this kind of photo, or undefined if they may.
 * Only under-13 accounts are ever refused.
 */
export async function minorPhotoBlock(
  db: SupabaseClient,
  userId: string,
  purpose: PhotoPurpose,
): Promise<{ reason: string; message: string } | undefined> {
  const message = MINOR_PHOTO_MESSAGES[purpose];
  const { data, error } = await db.from('profiles').select('is_minor').eq('id', userId).maybeSingle();
  if (error) {
    console.error('Reading profile failed:', error);
    return { reason: "couldn't read the profile to check its age", message: "We couldn't check your account right now. Please try again." };
  }
  if (!data?.is_minor) return undefined;
  const flag = MINOR_PHOTO_FLAGS[purpose];
  if (await isFlagEnabledFor(flag, userId)) return undefined;
  return { reason: `${purpose.replace('_', ' ')}s are off for accounts of children under 13 (flag ${flag})`, message };
}
