import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Platform } from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import DateTimePicker from '../common/DatePicker';
import { useAppTheme, ThemeColors } from '../../theme/ThemeContext';
import { MAX_DAYS_APART, addDays, celebrationDay, closestOccasion, daysUntil, formatDay, toDay } from '../../utils/occasions';

/**
 * In list settings, under each person a list is shared with: the day the
 * owner celebrates the occasion with them. It's the list's day unless the
 * owner picks another ("Christmas with Jo on Jan 10"). That person's
 * countdown and reminders follow it, and the day after they can choose to
 * tell the owner what they gave (migrations 035 and 036).
 *
 * A yearly occasion's day is for the time closest to now; next year starts
 * from the list's day again.
 */
interface MemberDateProps {
  name: string;
  /** The list's day, "YYYY-MM-DD". */
  occasionDate: string;
  occasionRepeats: boolean;
  /** This person's own day, or null for the list's. */
  value: string | null;
  onChange: (value: string | null) => void;
}

/** One person's day in list settings. */
export const MemberDate = ({ name, occasionDate, occasionRepeats, value, onChange }: MemberDateProps) => {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const [picking, setPicking] = useState(false);
  const occasion = closestOccasion(occasionDate, occasionRepeats);
  if (!occasion) return null;
  const day = celebrationDay(occasion, value);
  const own = daysUntil(day, occasion) !== 0;

  return (
    <View>
      <View style={styles.row}>
        <TouchableOpacity
          style={styles.day}
          onPress={() => setPicking(true)}
          accessibilityRole="button"
          accessibilityLabel={`Day with ${name}: ${formatDay(day)}`}
          accessibilityHint="Picks another day for this person"
          hitSlop={8}
          testID="member-date"
        >
          <FontAwesome5 name="calendar-alt" size={12} color={own ? colors.primary : colors.textDim} />
          <Text style={[styles.text, own && styles.textOwn]}>{own ? formatDay(day) : 'Same day as the list'}</Text>
        </TouchableOpacity>
        {own && (
          <TouchableOpacity
            onPress={() => { setPicking(false); onChange(null); }}
            accessibilityRole="button"
            accessibilityLabel={`Use the list’s day for ${name}`}
            hitSlop={8}
            testID="member-date-clear"
          >
            <Text style={styles.text}>Use list’s day</Text>
          </TouchableOpacity>
        )}
      </View>
      {picking && (
        <DateTimePicker
          value={day}
          mode="date"
          display={Platform.OS === 'ios' ? 'inline' : 'default'}
          minimumDate={addDays(occasion, -MAX_DAYS_APART)}
          maximumDate={addDays(occasion, MAX_DAYS_APART)}
          onChange={(event, picked) => {
            if (Platform.OS === 'android') setPicking(false);
            if (event.type === 'dismissed' || !picked) return;
            onChange(daysUntil(picked, occasion) === 0 ? null : toDay(picked));
          }}
        />
      )}
      {/* The iPhone's picker and the web's stay open until Done; Android's closes itself. */}
      {Platform.OS !== 'android' && picking && (
        <TouchableOpacity onPress={() => setPicking(false)} style={styles.done} accessibilityRole="button">
          <Text style={styles.textOwn}>Done</Text>
        </TouchableOpacity>
      )}
    </View>
  );
};

const createStyles = (colors: ThemeColors) => StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 6 },
  day: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4 },
  text: { fontSize: 13, color: colors.textDim },
  textOwn: { fontSize: 13, color: colors.primary, fontWeight: '600' },
  done: { paddingVertical: 6 },
});
