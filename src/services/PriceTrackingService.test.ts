jest.mock('../api/supabase', () => ({ supabase: { from: jest.fn(), rpc: jest.fn() } }));

import { supabase } from '../api/supabase';
import {
  normalizeTargetPrice,
  PriceTrackingService,
  summarizePriceHistory,
  type PricePoint,
} from './PriceTrackingService';

/** A chainable query stub that resolves to `result` and records each call. */
function query(result: { data?: unknown; error?: unknown }) {
  const calls: [string, unknown[]][] = [];
  const chain: any = new Proxy(
    {},
    {
      get(_target, prop: string) {
        if (prop === 'then') return (resolve: (v: unknown) => void) => resolve(result);
        return (...args: unknown[]) => {
          calls.push([prop, args]);
          return chain;
        };
      },
    }
  );
  return { chain, calls };
}

const alertRow = {
  id: 'alert-1',
  item_id: 'item-1',
  target_price: '199.50',
  is_active: true,
  last_notified_price: null,
  last_notified_at: null,
};

beforeEach(() => jest.clearAllMocks());

describe('normalizeTargetPrice', () => {
  it('rounds to cents and rejects non-prices', () => {
    expect(normalizeTargetPrice(19.999)).toBe(20);
    expect(normalizeTargetPrice(0)).toBeNull();
    expect(normalizeTargetPrice(0.001)).toBeNull();
    expect(normalizeTargetPrice(-5)).toBeNull();
    expect(normalizeTargetPrice(Number.NaN)).toBeNull();
    expect(normalizeTargetPrice(1e9)).toBeNull();
  });
});

describe('summarizePriceHistory', () => {
  const point = (price: number, checkedAt: string, currency: string | null = 'USD'): PricePoint => ({ price, currency, checkedAt });

  it('gives current, range and change in any order', () => {
    const summary = summarizePriceHistory([
      point(180, '2026-12-03T00:00:00Z'),
      point(250, '2026-12-01T00:00:00Z'),
      point(199.5, '2026-12-02T00:00:00Z'),
    ]);
    expect(summary).toEqual({ current: point(180, '2026-12-03T00:00:00Z'), lowest: 180, highest: 250, change: -70 });
  });

  it('ignores points in another currency than the latest', () => {
    const summary = summarizePriceHistory([point(500, '2026-12-01T00:00:00Z', 'SEK'), point(45, '2026-12-02T00:00:00Z')]);
    expect(summary).toMatchObject({ lowest: 45, highest: 45, change: 0 });
  });

  it('is null with no points', () => {
    expect(summarizePriceHistory([])).toBeNull();
  });
});

describe('PriceTrackingService', () => {
  it('creates an alert when not yet watching', async () => {
    const lookup = query({ data: null, error: null });
    const insert = query({ data: alertRow, error: null });
    (supabase.from as jest.Mock).mockReturnValueOnce(lookup.chain).mockReturnValueOnce(insert.chain);

    const alert = await PriceTrackingService.watchPrice('item-1', 199.499);

    expect(insert.calls[0]).toEqual(['insert', [{ item_id: 'item-1', target_price: 199.5 }]]);
    expect(alert).toEqual({
      id: 'alert-1',
      itemId: 'item-1',
      targetPrice: 199.5,
      isActive: true,
      lastNotifiedPrice: null,
      lastNotifiedAt: null,
    });
  });

  it('updates the target when already watching', async () => {
    const lookup = query({ data: alertRow, error: null });
    const update = query({ data: { ...alertRow, target_price: 150 }, error: null });
    (supabase.from as jest.Mock).mockReturnValueOnce(lookup.chain).mockReturnValueOnce(update.chain);

    const alert = await PriceTrackingService.watchPrice('item-1', 150);

    expect(update.calls[0]).toEqual(['update', [{ target_price: 150, is_active: true }]]);
    expect(update.calls[1]).toEqual(['eq', ['id', 'alert-1']]);
    expect(alert.targetPrice).toBe(150);
  });

  it('refuses a target that is not a price without calling the server', async () => {
    await expect(PriceTrackingService.watchPrice('item-1', 0)).rejects.toThrow('above zero');
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('passes server errors on (e.g. the 50-alert cap)', async () => {
    const lookup = query({ data: null, error: null });
    const insert = query({ data: null, error: new Error('You can watch up to 50 prices at a time') });
    (supabase.from as jest.Mock).mockReturnValueOnce(lookup.chain).mockReturnValueOnce(insert.chain);
    await expect(PriceTrackingService.watchPrice('item-1', 10)).rejects.toThrow('50 prices');
  });

  it('stops watching by item', async () => {
    const del = query({ error: null });
    (supabase.from as jest.Mock).mockReturnValueOnce(del.chain);
    await PriceTrackingService.stopWatching('item-1');
    expect(del.calls).toEqual([['delete', []], ['eq', ['item_id', 'item-1']]]);
  });

  it('maps price history and hides errors', async () => {
    const ok = query({ data: [{ price: '20.00', currency: null, checked_at: '2026-12-01T00:00:00Z' }], error: null });
    const bad = query({ data: null, error: new Error('offline') });
    (supabase.from as jest.Mock).mockReturnValueOnce(ok.chain).mockReturnValueOnce(bad.chain);
    expect(await PriceTrackingService.getPriceHistory('item-1')).toEqual([
      { price: 20, currency: null, checkedAt: '2026-12-01T00:00:00Z' },
    ]);
    expect(await PriceTrackingService.getPriceHistory('item-1')).toEqual([]);
  });
});

describe('PriceTrackingService.getLatestPrices', () => {
  it('maps the newest price of each item', async () => {
    (supabase.rpc as jest.Mock).mockResolvedValue({
      data: [{ item_id: 'item-1', price: '79.50', currency: 'USD', checked_at: '2026-12-01T00:00:00Z' }],
      error: null,
    });
    const latest = await PriceTrackingService.getLatestPrices(['item-1', 'item-1', 'item-2']);
    expect(supabase.rpc).toHaveBeenCalledWith('latest_item_prices', { p_item_ids: ['item-1', 'item-2'] });
    expect(latest.get('item-1')).toEqual({ price: 79.5, currency: 'USD', checkedAt: '2026-12-01T00:00:00Z' });
  });

  it('is empty on an error or with no items', async () => {
    (supabase.rpc as jest.Mock).mockResolvedValue({ data: null, error: { message: 'x' } });
    expect((await PriceTrackingService.getLatestPrices(['item-1'])).size).toBe(0);
    (supabase.rpc as jest.Mock).mockClear();
    expect((await PriceTrackingService.getLatestPrices([])).size).toBe(0);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });
});
