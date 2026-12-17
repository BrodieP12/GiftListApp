/**
 * Shop icons, so the app can show where a link goes before anyone taps it.
 *
 * Icons are fetched here, not by the phone, so the shops a person's lists
 * link to aren't sent to a third-party favicon service, and each icon is
 * fetched once for everyone. They're kept in the public retailer-icons
 * bucket and listed in retailer_icons; a shop with no usable icon is
 * remembered too, so it isn't tried on every request.
 *
 * Body: { "domains": string[] } (at most 30). Answers
 * { icons: { [domain]: url | null } }: null means the shop has no icon (show
 * the plain link icon); a domain left out is still being fetched, so ask
 * again later.
 */
import { adminClient, getUser } from '../_shared/supabase.ts';
import { json, preflight } from '../_shared/cors.ts';
import { BROWSER_HEADERS } from '../_shared/product.ts';
import { fetchPublicUrl } from '../_shared/net.ts';
import { readStart, readStartBytes } from '../_shared/readStart.ts';
import { iconCandidates, MAX_ICON_BYTES, normalizeShopDomain, sniffIconType } from '../_shared/retailerIcon.ts';
import { runWithin } from '../_shared/scheduledJob.ts';

const BUCKET = 'retailer-icons';
const MAX_DOMAINS = 30;
/** New icons fetched per request; the rest come on the next one. */
const FETCH_PER_REQUEST = 8;
const KEEP_ICON_MS = 30 * 24 * 60 * 60 * 1000;
const RETRY_MISSING_MS = 7 * 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 6_000;
const RUN_BUDGET_MS = 20_000;

async function fetchIcon(domain: string): Promise<{ bytes: Uint8Array; contentType: string; ext: string } | null> {
  const home = `https://${domain}/`;
  let candidates = iconCandidates('', home);
  try {
    const res = await fetchPublicUrl(home, {
      headers: { ...BROWSER_HEADERS, Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.ok) candidates = iconCandidates(await readStart(res, 300_000), res.url || home);
    else await res.body?.cancel();
  } catch {
    // Use the usual paths.
  }

  for (const url of candidates.slice(0, 4)) {
    try {
      const res = await fetchPublicUrl(url, {
        headers: { ...BROWSER_HEADERS, Accept: 'image/*' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok || Number(res.headers.get('content-length') ?? 0) > MAX_ICON_BYTES) {
        await res.body?.cancel();
        continue;
      }
      const bytes = await readStartBytes(res, MAX_ICON_BYTES + 1);
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_ICON_BYTES) continue;
      const type = sniffIconType(bytes);
      if (type) return { bytes, ...type };
    } catch {
      // Try the next one.
    }
  }
  return null;
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!(await getUser(req))) return json({ error: 'unauthorized' }, 401);

  const body = await req.json().catch(() => null);
  const asked = Array.isArray(body?.domains) ? body.domains.slice(0, MAX_DOMAINS) : [];
  const domains = [...new Set(asked.map(normalizeShopDomain).filter((d: string | null): d is string => d !== null))] as string[];
  if (domains.length === 0) return json({ icons: {} });

  const db = adminClient();
  const publicUrl = (path: string, at: string) =>
    `${db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl}?v=${new Date(at).getTime()}`;

  const { data: rows, error } = await db
    .from('retailer_icons')
    .select('domain, object_path, fetched_at')
    .in('domain', domains);
  if (error) {
    console.error('retailer-icons: could not read', error.message);
    return json({ error: 'Could not load icons' }, 500);
  }

  const icons: Record<string, string | null> = {};
  const stale: string[] = [];
  const known = new Map((rows ?? []).map((r) => [r.domain as string, r]));
  for (const domain of domains) {
    const row = known.get(domain);
    if (row) icons[domain] = row.object_path ? publicUrl(row.object_path, row.fetched_at) : null;
    const age = row ? Date.now() - new Date(row.fetched_at).getTime() : Infinity;
    if (age > (row?.object_path ? KEEP_ICON_MS : RETRY_MISSING_MS)) stale.push(domain);
  }

  await runWithin(stale.slice(0, FETCH_PER_REQUEST), 4, Date.now() + RUN_BUDGET_MS, async (domain: string) => {
    const icon = await fetchIcon(domain);
    const fetchedAt = new Date().toISOString();
    let objectPath: string | null = null;
    if (icon) {
      const path = `${domain}.${icon.ext}`;
      const { error: uploadError } = await db.storage
        .from(BUCKET)
        .upload(path, icon.bytes, { contentType: icon.contentType, upsert: true, cacheControl: '604800' });
      if (uploadError) {
        console.error('retailer-icons: upload failed', domain, uploadError.message);
        return;
      }
      objectPath = path;
    }
    const { error: saveError } = await db
      .from('retailer_icons')
      .upsert({ domain, object_path: objectPath, fetched_at: fetchedAt });
    if (saveError) {
      console.error('retailer-icons: could not save', domain, saveError.message);
      return;
    }
    icons[domain] = objectPath ? publicUrl(objectPath, fetchedAt) : null;
  });

  return json({ icons });
});
