import { supabase } from '../api/supabase';

/**
 * OffersService
 * -------------
 * The same item at other shops (the `item-offers` Edge Function, behind the
 * `compare-prices` flag). Results are saved for a day per item and shared by
 * everyone who can see it, so the list screen reads the saved ones directly
 * and only the item sheet asks for a new search.
 */

/** One other shop's listing. `price` is null when the shop's page didn't state one. */
export interface Offer {
  domain: string;
  url: string;
  title: string;
  price: number | null;
  currency: string | null;
}

export interface ItemOffers {
  offers: Offer[];
  /** When the shops were last searched; null if never. */
  searchedAt: string | null;
  /** True when the person has used their searches for today. */
  limited?: boolean;
}

/** Most item ids sent in one query, to keep the request URL short. */
const CHUNK = 100;

function readOffers(value: unknown): Offer[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((o: any) => o && typeof o.url === 'string' && /^https?:\/\//i.test(o.url) && typeof o.domain === 'string')
    .map((o: any) => ({
      domain: o.domain,
      url: o.url,
      title: typeof o.title === 'string' ? o.title : '',
      price: typeof o.price === 'number' && o.price > 0 ? o.price : null,
      currency: typeof o.currency === 'string' ? o.currency : null,
    }));
}

/**
 * The cheapest other shop worth pointing out to someone buying the item:
 * priced in dollars and at least 1% (and 50¢) under `price`. Null otherwise.
 */
export function cheaperOffer(offers: Offer[], price: number | null | undefined): Offer | null {
  if (!price || price <= 0) return null;
  const cheapest = offers
    .filter((o) => o.price !== null && (!o.currency || o.currency.toUpperCase() === 'USD'))
    .sort((a, b) => (a.price ?? 0) - (b.price ?? 0))[0];
  if (!cheapest || cheapest.price === null) return null;
  const saving = price - cheapest.price;
  return saving >= 0.5 && saving >= price * 0.01 ? cheapest : null;
}

export const OffersService = {
  /**
   * Saved results for these items (only those searched for their current
   * link); empty on any error.
   */
  async getSavedOffers(itemIds: string[]): Promise<Map<string, ItemOffers>> {
    const ids = [...new Set(itemIds)];
    const saved = new Map<string, ItemOffers>();
    for (let i = 0; i < ids.length; i += CHUNK) {
      const { data, error } = await supabase
        .from('item_offers')
        .select('item_id, offers, searched_at')
        .in('item_id', ids.slice(i, i + CHUNK));
      if (error) return new Map();
      for (const row of data ?? []) {
        saved.set(row.item_id, { offers: readOffers(row.offers), searchedAt: row.searched_at ?? null });
      }
    }
    return saved;
  },

  /**
   * Searches other shops for an item (or returns today's saved results).
   *
   * @param refresh - Search again even if the results are from today (at most hourly).
   * @throws {Error} If the search fails.
   */
  async findOffers(itemId: string, refresh = false): Promise<ItemOffers> {
    const { data, error } = await supabase.functions.invoke('item-offers', { body: { itemId, refresh } });
    if (error) throw new Error(error.message || 'Could not search other shops.');
    return {
      offers: readOffers(data?.offers),
      searchedAt: typeof data?.searchedAt === 'string' ? data.searchedAt : null,
      limited: data?.limited === true,
    };
  },
};
