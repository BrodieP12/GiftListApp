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
