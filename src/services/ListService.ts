import { supabase } from '../api/supabase';
import { GiftList, GiftItem, ListMember } from '../types/models';
import { mapRowToItem, mapRowToList } from './mappers';
import { subscribeWithRefetch } from './realtime';
import { tagsInUse } from '../constants/itemTags';

/**
 * ListService
 * -----------
 * Owns gift lists and the gift items inside them: creating/editing/deleting
 * lists, sharing them via a short join code, membership (joining, leaving,
 * removing members), and the items that belong to each list.
 *
 * Data model / business rules (see `public.lists`, `public.list_members`
 * and `public.items`, migrations 001 and 013):
 * - A list is either private (`is_private: true`, no `share_code`) or
 *   sharable (`is_private: false`, has a 7-character `share_code` used by
 *   `joinListByCode`). The database (`manage_share_code` trigger) has the
 *   last word: it clears the code of a private list, keeps the code a
 *   sharable list already has, and makes one if none was sent.
 * - `list_members` tracks who can see a list. The owner is added by the
 *   `add_owner_as_member` trigger; everyone else joins through the
 *   `join_list_by_code` SECURITY DEFINER RPC. Clients can't insert
 *   membership rows directly.
 * - A member can leave a list, and the owner can remove a member. Either
 *   way the database releases that member's claims on the list.
 */

/** What `createList` returns. */
export interface CreateListResult {
  listId: string;
  /** The list's join code, or `null` for a private list. */
  shareCode: string | null;
}

/** Characters a share code is made of. Must match `generate_share_code` in migration 013. */
const SHARE_CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const SHARE_CODE_LENGTH = 7;

/**
 * Makes a 7-character share code. Uses `crypto.getRandomValues` when the
 * runtime has it. The database accepts a well-formed code from the app and
 * makes its own otherwise; sending one keeps database versions before 013
 * working.
 */
function generateShareCode(): string {
  const bytes = new Uint8Array(SHARE_CODE_LENGTH);
  const cryptoApi = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (cryptoApi?.getRandomValues) {
    cryptoApi.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => SHARE_CODE_ALPHABET[b % SHARE_CODE_ALPHABET.length]).join('');
}

/** The fields `updateList` can change. */
export type ListUpdates = Partial<
  Pick<
    GiftList,
    'title' | 'isPrivate' | 'shareCode' | 'inheritStorePreferences' | 'preferredRetailers' | 'autoRefineDetails'
    | 'coverPhotoUrl' | 'occasionKind' | 'occasionDate' | 'occasionRepeats' | 'occasionReminders'
  >
>;

/** Lists, membership and items; see the file comment above. */
export const ListService = {
  // --- LISTS ---

  /**
   * Creates a new gift list owned by `ownerId`.
   *
   * @param ownerId - Auth uid of the creator; RLS requires it to be the caller.
   * @param title - List name; trimmed before storage.
   * @param isSharable - When true the list can be joined with its share code.
   * @returns The new list's id and its share code as stored (`null` if private).
   * @throws {PostgrestError} If the insert fails.
   */
  async createList(ownerId: string, title: string, isSharable = false): Promise<CreateListResult> {
    const { data, error } = await supabase
      .from('lists')
      .insert({
        owner_id: ownerId,
        title: title.trim(),
        is_private: !isSharable,
        share_code: isSharable ? generateShareCode() : null,
      })
      .select('id, share_code')
      .single();

    if (error) throw error;
    return { listId: data.id, shareCode: data.share_code ?? null };
  },

  /**
   * Fetches a single list by id.
   *
   * @returns The list, or `null` if it doesn't exist or RLS hides it from the
   *   caller (not the owner and not a member).
   * @throws {PostgrestError} On any other database error.
   */
  async getList(listId: string): Promise<GiftList | null> {
    const { data, error } = await supabase
      .from('lists')
      .select('*')
      .eq('id', listId)
      .maybeSingle();

    if (error) throw error;
    return data ? mapRowToList(data) : null;
  },

  /**
   * Fetches a list by its share code, if the caller owns it or has joined it.
   *
   * @returns The list, or `null` if no list has the code or the caller isn't
   *   on it yet (RLS hides it).
   * @throws {PostgrestError} On any other database error.
   */
  async findListByCode(shareCode: string): Promise<GiftList | null> {
    const { data, error } = await supabase
      .from('lists')
      .select('*')
      .eq('share_code', shareCode.toUpperCase())
      .maybeSingle();

    if (error) throw error;
    return data ? mapRowToList(data) : null;
  },

  /**
   * Partially updates a list. Only the fields present in `updates` change.
   *
   * Sharing: `isPrivate: true` clears the share code. `isPrivate: false`
   * sends `updates.shareCode` when given (pass the list's current code to
   * keep it), otherwise a new code; the database keeps an existing code
   * either way, so old links never break.
   *
   * @throws {PostgrestError} If RLS rejects the update (not the owner) or on
   *   any other database error.
   */
  async updateList(listId: string, updates: ListUpdates): Promise<void> {
    const payload: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (updates.title !== undefined) payload.title = updates.title.trim();
    if (updates.isPrivate !== undefined) {
      payload.is_private = updates.isPrivate;
      payload.share_code = updates.isPrivate ? null : (updates.shareCode || generateShareCode());
    }
    if (updates.inheritStorePreferences !== undefined) {
      payload.inherit_store_preferences = updates.inheritStorePreferences;
    }
    if (updates.preferredRetailers !== undefined) {
      payload.preferred_retailers = updates.preferredRetailers;
    }
    if (updates.autoRefineDetails !== undefined) {
      payload.auto_refine_details = updates.autoRefineDetails;
    }
    // An occasion is a kind and a date together (lists_occasion_check, migration 026).
    if (updates.occasionKind !== undefined || updates.occasionDate !== undefined) {
      const hasDate = !!updates.occasionKind && !!updates.occasionDate;
      payload.occasion_kind = hasDate ? updates.occasionKind : null;
      payload.occasion_date = hasDate ? updates.occasionDate : null;
    }
    if (updates.occasionRepeats !== undefined) payload.occasion_repeats = updates.occasionRepeats;
    if (updates.occasionReminders !== undefined) payload.occasion_reminders = updates.occasionReminders;
    // Must already be in item-images (migration 018); null removes it.
    if (updates.coverPhotoUrl !== undefined) {
      payload.cover_photo_url = updates.coverPhotoUrl;
    }

    const { error } = await supabase.from('lists').update(payload).eq('id', listId);
    if (error) throw error;
  },

  /**
   * Archives a list: it leaves the dashboard but keeps its items, members and
   * claims. Restore it with `unarchiveList`.
   * @throws {PostgrestError} If RLS rejects the update or on any other error.
   */
  async archiveList(listId: string): Promise<void> {
    const now = new Date().toISOString();
    const { error } = await supabase
      .from('lists')
      .update({ is_archived: true, archived_at: now, updated_at: now })
      .eq('id', listId);
    if (error) throw error;
  },

  /**
   * Restores an archived list to the dashboard.
   * @throws {PostgrestError} If RLS rejects the update or on any other error.
   */
  async unarchiveList(listId: string): Promise<void> {
    const { error } = await supabase
      .from('lists')
      .update({ is_archived: false, archived_at: null, updated_at: new Date().toISOString() })
      .eq('id', listId);
    if (error) throw error;
  },

  /**
   * Deletes a list outright, with every item, membership and claim in it
   * (`ON DELETE CASCADE`). There is no undo.
   *
   * @throws {PostgrestError} On a database error.
   * @throws {Error} If nothing was deleted (not found, or not the owner).
   */
  async deleteList(listId: string): Promise<void> {
    const { data, error } = await supabase
      .from('lists')
      .delete()
      .eq('id', listId)
      .select('id');

    if (error) throw error;
    if (!data || data.length === 0) {
      throw new Error('List could not be deleted (not found or blocked by permissions).');
    }
  },

  /**
   * Live list of the lists `userId` owns that are not archived, newest first.
   *
   * @param onUpdate - Called with the full current list on every (re)load.
   * @param onError - Called if a load fails.
   * @returns An unsubscribe function; call it on unmount.
   */
  listenToOwnedLists(
    userId: string,
    onUpdate: (lists: GiftList[]) => void,
    onError: (err: Error) => void
  ): () => void {
    return subscribeWithRefetch(
      `lists:owner:${userId}`,
      [{ table: 'lists', filter: `owner_id=eq.${userId}` }],
      async () => {
        const { data, error } = await supabase
          .from('lists')
          .select('*')
          .eq('owner_id', userId)
          .eq('is_archived', false)
          .order('created_at', { ascending: false });

        if (error) { onError(new Error(error.message)); return; }
        onUpdate((data ?? []).map(mapRowToList));
      }
    );
  },

  /**
   * Live list of the lists `userId` owns that are archived, most recently
   * archived first.
   *
   * @param onUpdate - Called with the full current list on every (re)load.
   * @param onError - Called if a load fails.
   * @returns An unsubscribe function; call it on unmount.
   */
  listenToArchivedLists(
    userId: string,
    onUpdate: (lists: GiftList[]) => void,
    onError: (err: Error) => void
  ): () => void {
    return subscribeWithRefetch(
      `lists:archived:${userId}`,
      [{ table: 'lists', filter: `owner_id=eq.${userId}` }],
      async () => {
        const { data, error } = await supabase
          .from('lists')
          .select('*')
          .eq('owner_id', userId)
          .eq('is_archived', true)
          .order('archived_at', { ascending: false });

        if (error) { onError(new Error(error.message)); return; }
        onUpdate((data ?? []).map(mapRowToList));
      }
    );
  },

  /**
   * Live list of the lists `userId` has joined as a member (not owned) and
   * that the owner hasn't archived: the "Shared with me" view.
   *
   * Reads `list_members` with the list embedded, so details come back in one
   * round trip, and reloads whenever the user's memberships change.
   *
   * @param onUpdate - Called with the full current list on every (re)load.
   * @param onError - Called if a load fails.
   * @returns An unsubscribe function; call it on unmount.
   */
  listenToSharedLists(
    userId: string,
    onUpdate: (lists: GiftList[]) => void,
    onError: (err: Error) => void
  ): () => void {
    return subscribeWithRefetch(
      `list_members:user:${userId}`,
      [
        { table: 'list_members', event: 'INSERT', filter: `user_id=eq.${userId}` },
        // The owner set or changed the day they celebrate with this person.
        { table: 'list_members', event: 'UPDATE', filter: `user_id=eq.${userId}` },
        // Realtime can't filter DELETE events, so leaving or being removed
        // from a list is caught by watching every membership delete.
        { table: 'list_members', event: 'DELETE' },
      ],
      async () => {
        const { data, error } = await supabase
          .from('list_members')
          .select('*, lists(*)')
          .eq('user_id', userId)
          .eq('role', 'member')
          .eq('lists.is_archived', false);

        if (error) { onError(new Error(error.message)); return; }
        // Without `!inner`, rows whose list is archived come back with
        // `lists: null`; drop them here.
        onUpdate(
          (data ?? [])
            .filter((row: any) => row.lists)
            .map((row: any) => ({ ...mapRowToList(row.lists), celebrateOn: row.celebrate_on ?? null }))
        );
      }
    );
  },

  /**
   * Joins a sharable list using its share code (case and spaces don't
   * matter). Joining a list you're already in is a no-op.
   *
   * @returns The joined list's id.
   * @throws {Error} If the code doesn't match a sharable list.
   */
  async joinListByCode(shareCode: string): Promise<{ listId: string }> {
    const { data, error } = await supabase.rpc('join_list_by_code', { p_share_code: shareCode });
    if (error) throw new Error(error.message);
    if (!data) throw new Error('Invalid share code.');
    return { listId: data };
  },

  // --- MEMBERS ---

  /**
   * A list's members, not counting the owner. The owner gets everyone; a
   * member only gets themself (RLS).
   * @throws {PostgrestError} On a database error.
   */
  async getMembers(listId: string): Promise<ListMember[]> {
    const { data, error } = await supabase
      .from('list_members')
      .select('*')
      .eq('list_id', listId)
      .eq('role', 'member');

    if (error) throw error;
    return (data ?? []).map((row: any) => ({ userId: row.user_id, celebrateOn: row.celebrate_on ?? null }));
  },

  /**
   * Sets the day the owner celebrates with a member, or with `null` goes back
   * to the occasion's day (migration 035). Their gifts are shown to the owner
   * the day after it.
   * @throws {PostgrestError} If the caller isn't the owner or `userId` isn't a member.
   */
  async setMemberDate(listId: string, userId: string, celebrateOn: string | null): Promise<void> {
    const { error } = await supabase.rpc('set_member_date', { p_list_id: listId, p_user_id: userId, p_date: celebrateOn });
    if (error) throw error;
  },

  /**
   * Removes `userId` from a list they joined. Used both by a member leaving
   * and by the owner removing someone; RLS allows exactly those two cases.
   * The removed member's claims on the list are released by the database.
   *
   * @throws {PostgrestError} On a database error.
   * @throws {Error} If nothing was removed (not a member, or not allowed).
   */
  async removeMember(listId: string, userId: string): Promise<void> {
    const { data, error } = await supabase
      .from('list_members')
      .delete()
      .eq('list_id', listId)
      .eq('user_id', userId)
      .eq('role', 'member')
      .select('user_id');

    if (error) throw error;
    if (!data || data.length === 0) {
      throw new Error('Could not remove this person from the list.');
    }
  },

  // --- ITEMS ---

  /**
   * Adds a gift item to a list. Omitted fields are stored as empty, `null` or
   * `false` (the description column is NOT NULL, so it defaults to "").
   * Photos go in `imageUris` (the database copies the first to image_uri);
   * they must already be in the item-images bucket (migration 017).
   *
   * @param ownerId - Stored as the item's `owner_id`; RLS authorizes by the
   *   list's owner, so only the list owner can add items.
   * @throws {PostgrestError} If RLS rejects the insert or on any other error.
   */
  async addItem(listId: string, ownerId: string, item: Partial<GiftItem>): Promise<void> {
    const { error } = await supabase.from('items').insert({
      list_id: listId,
      owner_id: ownerId,
      name: item.name,
      description: item.description ?? '',
      price: item.price ?? null,
      ...(item.imageUris !== undefined
        ? { image_urls: item.imageUris }
        : { image_uri: item.imageUri ?? null }),
      url: item.url ?? null,
      substitutions: item.substitutions ?? false,
      // Sent only when set, so adding items keeps working before migration 020.
      ...(item.priority ? { priority: item.priority } : {}),
      ...(item.tags?.length ? { tags: item.tags } : {}),
    });
    if (error) throw error;
  },

  /**
   * Partially updates a gift item; only the fields present in `updates` are
   * written. RLS limits this to the list's owner, and the database stamps
   * `updated_at` itself (migration 013) so claimers can tell the item changed.
   *
   * @throws {Error} If nothing was updated (the item is gone or the caller
   *   doesn't own its list - RLS hides such rows rather than raising).
   * @throws {PostgrestError} On any other database error.
   */
  async updateItem(itemId: string, updates: Partial<GiftItem>): Promise<void> {
    const payload: Record<string, unknown> = {};
    if (updates.name !== undefined) payload.name = updates.name;
    if (updates.description !== undefined) payload.description = updates.description;
    if (updates.price !== undefined) payload.price = updates.price;
    if (updates.imageUris !== undefined) payload.image_urls = updates.imageUris;
    else if (updates.imageUri !== undefined) payload.image_uri = updates.imageUri;
    if (updates.url !== undefined) payload.url = updates.url;
    if (updates.substitutions !== undefined) payload.substitutions = updates.substitutions;
    if (updates.priority !== undefined) payload.priority = updates.priority;
    if (updates.tags !== undefined) payload.tags = updates.tags;

    const { data, error } = await supabase
      .from('items')
      .update(payload)
      .eq('id', itemId)
      .select('id');
    if (error) throw error;
    if (!data || data.length === 0) {
      throw new Error('This item could not be updated. It may have been deleted.');
    }
  },

  /**
   * The tags someone has put on their own items, across all their lists,
   * most used first, so a tag they made once can be picked again. Empty on
   * any error.
   */
  async getMyTags(ownerId: string): Promise<string[]> {
    const { data, error } = await supabase
      .from('items')
      .select('tags')
      .eq('owner_id', ownerId)
      .limit(1000);
    if (error) return [];
    return tagsInUse((data ?? []).map((row: any) => ({ tags: Array.isArray(row.tags) ? row.tags : [] })));
  },

  /**
   * One item by id, or `null` if it doesn't exist or the caller can't see it.
   * @throws {PostgrestError} On a database error.
   */
  async getItem(itemId: string): Promise<GiftItem | null> {
    const { data, error } = await supabase
      .from('items')
      .select('*')
      .eq('id', itemId)
      .maybeSingle();
    if (error) throw error;
    return data ? mapRowToItem(data) : null;
  },

  /**
   * Deletes a gift item (and any claim on it). The extra `list_id` filter
   * guards against deleting by a stale id from another list.
   * @throws {PostgrestError} If RLS rejects the delete or on any other error.
   */
  async deleteItem(listId: string, itemId: string): Promise<void> {
    const { error } = await supabase.from('items').delete().eq('id', itemId).eq('list_id', listId);
    if (error) throw error;
  },

  /**
   * All items in a list, oldest first. RLS limits this to the owner and members.
   * @throws {PostgrestError} On a database error.
   */
  async getItems(listId: string): Promise<GiftItem[]> {
    const { data, error } = await supabase
      .from('items')
      .select('*')
      .eq('list_id', listId)
      .order('created_at', { ascending: true });

    if (error) throw error;
    return (data ?? []).map(mapRowToItem);
  },

  /**
   * Live list of all items in a list, oldest first.
   *
   * @param onUpdate - Called with the full current items on every (re)load.
   * @param onError - Called if a load fails.
   * @returns An unsubscribe function; call it on unmount.
   */
  listenToItems(
    listId: string,
    onUpdate: (items: GiftItem[]) => void,
    onError: (err: Error) => void
  ): () => void {
    return subscribeWithRefetch(
      `items:list:${listId}`,
      [{ table: 'items', filter: `list_id=eq.${listId}` }],
      async () => {
        try {
          onUpdate(await ListService.getItems(listId));
        } catch (err: any) {
          onError(new Error(err?.message ?? 'Could not load items.'));
        }
      }
    );
  },
};
