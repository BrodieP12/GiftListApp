/**
 * Occasions (#19): the day a list is for, and how far off it is.
 *
 * Dates are calendar days as "YYYY-MM-DD" strings, read in the phone's own
 * time zone, so "Dec 25" is the 25th wherever the person is. The server's
 * `next_occasion_date()` (migration 026) follows the same rules for
 * reminders: a yearly occasion aims at its next time, and 29 February falls
 * on the 28th in other years.
 */
import { GiftList, OccasionKind } from '../types/models';

/** The kinds of occasion, in the order the list settings offer them. */
export const OCCASION_KINDS: { kind: OccasionKind; label: string; icon: string; yearly: boolean }[] = [
  { kind: 'birthday', label: 'Birthday', icon: 'birthday-cake', yearly: true },
  { kind: 'christmas', label: 'Christmas', icon: 'tree', yearly: true },
  { kind: 'wedding', label: 'Wedding', icon: 'ring', yearly: false },
  { kind: 'baby', label: 'Baby', icon: 'baby', yearly: false },
  { kind: 'anniversary', label: 'Anniversary', icon: 'heart', yearly: true },
  { kind: 'other', label: 'Other date', icon: 'calendar-day', yearly: false },
];

/** How many days before the day the server reminds people (migration 026). */
export const REMINDER_DAYS = [14, 3] as const;

/** A "YYYY-MM-DD" string as a local date at midnight, or null if it isn't one. */
export function parseDay(day: string | null | undefined): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day ?? '');
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

/** A local date as "YYYY-MM-DD". */
export function toDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Midnight at the start of `date`'s day. */
const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

/** The same month and day in `year`; 29 February becomes the 28th when there isn't one. */
function inYear(date: Date, year: number): Date {
  const candidate = new Date(year, date.getMonth(), date.getDate());
  return candidate.getMonth() === date.getMonth() ? candidate : new Date(year, 1, 28);
}

/** The next time the occasion comes round, on or after `today`. */
export function nextOccasion(day: string | null | undefined, repeats: boolean, today = new Date()): Date | null {
  const date = parseDay(day);
  if (!date) return null;
  const now = startOfDay(today);
  if (!repeats || date >= now) return date;
  let next = inYear(date, now.getFullYear());
  if (next < now) next = inYear(date, now.getFullYear() + 1);
  return next;
}

/** Whole days from `today` to `date` (negative once it has passed). */
export function daysUntil(date: Date, today = new Date()): number {
  // Rounded, so a clock change in between doesn't make it 13.96 days.
  return Math.round((startOfDay(date).getTime() - startOfDay(today).getTime()) / 86_400_000);
}

/** The countdown for a list, or null if it has no date. */
export interface Countdown {
  /** The day it next falls on. */
  date: Date;
  /** Days to go; negative for a one-off occasion that has passed. */
  days: number;
  /** "Today", "Tomorrow", "8 days", or "Was Dec 25". */
  short: string;
  /** "Today", "Tomorrow", "14 days to go", or "Was Thu, Dec 25". */
  long: string;
}

/** The countdown to a list's occasion, if it has one. */
export function countdownFor(
  list: Pick<GiftList, 'occasionDate' | 'occasionRepeats'>,
  today = new Date()
): Countdown | null {
  const date = nextOccasion(list.occasionDate, !!list.occasionRepeats, today);
  if (!date) return null;
  const days = daysUntil(date, today);
  if (days < 0) {
    return { date, days, short: `Was ${formatDay(date, false)}`, long: `Was ${formatDay(date)}` };
  }
  if (days === 0) return { date, days, short: 'Today', long: 'Today' };
  if (days === 1) return { date, days, short: 'Tomorrow', long: 'Tomorrow' };
  return { date, days, short: `${days} days`, long: `${days} days to go` };
}

/** "Thu, Dec 31", or without the weekday "Dec 31"; the year is added when it isn't this year's. */
export function formatDay(date: Date, weekday = true, today = new Date()): string {
  const options: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
    ...(weekday ? { weekday: 'short' } : {}),
    ...(date.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}),
  };
  return date.toLocaleDateString(undefined, options);
}

/** A name for the occasion in a calendar entry: the list's title, or "Sam's birthday". */
export function occasionTitle(list: Pick<GiftList, 'title' | 'occasionKind'>, ownerName?: string | null): string {
  if (list.occasionKind === 'birthday' && ownerName) return `${ownerName}’s birthday`;
  return list.title || 'Gift day';
}

/** How long after the day the owner is offered "Who gave what" on a yearly occasion. */
export const THANKS_WINDOW_DAYS = 60;

/**
 * The last time the occasion fell, on or before `today` (the server's
 * `last_occasion_date()`, migration 027): null if it hasn't come yet.
 */
export function lastOccasion(day: string | null | undefined, repeats: boolean, today = new Date()): Date | null {
  const date = parseDay(day);
  if (!date) return null;
  const now = startOfDay(today);
  if (!repeats) return date <= now ? date : null;
  let last = inYear(date, now.getFullYear());
  if (last > now) last = inYear(date, now.getFullYear() - 1);
  return last >= date ? last : null;
}

/**
 * The day whose gifts the owner can look back on (#18), or null. A one-off
 * occasion stays open once it has come; a yearly one for
 * `THANKS_WINDOW_DAYS` after each time, so it doesn't sit on the list all year.
 */
export function thanksOccasion(
  list: Pick<GiftList, 'occasionDate' | 'occasionRepeats'>,
  today = new Date()
): Date | null {
  const last = lastOccasion(list.occasionDate, Boolean(list.occasionRepeats), today);
  if (!last) return null;
  if (list.occasionRepeats && -daysUntil(last, today) > THANKS_WINDOW_DAYS) return null;
  return last;
}

/** "today", "yesterday", "3 days ago" or "on Dec 25" for a day that has come. */
export function sinceLabel(date: Date, today = new Date()): string {
  const ago = -daysUntil(date, today);
  if (ago <= 0) return 'today';
  if (ago === 1) return 'yesterday';
  if (ago < 14) return `${ago} days ago`;
  return `on ${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}
