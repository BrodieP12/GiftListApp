import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { supabase } from '../api/supabase';
import { CrashLogger } from './LoggingService';

/**
 * ImageUploadService
 * -------------------
 * Handles turning a locally-picked photo (from `expo-image-picker`) into a
 * moderated, publicly-hosted URL: item photos (`GiftItem.imageUri`, from
 * ItemFormScreen) and profile photos (`User.photoURL`, from
 * UserProfileScreen).
 *
 * Business rule: no image reaches permanent storage without first passing
 * an NSFW check. This service never talks to Supabase Storage directly —
 * it always compresses the image client-side (to keep upload size/cost
 * down) and then hands the bytes to an Edge Function (`moderation` for
 * items, `profile-photo` for profiles), which runs the moderation check
 * (and logs every attempt, with the page it came from, in `image_uploads`)
 * and is the only thing with permission to write to the buckets. See
 * supabase/functions/_shared/imageUpload.ts and migrations 003 and 016 for
 * the server side of this guarantee.
 */

// Item photos: wide enough to look good in the item list/detail views,
// small enough to keep upload size (and therefore both Supabase egress
// cost and the user's mobile data usage) low.
const ITEM_MAX_DIMENSION = 1200;
// Profile photos are only ever shown as small circles (100pt at most).
const PROFILE_MAX_DIMENSION = 512;
// JPEG quality 0-1. 0.7 is a standard "visually near-lossless but much
// smaller" compromise for photos.
const JPEG_QUALITY = 0.7;

/** Thrown when an image is rejected — `reason` distinguishes moderation
 * rejections and refusals (`not_allowed`: e.g. a profile photo on a child's
 * account; show the user the message) from generic failures. */
export class ImageUploadError extends Error {
  constructor(message: string, public reason: 'nsfw' | 'unavailable' | 'not_allowed' | 'unknown') {
    super(message);
  }
}

/** Resizes the photo at `localUri` to `width` and returns it as base64 JPEG. */
async function compressToBase64(localUri: string, width: number, context: string): Promise<string> {
  let base64: string | undefined;
  try {
    const manipulated = ImageManipulator.manipulate(localUri).resize({ width });
    const rendered = await manipulated.renderAsync();
    const saved = await rendered.saveAsync({ compress: JPEG_QUALITY, format: SaveFormat.JPEG, base64: true });
    base64 = saved.base64;
  } catch (error) {
    CrashLogger.error(error, `${context}.compress`);
  }
  if (!base64) {
    throw new ImageUploadError('Failed to process the selected image.', 'unknown');
  }
  return base64;
}

/**
 * Calls an image Edge Function and returns its JSON answer. Turns its
 * structured errors (`{ error, message }`, see _shared/imageUpload.ts) into
 * an {@link ImageUploadError}.
 */
async function invokeImageFunction<T>(name: string, body: Record<string, unknown>, context: string): Promise<T | null> {
  const { data, error } = await supabase.functions.invoke<T>(name, { body });
  if (!error) return data;

  // `FunctionsHttpError.context` is the raw Response from the function;
  // parse it to recover the structured `{ error, message, detail }` body.
  const response = (error as { context?: Response }).context;
  let payload: { error?: string; message?: string; detail?: string } | null = null;
  try {
    payload = response ? await response.json() : null;
  } catch {
    payload = null;
  }

  if (payload?.error === 'nsfw_detected') {
    throw new ImageUploadError(payload.message ?? 'This image was flagged by our content filter.', 'nsfw');
  }
  if (payload?.error === 'not_allowed') {
    throw new ImageUploadError(payload.message ?? "This photo can't be used here.", 'not_allowed');
  }
  if (payload?.error === 'moderation_unavailable') {
    throw new ImageUploadError(
      payload.message ?? 'Could not verify this image right now. Please try again.',
      'unavailable',
    );
  }

  CrashLogger.error(error, context);
  const status = response?.status;
  const serverDetail = payload?.message ?? payload?.detail ?? payload?.error;
  const message = serverDetail
    ? (status ? `Failed to upload image (${status}): ${serverDetail}` : `Failed to upload image: ${serverDetail}`)
    : (status ? `Failed to upload image (${status}).` : 'Failed to upload image.');
  throw new ImageUploadError(message, 'unknown');
}

/**
 * Whether `uri` is a photo already stored in the item-images bucket (so it
 * passed moderation), as opposed to one on this device or on a store's site.
 */
export function isStoredItemImage(uri: string): boolean {
  return /^https?:\/\/[^/]+\/storage\/v1\/object\/public\/item-images\//i.test(uri);
}

const LINK_PHOTO_FAILED = "Couldn't download a photo from the link. Remove it or try again.";

/**
 * Web version of uploadItemImageFromUrl: `link-photo` downloads the photo
 * (a browser may not read another site's images), and it is then resized and
 * uploaded through `moderation` like a picked photo. The photo travels as a
 * data: address, which the browser can draw for resizing.
 */
async function uploadLinkPhotoOnWeb(url: string, source: string): Promise<string> {
  type LinkPhoto = { imageBase64?: unknown; contentType?: unknown };
  let photo: LinkPhoto | null = null;
  try {
    const { data, error } = await supabase.functions.invoke<LinkPhoto>('link-photo', { body: { url } });
    if (error) throw error;
    photo = data;
  } catch (error) {
    CrashLogger.error(error, 'ImageUploadService.uploadItemImageFromUrl.linkPhoto');
    throw new ImageUploadError(LINK_PHOTO_FAILED, 'unknown');
  }
  const { imageBase64, contentType }: LinkPhoto = photo ?? {};
  if (typeof imageBase64 !== 'string' || !imageBase64 || typeof contentType !== 'string' || !/^image\/[a-z]+$/.test(contentType)) {
    throw new ImageUploadError(LINK_PHOTO_FAILED, 'unknown');
  }
  return ImageUploadService.uploadItemImage(`data:${contentType};base64,${imageBase64}`, source);
}

/** Compresses and uploads photos through the moderating Edge Functions. */
export const ImageUploadService = {
  /**
   * Compresses the image at `localUri`, sends it to the moderation/upload
   * Edge Function, and returns the resulting public URL.
   *
   * @param localUri - A local file URI as returned by `expo-image-picker`
   *   (e.g. `file://...`).
   * @param source - The page the photo was picked on (its route name, e.g.
   *   `AddItem`), logged with the upload attempt in `image_uploads`.
   * @param purpose - What the photo is for: an item photo (the default) or a
   *   list's cover. Under-13 accounts may each be allowed one but not the
   *   other (PostHog flags), so the server checks this.
   * @throws {ImageUploadError} with `reason: 'nsfw'` if the image is
   *   flagged by content moderation, `reason: 'unavailable'` if the
   *   moderation service couldn't be reached (fails closed — the image is
   *   never uploaded unmoderated), `reason: 'not_allowed'` if this account
   *   may not upload this kind of photo, or `reason: 'unknown'` for any other
   *   failure (network error, storage failure, etc).
   */
  async uploadItemImage(
    localUri: string,
    source: string,
    purpose: 'item_photo' | 'list_cover' = 'item_photo',
  ): Promise<string> {
    const context = 'ImageUploadService.uploadItemImage';
    const imageBase64 = await compressToBase64(localUri, ITEM_MAX_DIMENSION, context);
    const data = await invokeImageFunction<{ url: string }>(
      'moderation',
      { imageBase64, contentType: 'image/jpeg', source, purpose },
      context,
    );
    if (!data?.url) {
      throw new ImageUploadError('Upload succeeded but no image URL was returned.', 'unknown');
    }
    return data.url;
  },

  /**
   * Stores a photo found on a store's page (from a pasted link) as an item
   * photo: downloads it to the cache, then uploads it like a picked photo,
   * so it is compressed, moderated and stored in item-images. In the web
   * version the `link-photo` Edge Function downloads it instead (browsers
   * can't read most stores' photos), then it is uploaded the same way.
   *
   * @param url - The photo's web address.
   * @param source - The page it was added on; logged with the attempt.
   * @returns The stored photo's public URL.
   * @throws {ImageUploadError} As for {@link ImageUploadService.uploadItemImage};
   *   `reason: 'unknown'` if it couldn't be downloaded.
   */
  async uploadItemImageFromUrl(url: string, source: string): Promise<string> {
    if (Platform.OS === 'web') return uploadLinkPhotoOnWeb(url, source);
    const destination = new File(Paths.cache, `link-photo-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    let downloaded: Awaited<ReturnType<typeof File.downloadFileAsync>>;
    try {
      downloaded = await File.downloadFileAsync(url, destination);
    } catch (error) {
      CrashLogger.error(error, 'ImageUploadService.uploadItemImageFromUrl.download');
      throw new ImageUploadError(LINK_PHOTO_FAILED, 'unknown');
    }
    try {
      return await ImageUploadService.uploadItemImage(downloaded.uri, source);
    } finally {
      try {
        downloaded.delete();
      } catch {
        // Only a cache file; the OS clears the cache anyway.
      }
    }
  },

  /**
   * Makes the photo at `localUri` the signed-in user's profile photo: it is
   * compressed, moderated and stored by the `profile-photo` Edge Function,
   * which also saves it on the profile and deletes the previous photo.
   *
   * @param localUri - A local file URI as returned by `expo-image-picker`.
   * @param source - The page the photo was picked on (its route name).
   * @returns The photo's public URL.
   * @throws {ImageUploadError} As for {@link ImageUploadService.uploadItemImage}.
   */
  async uploadProfilePhoto(localUri: string, source: string): Promise<string> {
    const context = 'ImageUploadService.uploadProfilePhoto';
    const imageBase64 = await compressToBase64(localUri, PROFILE_MAX_DIMENSION, context);
    const data = await invokeImageFunction<{ url: string }>(
      'profile-photo',
      { imageBase64, contentType: 'image/jpeg', source },
      context,
    );
    if (!data?.url) {
      throw new ImageUploadError('Upload succeeded but no image URL was returned.', 'unknown');
    }
    return data.url;
  },

  /**
   * Removes the signed-in user's profile photo (deletes it and clears it
   * from the profile).
   * @throws {ImageUploadError} with `reason: 'unknown'` if it failed.
   */
  async removeProfilePhoto(): Promise<void> {
    await invokeImageFunction('profile-photo', { remove: true }, 'ImageUploadService.removeProfilePhoto');
  },
};
