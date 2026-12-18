/**
 * Pure helpers for _shared/webSearch.ts: one request builder and one answer
 * reader per search service, so every service gives the same results shape.
 * No Deno APIs, so Jest can test them.
 *
 * Formats were taken from each service's own client library (linkup-sdk,
 * exa-js, @brightdata/sdk, serpapi, LangChain's Serper tool) and the Jina
 * Reader docs. Readers accept the usual alternative field names, so a small
 * change on a service's side doesn't drop its results.
 */

/** The services, in the order they're tried. */
export const SEARCH_PROVIDERS = [
  'linkup',
  'exa',
  'tavily',
  'brightdata',
  'serper',
  'serpapi',
  'scraperapi',
  'jina',
] as const;
export type SearchProvider = (typeof SEARCH_PROVIDERS)[number];

/** Vault secret (and, upper-cased, Edge Function secret) holding each key. */
export const PROVIDER_KEY: Record<SearchProvider, string> = {
  linkup: 'linkup_api_key',
  exa: 'exa_api_key',
  tavily: 'tavily_api_key',
  brightdata: 'brightdata_api_key',
  serper: 'serper_api_key',
  serpapi: 'serpapi_api_key',
  scraperapi: 'scraperapi_api_key',
  jina: 'jina_api_key',
};

export type SearchOptions = {
  query: string;
  maxResults: number;
  /** Sites to leave out (subdomains too). */
  excludeDomains?: string[];
  /** Only these sites (subdomains too), e.g. the stores the person chose. */
  includeDomains?: string[];
  /** Ask for product images where the service can return them. */
  wantImages?: boolean;
  /** The quickest, cheapest mode each service has. */
  fast?: boolean;
};

export type WebResult = { title: string; url: string; content: string };
export type SearchAnswer = { results: WebResult[]; images: string[] };

export type ProviderRequest = { url: string; init: RequestInit };

/** Bright Data needs a SERP zone name too; the rest only a key. */
export type ProviderConfig = { key: string; zone?: string };

const json = (headers: Record<string, string>, body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(body),
});

/** Google-based services take no exclude list, so ask them for a few spare results. */
function withSpare(options: SearchOptions): number {
  return Math.min(options.maxResults + (options.excludeDomains?.length ? 5 : 0), 20);
}

/** At most this many sites go into a `site:` query, to keep it a sane length. */
export const MAX_SITE_FILTERS = 10;

/** Plain lower-case hostnames without "www.". */
const cleanDomains = (domains: string[] | undefined): string[] =>
  (domains ?? []).map((d) => d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '')).filter(Boolean);

/**
 * The query for services with no site list of their own (the Google-based
 * ones and Jina): "red bike (site:amazon.com OR site:target.com)".
 */
export function withSiteFilter(query: string, includeDomains?: string[]): string {
  const sites = cleanDomains(includeDomains).slice(0, MAX_SITE_FILTERS);
  if (sites.length === 0) return query;
  return `${query} (${sites.map((d) => `site:${d}`).join(' OR ')})`;
}

export function buildRequest(provider: SearchProvider, config: ProviderConfig, options: SearchOptions): ProviderRequest {
  const include = cleanDomains(options.includeDomains);
  const only = include.length ? include : undefined;
  // Linkup, Exa and Tavily take a site list; the rest get `site:` in the query.
  const q = options.query;
  const gq = withSiteFilter(q, only);
  const exclude = options.excludeDomains?.length ? options.excludeDomains : undefined;
  switch (provider) {
    case 'linkup':
      return {
        url: 'https://api.linkup.so/v1/search',
        init: json({ Authorization: `Bearer ${config.key}` }, {
          q,
          depth: options.fast ? 'fast' : 'standard',
          outputType: 'searchResults',
          maxResults: options.maxResults,
          ...(options.wantImages ? { includeImages: true } : {}),
          ...(exclude ? { excludeDomains: exclude } : {}),
          ...(only ? { includeDomains: only } : {}),
        }),
      };
    case 'exa':
      return {
        url: 'https://api.exa.ai/search',
        init: json({ 'x-api-key': config.key }, {
          query: q,
          numResults: options.maxResults,
          type: options.fast ? 'fast' : 'auto',
          ...(exclude ? { excludeDomains: exclude } : {}),
          ...(only ? { includeDomains: only } : {}),
          contents: { text: { maxCharacters: 1000 } },
        }),
      };
    case 'tavily':
      return {
        url: 'https://api.tavily.com/search',
        init: json(
          config.key ? { Authorization: `Bearer ${config.key}` } : { 'X-Tavily-Access-Mode': 'keyless' },
          {
            query: q,
            search_depth: options.fast ? 'fast' : 'basic',
            max_results: options.maxResults,
            include_images: Boolean(options.wantImages),
            include_answer: false,
            include_raw_content: false,
            ...(exclude ? { exclude_domains: exclude } : {}),
            ...(only ? { include_domains: only } : {}),
          }
        ),
      };
    case 'brightdata':
      return {
        url: 'https://api.brightdata.com/request',
        init: json({ Authorization: `Bearer ${config.key}` }, {
          zone: config.zone || 'serp_api1',
          url: `https://www.google.com/search?q=${encodeURIComponent(gq)}&num=${withSpare(options)}&hl=en&brd_json=1`,
          format: 'raw',
          method: 'GET',
        }),
      };
    case 'serper':
      return {
        url: 'https://google.serper.dev/search',
        init: json({ 'X-API-KEY': config.key }, { q: gq, num: withSpare(options) }),
      };
    case 'serpapi': {
      const params = new URLSearchParams({ engine: 'google', q: gq, num: String(withSpare(options)), api_key: config.key });
      return { url: `https://serpapi.com/search.json?${params}`, init: { method: 'GET' } };
    }
    case 'scraperapi': {
      const params = new URLSearchParams({ api_key: config.key, query: gq, num: String(withSpare(options)) });
      return { url: `https://api.scraperapi.com/structured/google/search?${params}`, init: { method: 'GET' } };
    }
    case 'jina':
      return {
        url: `https://s.jina.ai/?q=${encodeURIComponent(gq)}`,
        init: {
          method: 'GET',
          headers: { Authorization: `Bearer ${config.key}`, Accept: 'application/json', 'X-Respond-With': 'no-content' },
        },
      };
  }
}

type Row = Record<string, unknown>;
const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const rows = (value: unknown): Row[] =>
  Array.isArray(value) ? value.filter((v): v is Row => Boolean(v) && typeof v === 'object') : [];

function toResult(row: Row): WebResult | null {
  const url = str(row.url) || str(row.link);
  if (!/^https?:\/\//i.test(url)) return null;
  return {
    url,
    title: str(row.title) || str(row.name),
    content: str(row.content) || str(row.text) || str(row.snippet) || str(row.description),
  };
}

const imageUrl = (value: unknown): string => {
  const url = typeof value === 'string' ? value : str((value as Row | null)?.url);
  return /^https?:\/\//i.test(url) ? url : '';
};

/** The service's answer as plain results and image URLs. */
export function readAnswer(provider: SearchProvider, data: unknown): SearchAnswer {
  const body = (data ?? {}) as Row;
  let found: Row[] = [];
  const images: string[] = [];
  switch (provider) {
    case 'linkup':
      for (const row of rows(body.results)) {
        if (row.type === 'image') images.push(imageUrl(row.url));
        else found.push(row);
      }
      break;
    case 'exa':
      found = rows(body.results);
      for (const row of found) images.push(imageUrl(row.image));
      break;
    case 'tavily':
      found = rows(body.results);
      for (const image of Array.isArray(body.images) ? body.images : []) images.push(imageUrl(image));
      break;
    case 'brightdata':
    case 'serper':
      found = rows(body.organic);
      for (const row of found) images.push(imageUrl(row.imageUrl ?? row.image));
      break;
    case 'serpapi':
    case 'scraperapi':
      found = rows(body.organic_results);
      for (const row of found) images.push(imageUrl(row.thumbnail));
      break;
    case 'jina':
      found = rows(body.data);
      break;
  }
  return {
    results: found.map(toResult).filter((r): r is WebResult => r !== null),
    images: [...new Set(images.filter(Boolean))],
  };
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/**
 * Drops excluded sites and repeats, keeps only `includeDomains` when given
 * (services don't always honour a site list), and keeps at most `max`.
 */
export function tidyResults(
  results: WebResult[],
  excludeDomains: string[] = [],
  max = results.length,
  includeDomains: string[] = []
): WebResult[] {
  const excluded = cleanDomains(excludeDomains);
  const included = cleanDomains(includeDomains);
  const onSite = (host: string, d: string) => host === d || host.endsWith(`.${d}`);
  const seen = new Set<string>();
  const kept: WebResult[] = [];
  for (const result of results) {
    const host = hostOf(result.url);
    if (!host || excluded.some((d) => onSite(host, d))) continue;
    if (included.length && !included.some((d) => onSite(host, d))) continue;
    if (seen.has(result.url)) continue;
    seen.add(result.url);
    kept.push(result);
    if (kept.length >= max) break;
  }
  return kept;
}

/**
 * Whether a failed answer means the service is out of credit or refusing the
 * key (so it's skipped for a while), rather than a one-off error.
 */
export function isOutOfService(status: number): boolean {
  return status === 401 || status === 402 || status === 403 || status === 429;
}
