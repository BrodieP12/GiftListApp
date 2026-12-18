/**
 * Best Buy's Products API (https://api.bestbuy.com/v1/products), pure parts:
 * reading a Best Buy link's SKU, building request URLs and reading answers.
 * The format follows Best Buy's own client library (npm "bestbuy"): the
 * key goes in the apiKey query parameter, searches are written as
 * products(search=word&search=word), and `show` picks the fields.
 */

export type BestBuyProduct = {
  sku: string;
  name: string;
  /** The price Best Buy sells it for now (salePrice), in US dollars. */
  price: number | null;
  url: string;
  image: string;
  description: string;
  brand: string;
};

const FIELDS = 'sku,name,salePrice,regularPrice,url,image,shortDescription,manufacturer';
const BASE = 'https://api.bestbuy.com/v1/products';

/** The SKU in a bestbuy.com product link, or null. */
export function bestBuySku(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!/(^|\.)bestbuy\.com$/i.test(parsed.hostname)) return null;
  const param = parsed.searchParams.get('skuId');
  if (param && /^\d{5,9}$/.test(param)) return param;
  return parsed.pathname.match(/\/(\d{5,9})\.p(?:$|[/?])/)?.[1] ?? null;
}

/** Looks up one product by SKU. */
export function bestBuySkuUrl(key: string, sku: string): string {
  const params = new URLSearchParams({ format: 'json', apiKey: key, show: FIELDS });
  return `${BASE}(sku=${encodeURIComponent(sku)})?${params}`;
}

/**
 * Searches by name. Best Buy matches every search= word, so only the first
 * few plain words are sent (a long name with model codes finds nothing).
 */
export function bestBuySearchUrl(key: string, name: string, pageSize = 3): string | null {
  const words = name
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1)
    .slice(0, 6);
  if (words.length === 0) return null;
  const params = new URLSearchParams({ format: 'json', apiKey: key, show: FIELDS, pageSize: String(pageSize) });
  return `${BASE}(${words.map((w) => `search=${w}`).join('&')})?${params}`;
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

function toPrice(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

/** The products in an answer, skipping any without a name or a bestbuy.com link. */
export function readBestBuyProducts(data: unknown): BestBuyProduct[] {
  const products = (data as { products?: unknown })?.products;
  if (!Array.isArray(products)) return [];
  const found: BestBuyProduct[] = [];
  for (const row of products) {
    if (!row || typeof row !== 'object') continue;
    const p = row as Record<string, unknown>;
    const name = text(p.name);
    const url = text(p.url);
    if (!name || !/^https:\/\/(www\.)?bestbuy\.com\//i.test(url)) continue;
    found.push({
      sku: String(p.sku ?? ''),
      name,
      price: toPrice(p.salePrice) ?? toPrice(p.regularPrice),
      url,
      image: /^https?:\/\//i.test(text(p.image)) ? text(p.image) : '',
      description: text(p.shortDescription),
      brand: text(p.manufacturer),
    });
  }
  return found;
}
