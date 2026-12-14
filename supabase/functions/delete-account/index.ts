// delete-account
// ---------------------------------------------------------------------------
// Supabase Edge Function. Permanently deletes the signed-in user's account
// (Google Play requires in-app account deletion):
//   1. Verifies the caller from their JWT. The account deleted is always the
//      caller's own; no user id is read from the request.
//   2. Removes the photos they uploaded (`item-images/<userId>/...`) and the
//      copies of any that were flagged by moderation
//      (`moderation-flagged/<userId>/...`), which Storage won't let SQL delete.
//   3. Anonymizes their feedback rows (feedback.user_id has no foreign key).
//   4. Deletes the auth user. ON DELETE CASCADE then removes their profile,
//      lists (with items, members and claims), claims on other lists,
//      friendships, conversations' participant rows, messages, push tokens
//      and image upload log rows (see migrations 001, 011, 013 and 015).
//
// Auto-provided by the Supabase platform:
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY

import { json, preflight } from '../_shared/cors.ts';
import { adminClient, getUser } from '../_shared/supabase.ts';

/** Buckets that hold files under `<userId>/`. */
const USER_BUCKETS = ['item-images', 'moderation-flagged'];
/** Storage lists at most this many files per call. */
const PAGE_SIZE = 1000;

/**
 * Deletes every file in the user's folder of one bucket.
 * @throws {Error} If listing or removing fails.
 */
async function removeUserImages(db: ReturnType<typeof adminClient>, bucket: string, userId: string): Promise<void> {
  for (;;) {
    const { data: files, error } = await db.storage.from(bucket).list(userId, { limit: PAGE_SIZE });
    if (error) throw error;
    if (!files || files.length === 0) return;
    const { error: removeError } = await db.storage
      .from(bucket)
      .remove(files.map((f) => `${userId}/${f.name}`));
    if (removeError) throw removeError;
    if (files.length < PAGE_SIZE) return;
  }
}

/** Request handler: deletes the caller's account and returns `{ deleted: true }`. */
export async function handleDeleteAccount(req: Request): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405);
  }

  const user = await getUser(req);
  if (!user) {
    return json({ error: 'unauthorized', message: 'Please sign in again.' }, 401);
  }

  const db = adminClient();
  try {
    for (const bucket of USER_BUCKETS) {
      await removeUserImages(db, bucket, user.id);
    }

    const { error: feedbackError } = await db
      .from('feedback')
      .update({ user_id: null, user_email: null })
      .eq('user_id', user.id);
    if (feedbackError) throw feedbackError;

    const { error: deleteError } = await db.auth.admin.deleteUser(user.id);
    if (deleteError) throw deleteError;
  } catch (err) {
    console.error(`delete-account failed for ${user.id}:`, err);
    return json(
      { error: 'delete_failed', message: "We couldn't delete your account right now. Please try again." },
      500,
    );
  }

  return json({ deleted: true }, 200);
}

Deno.serve(handleDeleteAccount);
