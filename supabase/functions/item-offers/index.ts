/**
 * Other shops selling the same item (#compare-prices). The app calls this
 * when someone opens "Other shops" on an item; anyone who can see the item
 * may ask.
 *
 * Results are kept for a day per item (item_offers) and shared by everyone
 * on the list, so a popular item costs one search a day. Each person also
 * gets a few searches a day (use_offer_lookup), as each one spends Tavily
 * credit.
 *
 * A listing only counts when its page title matches the item's name (see
 * _shared/offers.ts), and its price only when the page states it as
 * structured data, so "cheaper at" is never based on a guess.
 *
 * Body: { "itemId": uuid, "refresh"?: boolean }
 * Answers { offers: Offer[], searchedAt: string | null, limited?: true }.
 */
import { createClient } from 'npm:@supabase/supabase-js@2';
import { adminClient, getUser } from '../_shared/supabase.ts';
import { json, preflight } from '../_shared/cors.ts';
import { BROWSER_HEADERS } from '../_shared/product.ts';
import { fetchPublicUrl } from '../_shared/net.ts';
import { readStart } from '../_shared/readStart.ts';
import { readPriceFromHtml } from '../_shared/priceCheck.ts';
import { cleanProductQuery, rankOffers, readPageTitle, shopDomain, type Offer } from '../_shared/offers.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A refresh is ignored while the saved results are younger than this. */
const MIN_REFRESH_MS = 60 * 60 * 1000;
const LOOKUPS_PER_DAY = 20;
const PAGES_TO_READ = 6;
const PER_PAGE_TIMEOUT_MS = 8_000;
const PAGE_BYTES = 1_500_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Sites that sell nothing themselves (reviews, video, social, price comparison). */
const NOT_SHOPS = [
  'youtube.com', 'reddit.com', 'pinterest.com', 'facebook.com', 'instagram.com', 'tiktok.com', 'x.com',
  'twitter.com', 'wikipedia.org', 'quora.com', 'rtings.com', 'cnet.com', 'theverge.com', 'techradar.com',
  'wirecutter.com', 'nytimes.com', 'google.com', 'pricespy.co.uk', 'camelcamelcamel.com', 'slickdeals.net',
];

interface SearchResult {
  url: string;
  title: string;
}

async function search(query: string, excludeDomain: string | null): Promise<SearchResult[]> {
  const key = Deno.env.get('TAVILY_API_KEY') ?? '';
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = `Bearer ${key}`;
  else headers['X-Tavily-Access-Mode'] = 'keyless';

  const res = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(8_000),
    body: JSON.stringify({
      query: `${query} buy`,
      search_depth: 'fast',
      max_results: 10,
      exclude_domains: excludeDomain ? [...NOT_SHOPS, excludeDomain] : NOT_SHOPS,
      include_answer: false,
      include_raw_content: false,
    }),
  });
  if (!res.ok) throw new Error(`search failed (${res.status})`);
  const data = await res.json();
  return (Array.isArray(data?.results) ? data.results : [])
    .filter((r: { url?: unknown }) => typeof r?.url === 'string' && /^https?:\/\//.test(r.url as string))
    .map((r: { url: string; title?: unknown }) => ({ url: r.url, title: typeof r.title === 'string' ? r.title : '' }));
}

/** The listing as its own page describes it; falls back to the search title with no price. */
async function readListing(result: SearchResult, domain: string): Promise<Offer> {
  const fallback: Offer = { domain, url: result.url, title: result.title, price: null, currency: null };
  try {
    const res = await fetchPublicUrl(result.url, {
      headers: { ...BROWSER_HEADERS, Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8' },
      signal: AbortSignal.timeout(PER_PAGE_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel();
      return fallback;
    }
    const html = await readStart(res, PAGE_BYTES);
    const found = readPriceFromHtml(html);
    return {
      ...fallback,
      title: readPageTitle(html) ?? result.title,
      price: found?.price ?? null,
      currency: found?.currency ?? null,
    };
  } catch {
    return fallback;
  }
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const user = await getUser(req);
  if (!user) return json({ error: 'unauthorized' }, 401);

  const body = await req.json().catch(() => null);
  const itemId = typeof body?.itemId === 'string' ? body.itemId : '';
  if (!UUID.test(itemId)) return json({ error: 'itemId is required' }, 400);
  const refresh = body?.refresh === true;

  // Read the item as the caller, so the list's own rules decide who may ask.
  const asUser = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: { persistSession: false },
  });
  const { data: item } = await asUser.from('items').select('id, name, url').eq('id', itemId).maybeSingle();
  if (!item?.name) return json({ error: 'not found' }, 404);

  const db = adminClient();
  const { data: saved } = await db
    .from('item_offers')
    .select('url, offers, searched_at')
    .eq('item_id', itemId)
    .maybeSingle();
  const savedFor = saved && saved.url === (item.url ?? null) ? saved : null;
  const age = savedFor ? Date.now() - new Date(savedFor.searched_at).getTime() : Infinity;
  const cached = () => json({ offers: savedFor?.offers ?? [], searchedAt: savedFor?.searched_at ?? null });
  if (age < (refresh ? MIN_REFRESH_MS : DAY_MS)) return cached();

  const { data: allowed, error: limitError } = await db.rpc('use_offer_lookup', {
    p_user: user.id,
    p_limit: LOOKUPS_PER_DAY,
  });
  if (limitError) {
    console.error('item-offers: lookup count failed', limitError.message);
    return json({ error: 'Could not search' }, 500);
  }
  if (!allowed) return json({ offers: savedFor?.offers ?? [], searchedAt: savedFor?.searched_at ?? null, limited: true });

  const ownDomain = item.url ? shopDomain(item.url) : null;
  const query = cleanProductQuery(item.name);
  let results: SearchResult[];
  try {
    results = await search(query, ownDomain);
  } catch (e) {
    console.error('item-offers:', (e as Error).message);
    return savedFor ? cached() : json({ error: 'Could not search' }, 502);
  }

  // One page per shop, the first few shops only.
  const perShop = new Map<string, SearchResult>();
  for (const r of results) {
    const domain = shopDomain(r.url);
    if (domain && domain !== ownDomain && !perShop.has(domain)) perShop.set(domain, r);
    if (perShop.size >= PAGES_TO_READ) break;
  }
  const listings = await Promise.all([...perShop].map(([domain, r]) => readListing(r, domain)));
  const offers = rankOffers(listings, item.name, ownDomain);
  const searchedAt = new Date().toISOString();

  const { error: saveError } = await db.from('item_offers').upsert({
    item_id: itemId,
    url: item.url ?? null,
    search_query: query.slice(0, 200),
    offers,
    searched_at: searchedAt,
  });
  if (saveError) console.error('item-offers: could not save', saveError.message);

  return json({ offers, searchedAt });
});
