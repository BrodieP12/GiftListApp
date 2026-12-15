/**
 * usePhotoUploads.ts
 *
 * Which kinds of photo the signed-in user may upload. Everyone may, except
 * accounts of children under 13, who may upload a kind only while its
 * PostHog flag is on for them (see FeatureFlags.under13*). The server
 * refuses the same uploads, so this only keeps the app from offering them.
 */

import { useAuth } from './useAuth';
import { FeatureFlags, useFlag } from './useFlag';

export interface PhotoUploads {
  profilePhoto: boolean;
  itemPhotos: boolean;
  listCovers: boolean;
}

/** The kinds of photo this user may upload. */
export function usePhotoUploads(): PhotoUploads {
  const { user } = useAuth();
  const isMinor = user?.minorProtection?.isMinor ?? false;
  const profilePhoto = useFlag(FeatureFlags.under13ProfilePhotos);
  const itemPhotos = useFlag(FeatureFlags.under13ItemPhotos);
  const listCovers = useFlag(FeatureFlags.under13ListCovers);
  if (!isMinor) return { profilePhoto: true, itemPhotos: true, listCovers: true };
  return { profilePhoto, itemPhotos, listCovers };
}
