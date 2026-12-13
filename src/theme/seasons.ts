/**
 * seasons.ts
 *
 * Seasonal themes that switch on automatically by date. This file holds only
 * WHEN each season runs; WHAT it looks like (color overrides, gradient,
 * pattern, falling effect) lives in `tokens.json` under `seasons.<id>`, which
 * can also be edited in Figma and imported (see docs/theme/Figma.md).
 *
 * To add a season: add its entry to `SEASON_DATES` here and a matching
 * `seasons.<id>` block to tokens.json (a test fails if one is missing).
 * Dates are month/day (months are 1-12), both ends inclusive, in the device's
 * local time. A range may wrap the new year (e.g. Dec 20 -> Jan 5). If two
 * seasons overlap, the first one in the list wins.
 *
 * Keep white text readable on each `primary` (buttons draw `onPrimary`, which
 * is white, on it): aim for a contrast ratio of at least ~3.5:1.
 */
import { tokens, ThemeModeTokens, ThemeColors } from './palettes';

/** The seasonal themes. */
export type SeasonId = 'valentines' | 'halloween' | 'holiday';

/** A calendar date without a year. */
export interface MonthDay {
  month: number; // 1-12
  day: number; // 1-31
}

/** When a season starts and ends each year. */
export interface SeasonDates {
  id: SeasonId;
  /** Human-readable name, e.g. for analytics or a "What's new" note. */
  name: string;
  start: MonthDay;
  end: MonthDay;
}

/** A season's dates plus its color and decoration overrides. */
export interface Season extends SeasonDates {
  light: ThemeModeTokens<Partial<ThemeColors>>;
  dark: ThemeModeTokens<Partial<ThemeColors>>;
}

export const SEASON_DATES: SeasonDates[] = [
  {
    id: 'valentines',
    name: "Valentine's Day",
    start: { month: 2, day: 1 },
    end: { month: 2, day: 14 },
  },
  {
    id: 'halloween',
    name: 'Halloween',
    start: { month: 10, day: 15 },
    end: { month: 10, day: 31 },
  },
  {
    id: 'holiday',
    name: 'Christmas & holidays',
    start: { month: 12, day: 1 },
    end: { month: 12, day: 31 },
  },
];

const missing = { light: { colors: {}, decor: {} }, dark: { colors: {}, decor: {} } };

export const SEASONS: Season[] = SEASON_DATES.map(dates => ({
  ...dates,
  ...(tokens.seasons[dates.id] ?? missing),
}));

/** Turns a month/day into a sortable number, e.g. Dec 5 -> 1205. */
const key = ({ month, day }: MonthDay) => month * 100 + day;

/** Whether `date` (local time) falls inside the season's inclusive range. */
export const isInSeason = (season: SeasonDates, date: Date): boolean => {
  const today = key({ month: date.getMonth() + 1, day: date.getDate() });
  const start = key(season.start);
  const end = key(season.end);
  // A range like Dec 20 -> Jan 5 wraps the new year.
  return start <= end ? today >= start && today <= end : today >= start || today <= end;
};

/** The season active on `date`, or null for the regular theme. */
export const getSeasonForDate = <S extends SeasonDates>(
  date: Date,
  seasons: S[] = SEASONS as unknown as S[],
): S | null => seasons.find(s => isInSeason(s, date)) ?? null;

/**
 * Lets a developer preview a season on any date by setting
 * `EXPO_PUBLIC_THEME_SEASON` to a season id (e.g. `halloween`), or to `none`
 * to force the regular theme. Unset or unknown values fall back to the date.
 */
export const getActiveSeason = (date: Date = new Date()): Season | null => {
  const forced = process.env.EXPO_PUBLIC_THEME_SEASON;
  if (forced === 'none') return null;
  if (forced) {
    const match = SEASONS.find(s => s.id === forced);
    if (match) return match;
  }
  return getSeasonForDate(date, SEASONS);
};
