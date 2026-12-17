import { supabase } from '../api/supabase';

/**
 * LinkHealthService
 * -----------------
 * Reads the server's dead-link checks (#142/#165, migration 022) so the app
 * can warn that an item's link may be broken. Show these only when the
 * `dead-link-detection` flag is on.
 *
 * The check-item-links Edge Function fills `item_link_checks` on a schedule;
 * a link only counts as broken after two broken checks in a row, and the
 * database hides a result as soon as the item's link is edited. So the app
 * never has to compare links itself.
 */

/** Most item ids sent in one query, to keep the request URL short. */
const CHUNK = 100;

export const LinkHealthService = {
  /**
   * Which of these items have a link the server found broken.
   *
   * @param itemIds - Items to ask about (any the user can't see are ignored).
   * @returns The ids of items whose link is broken; empty on any error, so a
   *   failed lookup never shows a warning.
   */
  async getBrokenItemIds(itemIds: string[]): Promise<Set<string>> {
    const ids = [...new Set(itemIds)];
    const broken = new Set<string>();
    for (let i = 0; i < ids.length; i += CHUNK) {
      const { data, error } = await supabase
        .from('item_link_checks')
        .select('item_id')
        .eq('status', 'broken')
        .in('item_id', ids.slice(i, i + CHUNK));
      if (error) return new Set();
      for (const row of data ?? []) broken.add(row.item_id);
    }
    return broken;
  },
};
