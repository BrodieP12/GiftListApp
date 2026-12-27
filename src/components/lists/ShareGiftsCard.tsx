import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Alert } from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { useAppTheme, ThemeColors } from '../../theme/ThemeContext';
import { PastGift, ThankYouService } from '../../services/ThankYouService';
import { CrashLogger } from '../../services/LoggingService';
import { posthog } from '../../config/posthog';

/**
 * At the top of a list shared with you, once its day is over: "Tell Sam what
 * you gave?", with "Tell Sam" or "Keep secret" for each of your gifts. Until
 * you answer, Sam isn't told (migration 036; the server decides which gifts
 * to ask about, and shows nothing before the day).
 *
 * Once every gift is answered (or "always tell" in Settings › Privacy answers
 * for you), it folds down to one line with Change.
 */
interface ShareGiftsCardProps {
  listId: string;
  /** The owner's first name, if known. */
  ownerName: string | null;
  /** Loads afresh when this changes, e.g. each time the screen is shown again. */
  refreshKey?: unknown;
}

/** "Sam can see what you gave.", for the folded-down card. */
export function shareSummary(gifts: PastGift[], ownerName: string): string {
  const told = gifts.filter((g) => g.shared).length;
  if (told === 0) return `You’re keeping what you gave secret from ${ownerName}.`;
  if (told === gifts.length) return `${ownerName} can see what you gave.`;
  return `${ownerName} can see ${told} of your ${gifts.length} gifts.`;
}

/** A giver's choice about each of their past gifts on one list. */
export const ShareGiftsCard = ({ listId, ownerName, refreshKey }: ShareGiftsCardProps) => {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const [gifts, setGifts] = useState<PastGift[]>([]);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    ThankYouService.getMyPastGifts(listId)
      .then((mine) => { if (live) setGifts(mine); })
      .catch((error) => CrashLogger.error(error, 'ShareGiftsCard.load'));
    return () => { live = false; };
  }, [listId, refreshKey]);

  const name = ownerName ?? 'them';
  const answer = useCallback(async (gift: PastGift, shared: boolean) => {
    if (gift.shared === shared) return;
    setSaving(gift.itemId);
    // Stays open while answering, so the last answer doesn't fold it away mid-tap.
    setOpen(true);
    try {
      await ThankYouService.setGiftShared(gift.itemId, shared);
      setGifts((all) => all.map((g) => (g.itemId === gift.itemId ? { ...g, shared } : g)));
      // Which way someone chose is theirs: not even usage data says.
      posthog?.capture('gift_share_answered');
      if (gift.shared && !shared) Alert.alert('Hidden again', `${ownerName ?? 'They'} may already have seen it.`);
    } catch (error) {
      CrashLogger.error(error, 'ShareGiftsCard.answer');
      Alert.alert('Couldn’t save that', 'Nothing was changed. Please try again.');
    } finally {
      setSaving(null);
    }
  }, [ownerName]);

  if (gifts.length === 0) return null;
  const answered = gifts.every((g) => g.shared !== null);

  if (answered && !open) {
    return (
      <View style={[styles.card, styles.folded]} testID="share-gifts-summary">
        <Text style={[styles.sub, { flex: 1 }]}>{shareSummary(gifts, ownerName ?? 'The list’s owner')}</Text>
        <TouchableOpacity onPress={() => setOpen(true)} accessibilityRole="button" hitSlop={10} testID="share-gifts-change">
          <Text style={styles.link}>Change</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.card} testID="share-gifts-card">
      <Text style={styles.title}>Tell {name} what you gave?</Text>
      <Text style={styles.sub}>
        {ownerName ?? 'The list’s owner'} can’t see your gifts unless you say so, and isn’t told if you keep one secret.
      </Text>
      {gifts.map((gift) => (
        <View key={gift.itemId} style={styles.gift}>
          <Text style={styles.name} numberOfLines={2}>{gift.itemName}</Text>
          <View style={styles.choices} accessibilityRole="radiogroup">
            {([true, false] as const).map((shared) => {
              const on = gift.shared === shared;
              const label = shared ? `Tell ${name}` : 'Keep secret';
              return (
                <TouchableOpacity
                  key={label}
                  style={[styles.choice, on && styles.choiceOn]}
                  onPress={() => answer(gift, shared)}
                  disabled={saving !== null}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on, disabled: saving !== null }}
                  accessibilityLabel={`${label}: ${gift.itemName}`}
                  testID={`share-${shared ? 'tell' : 'secret'}-${gift.itemId}`}
                >
                  <FontAwesome5 name={shared ? 'gift' : 'lock'} size={12} color={on ? colors.onPrimary : colors.textDim} />
                  <Text style={[styles.choiceText, on && styles.choiceTextOn]} numberOfLines={1}>{label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      ))}
      {answered && (
        <TouchableOpacity onPress={() => setOpen(false)} accessibilityRole="button" hitSlop={8} style={styles.done} testID="share-gifts-done">
          <Text style={styles.link}>Done</Text>
        </TouchableOpacity>
      )}
    </View>
  );
};

const createStyles = (colors: ThemeColors) => StyleSheet.create({
  card: {
    backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border,
    borderRadius: 12, padding: 12, marginBottom: 10,
  },
  folded: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { fontSize: 15, fontWeight: '700', color: colors.text },
  sub: { fontSize: 13, color: colors.textDim, marginTop: 2, lineHeight: 18 },
  gift: { marginTop: 12 },
  name: { fontSize: 14, fontWeight: '600', color: colors.text, marginBottom: 6 },
  choices: { flexDirection: 'row', gap: 8 },
  choice: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 40,
    borderWidth: 1, borderColor: colors.border, borderRadius: 20, paddingHorizontal: 10, backgroundColor: colors.background,
  },
  choiceOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  choiceText: { fontSize: 14, fontWeight: '600', color: colors.text, flexShrink: 1 },
  choiceTextOn: { color: colors.onPrimary },
  link: { fontSize: 14, fontWeight: '700', color: colors.primary },
  done: { alignSelf: 'flex-end', marginTop: 10 },
});
