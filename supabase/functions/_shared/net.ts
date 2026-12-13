/**
 * True only for http(s) URLs whose host is a public name or public IP.
 * Blocks localhost, private/link-local ranges and internal-only names so a
 * caller can't make our functions fetch internal addresses.
 *
 * shortcut: checks the hostname as written; a public name that resolves to a
 * private IP (DNS rebinding) is not caught. Acceptable while every caller is a
 * signed-in user and the functions run on Supabase's isolated edge network.
 */
export function isPublicHttpUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || (!host.includes('.') && !host.includes(':'))) return false;
  if (/\.(localhost|local|internal|lan|home|corp)$/.test(host)) return false;

  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return !(
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }
  if (host.includes(':')) {
    // IPv6 literal: allow only global unicast (2000::/3), and not IPv4-mapped.
    return /^[23][0-9a-f]{0,3}:/.test(host) && !host.includes('::ffff:');
  }
  return true;
}

/** How many redirects `fetchPublicUrl` follows before giving up. */
const MAX_REDIRECTS = 5;

/**
 * `fetch` for addresses that came from a user or a search result. Follows
 * redirects itself, checking every hop with `isPublicHttpUrl`, so a public
 * page can't redirect the function to an internal address.
 *
 * @param url - The first address to load; must pass `isPublicHttpUrl`.
 * @param init - Usual fetch options; `redirect` is always overridden.
 * @returns The final response.
 * @throws {Error} If any hop is not a public http(s) address, or there are
 *   more than `MAX_REDIRECTS` redirects.
 */
export async function fetchPublicUrl(url: string, init: RequestInit = {}): Promise<Response> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isPublicHttpUrl(current)) {
      throw new Error('Refusing to fetch a non-public address');
    }
    const res = await fetch(current, { ...init, redirect: 'manual' });
    const location = res.headers.get('location');
    if (res.status < 300 || res.status >= 400 || !location) return res;
    await res.body?.cancel();
    current = new URL(location, current).toString();
  }
  throw new Error('Too many redirects');
}
