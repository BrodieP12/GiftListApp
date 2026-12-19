import { buildIcs, escapeIcsText, foldIcsLine, icsFileName } from './calendarFile';

const now = new Date(Date.UTC(2026, 11, 19, 8, 30, 0));

describe('calendar file', () => {
  it('is an all-day event on the occasion day', () => {
    const ics = buildIcs({ title: "Sam's birthday", date: new Date(2027, 3, 20, 15, 45), notes: 'From GiftList' }, now, 'id-1');
    expect(ics.split('\r\n')).toEqual([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//GiftList//Occasions//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      'UID:id-1',
      'DTSTAMP:20261219T083000Z',
      'DTSTART;VALUE=DATE:20270420',
      'DTEND;VALUE=DATE:20270421',
      "SUMMARY:Sam's birthday",
      'DESCRIPTION:From GiftList',
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ]);
  });

  it('ends on the next day across a month and year end', () => {
    const ics = buildIcs({ title: 'New Year', date: new Date(2026, 11, 31) }, now, 'id-2');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261231');
    expect(ics).toContain('DTEND;VALUE=DATE:20270101');
    expect(ics).not.toContain('DESCRIPTION');
  });

  it('escapes the characters the format reserves', () => {
    expect(escapeIcsText('Gifts; cards, and\\more\nsoon')).toBe('Gifts\\; cards\\, and\\\\more\\nsoon');
  });

  it('folds long lines at 75 bytes without splitting a character', () => {
    const line = `SUMMARY:${'é'.repeat(80)}`;
    const folded = foldIcsLine(line).split('\r\n');
    const bytes = (s: string) => Buffer.byteLength(s, 'utf8');
    expect(folded.length).toBeGreaterThan(1);
    folded.forEach((part, i) => {
      expect(bytes(part)).toBeLessThanOrEqual(75);
      if (i > 0) expect(part.startsWith(' ')).toBe(true);
    });
    expect(folded.map((part, i) => (i > 0 ? part.slice(1) : part)).join('')).toBe(line);
  });

  it('names the file after the occasion', () => {
    expect(icsFileName("Sam's 30th Birthday!")).toBe('sam-s-30th-birthday.ics');
    expect(icsFileName('🎂')).toBe('occasion.ics');
  });
});
