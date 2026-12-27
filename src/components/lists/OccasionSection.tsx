import React, { useState } from 'react';
import { View, Text, TouchableOpacity, Switch, StyleSheet, Platform, Alert } from 'react-native';
import DateTimePicker from '../common/DatePicker';
import { FontAwesome5 } from '@expo/vector-icons';
import { useAppTheme, ThemeColors } from '../../theme/ThemeContext';
import { OccasionKind } from '../../types/models';
import { OCCASION_KINDS, countdownFor, formatDay, occasionTitle, parseDay, toDay } from '../../utils/occasions';
import { CalendarService } from '../../services/CalendarService';
import { CrashLogger } from '../../services/LoggingService';
import { posthog } from '../../config/posthog';

/**
 * The "Occasion" part of list settings (#19): what the list is for, the
 * day, whether it comes round every year, whether to remind the people it's
 * shared with, and "Add to my calendar" (#34).
 *
 * Picking a birthday or Christmas turns "Every year" on; "No date" clears
 * the lot, and the list then shows no countdown and sends no reminders.
 */
export interface OccasionValue {
  kind: OccasionKind | null;
  /** "YYYY-MM-DD". */
  date: string | null;
  repeats: boolean;
  reminders: boolean;
}

interface OccasionSectionProps {
  value: OccasionValue;
  onChange: (value: OccasionValue) => void;
  listTitle: string;
  ownerName?: string | null;
  /** Reminders only reach people the list is shared with. */
  isPrivate: boolean;
}

/** List settings' occasion controls. */
export const OccasionSection = ({ value, onChange, listTitle, ownerName, isPrivate }: OccasionSectionProps) => {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const [picking, setPicking] = useState(false);
  const date = parseDay(value.date);
  const countdown = value.kind ? countdownFor({ occasionDate: value.date, occasionRepeats: value.repeats }) : null;

  const pickKind = (kind: OccasionKind | null) => {
    if (kind === null) {
      onChange({ ...value, kind: null, date: null });
      return;
    }
    const meta = OCCASION_KINDS.find((k) => k.kind === kind);
    // Christmas has a date everyone knows.
    const christmas = (() => {
      const now = new Date();
      const thisYear = new Date(now.getFullYear(), 11, 25);
      return toDay(thisYear >= new Date(now.getFullYear(), now.getMonth(), now.getDate())
        ? thisYear : new Date(now.getFullYear() + 1, 11, 25));
    })();
    onChange({
      ...value,
      kind,
      date: value.date ?? (kind === 'christmas' ? christmas : null),
      repeats: meta?.yearly ?? false,
    });
    if (!value.date && kind !== 'christmas') setPicking(true);
  };

  const addToCalendar = async () => {
    if (!date || !value.kind) return;
    try {
      const next = countdown?.date ?? date;
      await CalendarService.openInCalendar({
        title: occasionTitle({ title: listTitle, occasionKind: value.kind }, ownerName),
        date: next,
        notes: 'From GiftList',
      });
      posthog?.capture('occasion_added_to_calendar', { kind: value.kind, source: 'list_settings' });
    } catch (error) {
      CrashLogger.error(error, 'OccasionSection.addToCalendar');
      Alert.alert('Couldn’t open your calendar', 'Please try again.');
    }
  };

  return (
    <View>
      <Text style={styles.label}>Occasion</Text>
      <View style={styles.chips}>
        {OCCASION_KINDS.map((k) => {
          const on = value.kind === k.kind;
          return (
            <TouchableOpacity
              key={k.kind}
              style={[styles.chip, on && styles.chipOn]}
              onPress={() => pickKind(k.kind)}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              testID={`occasion-${k.kind}`}
            >
              <Text style={[styles.chipText, on && styles.chipTextOn]}>{k.label}</Text>
            </TouchableOpacity>
          );
        })}
        <TouchableOpacity
          style={[styles.chip, !value.kind && styles.chipOn]}
          onPress={() => pickKind(null)}
          accessibilityRole="radio"
          accessibilityState={{ checked: !value.kind }}
          testID="occasion-none"
        >
          <Text style={[styles.chipText, !value.kind && styles.chipTextOn]}>No date</Text>
        </TouchableOpacity>
      </View>

      {value.kind ? (
        <>
          <TouchableOpacity
            style={styles.dateButton}
            onPress={() => setPicking(true)}
            accessibilityRole="button"
            accessibilityLabel="Date"
            testID="occasion-date"
          >
            <FontAwesome5 name="calendar-alt" size={15} color={colors.textDim} />
            <Text style={[styles.dateText, !date && { color: colors.textDim }]}>
              {date ? formatDay(date) : 'Pick the date'}
            </Text>
            {countdown && countdown.days >= 0 && <Text style={styles.countdown}>{countdown.long}</Text>}
          </TouchableOpacity>
          {picking && (
            <DateTimePicker
              value={date ?? new Date()}
              mode="date"
              display={Platform.OS === 'ios' ? 'inline' : 'default'}
              onChange={(event: any, picked?: Date) => {
                if (Platform.OS === 'android') setPicking(false);
                if (event?.type !== 'dismissed' && picked) onChange({ ...value, date: toDay(picked) });
              }}
            />
          )}
          {/* The iPhone's picker and the web's stay open until Done; Android's closes itself. */}
          {Platform.OS !== 'android' && picking && (
            <TouchableOpacity onPress={() => setPicking(false)} style={{ paddingVertical: 6 }}>
              <Text style={{ color: colors.primary, textAlign: 'center', fontWeight: '600' }}>Done</Text>
            </TouchableOpacity>
          )}

          {!isPrivate && (
            <Text style={styles.hint} testID="occasion-date-hint">
              People on this list are told if the date changes. Set it before the day, or they won’t be asked
              whether to tell you what they gave.
            </Text>
          )}

          <View style={styles.row}>
            <Text style={styles.rowLabel}>Every year</Text>
            <Switch
              value={value.repeats}
              onValueChange={(repeats) => onChange({ ...value, repeats })}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor={colors.switchThumb}
              testID="occasion-repeats"
            />
          </View>
          <View style={styles.row}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={styles.rowLabel}>Remind people on this list</Text>
              <Text style={styles.hint}>
                {isPrivate
                  ? 'Share the list first: reminders go to the people it’s shared with.'
                  : '2 weeks and 3 days before, if they haven’t claimed anything. You won’t see who.'}
              </Text>
            </View>
            <Switch
              value={value.reminders}
              onValueChange={(reminders) => onChange({ ...value, reminders })}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor={colors.switchThumb}
              testID="occasion-reminders"
            />
          </View>
          {date && (
            <TouchableOpacity style={styles.calendar} onPress={addToCalendar} accessibilityRole="button" testID="occasion-calendar">
              <FontAwesome5 name="calendar-plus" size={14} color={colors.primary} />
              <Text style={styles.calendarText}>Add to my calendar</Text>
            </TouchableOpacity>
          )}
        </>
      ) : (
        <Text style={styles.hint}>No date: the list shows no countdown and nobody gets reminders.</Text>
      )}
    </View>
  );
};

const createStyles = (colors: ThemeColors) => StyleSheet.create({
  label: { fontSize: 16, fontWeight: '600', color: colors.text, marginBottom: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  chip: {
    borderWidth: 1, borderColor: colors.border, borderRadius: 16,
    paddingHorizontal: 12, paddingVertical: 7, backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 14, color: colors.text },
  chipTextOn: { color: colors.onPrimary, fontWeight: '600' },
  dateButton: {
    flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.border,
    borderRadius: 10, paddingHorizontal: 12, paddingVertical: 12, backgroundColor: colors.background, marginBottom: 6,
  },
  dateText: { flex: 1, marginLeft: 10, fontSize: 15, color: colors.text },
  countdown: { fontSize: 13, fontWeight: '600', color: colors.primary },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8 },
  rowLabel: { fontSize: 15, color: colors.text },
  hint: { fontSize: 12, color: colors.textDim, marginTop: 2, lineHeight: 17 },
  calendar: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10 },
  calendarText: { marginLeft: 8, fontSize: 15, fontWeight: '600', color: colors.primary },
});
