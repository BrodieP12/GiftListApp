import { supabase } from '../api/supabase';

/**
 * PriceTrackingService
 * --------------------
 * Price alerts (#67) and price history (#227), backed by migration 022.
 * Show these only when the `price-tracking` flag is on.
 *
 * - An alert says "tell me when this item costs `targetPrice` or less". It is
 *   private: the list owner never sees who is watching what. One per person
 *   per item, at most 50 active per person.
 * - The check-prices Edge Function reads watched items' prices about daily
 *   and sends a "price_drop" push when a target is met (once per new low).
 * - History holds every price read for the item's current link (180 days).
 */

export interface PriceAlert {
  id: string;
  itemId: string;
  targetPrice: number;
  isActive: boolean;
  /** The price the last alert was sent at, if one has been sent since the target was set. */
  lastNotifiedPrice: number | null;
  lastNotifiedAt: string | null;
}

export interface PricePoint {
  price: number;
  currency: string | null;
  checkedAt: string;
}

export interface PriceSummary {
  current: PricePoint;
  lowest: number;
  highest: number;
  /** Current minus the first point in the period: negative means cheaper. */
  change: number;
}

const ALERT_COLUMNS = 'id, item_id, target_price, is_active, last_notified_price, last_notified_at';

function mapAlert(row: any): PriceAlert {
  return {
    id: row.id,
    itemId: row.item_id,
    targetPrice: Number(row.target_price),
    isActive: row.is_active,
    lastNotifiedPrice: row.last_notified_price === null ? null : Number(row.last_notified_price),
    lastNotifiedAt: row.last_notified_at ?? null,
  };
}

/** A target the database accepts (positive, under the numeric(10,2) limit), rounded to cents. */
export function normalizeTargetPrice(value: number): number | null {
  if (!Number.isFinite(value) || value <= 0 || value >= 100_000_000) return null;
  const cents = Math.round(value * 100) / 100;
  return cents > 0 ? cents : null;
}

/**
 * Current, lowest and highest price over the history, and how much it moved.
 * Points in another currency than the latest are left out, so a shop that
 * switched currency doesn't produce a nonsense range. Null with no points.
 */
export function summarizePriceHistory(points: PricePoint[]): PriceSummary | null {
  if (points.length === 0) return null;
  const sorted = [...points].sort((a, b) => a.checkedAt.localeCompare(b.checkedAt));
  const current = sorted[sorted.length - 1];
  const same = sorted.filter((p) => p.currency === current.currency);
  const prices = same.map((p) => p.price);
  return {
    current,
    lowest: Math.min(...prices),
    highest: Math.max(...prices),
    change: Math.round((current.price - same[0].price) * 100) / 100,
  };
}

export const PriceTrackingService = {
  /** The signed-in user's alert on an item, or null if they aren't watching it. */
  async getMyAlert(itemId: string): Promise<PriceAlert | null> {
    const { data, error } = await supabase
      .from('price_alerts')
      .select(ALERT_COLUMNS)
      .eq('item_id', itemId)
      .maybeSingle();
    if (error) throw error;
    return data ? mapAlert(data) : null;
  },

  /** Every alert the signed-in user has, newest first. */
  async getMyAlerts(): Promise<PriceAlert[]> {
    const { data, error } = await supabase
      .from('price_alerts')
      .select(ALERT_COLUMNS)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data ?? []).map(mapAlert);
  },

  /**
   * Starts watching an item, or changes the target if already watching (which
   * also lets it alert again).
   *
   * @throws {Error} For a target that isn't a positive price.
   * @throws {PostgrestError} If the user can't see the item, or already has 50 active alerts.
   */
  async watchPrice(itemId: string, targetPrice: number): Promise<PriceAlert> {
    const target = normalizeTargetPrice(targetPrice);
    if (target === null) throw new Error('Enter a price above zero.');

    const existing = await PriceTrackingService.getMyAlert(itemId);
    const query = existing
      ? supabase.from('price_alerts').update({ target_price: target, is_active: true }).eq('id', existing.id)
      : supabase.from('price_alerts').insert({ item_id: itemId, target_price: target });
    const { data, error } = await query.select(ALERT_COLUMNS).single();
    if (error) throw error;
    return mapAlert(data);
  },

  /** Stops watching an item (deletes the alert). */
  async stopWatching(itemId: string): Promise<void> {
    const { error } = await supabase.from('price_alerts').delete().eq('item_id', itemId);
    if (error) throw error;
  },

  /**
   * The newest tracked price of each item, for showing a drop on the list.
   * Items with no reads are left out; empty on any error.
   */
  async getLatestPrices(itemIds: string[]): Promise<Map<string, PricePoint>> {
    const latest = new Map<string, PricePoint>();
    const ids = [...new Set(itemIds)].slice(0, 500);
    if (ids.length === 0) return latest;
    const { data, error } = await supabase.rpc('latest_item_prices', { p_item_ids: ids });
    if (error) return latest;
    for (const row of (data ?? []) as any[]) {
      latest.set(row.item_id, { price: Number(row.price), currency: row.currency ?? null, checkedAt: row.checked_at });
    }
    return latest;
  },

  /** Price reads for an item's current link, oldest first (empty on any error). */
  async getPriceHistory(itemId: string, days = 30): Promise<PricePoint[]> {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await supabase
      .from('price_history')
      .select('price, currency, checked_at')
      .eq('item_id', itemId)
      .gte('checked_at', since)
      .order('checked_at', { ascending: true });
    if (error) return [];
    return (data ?? []).map((row: any) => ({
      price: Number(row.price),
      currency: row.currency ?? null,
      checkedAt: row.checked_at,
    }));
  },
};
