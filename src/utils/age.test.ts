import { ageOn, isUnder13 } from './age';

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d);

describe('ageOn', () => {
  it('counts a year only once the birthday has come', () => {
    expect(ageOn(day(2013, 12, 20), day(2026, 12, 15))).toBe(12);
    expect(ageOn(day(2013, 12, 15), day(2026, 12, 15))).toBe(13);
    expect(ageOn(day(2013, 1, 1), day(2026, 12, 15))).toBe(13);
  });

  it('handles a 29 February birthday', () => {
    expect(ageOn(day(2012, 2, 29), day(2025, 2, 28))).toBe(12);
    expect(ageOn(day(2012, 2, 29), day(2025, 3, 1))).toBe(13);
  });
});

describe('isUnder13', () => {
  it('treats someone a few days short of 13 as under 13', () => {
    // The old check only compared years, so this child counted as 13.
    expect(isUnder13(day(2013, 12, 20), day(2026, 12, 15))).toBe(true);
    expect(isUnder13(day(2013, 12, 15), day(2026, 12, 15))).toBe(false);
  });
});
