/**
 * Sorting, filtering and searching a list's items (ListDetailScreen). Pure,
 * so tested on its own. Nothing here is saved: it only changes what the
 * screen shows.
 */
import { GiftItemUI } from '../types/models';
import { sortByPriority } from '../constants/itemPriority';
import { hasTag } from '../constants/itemTags';
import { getRetailerDisplayName } from '../constants/retailers';
import { linkDomain } from './url';

/** How items are ordered: as added, Must Have first, or by price. */
export type ItemSort = 'added' | 'priority' | 'price';
/** Which way a price sort runs. */
export type PriceDirection = 'low' | 'high';

export interface ItemView {
  sort: ItemSort;
  priceDirection: PriceDirection;
  /** Only items with this tag (case ignored), or null for all. */
  tag: string | null;
  /** Only items nobody has claimed (never offered to the list owner, who can't see claims). */
  unclaimedOnly: boolean;
  /** Only these items (the owner's "Review" of broken links), or null for all. */
  onlyIds: ReadonlySet<string> | null;
  search: string;
}

export const DEFAULT_ITEM_VIEW: ItemView = {
  sort: 'added',
  priceDirection: 'low',
  tag: null,
  unclaimedOnly: false,
  onlyIds: null,
  search: '',
};

/** Lower-case words of a search, without accents, for matching. */
function words(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9$.]+/)
    .filter(Boolean);
}

/**
 * Whether an item matches a search: every word typed appears at the start of
 * a word in its name, description, tags or shop ("bik" finds "Red bike",
 * "amazon" finds anything linking there).
 */
export function matchesSearch(item: GiftItemUI, search: string): boolean {
  const wanted = words(search);
  if (wanted.length === 0) return true;
  const domain = linkDomain(item.url) ?? '';
  const haystack = words(
    [item.name, item.description ?? '', ...(item.tags ?? []), domain ? getRetailerDisplayName(domain) : '', domain].join(' ')
  );
  return wanted.every((w) => haystack.some((h) => h.startsWith(w)));
}

/**
 * Items by price, cheapest or dearest first. Items without a price always
 * go last; equal prices keep their order.
 */
export function sortByPrice<T extends Pick<GiftItemUI, 'price'>>(items: T[], direction: PriceDirection): T[] {
  const sign = direction === 'low' ? 1 : -1;
  return items
    .map((item, index) => ({ item, index, price: item.price && item.price > 0 ? item.price : null }))
    .sort((a, b) => {
      if (a.price === null || b.price === null) {
        return (a.price === null ? 1 : 0) - (b.price === null ? 1 : 0) || a.index - b.index;
      }
      return sign * (a.price - b.price) || a.index - b.index;
    })
    .map(({ item }) => item);
}

/** The items to show, in order, for a view. */
export function applyItemView(items: GiftItemUI[], view: ItemView): GiftItemUI[] {
  const filtered = items.filter(
    (item) =>
      (!view.tag || hasTag(item.tags ?? [], view.tag)) &&
      (!view.unclaimedOnly || !item.claimStatus?.claimedBy) &&
      (!view.onlyIds || view.onlyIds.has(item.id)) &&
      matchesSearch(item, view.search)
  );
  if (view.sort === 'priority') return sortByPriority(filtered);
  if (view.sort === 'price') return sortByPrice(filtered, view.priceDirection);
  return filtered;
}

/** "4 items", or "2 of 4 items" while something is filtered out. */
export function itemCountLabel(shown: number, total: number): string {
  const noun = total === 1 ? 'item' : 'items';
  return shown === total ? `${total} ${noun}` : `${shown} of ${total} ${noun}`;
}
