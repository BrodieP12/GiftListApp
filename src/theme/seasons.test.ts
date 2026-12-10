import { getActiveSeason, getSeasonForDate, isInSeason, SeasonDates, SEASON_DATES, SEASONS } from './seasons';
import { tokens } from './palettes';

// Months in `new Date(y, m, d)` are 0-based; the season table uses 1-12.
const on = (month: number, day: number) => new Date(2026, month - 1, day, 12);

describe('getSeasonForDate', () => {
  it.each([
    [2, 1, 'valentines'],
    [2, 14, 'valentines'],
    [10, 15, 'halloween'],
    [10, 31, 'halloween'],
    [12, 1, 'holiday'],
    [12, 25, 'holiday'],
    [12, 31, 'holiday'],
  ])('%i/%i is %s', (month, day, id) => {
    expect(getSeasonForDate(on(month, day))?.id).toBe(id);
  });

  it.each([
    [1, 1],
    [1, 31],
    [2, 15],
    [7, 4],
    [10, 14],
    [11, 1],
    [11, 30],
  ])('%i/%i uses the regular theme', (month, day) => {
    expect(getSeasonForDate(on(month, day))).toBeNull();
  });

  it('handles a range that wraps the new year', () => {
    const wrap: SeasonDates = {
      id: 'holiday',
      name: 'Wrap',
      start: { month: 12, day: 20 },
      end: { month: 1, day: 5 },
    };
    expect(isInSeason(wrap, on(12, 19))).toBe(false);
    expect(isInSeason(wrap, on(12, 20))).toBe(true);
    expect(isInSeason(wrap, on(1, 1))).toBe(true);
    expect(isInSeason(wrap, on(1, 5))).toBe(true);
    expect(isInSeason(wrap, on(1, 6))).toBe(false);
  });

  it('every dated season has tokens, and every token season has dates', () => {
    expect(Object.keys(tokens.seasons).sort()).toEqual(SEASON_DATES.map(s => s.id).sort());
  });

  it('every season sets a primary color for both light and dark', () => {
    for (const s of SEASONS) {
      expect(s.light.colors.primary).toBeTruthy();
      expect(s.dark.colors.primary).toBeTruthy();
    }
  });
});

describe('getActiveSeason preview override', () => {
  const original = process.env.EXPO_PUBLIC_THEME_SEASON;
  afterEach(() => {
    if (original === undefined) delete process.env.EXPO_PUBLIC_THEME_SEASON;
    else process.env.EXPO_PUBLIC_THEME_SEASON = original;
  });

  it('forces a season by id', () => {
    process.env.EXPO_PUBLIC_THEME_SEASON = 'halloween';
    expect(getActiveSeason(on(7, 4))?.id).toBe('halloween');
  });

  it('forces the regular theme with "none"', () => {
    process.env.EXPO_PUBLIC_THEME_SEASON = 'none';
    expect(getActiveSeason(on(12, 25))).toBeNull();
  });

  it('ignores unknown values and falls back to the date', () => {
    process.env.EXPO_PUBLIC_THEME_SEASON = 'nope';
    expect(getActiveSeason(on(12, 25))?.id).toBe('holiday');
  });
});
