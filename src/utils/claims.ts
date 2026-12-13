/**
 * claims.ts
 *
 * Helpers for showing claim state on items.
 */
import { GiftItem, ItemClaim } from '../types/models';

/**
 * Whether the owner edited `item` after `claim` was made, so the person who
 * claimed it should check it is still what they plan to buy. Both times come
 * from the database clock (see migration 012), so a phone set to the wrong
 * time can't affect this.
 */
export function isChangedSinceClaimed(
  item: Pick<GiftItem, 'updatedAt'>,
  claim: Pick<ItemClaim, 'claimedAt'> | null | undefined
): boolean {
  if (!item.updatedAt || !claim?.claimedAt) return false;
  return new Date(item.updatedAt).getTime() > new Date(claim.claimedAt).getTime();
}
