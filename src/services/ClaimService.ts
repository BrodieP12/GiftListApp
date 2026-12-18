import { supabase } from '../api/supabase';
import { ClaimStage, ItemClaim } from '../types/models';
import { subscribeWithRefetch } from './realtime';

/**
 * ClaimService
 * ------------
 * Manages "claiming" gift items — the mechanism that lets a friend mark an
 * item as "I'm buying this" so nobody else duplicates the purchase, while
 * keeping the identity of the claimer hidden from the list's owner (so the
 * owner doesn't get spoiled on their own surprise).
 *
 * Business rules (enforced by Postgres RLS on `public.claims`, migrations
 * 001 and 008):
 * - Exactly one claim may exist per item: `claims.item_id` is the primary key.
 * - Only list members who are not the owner can claim, and only as
 *   themselves. There is no UPDATE policy, so `claimItem`'s upsert on an
 *   already-claimed item is rejected rather than stealing the claim.
 * - The owner can never see claims on their own list, so their surprise is
 *   kept. `listenToClaimsForList` therefore returns nothing for the owner.
 * - Only the claimer can release a claim. Claims are also released when the
 *   claimer leaves or is removed from the list (migration 013).
 * - A claim's stage (Reserved, Bought, Delivered; migration 024) is only
 *   changed through `set_claim_stage`, by the claimer.
 */

/** Maps a raw `claims` table row (snake_case) to the camelCase `ItemClaim` model used by the UI. */
function mapRowToClaim(row: any): ItemClaim {
  return {
    itemId: row.item_id,
    claimedBy: row.claimed_by,
    listOwnerId: row.list_owner_id,
    claimedAt: row.claimed_at ?? null,
    stage: row.stage === 'bought' || row.stage === 'delivered' ? row.stage : 'reserved',
    boughtAt: row.bought_at ?? null,
    deliveredAt: row.delivered_at ?? null,
    autoRelease: row.auto_release === true,
  };
}

/** Claiming items on lists shared with you; see the file comment above. */
export const ClaimService = {
  /**
   * Claims an item on behalf of `userId` ("I'm buying this").
   *
   * @param itemId - The item being claimed. Also the primary key of the `claims` row, so
   *   there can only ever be one claim per item.
   * @param userId - The claimer's auth uid. Written as `claimed_by`; RLS requires this to
   *   equal `auth.uid()` and forbids it from equaling `listOwnerId` (the owner of a list
   *   cannot claim their own items).
   * @param listOwnerId - Denormalized onto the claim row; RLS checks it matches the list.
   * @param listId - Denormalized onto the claim row; RLS checks it matches the item.
   *
   * Uses `.upsert()` rather than `.insert()`. If the item has no existing claim this behaves
   * like a plain insert. If it already has a claim, the upsert's ON CONFLICT DO UPDATE path
   * has no matching RLS UPDATE policy, so Postgres rejects the write — meaning attempting to
   * claim an already-claimed item throws rather than silently stealing the claim.
   *
   * @param options.autoRelease - Whether to release the reservation automatically if it's
   *   still not bought after 14 days (set by the app once claim stages are shown, so people
   *   can mark it bought). Left out, the database default keeps it until released by hand.
   *
   * @throws {PostgrestError} If the insert/upsert is rejected by RLS (claiming your own list's
   *   item, or re-claiming an item someone else already claimed) or on any other DB error.
   */
  async claimItem(
    itemId: string,
    userId: string,
    listOwnerId: string,
    listId: string,
    options: { autoRelease?: boolean } = {}
  ): Promise<void> {
    const { error } = await supabase.from('claims').upsert({
      item_id: itemId,
      claimed_by: userId,
      list_owner_id: listOwnerId,
      list_id: listId,
      ...(options.autoRelease ? { auto_release: true } : {}),
    });
    if (error) throw error;
  },

  /**
   * Moves the caller's own claim to a stage: Reserved, Bought or Delivered.
   * The first time it's marked Delivered, the server tells the list owner
   * that a gift has arrived, without saying what or from whom.
   *
   * @throws {PostgrestError} If it isn't the caller's claim, or on any other DB error.
   */
  async setStage(itemId: string, stage: ClaimStage): Promise<void> {
    const { error } = await supabase.rpc('set_claim_stage', { p_item_id: itemId, p_stage: stage });
    if (error) throw error;
  },

  /**
   * Releases a claim on an item, making it claimable again.
   *
   * @param itemId - The item whose claim row should be deleted.
   *
   * RLS ("Claimer can delete own claim") restricts this to the user who created the claim
   * (`auth.uid() = claimed_by`) — nobody else, including the list owner, can unclaim on
   * someone else's behalf.
   *
   * @throws {PostgrestError} If the delete is rejected by RLS (caller isn't the claimer) or on
   *   any other DB error. Deleting a non-existent claim is a no-op, not an error.
   */
  async unclaimItem(itemId: string): Promise<void> {
    const { error } = await supabase.from('claims').delete().eq('item_id', itemId);
    if (error) throw error;
  },

  /**
   * Subscribes to live claim state for every item in a list, intended for use by non-owner
   * viewers (friends browsing the list) — the list owner will receive an empty/incomplete map
   * for their own list because RLS hides claim rows from them by design (see file header).
   *
   * @param listId - The list whose items' claims should be tracked.
   * @param onUpdate - Called with a fresh `Record<itemId, ItemClaim>` every time claim data is
   *   (re)fetched, including once immediately with the initial snapshot. A map (rather than an
   *   array) is used so the UI can do an O(1) `claims[item.id]` lookup to render claimed state.
   * @param onError - Called if either the items lookup or the claims lookup fails.
   * @returns An unsubscribe function that removes the realtime channel. Callers must invoke
   *   this on unmount to avoid leaking subscriptions.
   *
   * Because claims live on `claims.item_id` but the caller only knows the `listId`, this does
   * a two-step fetch: first resolve all item ids belonging to the list, then fetch claims
   * `.in('item_id', itemIds)`. If the list currently has no items, it short-circuits to an
   * empty map without querying `claims` at all.
   *
   * Subscribes through `subscribeWithRefetch`.
   */
  listenToClaimsForList(
    listId: string,
    onUpdate: (claims: Record<string, ItemClaim>) => void,
    onError: (err: Error) => void
  ): () => void {
    /** Loads the list's item ids, then their claims, and reports them as a map. */
    const fetchAndNotify = async () => {
      // Get item IDs for this list first
      const { data: items, error: itemsErr } = await supabase
        .from('items')
        .select('id')
        .eq('list_id', listId);

      if (itemsErr) { onError(new Error(itemsErr.message)); return; }
      const itemIds = (items ?? []).map((r: any) => r.id);
      if (!itemIds.length) { onUpdate({}); return; }

      const { data, error } = await supabase
        .from('claims')
        .select('*')
        .in('item_id', itemIds);

      if (error) { onError(new Error(error.message)); return; }

      const claims: Record<string, ItemClaim> = {};
      (data ?? []).forEach((row: any) => {
        claims[row.item_id] = mapRowToClaim(row);
      });
      onUpdate(claims);
    };

    return subscribeWithRefetch(
      `claims:list:${listId}`,
      // Unfiltered on purpose: Realtime can't apply filters to DELETE events,
      // so a filter would miss claims being released.
      [{ table: 'claims' }],
      fetchAndNotify
    );
  },
};
