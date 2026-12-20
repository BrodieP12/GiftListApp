/**
 * Web push: delivers notifications to the web version (including iPhone
 * home-screen apps). The database decides who gets what, exactly as for
 * phones, and queues one message per browser (migration 034); this function
 * encrypts and signs each one (Postgres can't) and posts it to the browser's
 * push service.
 *
 * Two ways in (verify_jwt is off in config.toml; each checks its own caller):
 *
 * - POST with `x-cron-secret` (the database, through poke_web_push): sends
 *   everything queued, forgets subscriptions the push service says are gone.
 *   Answers { sent, gone, failed }.
 * - POST { "action": "public-key" } from the signed-in app: answers
 *   { publicKey }, the key a browser subscribes with. Makes the site's key
 *   pair the first time and keeps it in Vault.
 */
import { adminClient, getUser } from '../_shared/supabase.ts';
import { json, preflight } from '../_shared/cors.ts';
import { hasCronSecret, runWithin, secretFromEnvOrVault } from '../_shared/scheduledJob.ts';
import {
  buildWebPushRequest,
  fitMessage,
  generateVapidKeys,
  isPushServiceEndpoint,
  isValidVapidKeys,
  webPushOutcome,
  type VapidKeys,
  type WebPushUrgency,
} from '../_shared/webPush.ts';

type Db = ReturnType<typeof adminClient>;

/** Who the push services can contact about these messages. Apple requires mailto: or https:. */
const SUBJECT = Deno.env.get('WEB_PUSH_SUBJECT') || 'https://app.gifttrack.app';
/**
 * No new batch starts after this. A batch taken from the queue is always
 * finished (its messages are no longer queued), and at worst takes
 * BATCH / CONCURRENCY * SEND_TIMEOUT_MS (80 s), inside the 150 s limit.
 */
const RUN_BUDGET_MS = 50_000;
const SEND_TIMEOUT_MS = 10_000;
const CONCURRENCY = 8;
const BATCH = 64;
/** Matches the queue's one-day limit (migration 034). */
const MAX_TTL_SECONDS = 24 * 60 * 60;

let cachedKeys: VapidKeys | null = null;

function cronSecret(db: Db): Promise<string | undefined> {
  return secretFromEnvOrVault('cron_secret', Deno.env.get('CRON_SECRET'), async () => {
    const { data, error } = await db.rpc('cron_secret');
    if (error) throw error;
    return data;
  });
}

/** The site's key pair, made and saved the first time it's needed. */
async function vapidKeys(db: Db): Promise<VapidKeys> {
  if (cachedKeys) return cachedKeys;
  const { data: stored, error } = await db.rpc('web_push_vapid_keys');
  if (error) throw error;
  if (stored) {
    if (!(await isValidVapidKeys(stored))) throw new Error('The web push keys in Vault are not valid');
    cachedKeys = stored as VapidKeys;
    return cachedKeys;
  }
  const made = await generateVapidKeys();
  // If another instance saved a pair first, this returns that one instead.
  const { data: saved, error: saveError } = await db.rpc('web_push_save_vapid_keys', {
    p_public: made.publicKey,
    p_private: made.privateKey,
  });
  if (saveError) throw saveError;
  if (!(await isValidVapidKeys(saved))) throw new Error('Could not save the web push keys');
  cachedKeys = saved as VapidKeys;
  return cachedKeys;
}

interface QueuedPush {
  id: number;
  endpoint: string;
  p256dh: string;
  auth: string;
  message: { title?: string; body?: string; data?: Record<string, unknown> };
  urgency: WebPushUrgency;
  created_at: string;
}

async function sendQueued(db: Db): Promise<{ sent: number; gone: number; failed: number }> {
  const keys = await vapidKeys(db);
  const deadline = Date.now() + RUN_BUDGET_MS;
  const totals = { sent: 0, gone: 0, failed: 0 };

  while (Date.now() < deadline) {
    const { data, error } = await db.rpc('web_push_take', { p_limit: BATCH });
    if (error) throw error;
    const batch = (data ?? []) as QueuedPush[];
    if (batch.length === 0) break;

    const gone: string[] = [];
    await runWithin(batch, CONCURRENCY, Number.POSITIVE_INFINITY, async (push) => {
      // The database only lets these hosts in; checked again before posting.
      if (!isPushServiceEndpoint(push.endpoint)) {
        totals.failed++;
        return;
      }
      const ageSeconds = Math.max(0, (Date.now() - Date.parse(push.created_at)) / 1000);
      const message = fitMessage({
        title: String(push.message.title ?? 'GiftList'),
        body: String(push.message.body ?? ''),
        data: push.message.data ?? {},
      });
      try {
        const request = await buildWebPushRequest(push, message, keys, {
          subject: SUBJECT,
          ttlSeconds: MAX_TTL_SECONDS - ageSeconds,
          urgency: push.urgency,
        });
        const res = await fetch(request.url, {
          ...request.init,
          redirect: 'manual',
          signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        });
        const outcome = webPushOutcome(res.status);
        totals[outcome]++;
        if (outcome === 'gone') gone.push(push.endpoint);
        if (outcome === 'failed') {
          const reason = (await res.text().catch(() => '')).slice(0, 200);
          console.warn(`web-push: ${new URL(push.endpoint).host} answered ${res.status} ${reason}`);
        } else {
          await res.body?.cancel();
        }
      } catch (err) {
        totals.failed++;
        console.warn(`web-push: sending failed: ${err instanceof Error ? err.message : err}`);
      }
    });

    if (gone.length > 0) {
      const { error: forgetError } = await db.rpc('web_push_forget', { p_endpoints: gone });
      if (forgetError) console.warn(`web-push: could not forget gone subscriptions: ${forgetError.message}`);
    }
    if (batch.length < BATCH) break;
  }
  return totals;
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const db = adminClient();

  try {
    if (req.headers.has('x-cron-secret')) {
      if (!hasCronSecret(req.headers, await cronSecret(db))) return json({ error: 'Forbidden' }, 403);
      return json(await sendQueued(db));
    }

    const body = await req.json().catch(() => null);
    if (body?.action === 'public-key') {
      if (!(await getUser(req))) return json({ error: 'unauthorized' }, 401);
      return json({ publicKey: (await vapidKeys(db)).publicKey });
    }
    return json({ error: 'Unknown request' }, 400);
  } catch (err) {
    console.error(`web-push: ${err instanceof Error ? err.message : err}`);
    return json({ error: 'Web push failed' }, 500);
  }
});
