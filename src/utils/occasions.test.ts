import { countdownFor, daysUntil, nextOccasion, occasionTitle, parseDay, toDay } from './occasions';

const day = (s: string) => parseDay(s)!;

describe('occasions', () => {
  it('reads and writes calendar days in local time', () => {
    expect(toDay(day('2026-12-25'))).toBe('2026-12-25');
    expect(parseDay('25/12/2026')).toBeNull();
    expect(parseDay(null)).toBeNull();
  });

  it('finds the next time a yearly occasion comes round', () => {
    const today = day('2026-12-17');
    expect(toDay(nextOccasion('1990-03-02', true, today)!)).toBe('2027-03-02');
    expect(toDay(nextOccasion('1990-12-17', true, today)!)).toBe('2026-12-17');
    expect(toDay(nextOccasion('1990-12-31', true, today)!)).toBe('2026-12-31');
    // A one-off stays put, even once it has passed.
    expect(toDay(nextOccasion('2025-12-25', false, today)!)).toBe('2025-12-25');
  });

  it('puts 29 February on the 28th in other years', () => {
    expect(toDay(nextOccasion('2000-02-29', true, day('2027-01-10'))!)).toBe('2027-02-28');
    expect(toDay(nextOccasion('2000-02-29', true, day('2028-01-10'))!)).toBe('2028-02-29');
  });

  it('counts whole days', () => {
    expect(daysUntil(day('2026-12-31'), new Date(2026, 11, 17, 23, 30))).toBe(14);
  });

  it('words the countdown', () => {
    const today = day('2026-12-17');
    expect(countdownFor({ occasionDate: '2026-12-31', occasionRepeats: false }, today)?.long).toBe('14 days to go');
    expect(countdownFor({ occasionDate: '2026-12-31', occasionRepeats: false }, today)?.short).toBe('14 days');
    expect(countdownFor({ occasionDate: '2026-12-18', occasionRepeats: false }, today)?.short).toBe('Tomorrow');
    expect(countdownFor({ occasionDate: '1990-12-17', occasionRepeats: true }, today)?.short).toBe('Today');
    expect(countdownFor({ occasionDate: '2026-12-10', occasionRepeats: false }, today)?.long).toMatch(/^Was /);
    expect(countdownFor({ occasionDate: null, occasionRepeats: false }, today)).toBeNull();
  });

  it('names the occasion for a calendar', () => {
    expect(occasionTitle({ title: 'My list', occasionKind: 'birthday' }, 'Sam')).toBe('Sam’s birthday');
    expect(occasionTitle({ title: 'Christmas 2026', occasionKind: 'christmas' }, 'Sam')).toBe('Christmas 2026');
  });
});

describe('thank-you window (#18)', () => {
  const { lastOccasion, thanksOccasion, sinceLabel } = jest.requireActual('./occasions');
  const at = (y: number, m: number, d: number) => new Date(y, m - 1, d);

  it('knows the last time an occasion fell', () => {
    expect(lastOccasion('2026-12-25', false, at(2026, 12, 27))).toEqual(at(2026, 12, 25));
    expect(lastOccasion('2026-12-25', false, at(2026, 12, 17))).toBeNull();
    expect(lastOccasion('1990-03-02', true, at(2026, 12, 17))).toEqual(at(2026, 3, 2));
    expect(lastOccasion('1990-12-25', true, at(2026, 12, 17))).toEqual(at(2025, 12, 25));
    // A yearly day that starts later this year hasn't happened yet.
    expect(lastOccasion('2026-12-25', true, at(2026, 12, 17))).toBeNull();
  });

  it('keeps a one-off day open, and a yearly one for 60 days', () => {
    expect(thanksOccasion({ occasionDate: '2025-06-01', occasionRepeats: false }, at(2026, 12, 17))).toEqual(at(2025, 6, 1));
    expect(thanksOccasion({ occasionDate: '1990-12-01', occasionRepeats: true }, at(2026, 12, 17))).toEqual(at(2026, 12, 1));
    expect(thanksOccasion({ occasionDate: '1990-03-02', occasionRepeats: true }, at(2026, 12, 17))).toBeNull();
    expect(thanksOccasion({ occasionDate: null, occasionRepeats: false }, at(2026, 12, 17))).toBeNull();
  });

  it('says how long ago it was', () => {
    const today = at(2026, 12, 27);
    expect(sinceLabel(at(2026, 12, 27), today)).toBe('today');
    expect(sinceLabel(at(2026, 12, 26), today)).toBe('yesterday');
    expect(sinceLabel(at(2026, 12, 25), today)).toBe('2 days ago');
  });
});

describe('celebrating with someone on another day', () => {
  const { celebrationDay, closestOccasion, pastOccasion, thanksOccasion } = jest.requireActual('./occasions');
  const at = (y: number, m: number, d: number) => new Date(y, m - 1, d);
  const christmas = { occasionDate: '2025-12-25', occasionRepeats: true };
  const next = (celebrateOn: string | null, today: Date) => toDay(countdownFor({ ...christmas, celebrateOn }, today)!.date);

  it('counts down to their day, then to the list’s day next year', () => {
    expect(next('2027-01-10', at(2026, 12, 17))).toBe('2027-01-10');
    expect(next('2027-01-10', at(2026, 12, 28))).toBe('2027-01-10');
    expect(next('2027-01-10', at(2027, 1, 11))).toBe('2027-12-25');
    expect(next('2026-12-20', at(2026, 12, 21))).toBe('2027-12-25');
    expect(next(null, at(2026, 12, 17))).toBe('2026-12-25');
    expect(countdownFor({ occasionDate: '2026-12-25', occasionRepeats: false, celebrateOn: '2027-01-10' }, at(2027, 1, 12))?.days).toBe(-2);
  });

  it('ignores a day left from another year', () => {
    expect(celebrationDay(at(2027, 12, 25), '2027-01-10')).toEqual(at(2027, 12, 25));
    expect(closestOccasion('2025-12-25', true, at(2026, 12, 28))).toEqual(at(2026, 12, 25));
    expect(closestOccasion('2025-12-25', true, at(2027, 9, 1))).toEqual(at(2027, 12, 25));
  });

  it('opens the look back the day after, or after an early celebration', () => {
    const list = { occasionDate: '2026-12-25', occasionRepeats: false };
    expect(pastOccasion(list, at(2026, 12, 25))).toBeNull();
    expect(pastOccasion(list, at(2026, 12, 26))?.on).toEqual(at(2026, 12, 25));
    expect(pastOccasion(list, at(2026, 12, 20), ['2026-12-20'])).toBeNull();
    expect(pastOccasion(list, at(2026, 12, 21), ['2026-12-20'])).toEqual({ on: at(2026, 12, 25), until: at(2026, 12, 20) });
  });

  it('keeps a yearly look back open for 60 days after the last celebration', () => {
    expect(thanksOccasion(christmas, at(2027, 3, 2))).toBeNull();
    expect(thanksOccasion(christmas, at(2027, 3, 2), ['2027-03-01'])).toEqual(at(2026, 12, 25));
  });
});
