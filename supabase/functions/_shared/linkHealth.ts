/**
 * Decides whether an item's link still works (dead-link detection, #142/#165).
 * Pure, so it is tested in Jest; check-item-links does the fetching.
 *
 * Shops often turn automated requests away (403, 429, a bot wall), so only
 * answers that clearly mean "this page is gone" count as broken. Anything
 * that might be a block or a hiccup is "unknown", never "broken": a false
 * "this link is broken" warning is worse than a missed one.
 */

/** What one check found. The database only calls a link broken after two in a row. */
export type LinkCheckResult = 'ok' | 'broken' | 'unknown';

/** Why a check came out as it did; stored for debugging, never shown as-is. */
export type LinkCheckReason =
  | 'ok'
  | 'not_found'
  | 'gone'
  | 'homepage_redirect'
  | 'soft_404'
  | 'no_such_host'
  | 'blocked'
  | 'server_error'
  | 'timeout'
  | 'error';

export interface LinkCheckOutcome {
  result: LinkCheckResult;
  reason: LinkCheckReason;
}

/** What the fetch saw, after following redirects. */
export interface LinkResponse {
  /** The item's stored link. */
  originalUrl: string;
  /** Where the redirects ended. */
  finalUrl: string;
  status: number;
  /** The start of the page (a few KB is enough for its <title>). */
  bodyStart?: string;
}

/** How much of a page the checker reads: enough for <head>. */
export const LINK_CHECK_BODY_BYTES = 64 * 1024;

/** Titles shops give "page not found" pages that still answer 200. */
const SOFT_404_TITLE =
  /\b(404|page not found|not found|page (?:can(?:no|')t|could not) be found|no longer available|product (?:is )?(?:no longer|not) available|this page (?:doesn't|does not) exist)\b/i;

/** Lower-cased host without "www." and the path without a trailing slash. */
function parts(raw: string): { host: string; path: string } | null {
  try {
    const url = new URL(raw);
    return {
      host: url.hostname.toLowerCase().replace(/^www\./, ''),
      path: url.pathname.replace(/\/+$/, '') || '/',
    };
  } catch {
    return null;
  }
}

/**
 * True when a link to a product page ended on the shop's home page (or a
 * country home page such as /en-us), which is how many shops answer for a
 * product they have removed.
 */
export function isHomepageRedirect(originalUrl: string, finalUrl: string): boolean {
  const from = parts(originalUrl);
  const to = parts(finalUrl);
  if (!from || !to) return false;
  if (from.path === '/' || to.path === from.path) return false;
  // Same shop, or the shop's other domain (amazon.com -> amazon.co.uk is not this).
  if (from.host !== to.host) return false;
  return to.path === '/' || /^\/[a-z]{2}(?:[-_][a-z]{2})?$/i.test(to.path);
}

/** The page's <title>, if the start of the page has one. */
export function pageTitle(html: string | undefined): string | null {
  if (!html) return null;
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!match) return null;
  const title = match[1].replace(/\s+/g, ' ').trim();
  return title || null;
}

/** Sorts one answer into ok / broken / unknown. */
export function classifyLinkResponse(response: LinkResponse): LinkCheckOutcome {
  const { status } = response;
  if (status === 404) return { result: 'broken', reason: 'not_found' };
  if (status === 410) return { result: 'broken', reason: 'gone' };
  if (status === 401 || status === 403 || status === 429 || status === 999) {
    return { result: 'unknown', reason: 'blocked' };
  }
  if (status >= 500) return { result: 'unknown', reason: 'server_error' };
  if (status < 200 || status >= 300) return { result: 'unknown', reason: 'error' };

  if (isHomepageRedirect(response.originalUrl, response.finalUrl)) {
    return { result: 'broken', reason: 'homepage_redirect' };
  }
  const title = pageTitle(response.bodyStart);
  if (title && SOFT_404_TITLE.test(title)) return { result: 'broken', reason: 'soft_404' };
  return { result: 'ok', reason: 'ok' };
}

/**
 * Sorts a failed fetch. Only a host that no longer exists counts as broken:
 * the shop's whole site is gone. Timeouts and refused connections are often
 * bot protection, so they stay unknown.
 */
export function classifyLinkError(error: unknown): LinkCheckOutcome {
  const name = error instanceof Error ? error.name : '';
  // Deno can put the network detail (e.g. the DNS failure) in `cause`.
  const cause = error instanceof Error && error.cause instanceof Error ? ` ${error.cause.message}` : '';
  const message = (error instanceof Error ? error.message : String(error)) + cause;
  if (name === 'TimeoutError' || name === 'AbortError' || /timed? ?out/i.test(message)) {
    return { result: 'unknown', reason: 'timeout' };
  }
  if (/dns|name (?:or service )?not known|no address|failed to lookup|getaddrinfo|ENOTFOUND/i.test(message)) {
    return { result: 'broken', reason: 'no_such_host' };
  }
  return { result: 'unknown', reason: 'error' };
}
