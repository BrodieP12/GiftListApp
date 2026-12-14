// profile-photo
// ---------------------------------------------------------------------------
// Supabase Edge Function: sets or removes the signed-in user's profile photo.
// This is the only way profiles.photo_url changes for app users (migration
// 016 keeps it from being written by the app directly), so every profile
// photo has passed moderation.
//
// Set:    { imageBase64, contentType, source? } -> { url }
//   1. Verifies the caller from their JWT (the profile is always their own).
//   2. Reads the image and sends it to Sightengine before anything else is
//      done with it (receiveModeratedImage, which logs the attempt in
//      `image_uploads`). A flagged image is refused and not kept.
//   3. Stores it in the public `profile-photos` bucket at
//      `<userId>/<uuid>.<ext>`, points profiles.photo_url at it, then deletes
//      the user's previous photo.
// Remove: { remove: true } -> { url: null }
//   Deletes the user's photos and clears profiles.photo_url.
//
// Accounts marked as a child under 13 (profiles.is_minor) can't set a profile
// photo: the request is refused with 403 `not_allowed` before the photo is
// sent anywhere (the attempt is still logged). They can still remove one.
//
// Required secrets: SIGHTENGINE_API_USER, SIGHTENGINE_API_SECRET.
// Auto-provided: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY.

import { json, preflight } from '../_shared/cors.ts';
import { adminClient, getUser } from '../_shared/supabase.ts';
import { recordUploadResult } from '../_shared/imageModeration.ts';
import { receiveModeratedImage } from '../_shared/imageUpload.ts';
import { removeUserFiles } from '../_shared/storage.ts';

const BUCKET = 'profile-photos';

/** Request handler; see the file comment. */
export async function handleProfilePhoto(req: Request): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405);
  }

  const user = await getUser(req);
  if (!user) {
    return json({ error: 'unauthorized', message: 'Please sign in again.' }, 401);
  }
  const userId = user.id;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad_request', message: 'Expected a JSON body.' }, 400);
  }

  const db = adminClient();

  if ((body as { remove?: unknown } | null)?.remove === true) {
    try {
      const { error } = await db.from('profiles').update({ photo_url: null }).eq('id', userId);
      if (error) throw error;
      await removeUserFiles(db, BUCKET, userId);
    } catch (err) {
      console.error(`Removing profile photo failed for ${userId}:`, err);
      return json({ error: 'remove_failed', message: "We couldn't remove your photo right now. Please try again." }, 500);
    }
    return json({ url: null }, 200);
  }

  const { data: profile, error: profileReadError } = await db
    .from('profiles')
    .select('is_minor')
    .eq('id', userId)
    .maybeSingle();
  if (profileReadError) {
    console.error('Reading profile failed:', profileReadError);
    return json({ error: 'upload_failed', message: "We couldn't save your photo right now. Please try again." }, 500);
  }
  const blocked = profile?.is_minor
    ? {
      reason: 'profile photos are off for accounts of children under 13',
      message: "Profile photos aren't available for accounts of children under 13.",
    }
    : undefined;

  const received = await receiveModeratedImage(body, userId, blocked);
  if ('response' in received) return received.response;
  const { image } = received;

  const fileName = `${crypto.randomUUID()}.${image.extension}`;
  const path = `${userId}/${fileName}`;
  const { error: uploadError } = await db.storage
    .from(BUCKET)
    .upload(path, image.bytes, { contentType: image.contentType, upsert: false });
  if (uploadError) {
    console.error('Profile photo upload failed:', uploadError);
    await recordUploadResult(image.moderation.attemptId, { succeeded: false });
    return json({ error: 'upload_failed', message: 'Failed to store the image.' }, 500);
  }

  const url = db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  const { error: profileError } = await db.from('profiles').update({ photo_url: url }).eq('id', userId);
  if (profileError) {
    console.error('Saving profile photo URL failed:', profileError);
    await db.storage.from(BUCKET).remove([path]);
    await recordUploadResult(image.moderation.attemptId, { succeeded: false });
    return json({ error: 'upload_failed', message: 'Failed to save your photo.' }, 500);
  }
  await recordUploadResult(image.moderation.attemptId, { succeeded: true, imageUrl: url });

  // The old photo is no longer used. Failing to delete it doesn't fail the
  // request: the new photo is already saved.
  try {
    await removeUserFiles(db, BUCKET, userId, fileName);
  } catch (err) {
    console.error(`Deleting previous profile photo failed for ${userId}:`, err);
  }

  return json({ url }, 200);
}

Deno.serve(handleProfilePhoto);
