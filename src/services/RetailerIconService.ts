import { supabase } from '../api/supabase';

/**
 * RetailerIconService
 * -------------------
 * Shop icons for item links (the `retailer-icons` Edge Function, behind the
 * `shop-icons` flag). The server fetches each shop's icon once and keeps it
 * in public storage, so phones never ask a third-party favicon service and
 * the shops on someone's lists aren't shared with one.
 *
 * Every row on a list asks for its own shop's icon; requests made together
 * go to the server as one call, and answers are kept for the app session.
 */

/** A shop's icon URL; null when the shop has none (show the plain link icon). */
type IconState = string | null;

const icons = new Map<string, IconState>();
const listeners = new Set<() => void>();
let queued = new Set<string>();
const inFlight = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;

function notify() {
  for (const listener of listeners) listener();
}

async function flush() {
  timer = null;
  const domains = [...queued].slice(0, 30);
  queued = new Set([...queued].slice(30));
  if (queued.size > 0) timer = setTimeout(flush, 0);
  if (domains.length === 0) return;
  domains.forEach((d) => inFlight.add(d));
  try {
    const { data, error } = await supabase.functions.invoke('retailer-icons', { body: { domains } });
    if (error) return;
    const answer = (data?.icons ?? {}) as Record<string, unknown>;
    for (const [domain, url] of Object.entries(answer)) {
      icons.set(domain, typeof url === 'string' && /^https:\/\//.test(url) ? url : null);
    }
    notify();
  } catch {
    // Show the plain link icon; a later screen will ask again.
  } finally {
    domains.forEach((d) => inFlight.delete(d));
  }
}

export const RetailerIconService = {
  /** The icon for a shop if known: a URL, null for "no icon", undefined while unknown. */
  peek(domain: string): IconState | undefined {
    return icons.get(domain);
  },

  /** Asks the server for a shop's icon unless it's known or already asked for. */
  request(domain: string | null): void {
    if (!domain || icons.has(domain) || inFlight.has(domain) || queued.has(domain)) return;
    queued.add(domain);
    if (!timer) timer = setTimeout(flush, 30);
  },

  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  /** Forgets everything (tests). */
  reset(): void {
    icons.clear();
    queued.clear();
    inFlight.clear();
    if (timer) clearTimeout(timer);
    timer = null;
  },
};
