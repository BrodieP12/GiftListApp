import { supabase } from '../api/supabase';
import { CrashLogger } from './LoggingService';

/**
 * Each account's daily allowance of online searches (migration 032).
 * "Find Online & Auto-Fill", "See where it's sold" and the search fallback
 * when adding from a link all count against it, as each costs a paid web
 * search. It resets at midnight UTC.
 */
export interface SearchAllowance {
  limit: number;
  used: number;
  resetsAt: Date;
}

/** Shown when the server turns a search away because the allowance is used up. */
export class SearchLimitError extends Error {
  constructor(message = "You've used today's online searches.") {
    super(message);
    this.name = 'SearchLimitError';
  }
}

export function searchesLeft(allowance: SearchAllowance): number {
  return Math.max(0, allowance.limit - allowance.used);
}

/** "in 5 hours", "in 1 hour", "in under an hour". */
export function resetsIn(resetsAt: Date, now: Date = new Date()): string {
  const hours = Math.ceil((resetsAt.getTime() - now.getTime()) / 3_600_000);
  if (hours <= 1) return 'in under an hour';
  return `in ${hours} hours`;
}

/** "18 of 20 online searches left today" or "No online searches left today. More in 5 hours". */
export function describeAllowance(allowance: SearchAllowance, now: Date = new Date()): string {
  const left = searchesLeft(allowance);
  if (left === 0) return `No online searches left today. More ${resetsIn(allowance.resetsAt, now)}.`;
  return `${left} of ${allowance.limit} online searches left today`;
}

export const SearchAllowanceService = {
  /** The caller's allowance, or null if it couldn't be loaded (the app then just hides it). */
  async getAllowance(): Promise<SearchAllowance | null> {
    const { data, error } = await supabase.rpc('my_search_allowance');
    if (error || !data) {
      if (error) CrashLogger.error(error, 'SearchAllowanceService.getAllowance');
      return null;
    }
    const limit = Number(data.limit);
    const used = Number(data.used);
    const resetsAt = new Date(data.resets_at);
    if (!Number.isFinite(limit) || !Number.isFinite(used) || Number.isNaN(resetsAt.getTime())) return null;
    return { limit, used, resetsAt };
  },
};
