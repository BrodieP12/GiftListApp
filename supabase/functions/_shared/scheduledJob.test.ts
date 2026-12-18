import { hasCronSecret, readBatchSize, runWithin, secretFromEnvOrVault } from './scheduledJob';

const secret = 'a-long-enough-cron-secret';
const headers = (value?: string) => new Headers(value === undefined ? {} : { 'x-cron-secret': value });

describe('hasCronSecret', () => {
  it('accepts only the exact secret', () => {
    expect(hasCronSecret(headers(secret), secret)).toBe(true);
    expect(hasCronSecret(headers(secret + 'x'), secret)).toBe(false);
    expect(hasCronSecret(headers('b' + secret.slice(1)), secret)).toBe(false);
    expect(hasCronSecret(headers(), secret)).toBe(false);
  });

  it('refuses everything when the secret is missing or too short', () => {
    expect(hasCronSecret(headers(''), undefined)).toBe(false);
    expect(hasCronSecret(headers('short'), 'short')).toBe(false);
  });
});

describe('readBatchSize', () => {
  it('keeps the size in range', () => {
    expect(readBatchSize({ limit: 10 }, 50, 100)).toBe(10);
    expect(readBatchSize({ limit: 500 }, 50, 100)).toBe(100);
    expect(readBatchSize({ limit: 0 }, 50, 100)).toBe(1);
    expect(readBatchSize({ limit: '10' }, 50, 100)).toBe(50);
    expect(readBatchSize(null, 50, 100)).toBe(50);
  });
});

describe('runWithin', () => {
  it('runs every item, a few at a time, and survives failures', async () => {
    let running = 0;
    let peak = 0;
    const done: number[] = [];
    const started = await runWithin([1, 2, 3, 4, 5], 2, Number.POSITIVE_INFINITY, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 1));
      running--;
      if (n === 3) throw new Error('boom');
      done.push(n);
    });
    expect(started).toBe(5);
    expect(peak).toBe(2);
    expect(done.sort()).toEqual([1, 2, 4, 5]);
  });

  it('stops starting work after the deadline', async () => {
    let clock = 0;
    const started = await runWithin([1, 2, 3, 4], 1, 2, async () => {
      clock++;
    }, () => clock);
    expect(started).toBe(2);
  });
});

describe('secretFromEnvOrVault', () => {
  it('prefers the Edge Function secret', async () => {
    const load = jest.fn();
    await expect(secretFromEnvOrVault('a', 'from-env', load)).resolves.toBe('from-env');
    expect(load).not.toHaveBeenCalled();
  });

  it('reads Vault once and keeps it', async () => {
    const load = jest.fn(async () => 'from-vault');
    await expect(secretFromEnvOrVault('b', undefined, load)).resolves.toBe('from-vault');
    await expect(secretFromEnvOrVault('b', undefined, load)).resolves.toBe('from-vault');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('gives nothing when Vault has nothing or fails, and tries again next time', async () => {
    await expect(secretFromEnvOrVault('c', undefined, async () => null)).resolves.toBeUndefined();
    await expect(secretFromEnvOrVault('c', undefined, async () => { throw new Error('down'); })).resolves.toBeUndefined();
    await expect(secretFromEnvOrVault('c', '', async () => 'later')).resolves.toBe('later');
  });
});
