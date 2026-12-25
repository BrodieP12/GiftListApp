import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Alert } from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { useAppTheme, ThemeColors } from '../../theme/ThemeContext';
import { GiftList } from '../../types/models';
import { countdownFor, formatDay, occasionTitle, thanksOccasion, toDay } from '../../utils/occasions';
import { CalendarService } from '../../services/CalendarService';
import { CrashLogger } from '../../services/LoggingService';
import { posthog } from '../../config/posthog';

/**
 * The top of a list with an occasion (#19, #34): the day, how long to go,
 * "Add to calendar", and for people it's shared with, whether reminders are
 * on. If the owner celebrates with this person on another day, that day. For the owner of a list with no date, a small "When's the day?" card
 * that opens list settings and can be closed for good. After the day, the
 * owner gets "See who gave what" (#18) when `onWhoGaveWhat` is given.
 */
interface OccasionHeaderProps {
  list: Pick<GiftList, 'title' | 'occasionKind' | 'occasionDate' | 'occasionRepeats' | 'occasionReminders' | 'celebrateOn'>;
  isOwner: boolean;
  /** The owner's first name, for "Sam's birthday" in calendars. */
  ownerName?: string | null;
  /** Opens list settings (owner only). */
  onAddDate?: () => void;
  /** Whether the owner closed the "When's the day?" card. */
  promptClosed?: boolean;
  onClosePrompt?: () => void;
  /** Opens "Who gave what" (owner only, with `thank-yous` on). */
  onWhoGaveWhat?: () => void;
  /** The days set for particular people (owner only). */
  memberDates?: (string | null)[];
}

/** The occasion strip at the top of a list. */
export const OccasionHeader = ({
  list, isOwner, ownerName, onAddDate, promptClosed, onClosePrompt, onWhoGaveWhat, memberDates,
}: OccasionHeaderProps) => {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const countdown = countdownFor(list);

  if (!countdown) {
    if (!isOwner || promptClosed || !onAddDate) return null;
    return (
      <View style={styles.card} testID="occasion-prompt">
        <FontAwesome5 name="calendar-day" size={16} color={colors.primary} style={{ marginRight: 12 }} />
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>When’s the day?</Text>
          <Text style={styles.sub}>Add a date for a countdown, and to remind the people you share it with.</Text>
        </View>
        <TouchableOpacity onPress={onAddDate} accessibilityRole="button" hitSlop={8} testID="occasion-add-date">
          <Text style={styles.action}>Add date</Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={onClosePrompt}
          accessibilityRole="button"
          accessibilityLabel="Close"
          hitSlop={10}
          style={{ marginLeft: 12 }}
          testID="occasion-prompt-close"
        >
          <FontAwesome5 name="times" size={14} color={colors.textDim} />
        </TouchableOpacity>
      </View>
    );
  }

  const past = countdown.days < 0;
  const soon = countdown.days >= 0 && countdown.days <= 3;

  const addToCalendar = async () => {
    try {
      await CalendarService.openInCalendar({
        title: occasionTitle(list, ownerName),
        date: countdown.date,
        notes: 'From GiftList',
      });
      posthog?.capture('occasion_added_to_calendar', { kind: list.occasionKind ?? 'other', source: 'list', is_owner: isOwner });
    } catch (error) {
      CrashLogger.error(error, 'OccasionHeader.addToCalendar');
      Alert.alert('Couldn’t open your calendar', 'Please try again.');
    }
  };

  const showThanks = isOwner && Boolean(onWhoGaveWhat) && thanksOccasion(list, undefined, memberDates) !== null;
  const ownDay = list.celebrateOn === toDay(countdown.date);

  return (
    <>
    <View style={styles.card} testID="occasion-header">
      <View style={{ flex: 1 }}>
        <Text style={styles.sub}>{formatDay(countdown.date)}{ownDay ? ' · your day together' : list.occasionRepeats ? ' · every year' : ''}</Text>
        <Text style={[styles.countdown, soon && { color: colors.dangerText }, past && { color: colors.textDim }]}>
          {past ? countdown.long : countdown.days > 1 ? countdown.long : countdown.short}
        </Text>
        {!isOwner && list.occasionReminders && !past && (
          <View style={styles.reminders}>
            <FontAwesome5 name="bell" size={10} color={colors.textDim} />
            <Text style={styles.remindersText}>Reminders on</Text>
          </View>
        )}
      </View>
      {!past && (
        <TouchableOpacity style={styles.calendar} onPress={addToCalendar} accessibilityRole="button" testID="occasion-calendar">
          <FontAwesome5 name="calendar-plus" size={13} color={colors.primary} />
          <Text style={styles.action}>Add to calendar</Text>
        </TouchableOpacity>
      )}
    </View>
    {showThanks && (
      <TouchableOpacity style={styles.card} onPress={onWhoGaveWhat} accessibilityRole="button" testID="occasion-who-gave-what">
        <FontAwesome5 name="gift" size={16} color={colors.primary} style={{ marginRight: 12 }} />
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>See who gave what</Text>
          <Text style={styles.sub}>Tick off your thank-yous, or send one. Only you see this.</Text>
        </View>
        <FontAwesome5 name="chevron-right" size={12} color={colors.textDim} />
      </TouchableOpacity>
    )}
    </>
  );
};

const createStyles = (colors: ThemeColors) => StyleSheet.create({
  card: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: colors.card,
    borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, marginBottom: 10,
  },
  title: { fontSize: 14, fontWeight: '700', color: colors.text },
  sub: { fontSize: 12, color: colors.textDim, marginTop: 1 },
  countdown: { fontSize: 18, fontWeight: '700', color: colors.primary, marginTop: 2 },
  reminders: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
  remindersText: { fontSize: 11, color: colors.textDim, marginLeft: 5 },
  calendar: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 8 },
  action: { fontSize: 14, fontWeight: '700', color: colors.primary },
});
