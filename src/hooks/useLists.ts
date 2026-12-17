import { useState, useEffect, useCallback, type Dispatch, type SetStateAction } from 'react';
import { GiftList } from '../types/models';
import { ListService, CreateListResult } from '../services/ListService';

/**
 * Optimistically removes a list from `setLists` state, runs `action`, and
 * puts the list back where it was if the action fails.
 *
 * @throws Whatever `action` throws, after restoring the list.
 */
async function removeOptimistically(
  setLists: Dispatch<SetStateAction<GiftList[]>>,
  listId: string,
  action: () => Promise<void>
): Promise<void> {
  let removed: { list: GiftList; index: number } | null = null;
  setLists((prev) => {
    const index = prev.findIndex((l) => l.id === listId);
    if (index === -1) return prev;
    removed = { list: prev[index], index };
    return prev.filter((l) => l.id !== listId);
  });
  try {
    await action();
  } catch (err) {
    setLists((prev) => {
      if (!removed || prev.some((l) => l.id === listId)) return prev;
      const next = [...prev];
      next.splice(Math.min(removed.index, next.length), 0, removed.list);
      return next;
    });
    throw err;
  }
}

/**
 * Powers the dashboard's list of lists: the current user's own lists
 * ("owned") plus lists they've joined as a member via someone else's
 * share code ("shared"), kept live, plus list actions.
 *
 * State managed:
 * - `ownedLists` - from `ListService.listenToOwnedLists` (not archived), newest first.
 * - `sharedLists` - from `ListService.listenToSharedLists`.
 * - `loading` - true until both have loaded once; `error` - the last load error.
 *
 * @param userId - current user id; while undefined, both lists are
 *   cleared and the hook stays idle (no subscriptions).
 * @returns The lists, loading/error state, and `createList`, `archiveList`,
 *   `deleteList`, `joinList` and `leaveList` actions.
 */
export const useLists = (userId: string | undefined) => {
  const [ownedLists, setOwnedLists] = useState<GiftList[]>([]);
  const [sharedLists, setSharedLists] = useState<GiftList[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    if (!userId) { setOwnedLists([]); setSharedLists([]); setLoading(false); return; }

    setLoading(true);
    let ownedReady = false;
    let sharedReady = false;

    // `loading` clears only once BOTH initial loads have resolved, so the
    // dashboard never briefly shows "no shared lists" before they arrive.
    const checkDone = () => {
      if (ownedReady && sharedReady) setLoading(false);
    };

    const unsubOwned = ListService.listenToOwnedLists(
      userId,
      (lists) => { setOwnedLists(lists); ownedReady = true; checkDone(); },
      (err) => { setError(err); ownedReady = true; checkDone(); }
    );

    const unsubShared = ListService.listenToSharedLists(
      userId,
      (lists) => { setSharedLists(lists); sharedReady = true; checkDone(); },
      (err) => { setError(err); sharedReady = true; checkDone(); }
    );

    return () => { unsubOwned(); unsubShared(); };
  }, [userId]);

  /** Creates a list owned by the current user. */
  const createList = useCallback(async (name: string, isSharable: boolean): Promise<CreateListResult> => {
    if (!userId) throw new Error('User not authenticated');
    return ListService.createList(userId, name, isSharable);
  }, [userId]);

  /** Deletes an owned list, hiding it at once and restoring it on failure. */
  const deleteList = useCallback(
    (listId: string) => removeOptimistically(setOwnedLists, listId, () => ListService.deleteList(listId)),
    []
  );

  /** Archives an owned list, hiding it at once and restoring it on failure. */
  const archiveList = useCallback(
    (listId: string) => removeOptimistically(setOwnedLists, listId, () => ListService.archiveList(listId)),
    []
  );

  /**
   * Joins a shared list by its share code. The shared-lists subscription
   * picks up the new membership, so no refetch is needed.
   */
  const joinList = useCallback(async (shareCode: string): Promise<{ listId: string }> => {
    return ListService.joinListByCode(shareCode);
  }, []);

  /** Leaves a list shared with the current user, hiding it at once and restoring it on failure. */
  const leaveList = useCallback(async (listId: string): Promise<void> => {
    if (!userId) throw new Error('User not authenticated');
    await removeOptimistically(setSharedLists, listId, () => ListService.removeMember(listId, userId));
  }, [userId]);

  return { ownedLists, sharedLists, loading, error, createList, archiveList, deleteList, joinList, leaveList };
};

/**
 * The current user's archived lists, kept live, with restore and delete
 * actions. Used by the Archived Lists settings page.
 *
 * @param userId - current user id; while undefined the hook stays idle.
 */
export const useArchivedLists = (userId: string | undefined) => {
  const [archivedLists, setArchivedLists] = useState<GiftList[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    if (!userId) { setArchivedLists([]); setLoading(false); return; }
    setLoading(true);
    return ListService.listenToArchivedLists(
      userId,
      (lists) => { setArchivedLists(lists); setLoading(false); },
      (err) => { setError(err); setLoading(false); }
    );
  }, [userId]);

  /** Restores an archived list to the dashboard. */
  const restoreList = useCallback(
    (listId: string) => removeOptimistically(setArchivedLists, listId, () => ListService.unarchiveList(listId)),
    []
  );

  /** Permanently deletes an archived list. */
  const deleteList = useCallback(
    (listId: string) => removeOptimistically(setArchivedLists, listId, () => ListService.deleteList(listId)),
    []
  );

  return { archivedLists, loading, error, restoreList, deleteList };
};
