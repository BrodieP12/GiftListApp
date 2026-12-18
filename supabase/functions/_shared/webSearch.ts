/**
 * Web search across several services, each a backup for the one before:
 * Linkup, Exa, Tavily, Bright Data, Serper, SerpApi, ScraperAPI, then Jina.
 *
 * A service is used only if it has a key: its Edge Function secret (e.g.
 * LINKUP_API_KEY) or the same name in lower case in Supabase Vault (e.g.
 * linkup_api_key; migration 033). Bright Data also takes a SERP zone name,
 * brightdata_serp_zone (default "serp_api1"). Tavily without a key falls back
 * to its free keyless mode, as before.
 *
 * The next service is tried when one fails, times out or finds nothing. A
 * service that answers 401/402/403/429 (out of credit, key refused, rate
 * limited) is skipped for an hour, so a used-up free tier costs no time.
 */
import { serviceSecret } from './serviceSecrets.ts';
import {
  buildRequest,
  isOutOfService,
  PROVIDER_KEY,
  readAnswer,
  SEARCH_PROVIDERS,
  SearchOptions,
  SearchProvider,
  tidyResults,
  WebResult,
} from './searchFormat.ts';

export type { WebResult } from './searchFormat.ts';
export type WebSearchAnswer = { results: WebResult[]; images: string[]; provider: SearchProvider | null };

const REST_MS = 60 * 60 * 1000;
const resting = new Map<SearchProvider, number>();

/**
 * Searches with the first service that answers. `timeoutMs` is per service;
 * `budgetMs` stops trying more services once that much time has passed.
 */
export async function webSearch(
  options: SearchOptions & { timeoutMs: number; budgetMs?: number; label: string }
): Promise<WebSearchAnswer> {
  const started = Date.now();
  const budget = options.budgetMs ?? options.timeoutMs * 3;
  let tavilyHadKey = false;

  for (const provider of SEARCH_PROVIDERS) {
    if (Date.now() - started > budget) break;
    if ((resting.get(provider) ?? 0) > Date.now()) continue;
    const key = await serviceSecret(PROVIDER_KEY[provider]);
    if (!key) continue;
    if (provider === 'tavily') tavilyHadKey = true;
    const zone = provider === 'brightdata' ? await serviceSecret('brightdata_serp_zone') : undefined;
    const answer = await tryProvider(provider, { key, zone }, options);
    if (answer) return answer;
  }

  // No keyed service answered: Tavily's free keyless mode, as before.
  if (!tavilyHadKey && Date.now() - started <= budget) {
    const answer = await tryProvider('tavily', { key: '' }, options);
    if (answer) return answer;
  }
  console.warn(`${options.label}: no search service answered`);
  return { results: [], images: [], provider: null };
}

async function tryProvider(
  provider: SearchProvider,
  config: { key: string; zone?: string },
  options: SearchOptions & { timeoutMs: number; label: string }
): Promise<WebSearchAnswer | null> {
  const request = buildRequest(provider, config, options);
  try {
    const res = await fetch(request.url, { ...request.init, signal: AbortSignal.timeout(options.timeoutMs) });
    if (!res.ok) {
      await res.body?.cancel();
      if (isOutOfService(res.status)) resting.set(provider, Date.now() + REST_MS);
      console.warn(`${options.label}: ${provider} answered ${res.status}, trying the next service`);
      return null;
    }
    const answer = readAnswer(provider, await res.json());
    const results = tidyResults(answer.results, options.excludeDomains, options.maxResults, options.includeDomains);
    if (results.length === 0) {
      console.warn(`${options.label}: ${provider} found nothing, trying the next service`);
      return null;
    }
    return { results, images: answer.images, provider };
  } catch (err) {
    console.warn(`${options.label}: ${provider} failed, trying the next service`, err instanceof Error ? err.message : err);
    return null;
  }
}
