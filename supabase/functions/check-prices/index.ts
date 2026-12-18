/**
 * Price tracking (#67): reads the current price of each watched item and
 * records it; the database alerts anyone whose target price is met (see
 * record_item_price in migration 022). Run by pg_cron
 * (supabase/later/schedule_item_checks.sql), never by the app; it refuses any
 * request without the CRON_SECRET.
 *
 * Prices come only from the page's structured data (JSON-LD, price meta
 * tags) or a Shopify store's product JSON, never from search snippets or AI,
 * so an alert is never sent on a guessed price. Shops that block automated
 * requests simply give no price, and are then tried less often.
 *
 * Body (optional): { "limit": 1-200 } items to check this run (default 60).
 * Answers { checked, priced, alerted } on success.
 */
import { adminClient } from '../_shared/supabase.ts';
import { json } from '../_shared/cors.ts';
import { BROWSER_HEADERS } from '../_shared/product.ts';
import { fetchPublicUrl } from '../_shared/net.ts';
import { bestBuyProductForUrl } from '../_shared/bestBuy.ts';
import { readStart } from '../_shared/readStart.ts';
import { readPriceFromHtml, toPrice, type PagePrice } from '../_shared/priceCheck.ts';
import { parseShopifyProductUrl, readShopifyProduct } from '../_shared/shopify.ts';
import { hasCronSecret, readBatchSize, runWithin, secretFromEnvOrVault } from '../_shared/scheduledJob.ts';

const RUN_BUDGET_MS = 100_000;
const PER_PAGE_TIMEOUT_MS = 10_000;
/** Product pages put their JSON-LD in <head> or near the top; 1.5 MB is plenty. */
const PAGE_BYTES = 1_500_000;
const CONCURRENCY = 4;

/** Price from a Shopify store's `/products/<handle>.js`, or null if it isn't one. */
async function shopifyPrice(url: string): Promise<PagePrice | null> {
  const link = parseShopifyProductUrl(url);
  if (!link) return null;
  try {
    const res = await fetchPublicUrl(link.jsonUrl, {
      headers: { ...BROWSER_HEADERS, Accept: 'application/json' },
      signal: AbortSignal.timeout(PER_PAGE_TIMEOUT_MS),
    });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) {
      await res.body?.cancel();
      return null;
    }
    const price = toPrice(readShopifyProduct(await res.json(), link.variantId)?.price);
    return price === null ? null : { price, currency: null };
  } catch {
    return null;
  }
}

async function pagePrice(url: string): Promise<PagePrice | null> {
  // Best Buy blocks page reads, but its API gives the exact price.
  const bestBuy = await bestBuyProductForUrl(url);
  if (bestBuy?.price) return { price: bestBuy.price, currency: 'USD' };
  const shopify = await shopifyPrice(url);
  if (shopify) return shopify;
  try {
    const res = await fetchPublicUrl(url, {
      headers: { ...BROWSER_HEADERS, Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8' },
      signal: AbortSignal.timeout(PER_PAGE_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel();
      return null;
    }
    return readPriceFromHtml(await readStart(res, PAGE_BYTES), parseShopifyProductUrl(url)?.variantId ?? null);
  } catch {
    return null;
  }
}

/** CRON_SECRET, else the scheduler's copy in Vault (migration 031). */
function cronSecret(db: ReturnType<typeof adminClient>): Promise<string | undefined> {
  return secretFromEnvOrVault('cron_secret', Deno.env.get('CRON_SECRET'), async () => {
    const { data, error } = await db.rpc('cron_secret');
    if (error) throw error;
    return data;
  });
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const db = adminClient();
  if (!hasCronSecret(req.headers, await cronSecret(db))) return json({ error: 'Forbidden' }, 403);

  const deadline = Date.now() + RUN_BUDGET_MS;
  const limit = readBatchSize(await req.json().catch(() => null), 60, 200);

  const { data: due, error } = await db.rpc('next_prices_to_check', { p_limit: limit });
  if (error) {
    console.error('check-prices: could not list items', error.message);
    return json({ error: 'Could not list items' }, 500);
  }

  let checked = 0;
  let priced = 0;
  let alerted = 0;
  await runWithin(due ?? [], CONCURRENCY, deadline, async (row: { item_id: string; url: string }) => {
    const found = await pagePrice(row.url);
    const { data: sent, error: saveError } = await db.rpc('record_item_price', {
      p_item_id: row.item_id,
      p_url: row.url,
      p_price: found?.price ?? null,
      p_currency: found?.currency ?? null,
    });
    if (saveError) {
      console.error('check-prices: could not save', row.item_id, saveError.message);
      return;
    }
    checked++;
    if (found) priced++;
    alerted += typeof sent === 'number' ? sent : 0;
  });

  return json({ checked, priced, alerted });
});
