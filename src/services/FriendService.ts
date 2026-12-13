import { supabase } from '../api/supabase';
import { Friend, FriendStatus } from '../types/models';
import { mapRowToProfile } from './mappers';
import { subscribeWithRefetch } from './realtime';

/**
 * FriendService
 * -------------
 * Manages the social graph: sending, accepting, declining and removing
 * friend connections, plus a realtime subscription that keeps the friends
 * list in sync.
 *
 * Data model / business rules (see `public.friends` in
 * supabase/migrations/001_initial_schema.sql, patched to use
 * `requester_id`/`addressee_id` in 002_patch_existing_schema.sql):
 * - Each row is a directed request: `requester_id` sent it, `addressee_id`
 *   received it. `status` is one of `'pending' | 'accepted' | 'declined'`.
 * - Requests always start as 'pending' (RLS `friends_insert`). Only the
 *   addressee can accept/decline (`friends_update`), and only the status can
 *   change; either party can view or remove the row.
 * - Messaging needs an accepted friendship (migration 012), so removing a
 *   friend also stops new messages between you.
 * - `declineRequest` updates `status` to `'declined'` rather than deleting
 *   the row — the row still exists in the DB, it's just filtered out of
 *   the UI (see `listenToFriends`'s `.neq('status', 'declined')`).
 *   `removeFriend` is the only method that actually deletes a row.
 */

/**
 * Maps a `friends` row to a `Friend` from the current user's point of view,
 * attaching the profile of the *other* person.
 *
 * @param row - The `friends` row.
 * @param otherProfile - The other person's public profile row, if readable.
 */
function mapRowToFriend(row: any, otherProfile: any | undefined): Friend {
  return {
    id: row.id,
    userId: row.requester_id,
    friendId: row.addressee_id,
    status: row.status as FriendStatus,
    createdAt: row.created_at ?? null,
    profile: otherProfile ? mapRowToProfile(otherProfile) : undefined,
  };
}

/** Friend requests and friendships; see the file comment above. */
export const FriendService = {
  /**
   * Sends a friend request from `currentUserId` to `targetUserId`.
   *
   * @param currentUserId - The requester; written as `requester_id`. RLS requires this to
   *   equal `auth.uid()`.
   * @param targetUserId - The addressee who must accept/decline. Row is created with
   *   `status: 'pending'`.
   *
   * @throws {Error} Wraps the Postgres error message — notably including a unique-constraint
   *   violation if a request between this pair already exists (pending, accepted, or a
   *   not-yet-removed declined row).
   */
  async sendRequest(currentUserId: string, targetUserId: string): Promise<void> {
    const { error } = await supabase.from('friends').insert({
      requester_id: currentUserId,
      addressee_id: targetUserId,
      status: 'pending',
    });
    if (error) throw new Error(error.message);
  },

  /**
   * Accepts a pending friend request, turning it into an active friendship.
   *
   * @param friendRowId - The `friends.id` of the pending request row.
   *
   * Only the addressee of the request is allowed to do this — RLS (`friends_update`)
   * requires `auth.uid() = addressee_id`, so the requester cannot accept their own
   * outgoing request.
   *
   * @throws {Error} If the update is rejected by RLS (caller isn't the addressee) or the row
   *   doesn't exist.
   */
  async acceptRequest(friendRowId: string): Promise<void> {
    const { error } = await supabase
      .from('friends')
      .update({ status: 'accepted' })
      .eq('id', friendRowId);
    if (error) throw new Error(error.message);
  },

  /**
   * Declines a pending friend request.
   *
   * @param friendRowId - The `friends.id` of the pending request row.
   *
   * Sets `status` to `'declined'` rather than deleting the row. `listenToFriends` filters
   * declined rows out (`.neq('status', 'declined')`), so this just makes the request
   * disappear from both users' lists without physically removing it — `removeFriend` is the
   * hard-delete path. Same addressee-only RLS restriction as `acceptRequest`.
   *
   * @throws {Error} If the update is rejected by RLS (caller isn't the addressee) or the row
   *   doesn't exist.
   */
  async declineRequest(friendRowId: string): Promise<void> {
    const { error } = await supabase
      .from('friends')
      .update({ status: 'declined' })
      .eq('id', friendRowId);
    if (error) throw new Error(error.message);
  },

  /**
   * Permanently deletes a friend relationship (or a pending/declined request row).
   *
   * @param friendRowId - The `friends.id` to delete.
   *
   * Either party to the relationship may call this — RLS (`friends_delete`) allows
   * `auth.uid()` to be either `requester_id` or `addressee_id`.
   *
   * @throws {Error} If the delete is rejected by RLS or on any other DB error.
   */
  async removeFriend(friendRowId: string): Promise<void> {
    const { error } = await supabase.from('friends').delete().eq('id', friendRowId);
    if (error) throw new Error(error.message);
  },

  /**
   * Subscribes to live changes in `currentUserId`'s friend graph (requests sent, received,
   * and accepted friendships — declined rows are excluded).
   *
   * @param userId - The user whose friend rows (as either requester or addressee) to track.
   * @param onUpdate - Called with the full current `Friend[]` list every time it's
   *   (re)fetched, including once immediately with the initial snapshot. Each `Friend` is
   *   normalized to describe the *other* party via `mapRowToFriend`.
   * @param onError - Called if the underlying query fails.
   * @returns An unsubscribe function that removes the realtime channel; must be called on
   *   unmount to avoid leaked subscriptions.
   *
   * Profiles of the other people come from the `get_public_profiles` RPC in one call.
   */
  listenToFriends(
    userId: string,
    onUpdate: (friends: Friend[]) => void,
    onError: (err: Error) => void
  ): () => void {
    return subscribeWithRefetch(
      `friends:user:${userId}`,
      [{ table: 'friends' }],
      async () => {
        const { data, error } = await supabase
          .from('friends')
          .select('id, requester_id, addressee_id, status, created_at')
          .or(`requester_id.eq.${userId},addressee_id.eq.${userId}`)
          .neq('status', 'declined');

        if (error) { onError(new Error(error.message)); return; }
        const rows = data ?? [];

        // Other users' profile rows aren't readable directly (RLS), so fetch
        // them through the get_public_profiles RPC.
        const otherIdOf = (r: any) => (r.requester_id === userId ? r.addressee_id : r.requester_id);
        const otherIds = rows.map(otherIdOf);
        const { data: profiles, error: profilesErr } = otherIds.length
          ? await supabase.rpc('get_public_profiles', { p_ids: otherIds })
          : { data: [], error: null };
        if (profilesErr) { onError(new Error(profilesErr.message)); return; }

        const byId = new Map((profiles ?? []).map((p: any) => [p.id, p]));
        onUpdate(rows.map((row: any) => mapRowToFriend(row, byId.get(otherIdOf(row)))));
      }
    );
  },
};
