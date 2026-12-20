/**
 * CalendarService.ts
 *
 * "Add to Calendar" (#34) for list occasions (OccasionHeader, OccasionSection).
 *
 * Two ways in:
 * - `openInCalendar`: the phone's own calendar app opens a new event with
 *   the details filled in, and the user saves it there. Needs no permission.
 *   In the web version, which has no phone calendar, it downloads the event
 *   as a calendar file instead (see `calendarFile.ts`).
 * - `addWithReminder`: adds the event straight to the phone's main calendar
 *   with a reminder some days before. Asks for calendar permission first
 *   (declared in app.json through the expo-calendar plugin).
 */
import * as Calendar from 'expo-calendar';
import { Platform } from 'react-native';
import { downloadIcs } from './calendarFile';

/** An occasion to put in the calendar. */
export interface Occasion {
  /** e.g. "Sam's birthday". */
  title: string;
  /** The day of the occasion. */
  date: Date;
  notes?: string;
}

/** The occasion as an all-day event on its date. */
export function toEvent(occasion: Occasion, remindDaysBefore?: number) {
  const start = new Date(occasion.date);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return {
    title: occasion.title,
    notes: occasion.notes,
    startDate: start,
    endDate: end,
    allDay: true,
    ...(remindDaysBefore ? { alarms: [{ relativeOffset: -remindDaysBefore * 24 * 60 }] } : {}),
  };
}

/** The calendar to add to: the phone's main one the user can write to. */
async function writableCalendarId(): Promise<string | null> {
  if (Platform.OS === 'ios') {
    return (await Calendar.getDefaultCalendarAsync()).id;
  }
  const calendars = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
  const writable = calendars.filter((c) => c.allowsModifications);
  const primary = writable.find((c) => c.isPrimary) ?? writable[0];
  return primary?.id ?? null;
}

export const CalendarService = {
  /**
   * Opens the phone's calendar app on a new event for the occasion. Resolves
   * true if the user saved it (on Android the result isn't reported, so
   * true there means the editor opened). In the web version it downloads
   * the event as a calendar file and resolves true.
   */
  async openInCalendar(occasion: Occasion): Promise<boolean> {
    if (Platform.OS === 'web') {
      downloadIcs(occasion);
      return true;
    }
    const result = await Calendar.createEventInCalendarAsync(toEvent(occasion));
    return result.action !== 'canceled';
  },

  /**
   * Adds the occasion to the main calendar with a reminder
   * `remindDaysBefore` days ahead. Returns the new event's ID, or null if
   * permission was refused or there's no calendar to write to.
   */
  async addWithReminder(occasion: Occasion, remindDaysBefore = 14): Promise<string | null> {
    const { granted } = await Calendar.requestCalendarPermissionsAsync();
    if (!granted) return null;
    const calendarId = await writableCalendarId();
    if (!calendarId) return null;
    return Calendar.createEventAsync(calendarId, toEvent(occasion, remindDaysBefore));
  },
};
