/**
 * Reads a product's current price from its page for price tracking (#67).
 * Pure, so it is tested in Jest; check-prices does the fetching.
 *
 * Only structured data counts (schema.org JSON-LD offers, then the
 * product:price / og:price meta tags). Unlike extract-product it never
 * guesses from page text, search snippets or AI: a wrong number here would
 * send someone a false "price dropped" alert.
 */

import { pickOffer } from './shopify.ts';

export interface PagePrice {
  price: number;
  /** ISO 4217 code as the page gives it (e.g. "USD"), or null if it doesn't say. */
  currency: string | null;
}

/** A positive price with at most two decimals, or null. */
export function toPrice(value: unknown): number | null {
  const num =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number.parseFloat(value.replace(/[^0-9.]/g, ''))
        : Number.NaN;
  if (!Number.isFinite(num) || num <= 0 || num >= 100_000_000) return null;
  return Math.round(num * 100) / 100;
}

function toCurrency(value: unknown): string | null {
  return typeof value === 'string' && /^[A-Za-z]{3}$/.test(value.trim()) ? value.trim().toUpperCase() : null;
}

/** The first schema.org Product in a parsed JSON-LD block. */
function findProduct(node: unknown): Record<string, unknown> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findProduct(item);
      if (found) return found;
    }
    return null;
  }
  const record = node as Record<string, unknown>;
  const types = Array.isArray(record['@type']) ? record['@type'] : [record['@type']];
  if (types.some((t) => typeof t === 'string' && /^(product|productgroup)$/i.test(t))) return record;
  return Array.isArray(record['@graph']) ? findProduct(record['@graph']) : null;
}

/** Price from a JSON-LD offer, including AggregateOffer's lowPrice and priceSpecification. */
function offerPrice(offer: Record<string, unknown>): PagePrice | null {
  const spec = Array.isArray(offer.priceSpecification) ? offer.priceSpecification[0] : offer.priceSpecification;
  const specRecord = spec && typeof spec === 'object' ? (spec as Record<string, unknown>) : {};
  const price = toPrice(offer.price) ?? toPrice(offer.lowPrice) ?? toPrice(specRecord.price);
  if (price === null) return null;
  return { price, currency: toCurrency(offer.priceCurrency) ?? toCurrency(specRecord.priceCurrency) };
}

/** Value of the first <meta property|name="…" content="…"> with one of the names. */
function metaContent(html: string, names: string[]): string | null {
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const tag = html.match(new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${escaped}["'][^>]*>`, 'i'));
    const content = tag?.[0].match(/content=["']([^"']*)["']/i)?.[1];
    if (content) return content;
  }
  return null;
}

/**
 * The product's price as the page states it, or null if the page has no
 * structured price.
 *
 * @param html - The page.
 * @param variantId - Shopify `?variant=` id from the link, to pick that variant's offer.
 */
export function readPriceFromHtml(html: string, variantId: string | null = null): PagePrice | null {
  const blocks = html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const block of blocks) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(block[1].trim());
    } catch {
      continue;
    }
    const product = findProduct(parsed);
    if (!product) continue;
    const offers = product.offers ?? (product.hasVariant as Record<string, unknown>[] | undefined)?.map((v) => v?.offers);
    const offer = pickOffer(Array.isArray(offers) ? offers.flat() : offers, variantId);
    const found = offer ? offerPrice(offer) : null;
    if (found) return found;
  }

  const price = toPrice(metaContent(html, ['product:price:amount', 'og:price:amount', 'price']));
  if (price === null) return null;
  return {
    price,
    currency: toCurrency(metaContent(html, ['product:price:currency', 'og:price:currency', 'priceCurrency'])),
  };
}
