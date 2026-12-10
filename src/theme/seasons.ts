/**
 * seasons.ts
 *
 * Seasonal themes that switch on automatically by date. Each season only
 * overrides a few colors (mainly `primary` and the light-mode background) on
 * top of the base light/dark palettes in `ThemeContext.tsx`; everything else
 * falls through unchanged.
 *
 * To add or change a season, edit `SEASONS` below. Dates are month/day
 * (months are 1-12), both ends inclusive, in the device's local time. A range
 * may wrap the new year (e.g. Dec 20 -> Jan 5). If two seasons overlap, the
 * first one in the list wins.
 *
 * Keep white text readable on each `primary` (buttons draw `onPrimary`, which
 * is white, on it): aim for a contrast ratio of at least ~3.5:1.
 */
import type { ThemeColors } from './ThemeContext';

export type SeasonId = 'valentines' | 'halloween' | 'holiday';

export interface MonthDay {
  month: number; // 1-12
  day: number; // 1-31
}

export interface Season {
  id: SeasonId;
  /** Human-readable name, e.g. for analytics or a "What's new" note. */
  name: string;
  start: MonthDay;
  end: MonthDay;
  light: Partial<ThemeColors>;
  dark: Partial<ThemeColors>;
}

export const SEASONS: Season[] = [
  {
    id: 'valentines',
    name: "Valentine's Day",
    start: { month: 2, day: 1 },
    end: { month: 2, day: 14 },
    light: { primary: '#D6336C', background: '#FBF1F4' },
    dark: { primary: '#E0457B' },
  },
  {
    id: 'halloween',
    name: 'Halloween',
    start: { month: 10, day: 15 },
    end: { month: 10, day: 31 },
    light: { primary: '#C2410C', background: '#F8F2EC' },
    dark: { primary: '#EA580C' },
  },
  {
    id: 'holiday',
    name: 'Holiday season',
    start: { month: 12, day: 1 },
    end: { month: 12, day: 31 },
    // Evergreen rather than red, so primary buttons stay distinct from the
    // red `danger` color used for delete/remove.
    light: { primary: '#1E7B4D', background: '#F1F5F2' },
    dark: { primary: '#2E8B57' },
  },
];

/** Turns a month/day into a sortable number, e.g. Dec 5 -> 1205. */
const key = ({ month, day }: MonthDay) => month * 100 + day;

/** Whether `date` (local time) falls inside the season's inclusive range. */
export const isInSeason = (season: Season, date: Date): boolean => {
  const today = key({ month: date.getMonth() + 1, day: date.getDate() });
  const start = key(season.start);
  const end = key(season.end);
  // A range like Dec 20 -> Jan 5 wraps the new year.
  return start <= end ? today >= start && today <= end : today >= start || today <= end;
};

/** The season active on `date`, or null for the regular theme. */
export const getSeasonForDate = (date: Date, seasons: Season[] = SEASONS): Season | null =>
  seasons.find(s => isInSeason(s, date)) ?? null;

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
  return getSeasonForDate(date);
};
