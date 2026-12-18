/**
 * The per-account daily web-search allowance (migration 032).
 *
 * Every paid web search counts against the same allowance: "See where it's
 * sold", "Find Online & Auto-Fill" and the search fallback when adding an
 * item from a link. The size lives in app_config 'search_limits', so it can
 * be changed without a deploy. The app shows what's left via
 * my_search_allowance().
 */
import { adminClient } from './supabase.ts';

export type SearchUse = 'allowed' | 'limited' | 'error';

/** Counts one search for this person if they have any left today. */
export async function useSearch(userId: string): Promise<SearchUse> {
  const { data, error } = await adminClient().rpc('use_search', { p_user: userId });
  if (error) {
    console.error('search allowance check failed', error.message);
    return 'error';
  }
  return data === true ? 'allowed' : 'limited';
}

export const LIMITED_MESSAGE = "You've used today's online searches. They reset at midnight UTC.";
