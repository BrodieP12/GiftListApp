/**
 * Best Buy's Products API, used when there's a key ('bestbuy_api_key' in
 * Vault or BESTBUY_API_KEY; migration 033). Without one, everything here
 * answers null or [], and callers carry on as before.
 */
import { serviceSecret } from './serviceSecrets.ts';
import { BestBuyProduct, bestBuySearchUrl, bestBuySku, bestBuySkuUrl, readBestBuyProducts } from './bestBuyFormat.ts';

export type { BestBuyProduct } from './bestBuyFormat.ts';
export { bestBuySku } from './bestBuyFormat.ts';

async function getProducts(url: string, timeoutMs: number): Promise<BestBuyProduct[]> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { Accept: 'application/json' } });
    if (!res.ok) {
      await res.body?.cancel();
      console.warn('Best Buy API answered', res.status);
      return [];
    }
    return readBestBuyProducts(await res.json());
  } catch (err) {
    console.warn('Best Buy API failed', err instanceof Error ? err.message : err);
    return [];
  }
}

/** The product behind a bestbuy.com link, or null (not Best Buy, no key, not found). */
export async function bestBuyProductForUrl(url: string, timeoutMs = 6000): Promise<BestBuyProduct | null> {
  const sku = bestBuySku(url);
  if (!sku) return null;
  const key = await serviceSecret('bestbuy_api_key');
  if (!key) return null;
  return (await getProducts(bestBuySkuUrl(key, sku), timeoutMs))[0] ?? null;
}

/** Best Buy's closest matches for an item name ([] without a key). */
export async function searchBestBuy(name: string, timeoutMs = 6000): Promise<BestBuyProduct[]> {
  const key = await serviceSecret('bestbuy_api_key');
  if (!key) return [];
  const url = bestBuySearchUrl(key, name);
  return url ? await getProducts(url, timeoutMs) : [];
}
