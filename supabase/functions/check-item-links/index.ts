/**
 * Dead-link detection (#142/#165): checks a batch of item links and records
 * whether each still works. Run by pg_cron (supabase/later/schedule_item_checks.sql),
 * never by the app; it refuses any request without the CRON_SECRET.
 *
 * Which links are due, and when one counts as broken (two broken checks in a
 * row), is decided in the database: see migration 022.
 *
 * Body (optional): { "limit": 1-200 } links to check this run (default 60).
 * Answers { checked, broken } on success.
 */
import { adminClient } from '../_shared/supabase.ts';
import { json } from '../_shared/cors.ts';
import { BROWSER_HEADERS } from '../_shared/product.ts';
import { fetchPublicUrl } from '../_shared/net.ts';
import { readStart } from '../_shared/readStart.ts';
import {
  classifyLinkError,
  classifyLinkResponse,
  LINK_CHECK_BODY_BYTES,
  type LinkCheckOutcome,
} from '../_shared/linkHealth.ts';
import { hasCronSecret, readBatchSize, runWithin, secretFromEnvOrVault } from '../_shared/scheduledJob.ts';

/** Stop starting checks after this long, well inside the Edge Function time limit. */
const RUN_BUDGET_MS = 100_000;
const PER_LINK_TIMEOUT_MS = 10_000;
/** Links checked at once; low so no one shop sees a burst. */
const CONCURRENCY = 4;

async function checkLink(url: string): Promise<LinkCheckOutcome & { status: number | null }> {
  try {
    const res = await fetchPublicUrl(url, {
      method: 'GET',
      headers: { ...BROWSER_HEADERS, Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8' },
      signal: AbortSignal.timeout(PER_LINK_TIMEOUT_MS),
    });
    const bodyStart = res.ok ? await readStart(res, LINK_CHECK_BODY_BYTES) : '';
    if (!res.ok) await res.body?.cancel();
    return {
      ...classifyLinkResponse({ originalUrl: url, finalUrl: res.url || url, status: res.status, bodyStart }),
      status: res.status,
    };
  } catch (err) {
    return { ...classifyLinkError(err), status: null };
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

  const { data: due, error } = await db.rpc('next_item_links_to_check', { p_limit: limit });
  if (error) {
    console.error('check-item-links: could not list links', error.message);
    return json({ error: 'Could not list links' }, 500);
  }

  let checked = 0;
  let broken = 0;
  await runWithin(due ?? [], CONCURRENCY, deadline, async (row: { item_id: string; url: string }) => {
    const outcome = await checkLink(row.url);
    const { data: status, error: saveError } = await db.rpc('record_item_link_check', {
      p_item_id: row.item_id,
      p_url: row.url,
      p_result: outcome.result,
      p_http_status: outcome.status,
      p_reason: outcome.reason,
    });
    if (saveError) {
      console.error('check-item-links: could not save', row.item_id, saveError.message);
      return;
    }
    checked++;
    if (status === 'broken') broken++;
  });

  return json({ checked, broken });
});
