/**
 * Finding the same item at other shops (item-offers). Pure, so tested in
 * Jest; the function does the searching and fetching.
 *
 * A search returns lots of near misses (other sizes, cases, bundles), so a
 * result only counts as the same item when its title shares most of the
 * item name's meaningful words, and a price only counts when the shop's
 * page states it as structured data (see priceCheck.ts).
 */

export interface Offer {
  /** The shop's domain, e.g. "walmart.com". */
  domain: string;
  url: string;
  title: string;
  /** Null when the page didn't state a price we can trust. */
  price: number | null;
  currency: string | null;
}

/** Hosts whose first label is just a site variant (www, m, smile…). */
const HOST_PREFIXES = /^(?:www\d?|m|mobile|smile|shop|store)\./;
/** Two-part public suffixes common for shops (co.uk, com.au…). */
const TWO_PART_SUFFIX = /\.(?:co|com|net|org|gov|ac)\.[a-z]{2}$/;

/** "www.smile.amazon.co.uk" -> "amazon.co.uk"; null for anything that isn't a URL. */
export function shopDomain(url: string): string | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  while (HOST_PREFIXES.test(host)) host = host.replace(HOST_PREFIXES, '');
  const labels = host.split('.');
  const keep = TWO_PART_SUFFIX.test(host) ? 3 : 2;
  return labels.length >= keep ? labels.slice(-keep).join('.') : host || null;
}

/** Words that say nothing about which product it is. */
const STOP_WORDS = new Set([
  'a', 'an', 'and', 'the', 'for', 'with', 'of', 'in', 'on', 'at', 'to', 'by', 'from', 'new', 'buy', 'shop', 'online',
  'free', 'shipping', 'delivery', 'sale', 'deal', 'deals', 'best', 'price', 'prices', 'official', 'store',
  'amazon', 'com', 'walmart', 'target', 'ebay',
]);

/** Meaningful lower-case words of a product name. */
export function productWords(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => (w.length > 1 || /\d/.test(w)) && !STOP_WORDS.has(w));
}

/**
 * Words that mark a listing as an accessory or part for the product rather
 * than the product ("replacement ear pads for…"). A title with one the
 * item's own name doesn't have is not the same item.
 */
const ACCESSORY_WORDS = new Set([
  'replacement', 'compatible', 'case', 'cover', 'protector', 'skin', 'sticker', 'decal', 'charger', 'cable',
  'adapter', 'strap', 'pads', 'cushions', 'parts', 'refill', 'mount', 'stand', 'holder', 'sleeve',
]);

/**
 * How much of the item's name a listing title covers, 0-1: the share of
 * the name's words found in the title. Model numbers and other words with
 * digits must all be there, so "PS5 Slim" never matches "PS4".
 */
export function titleMatchScore(itemName: string, title: string): number {
  const wanted = [...new Set(productWords(itemName))];
  if (wanted.length === 0) return 0;
  const have = new Set(productWords(title));
  const named = new Set(wanted);
  if ([...have].some((w) => ACCESSORY_WORDS.has(w) && !named.has(w))) return 0;
  if (wanted.some((w) => /\d/.test(w) && !have.has(w))) return 0;
  return wanted.filter((w) => have.has(w)).length / wanted.length;
}

/** A listing needs at least this score to count as the same item. */
export const MIN_MATCH_SCORE = 0.6;

/**
 * A search query from an item name: shop names and " - Amazon.com" style
 * tails cut, at most 12 words.
 */
export function cleanProductQuery(name: string): string {
  return name
    .replace(/\s*[|:–—-]\s*(?:amazon|walmart|target|best buy|ebay)[^|]*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .slice(0, 12)
    .join(' ');
}

/** The page's title (og:title, else <title>), or null. */
export function readPageTitle(html: string): string | null {
  const og = html.match(/<meta[^>]+property=["']og:title["'][^>]*>/i)?.[0].match(/content=["']([^"']*)["']/i)?.[1];
  const title = og ?? html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const clean = title
    ?.replace(/&amp;/g, '&')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
  return clean || null;
}

/** Most other shops shown for one item. */
export const MAX_OFFERS = 5;

/**
 * The offers to show: one per shop (its cheapest), not the item's own shop,
 * only listings that match the item, cheapest first and unpriced last.
 */
export function rankOffers(candidates: Offer[], itemName: string, excludeDomain: string | null): Offer[] {
  const best = new Map<string, Offer>();
  for (const offer of candidates) {
    if (!offer.domain || offer.domain === excludeDomain) continue;
    if (titleMatchScore(itemName, offer.title) < MIN_MATCH_SCORE) continue;
    const current = best.get(offer.domain);
    if (!current || (offer.price !== null && (current.price === null || offer.price < current.price))) {
      best.set(offer.domain, offer);
    }
  }
  return [...best.values()]
    .sort((a, b) => (a.price === null ? 1 : 0) - (b.price === null ? 1 : 0) || (a.price ?? 0) - (b.price ?? 0))
    .slice(0, MAX_OFFERS);
}
