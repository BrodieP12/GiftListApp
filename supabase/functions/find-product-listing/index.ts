import * as cheerio from 'npm:cheerio@1.0.0';
import { getUser } from '../_shared/supabase.ts';
import { LIMITED_MESSAGE, useSearch } from '../_shared/searchAllowance.ts';
import { webSearch } from '../_shared/webSearch.ts';
import { json, preflight } from '../_shared/cors.ts';
import { BROWSER_HEADERS, parsePriceFromText } from '../_shared/product.ts';
import { fetchPublicUrl, isPublicHttpUrl } from '../_shared/net.ts';
import { generateJson } from '../_shared/llm.ts';

/** Largest base64 image accepted (about 4 MB of image bytes), matching fetchImageAsBase64's limit. */
const MAX_IMAGE_BASE64_CHARS = Math.ceil((4 * 1024 * 1024 * 4) / 3);

const EXCLUDED_DOMAINS = [
  'youtube.com',
  'youtu.be',
  'reddit.com',
  'wikipedia.org',
  'pinterest.com',
  'tiktok.com',
  'instagram.com',
  'facebook.com',
  'x.com',
  'twitter.com',
];

const PREFERRED_RETAILERS = [
  'amazon.com',
  'target.com',
  'walmart.com',
  'bestbuy.com',
  'ebay.com',
  'funko.com',
  'gamestop.com',
  'entertainmentearth.com',
  'hottopic.com',
  'boxlunch.com',
  'barnesandnoble.com',
  'lego.com',
  'nike.com',
  'sephora.com',
  'ulta.com',
  'etsy.com',
  'kohls.com',
  'macys.com',
  'homedepot.com',
  'lowes.com',
];

/** The request body the app sends. */
interface FindListingRequest {
  productName: string;
  imageUrl?: string;
  imageBase64?: string;
  contentType?: string;
  preferredRetailers?: string[];
}

/** One store listing offered to the user. */
interface CandidateMatch {
  title: string;
  url: string;
  retailer: string;
  price: number | null;
  description: string | null;
  image: string | null;
  snippet: string;
}

/** The URL's host without "www.", or "" if it isn't a URL. */
function getHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

/** Convert an image URL into base64 for Gemini Vision inline_data. */
async function fetchImageAsBase64(
  imageUrl: string
): Promise<{ base64: string; mimeType: string } | null> {
  try {
    const res = await fetchPublicUrl(imageUrl, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const mimeType = res.headers.get('content-type')?.split(';')[0] || 'image/jpeg';
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > 4 * 1024 * 1024) return null;

    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return { base64: btoa(binary), mimeType };
  } catch {
    return null;
  }
}

/** Step 1: An AI vision model (Gemini, else Groq) turns the photo + name into a precise search query. */
async function buildSearchQuery(
  productName: string,
  image: { base64: string; mimeType: string } | null
): Promise<{ searchQuery: string; descriptionHint: string | null }> {
  const fallback = { searchQuery: productName.trim(), descriptionHint: null };
  if (!image) return fallback;

  const prompt = `Look at this product photo and the user's item name: "${productName}".
Identify the exact retail product (brand, product line, character/model, edition/box number, color/size if visible).
Return ONLY valid JSON with keys:
- "searchQuery": concise 4-10 word shopping search query to find this exact product at an online store
- "descriptionHint": short 1-sentence factual description of the item (color, edition, or key detail)`;

  const answer = await generateJson({
    prompt,
    image,
    temperature: 0.1,
    timeoutMs: 8000,
    spanName: 'product_listing_query_refinement',
  });
  const parsed = answer?.data;
  if (!parsed) return fallback;
  const searchQuery =
    typeof parsed.searchQuery === 'string' && parsed.searchQuery.trim().length > 2
      ? parsed.searchQuery.trim()
      : fallback.searchQuery;
  const descriptionHint =
    typeof parsed.descriptionHint === 'string' && parsed.descriptionHint.trim().length > 0
      ? parsed.descriptionHint.trim()
      : null;
  return { searchQuery, descriptionHint };
}

/**
 * Step 2: Search for product listings (Linkup, then the backup services; see
 * _shared/webSearch.ts).
 *
 * When the person chose stores, the search looks only at those stores first,
 * so their choice decides where results come from rather than just their
 * order. Only if none of their stores has it does it search the whole web.
 */
async function searchListings(
  searchQuery: string,
  preferredRetailers?: string[]
): Promise<Array<{ title: string; url: string; content: string }>> {
  const chosen = (preferredRetailers ?? [])
    .filter((d): d is string => typeof d === 'string')
    .map((d) => d.trim().replace(/^www\./, '').toLowerCase())
    .filter(Boolean);
  const query = `${searchQuery} buy price`;

  let results: Array<{ title: string; url: string; content: string }> = [];
  if (chosen.length > 0) {
    const fromChosen = await webSearch({
      query,
      maxResults: 6,
      includeDomains: chosen,
      excludeDomains: EXCLUDED_DOMAINS,
      fast: true,
      timeoutMs: 7000,
      // Leaves time for the open search below if the chosen stores have nothing.
      budgetMs: 9_000,
      label: 'find-product-listing (chosen stores)',
    });
    results = fromChosen.results;
  }
  if (results.length === 0) {
    const found = await webSearch({
      query,
      maxResults: 6,
      excludeDomains: EXCLUDED_DOMAINS,
      fast: true,
      timeoutMs: 7000,
      budgetMs: chosen.length > 0 ? 12_000 : 18_000,
      label: 'find-product-listing',
    });
    if (!found.provider) throw new Error('No search service answered');
    results = found.results;
  }

  const targetPreferred = chosen.length > 0 ? chosen : PREFERRED_RETAILERS;

  return results
    .filter((r: { url?: string }) => typeof r?.url === 'string' && r.url.startsWith('http'))
    .sort((a: { url: string }, b: { url: string }) => {
      const aHost = getHostname(a.url);
      const bHost = getHostname(b.url);
      const aPrefIndex = targetPreferred.findIndex((d) => aHost === d || aHost.endsWith(`.${d}`));
      const bPrefIndex = targetPreferred.findIndex((d) => bHost === d || bHost.endsWith(`.${d}`));

      const aMatch = aPrefIndex !== -1 ? 1 : 0;
      const bMatch = bPrefIndex !== -1 ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
      if (aPrefIndex !== -1 && bPrefIndex !== -1) return aPrefIndex - bPrefIndex;
      return 0;
    });
}

/** Helper to recursively locate a schema.org Product node inside JSON-LD blocks. */
function findProductNode(node: unknown): Record<string, unknown> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findProductNode(item);
      if (found) return found;
    }
    return null;
  }

  const record = node as Record<string, unknown>;
  const typeVal = record['@type'];
  const types = Array.isArray(typeVal) ? typeVal : [typeVal];
  if (types.some((t) => typeof t === 'string' && t.toLowerCase() === 'product')) {
    return record;
  }

  if (Array.isArray(record['@graph'])) {
    return findProductNode(record['@graph']);
  }
  return null;
}

/** Step 3: Extract exact metadata from a product URL using JSON-LD + OpenGraph (zero AI cost). */
async function extractMetadataFromUrl(url: string): Promise<{
  title: string | null;
  price: number | null;
  description: string | null;
  image: string | null;
}> {
  const empty = { title: null, price: null, description: null, image: null };
  try {
    const res = await fetchPublicUrl(url, {
      headers: BROWSER_HEADERS,
      signal: AbortSignal.timeout(3500),
    });

    if (!res.ok) return empty;
    const html = await res.text();
    const $ = cheerio.load(html);

    let title: string | null = null;
    let price: number | null = null;
    let description: string | null = null;
    let image: string | null = null;

    $('script[type="application/ld+json"]').each((_, el) => {
      if (price !== null && title && description) return;
      try {
        const parsed = JSON.parse($(el).text());
        const product = findProductNode(parsed);
        if (!product) return;

        if (!title && typeof product.name === 'string') title = product.name.trim();
        if (!description && typeof product.description === 'string') {
          description = product.description.trim().slice(0, 300);
        }

        if (!image) {
          if (typeof product.image === 'string') image = product.image;
          else if (Array.isArray(product.image) && typeof product.image[0] === 'string') {
            image = product.image[0];
          }
        }

        if (price === null && product.offers) {
          const offers = Array.isArray(product.offers) ? product.offers[0] : product.offers;
          const rawPrice =
            (offers as Record<string, unknown>)?.price ??
            (offers as Record<string, unknown>)?.lowPrice;
          if (rawPrice !== undefined && rawPrice !== null) {
            const num = Number.parseFloat(String(rawPrice).replace(/[^0-9.]/g, ''));
            if (Number.isFinite(num) && num > 0) price = num;
          }
        }
      } catch {
        // Ignore malformed JSON-LD blocks
      }
    });

    if (!title) {
      title =
        $('meta[property="og:title"]').attr('content')?.trim() ||
        $('title').text().trim() ||
        null;
    }
    if (!description) {
      description =
        $('meta[property="og:description"]').attr('content')?.trim() ||
        $('meta[name="description"]').attr('content')?.trim() ||
        null;
    }
    if (!image) {
      image = $('meta[property="og:image"]').attr('content')?.trim() || null;
    }
    if (price === null) {
      const metaPrice =
        $('meta[property="product:price:amount"]').attr('content') ||
        $('meta[property="og:price:amount"]').attr('content');
      if (metaPrice) {
        const num = Number.parseFloat(metaPrice.replace(/[^0-9.]/g, ''));
        if (Number.isFinite(num) && num > 0) price = num;
      }
    }

    return { title, price, description, image };
  } catch {
    return empty;
  }
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;

  // Signed-in app users only: this spends AI and web search credit.
  const user = await getUser(req);
  if (!user) {
    return json({ error: 'unauthorized' }, 401);
  }

  try {

    const body = (await req.json()) as FindListingRequest;
    const productName = body?.productName?.trim();
    if (!productName) {
      return json({ error: 'productName is required' }, 400);
    }

    // Each tap is a paid web search, so it counts against the daily allowance.
    const allowance = await useSearch(user.id);
    if (allowance === 'error') return json({ error: 'Could not search' }, 500);
    if (allowance === 'limited') return json({ error: LIMITED_MESSAGE, limited: true }, 429);

    // Load image for Gemini Vision (supports either raw base64 or uploaded Supabase URL)
    let imagePayload: { base64: string; mimeType: string } | null = null;
    if (body.imageBase64) {
      if (body.imageBase64.length > MAX_IMAGE_BASE64_CHARS) {
        return json({ error: 'Image is too large' }, 413);
      }
      imagePayload = {
        base64: body.imageBase64.replace(/^data:image\/\w+;base64,/, ''),
        mimeType: body.contentType || 'image/jpeg',
      };
    } else if (body.imageUrl && isPublicHttpUrl(body.imageUrl)) {
      imagePayload = await fetchImageAsBase64(body.imageUrl);
    }

    // 1. Refine the query from the photo (Gemini, else Groq)
    const { searchQuery, descriptionHint } = await buildSearchQuery(productName, imagePayload);

    // 2. Find matching retail URLs (counted against the person's daily searches above)
    const rawResults = await searchListings(searchQuery, body.preferredRetailers);
    if (rawResults.length === 0) {
      return json({
        searchQuery,
        bestMatch: null,
        candidates: [],
      });
    }

    // 3. Extract JSON-LD metadata on the top 3 candidates in parallel
    const topThree = rawResults.slice(0, 3);
    const candidates: CandidateMatch[] = await Promise.all(
      topThree.map(async (item) => {
        const meta = await extractMetadataFromUrl(item.url);
        const snippetPrice = parsePriceFromText(`${item.title} ${item.content}`);

        return {
          title: meta.title || item.title,
          url: item.url,
          retailer: getHostname(item.url),
          price: meta.price ?? snippetPrice,
          description: meta.description || descriptionHint || item.content.slice(0, 220),
          image: meta.image,
          snippet: item.content.slice(0, 220),
        };
      })
    );

    // Pick the first candidate with a verified price, otherwise the top-ranked listing
    const bestMatch = candidates.find((c) => c.price !== null) ?? candidates[0];

    return json({
      searchQuery,
      bestMatch,
      candidates,
    });
  } catch (err) {
    // Details stay in the function log; callers only learn that it failed.
    console.error('find-product-listing failed:', err);
    return json({ error: 'Could not search for this product right now' }, 500);
  }
});