import React from 'react';
import { View, Text, Image, TouchableOpacity, StyleSheet } from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { useAppTheme } from '../../theme/ThemeContext';
import { MessageCard } from '../../types/models';
import { formatMoney } from '../../utils/price';

/**
 * An item or list shared in a chat, drawn inside its message bubble.
 *
 * It shows only what the database put on the card when it was sent (name,
 * price, photo, list title, item count): never who has claimed anything, so
 * it's safe in any chat, the list owner's included. Tapping it opens the
 * list for people who can see it (see ConversationScreen).
 */
interface MessageCardViewProps {
  card: MessageCard;
  /** Whether it's in the user's own (coloured) bubble. */
  mine: boolean;
  onPress?: (card: MessageCard) => void;
}

/** The card part of a chat bubble. */
export const MessageCardView = ({ card, mine, onPress }: MessageCardViewProps) => {
  const { colors } = useAppTheme();
  const text = mine ? colors.onPrimary : colors.text;
  const dim = mine ? colors.onPrimaryDim : colors.textDim;
  const isItem = card.kind === 'item';

  const title = isItem ? card.name || 'An item' : card.listTitle || 'A list';
  const detail = isItem
    ? [card.price != null ? formatMoney(card.price) : null, card.listTitle ? `on ${card.listTitle}` : null]
        .filter(Boolean).join(' · ')
    : [card.ownerName ? `${card.ownerName}’s list` : null,
       card.itemCount != null ? `${card.itemCount} ${card.itemCount === 1 ? 'item' : 'items'}` : null]
        .filter(Boolean).join(' · ');

  return (
    <TouchableOpacity
      style={[styles.card, { backgroundColor: mine ? 'rgba(255,255,255,0.16)' : colors.background }]}
      onPress={() => onPress?.(card)}
      disabled={!onPress}
      accessibilityRole="button"
      accessibilityLabel={`${isItem ? 'Item' : 'List'}: ${title}${detail ? `, ${detail}` : ''}`}
      testID={`card-${card.kind}-${card.id}`}
    >
      {isItem && card.imageUri ? (
        <Image source={{ uri: card.imageUri }} style={styles.thumb} />
      ) : (
        <View style={[styles.thumb, styles.icon, { backgroundColor: mine ? 'rgba(255,255,255,0.2)' : colors.card }]}>
          <FontAwesome5 name={isItem ? 'gift' : 'list-ul'} size={16} color={mine ? colors.onPrimary : colors.primary} />
        </View>
      )}
      <View style={styles.body}>
        <Text style={[styles.kind, { color: dim }]}>{isItem ? 'ITEM' : 'LIST'}</Text>
        <Text style={[styles.title, { color: text }]} numberOfLines={2}>{title}</Text>
        {!!detail && <Text style={[styles.detail, { color: dim }]} numberOfLines={1}>{detail}</Text>}
      </View>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', borderRadius: 12, padding: 8, minWidth: 200 },
  thumb: { width: 48, height: 48, borderRadius: 8 },
  icon: { justifyContent: 'center', alignItems: 'center' },
  body: { flex: 1, marginLeft: 10 },
  kind: { fontSize: 10, fontWeight: '700', letterSpacing: 0.6 },
  title: { fontSize: 15, fontWeight: '600', marginTop: 1 },
  detail: { fontSize: 12, marginTop: 2 },
});
