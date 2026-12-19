/**
 * DatePicker.web.tsx
 *
 * The date picker for the web version of the app, standing in for
 * @react-native-community/datetimepicker (see `DatePicker.tsx`), which draws
 * nothing in a browser. It is the browser's own date field, so on an iPhone
 * it opens the familiar date wheel, and on a computer a calendar.
 *
 * It takes the same props the app passes to the phone picker and calls
 * `onChange` the same way, with a 'set' event and the chosen day at local
 * midnight. Like the iPhone's inline picker it stays open until the caller
 * hides it (the screens show a Done button), and it opens the browser's
 * picker straight away when the browser allows that.
 *
 * Days outside `minimumDate`..`maximumDate` (or before 1900, when there is
 * no minimum) are ignored, which also skips the half-typed years a computer
 * reports while someone types a date in by hand.
 */
import React, { useLayoutEffect, useRef } from 'react';
import type { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { useAppTheme } from '../../theme/ThemeContext';
import { parseDay, toDay } from '../../utils/occasions';

export type { DateTimePickerEvent } from '@react-native-community/datetimepicker';

/** The props the app passes to the phone picker; `mode` and `display` are ignored here. */
export interface WebDatePickerProps {
  value: Date;
  onChange?: (event: DateTimePickerEvent, date?: Date) => void;
  minimumDate?: Date;
  maximumDate?: Date;
  mode?: string;
  display?: string;
  testID?: string;
}

/** The earliest day offered when the caller sets no minimum. */
const EARLIEST = new Date(1900, 0, 1);

/** Midnight at the start of `date`'s day. */
const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

/** The browser's date field, themed, in place of the phone's date picker. */
export default function DatePicker({ value, onChange, minimumDate, maximumDate, testID }: WebDatePickerProps) {
  const { colors, isDark } = useAppTheme();
  const input = useRef<HTMLInputElement>(null);
  const min = startOfDay(minimumDate ?? EARLIEST);
  const max = maximumDate ? startOfDay(maximumDate) : undefined;

  // The screens show this after a tap on their date button, so open the
  // picker at once instead of making people tap a second time. Browsers
  // that refuse (no showPicker, or the tap is too long ago) just leave the
  // field showing, ready to tap.
  useLayoutEffect(() => {
    const field = input.current;
    if (!field) return;
    try {
      field.focus();
      field.showPicker?.();
    } catch {
      // Not allowed here; the field is still there to tap.
    }
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = parseDay(e.currentTarget.value);
    if (!picked || picked < min || (max && picked > max)) return;
    onChange?.(
      { type: 'set', nativeEvent: { timestamp: picked.getTime(), utcOffset: -picked.getTimezoneOffset() } },
      picked,
    );
  };

  return (
    <input
      ref={input}
      type="date"
      // Uncontrolled: the screens mount a fresh picker each time it opens,
      // and a controlled field would fight a date being typed in by hand.
      defaultValue={toDay(value)}
      min={toDay(min)}
      max={max ? toDay(max) : undefined}
      onChange={handleChange}
      aria-label="Date"
      data-testid={testID}
      style={{
        display: 'block',
        boxSizing: 'border-box',
        width: '100%',
        minHeight: 44,
        margin: '8px 0',
        padding: '10px 12px',
        // 16px or more stops iPhone Safari zooming in when the field is tapped.
        fontSize: 16,
        // react-native-web sets the app's font on text, not on the page, so name it here.
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
        color: colors.text,
        backgroundColor: colors.surfaceMuted,
        border: `1px solid ${colors.border}`,
        borderRadius: 12,
        outlineColor: colors.primary,
        // Draws the browser's own picker in the app's light or dark mode.
        colorScheme: isDark ? 'dark' : 'light',
      }}
    />
  );
}
