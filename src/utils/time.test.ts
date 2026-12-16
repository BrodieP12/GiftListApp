import { addedAgo } from './time';

// Local times, so the tests hold in any time zone.
const now = new Date(2026, 11, 16, 9, 30);
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m, d, h).toISOString();

describe('addedAgo', () => {
  it('is null without a readable time', () => {
    expect(addedAgo(null, now)).toBeNull();
    expect(addedAgo(undefined, now)).toBeNull();
    expect(addedAgo('not a date', now)).toBeNull();
  });

  it('counts calendar days, not 24-hour periods', () => {
    expect(addedAgo(at(2026, 11, 16, 0), now)).toBe('Added today');
    // 10 hours earlier, but the day before.
    expect(addedAgo(at(2026, 11, 15, 23), now)).toBe('Added yesterday');
    expect(addedAgo(at(2026, 11, 13), now)).toBe('Added 3 days ago');
    expect(addedAgo(at(2026, 11, 3), now)).toBe('Added 13 days ago');
  });

  it('reads "today" for a time in the future (phone clock behind)', () => {
    expect(addedAgo(at(2026, 11, 18), now)).toBe('Added today');
  });

  it('switches to weeks, then months, then years', () => {
    expect(addedAgo(at(2026, 11, 2), now)).toBe('Added 2 weeks ago');
    expect(addedAgo(at(2026, 9, 18), now)).toBe('Added 8 weeks ago');
    expect(addedAgo(at(2026, 9, 17), now)).toBe('Added 2 months ago');
    expect(addedAgo(at(2025, 11, 20), now)).toBe('Added 11 months ago');
    expect(addedAgo(at(2025, 11, 16), now)).toBe('Added a year ago');
    expect(addedAgo(at(2023, 11, 1), now)).toBe('Added 3 years ago');
  });
});
