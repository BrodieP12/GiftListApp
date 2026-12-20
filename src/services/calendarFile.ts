/**
 * calendarFile.ts
 *
 * "Add to calendar" for the web version, where there is no phone calendar to
 * open: builds the occasion as a standard calendar file (.ics, RFC 5545) and
 * downloads it. Safari on iPhone offers to add a downloaded calendar file to
 * Calendar; on a computer it opens in the user's calendar app. Used by
 * `CalendarService.openInCalendar`.
 */
import type { Occasion } from './CalendarService';

/** A local date as an iCalendar DATE value, "YYYYMMDD". */
const icsDate = (date: Date) =>
  `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;

/** A moment as an iCalendar UTC date-time, "YYYYMMDDTHHMMSSZ". */
const icsStamp = (date: Date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** Escapes text for an iCalendar property value. */
export const escapeIcsText = (text: string) =>
  text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/**
 * Folds a content line so no line is longer than 75 bytes, as the format
 * requires: the rest continues on the next line after a space. Counts
 * UTF-8 bytes and never splits a character.
 */
export const foldIcsLine = (line: string) => {
  const parts: string[] = [];
  let current = '';
  let bytes = 0;
  for (const char of line) {
    const code = char.codePointAt(0)!;
    const size = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    // The first line may hold 75 bytes; continuation lines start with a space.
    if (bytes + size > (parts.length === 0 ? 75 : 74)) {
      parts.push(current);
      current = '';
      bytes = 0;
    }
    current += char;
    bytes += size;
  }
  parts.push(current);
  return parts.join('\r\n ');
};

/**
 * The occasion as an all-day event on its date, as the text of a calendar
 * file. `now` and `uid` are for tests.
 */
export function buildIcs(
  occasion: Occasion,
  now: Date = new Date(),
  uid: string = `${now.getTime()}-${Math.random().toString(36).slice(2)}@giftlist`,
): string {
  const start = new Date(occasion.date.getFullYear(), occasion.date.getMonth(), occasion.date.getDate());
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//GiftList//Occasions//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${icsStamp(now)}`,
    `DTSTART;VALUE=DATE:${icsDate(start)}`,
    `DTEND;VALUE=DATE:${icsDate(end)}`,
    `SUMMARY:${escapeIcsText(occasion.title)}`,
    ...(occasion.notes ? [`DESCRIPTION:${escapeIcsText(occasion.notes)}`] : []),
    'TRANSP:TRANSPARENT',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}

/** A safe file name for the occasion, e.g. "sams-birthday.ics". */
export const icsFileName = (title: string) =>
  `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'occasion'}.ics`;

/** Downloads the occasion as a calendar file. Web only. */
export function downloadIcs(occasion: Occasion): void {
  const blob = new Blob([buildIcs(occasion)], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = icsFileName(occasion.title);
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give the browser time to start the download before letting the file go.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
