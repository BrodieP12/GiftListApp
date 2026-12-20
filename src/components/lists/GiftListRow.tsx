/**
 * GiftListRow.tsx
 *
 * Renders a single gift list summary card (title + "Owner: Me" / "Shared
 * With Me" subtitle + a "View" button) for use in list rows on the
 * dashboard screen. Wraps its content in a `Swipeable` so the user can
 * swipe left to reveal a delete action, when `onDelete` is provided —
 * lists the current user doesn't own but merely has access to can be
 * rendered without delete support by omitting `onDelete`. A mouse can't
 * swipe, so on a computer (the web version) the row also shows a bin button
 * for the same action.
 */
import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Image,
  Animated,
  StyleProp,
  ViewStyle,
  TextStyle
} from 'react-native';
import { Swipeable } from 'react-native-gesture-handler';
import { FontAwesome5 } from '@expo/vector-icons';
import { Button } from '../common/Button';
import { GiftList } from '../../types/models';
import { countdownFor, formatDay } from '../../utils/occasions';
import { useAuth } from '../../hooks/useAuth';
import { useAppTheme } from '../../theme/ThemeContext';
import { hasMousePointer } from '../../utils/pointer';

/**
 * Props for {@link GiftListRow}.
 *
 * - `list` is the list to display; ownership is determined by comparing
 *   `list.ownerId` against the current authenticated user (`useAuth`).
 * - `onDelete` is optional — when omitted, the row renders without a swipe-
 *   to-delete action (`Swipeable`'s `renderRightActions` is left
 *   `undefined`), which is used for lists the user doesn't own/can't
 *   delete.
 * - The `*Style` props let the parent (e.g. a FlatList) override row
 *   styling per usage.
 */
interface GiftListRowProps {
  list: GiftList;
  onPress: () => void;
  onDelete?: (id: string) => void;
  containerStyle?: StyleProp<ViewStyle>;
  cardStyle?: StyleProp<ViewStyle>;
  deleteActionStyle?: StyleProp<ViewStyle>;
  titleStyle?: StyleProp<TextStyle>;
  subTitleStyle?: StyleProp<TextStyle>;
  revealWidth?: number;
  /** Show the occasion's date and a countdown (the occasions flag). */
  showOccasion?: boolean;
}

export const GiftListRow = ({
                              list,
                              onPress,
                              onDelete,
                              containerStyle,
                              cardStyle,
                              deleteActionStyle,
                              titleStyle,
                              subTitleStyle,
                              revealWidth = 100,
                              showOccasion = false,
                            }: GiftListRowProps) => {
  const { user } = useAuth();
  const { colors } = useAppTheme();
  // Past one-off dates aren't shown here: the countdown is only for what's coming.
  const countdown = showOccasion ? countdownFor(list) : null;
  const upcoming = countdown && countdown.days >= 0 ? countdown : null;
  // Computers get a button for what phones do with a swipe.
  const showDeleteButton = !!onDelete && hasMousePointer();

  const renderRightActions = (
      progress: Animated.AnimatedInterpolation<number>,
      _dragX: Animated.AnimatedInterpolation<number>
  ) => {
    const scale = progress.interpolate({
      inputRange: [0, 1],
      outputRange: [0, 1],
      extrapolate: 'clamp',
    });

    return (
        <View style={[
          styles.deleteActionContainer,
          { width: revealWidth, backgroundColor: colors.danger },
          deleteActionStyle
        ]}>
          <TouchableOpacity
              style={styles.deleteActionButton}
              onPress={() => onDelete?.(list.id)}
              accessibilityRole="button"
              accessibilityLabel={`Archive or delete ${list.title}`}
          >
            <Animated.View style={{ transform: [{ scale }] }}>
              <FontAwesome5 name="trash" size={24} color={colors.onPrimary} />
            </Animated.View>
          </TouchableOpacity>
        </View>
    );
  };

  return (
      <View style={[styles.swipeContainer, containerStyle]}>
        <Swipeable
            renderRightActions={onDelete ? renderRightActions : undefined}
            friction={2}
            containerStyle={[styles.swipeableElement, { backgroundColor: colors.danger }]}
        >
          <View style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.border },
            cardStyle
          ]}>
            {list.coverPhotoUrl ? (
              <Image
                source={{ uri: list.coverPhotoUrl }}
                style={[styles.cover, { backgroundColor: colors.surfaceMuted }]}
                accessibilityIgnoresInvertColors
              />
            ) : (
              <View style={[styles.cover, styles.coverPlaceholder, { backgroundColor: colors.background }]}>
                <FontAwesome5 name="gift" size={20} color={colors.textDim} />
              </View>
            )}
            <View style={styles.cardContent}>
              <Text style={[styles.cardTitle, { color: colors.text }, titleStyle]}>
                {list.title}
              </Text>
              {/* Ownership label: compares the list's ownerId against the
                  signed-in user's id to decide whether this is one of the
                  user's own lists or one shared with them by someone else. */}
              <Text style={[styles.cardSub, { color: colors.textDim }, subTitleStyle]}>
                {list.ownerId === user?.uid ? 'Owner: Me' : 'Shared With Me'}
                {upcoming ? ` · ${formatDay(upcoming.date)}` : ''}
              </Text>
              {upcoming && (
                <View style={styles.countdown} testID={`countdown-${list.id}`}>
                  <FontAwesome5 name="calendar-day" size={11} color={upcoming.days <= 3 ? colors.dangerText : colors.primary} />
                  <Text style={[styles.countdownText, { color: upcoming.days <= 3 ? colors.dangerText : colors.primary }]}>
                    {upcoming.days > 1 ? `${upcoming.days} days to go` : upcoming.short}
                  </Text>
                </View>
              )}
            </View>
            {showDeleteButton && (
              <TouchableOpacity
                  style={[styles.deleteIconButton, { backgroundColor: colors.surfaceMuted }]}
                  onPress={() => onDelete?.(list.id)}
                  accessibilityRole="button"
                  accessibilityLabel={`Archive or delete ${list.title}`}
                  testID={`delete-list-${list.id}`}
              >
                <FontAwesome5 name="trash-alt" size={15} color={colors.textDim} />
              </TouchableOpacity>
            )}
            <Button
                title="View"
                variant="secondary"
                icon="chevron-right"
                iconPosition="right"
                onPress={onPress}
                accessibilityLabel={`Open ${list.title}`}
                // Screen readers can't swipe: offer the swipe's action here.
                accessibilityActions={onDelete ? [{ name: 'delete', label: 'Archive or delete' }] : undefined}
                onAccessibilityAction={(e) => {
                  if (e.nativeEvent.actionName === 'delete') onDelete?.(list.id);
                }}
            />
          </View>
        </Swipeable>
      </View>
  );
};

const styles = StyleSheet.create({
  swipeContainer: {
    marginBottom: 12,
    borderRadius: 12,
    overflow: 'hidden',
  },
  swipeableElement: {
    borderRadius: 12,
  },
  card: {
    padding: 14,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
  },
  cardContent: {
    flex: 1,
  },
  countdown: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
  countdownText: { fontSize: 12, fontWeight: '700', marginLeft: 5 },
  cover: {
    width: 56,
    height: 56,
    borderRadius: 10,
    marginRight: 14,
  },
  coverPlaceholder: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: '600',
  },
  cardSub: {
    marginTop: 4,
  },
  deleteIconButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 10,
  },
  deleteActionContainer: {
    justifyContent: 'center',
    alignItems: 'flex-end',
  },
  deleteActionButton: {
    height: '100%',
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
});