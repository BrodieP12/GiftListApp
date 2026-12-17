/**
 * useItemInsights
 * ---------------
 * What the server has learned about a list's items, each part behind its
 * own flag: links that look broken (`dead-link-detection`), the newest
 * tracked prices (`price-tracking`) and other shops' saved offers
 * (`compare-prices`). Everything is best-effort: a failed lookup simply
 * shows nothing extra.
 *
 * Reloads when the list's items or their links change.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { GiftItemUI } from '../types/models';
import { FeatureFlags, useFlag } from './useFlag';
import { LinkHealthService } from '../services/LinkHealthService';
import { PricePoint, PriceTrackingService } from '../services/PriceTrackingService';
import { ItemOffers, OffersService } from '../services/OffersService';

export interface ItemInsights {
  deadLinks: boolean;
  priceTracking: boolean;
  shopIcons: boolean;
  comparePrices: boolean;
  /** Items whose link the server found broken. */
  brokenIds: ReadonlySet<string>;
  /** Newest tracked price of each item that has one. */
  latestPrices: ReadonlyMap<string, PricePoint>;
  /** Saved other-shop results by item. */
  offers: ReadonlyMap<string, ItemOffers>;
  /** Keeps a fresh search's results (from the item sheet). */
  setItemOffers: (itemId: string, offers: ItemOffers) => void;
}

const EMPTY_SET: ReadonlySet<string> = new Set();

/**
 * A tracked price lower than the owner's price, for showing a drop; null
 * when there's no drop (or no owner's price to compare with).
 */
export function droppedPrice(item: Pick<GiftItemUI, 'price'>, latest: PricePoint | undefined): number | null {
  if (!latest || !item.price || item.price <= 0) return null;
  if (latest.currency && latest.currency.toUpperCase() !== 'USD') return null;
  return latest.price < item.price - 0.005 ? latest.price : null;
}

export function useItemInsights(items: GiftItemUI[]): ItemInsights {
  const deadLinks = useFlag(FeatureFlags.deadLinkDetection);
  const priceTracking = useFlag(FeatureFlags.priceTracking);
  const shopIcons = useFlag(FeatureFlags.shopIcons);
  const comparePrices = useFlag(FeatureFlags.comparePrices);

  const [brokenIds, setBrokenIds] = useState<ReadonlySet<string>>(EMPTY_SET);
  const [latestPrices, setLatestPrices] = useState<ReadonlyMap<string, PricePoint>>(new Map());
  const [offers, setOffers] = useState<ReadonlyMap<string, ItemOffers>>(new Map());

  // Only items with a link have anything to look up; reload when one changes.
  const linked = useMemo(() => items.filter((item) => item.url), [items]);
  const key = linked.map((item) => `${item.id}|${item.url}`).join(',');

  useEffect(() => {
    let live = true;
    const ids = linked.map((item) => item.id);
    if (deadLinks && ids.length) LinkHealthService.getBrokenItemIds(ids).then((s) => live && setBrokenIds(s));
    else setBrokenIds(EMPTY_SET);
    if (priceTracking && ids.length) PriceTrackingService.getLatestPrices(ids).then((m) => live && setLatestPrices(m));
    else setLatestPrices(new Map());
    if (comparePrices && ids.length) OffersService.getSavedOffers(ids).then((m) => live && setOffers(m));
    else setOffers(new Map());
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, deadLinks, priceTracking, comparePrices]);

  const setItemOffers = useCallback((itemId: string, found: ItemOffers) => {
    setOffers((current) => new Map(current).set(itemId, found));
  }, []);

  return { deadLinks, priceTracking, shopIcons, comparePrices, brokenIds, latestPrices, offers, setItemOffers };
}
