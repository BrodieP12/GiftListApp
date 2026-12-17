/**
 * Helpers for functions run on a schedule by pg_cron (check-item-links,
 * check-prices) rather than called by the app. Pure, so tested in Jest.
 */

/**
 * True when the request carries the scheduler's secret in `x-cron-secret`.
 * These functions have verify_jwt off (config.toml), so this is their only
 * gate: with no CRON_SECRET set they refuse every request.
 */
export function hasCronSecret(headers: Headers, secret: string | undefined): boolean {
  return hasSecretHeader(headers, 'x-cron-secret', secret);
}

/**
 * True when header `name` holds `secret` (compared in constant time). Refuses
 * every request when the secret is missing or shorter than 16 characters.
 */
export function hasSecretHeader(headers: Headers, name: string, secret: string | undefined): boolean {
  const given = headers.get(name) ?? '';
  if (!secret || secret.length < 16 || given.length !== secret.length) return false;
  let diff = 0;
  for (let i = 0; i < secret.length; i++) diff |= secret.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

/** A batch size from the request body, kept within 1..max (default when absent or invalid). */
export function readBatchSize(body: unknown, fallback: number, max: number): number {
  const raw = body && typeof body === 'object' ? (body as Record<string, unknown>).limit : undefined;
  const num = typeof raw === 'number' && Number.isInteger(raw) ? raw : fallback;
  return Math.min(Math.max(num, 1), max);
}

/**
 * Runs `work` over `items`, `concurrency` at a time, and stops starting new
 * ones once `deadline` (ms since epoch) has passed, so a run finishes inside
 * the Edge Function's time limit. Items not started are picked up next run.
 *
 * @returns How many items were started.
 */
export async function runWithin<T>(
  items: T[],
  concurrency: number,
  deadline: number,
  work: (item: T) => Promise<void>,
  now: () => number = Date.now
): Promise<number> {
  let next = 0;
  const worker = async () => {
    while (next < items.length && now() < deadline) {
      const item = items[next++];
      try {
        await work(item);
      } catch {
        // One item's failure never stops the batch; `work` records its own errors.
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, worker));
  return next;
}
