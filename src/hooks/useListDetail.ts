import { useState, useEffect, useRef, useCallback } from 'react';
import { ClaimStage, GiftItemUI, ItemClaim } from '../types/models';
import { ListService } from '../services/ListService';
import { ClaimService } from '../services/ClaimService';
import { UserService } from '../services/UserService';
import { CrashLogger } from '../services/LoggingService';

/**
 * Powers the list-detail screen: the merged view of a list's items plus
 * (for non-owners) each item's claim status, and the claim/unclaim action.
 *
 * State managed:
 * - `items` - `GiftItemUI[]`, i.e. each `GiftItem` row annotated with a
 *   `claimStatus` (`ItemClaim | null`).
 * - `loading` / `error`.
 *
 * Realtime subscriptions:
 * - Always subscribes to `ListService.listenToItems(listId, ...)` for the
 *   list's items (name, price, url, etc.).
 * - Subscribes to `ClaimService.listenToClaimsForList(listId, ...)`
 *   **only when `isOwner` is false**. This is the core "preserve the
 *   surprise" business rule: the list owner's own items are never
 *   annotated with claim data at all (their `claimStatus` stays `null`
 *   for every item), so there is no possibility of the owner's client
 *   ever receiving or rendering who claimed what, or even that
 *   something was claimed. Non-owners (friends/shared viewers) get the
 *   live claim map so they can see what's already spoken for and avoid
 *   duplicate gifts.
 *
 * @param ownerId - id of the list's owner, needed to attribute new claims.
 * @param listId - the list being viewed.
 * @param isOwner - whether the viewing user owns this list; gates the
 * claims subscription per the rule above.
 * @param currentUserId - the viewing user's id, used to attribute/detect
 * their own claims; claiming is a no-op if this is undefined
 * (unauthenticated).
 *
 * @param claimStages - whether claim stages are shown (the claim-stages
 * flag): new reservations are then released automatically if never bought,
 * and the names of the other people who claimed items are looked up.
 *
 * @returns `{ items, loading, error, handleToggleClaim, handleSetStage,
 *   claimerNames, removeItem }`.
 *
 * Lifecycle: (re)subscribes whenever `listId` or `isOwner` changes,
 * tearing down both the items and (if present) claims channels first.
 */
export const useListDetail = (
  ownerId: string,
  listId: string,
  isOwner: boolean,
  currentUserId?: string,
  claimStages = false
) => {
  const [items, setItems] = useState<GiftItemUI[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  // First names of other people who claimed items, by user id.
  const [claimerNames, setClaimerNames] = useState<Record<string, string>>({});
  // Drops an item from the latest snapshot; set by the effect below.
  const removeRef = useRef<(itemId: string) => void>(() => {});

  useEffect(() => {
    setLoading(true);
    setError(null);

    // Items and claims arrive from two independent Realtime subscriptions
    // that fire at different, unpredictable times. Rather than merging
    // off of React state (which would be stale inside these closures and
    // would require carefully sequencing two setState calls), each
    // listener writes its latest snapshot into a local mutable variable
    // and then calls `merge()`, which recomputes the full `items` array
    // from whichever snapshots are freshest. This avoids a race where,
    // e.g., a claims update arrives and is merged against a captured-stale
    // `items` value from the initial render.
    let latestItems: any[] = [];
    let latestClaims: Record<string, ItemClaim> = {};

    // Recomputes the merged item+claim view from the latest snapshots of
    // each stream and pushes it into state. Safe to call from either
    // listener in any order.
    const merge = () => {
      setItems(latestItems.map(item => ({
        ...item,
        claimStatus: latestClaims[item.id] ?? null,
      })));
      setLoading(false);
    };

    // Realtime can't filter delete events by list, so a deleted item never
    // triggers a reload here; the screen removes it itself once the delete
    // succeeds.
    removeRef.current = (itemId) => {
      latestItems = latestItems.filter((item) => item.id !== itemId);
      merge();
    };

    const unsubItems = ListService.listenToItems(listId, (newItems) => {
      latestItems = newItems;
      merge();
    }, (err) => { setError(err); setLoading(false); });

    // Claims are only subscribed to for non-owners (see doc comment
    // above). For an owner, `unsubClaims` stays a no-op so the cleanup
    // below is always safe to call unconditionally.
    let unsubClaims = () => {};
    if (!isOwner) {
      unsubClaims = ClaimService.listenToClaimsForList(listId, (newClaims) => {
        latestClaims = newClaims;
        merge();
      }, (err) => { setError(err); });
    }

    // Cleanup: unsubscribe both Realtime channels on unmount or before
    // re-subscribing (listId/isOwner change), so a screen revisit never
    // stacks duplicate channel subscriptions.
    return () => { unsubItems(); unsubClaims(); };
  }, [listId, isOwner]);

  /**
   * Toggles the current user's claim on an item: unclaims it if they are
   * already the claimer, otherwise claims it on their behalf. Relies on
   * the Realtime claims subscription (non-owner only) to reflect the
   * result back into `items` rather than updating state optimistically
   * here.
   *
   * @param itemId - item being claimed/unclaimed.
   * @param currentClaimer - the item's current claimer id (or null),
   * as read from `items[i].claimStatus?.claimedBy`, used to decide which
   * branch to take.
   */
  const handleToggleClaim = async (itemId: string, currentClaimer: string | null) => {
    if (!currentUserId) return false;
    try {
      if (currentClaimer === currentUserId) {
        await ClaimService.unclaimItem(itemId);
      } else {
        await ClaimService.claimItem(itemId, currentUserId, ownerId, listId, { autoRelease: claimStages });
      }
      return true;
    } catch (err) {
      CrashLogger.error(err, 'useListDetail.handleToggleClaim');
      setError(err instanceof Error ? err : new Error('Could not update claim.'));
      return false;
    }
  };

  /** Moves the current user's claim on an item to a stage. */
  const handleSetStage = async (itemId: string, stage: ClaimStage) => {
    try {
      await ClaimService.setStage(itemId, stage);
      return true;
    } catch (err) {
      CrashLogger.error(err, 'useListDetail.handleSetStage');
      setError(err instanceof Error ? err : new Error('Could not update this gift.'));
      return false;
    }
  };

  // Looks up the names of other people who claimed items, for "Reserved by
  // Jordan". Only ids not already known are fetched.
  const otherClaimers = Array.from(new Set(
    items
      .map((item) => item.claimStatus?.claimedBy)
      .filter((id): id is string => Boolean(id) && id !== currentUserId)
  )).sort();
  const missingKey = claimStages && !isOwner
    ? otherClaimers.filter((id) => !(id in claimerNames)).join(',')
    : '';

  useEffect(() => {
    if (!missingKey) return;
    let cancelled = false;
    const ids = missingKey.split(',');
    UserService.getUserProfiles(ids)
      .then((profiles) => {
        if (cancelled) return;
        setClaimerNames((known) => {
          const next = { ...known };
          // Ids that come back empty are remembered too, so they aren't asked for again.
          ids.forEach((id) => { if (!(id in next)) next[id] = ''; });
          profiles.forEach((p) => { next[p.id] = p.givenName?.trim() || p.displayName || ''; });
          return next;
        });
      })
      .catch((err) => CrashLogger.error(err, 'useListDetail.claimerNames'));
    return () => { cancelled = true; };
  }, [missingKey]);

  /** Removes a deleted item from the list on screen. */
  const removeItem = useCallback((itemId: string) => removeRef.current(itemId), []);

  return { items, loading, error, handleToggleClaim, handleSetStage, claimerNames, removeItem };
};
