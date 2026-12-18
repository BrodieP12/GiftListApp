import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal, View, Text, TouchableOpacity, FlatList, Pressable, StyleSheet, ActivityIndicator,
} from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { useAppTheme, ThemeColors } from '../../theme/ThemeContext';
import { useLists } from '../../hooks/useLists';
import { ListService } from '../../services/ListService';
import { CardToSend, cardFallbackText } from '../../services/MessageService';
import { CrashLogger } from '../../services/LoggingService';
import { GiftItem, GiftList } from '../../types/models';
import { formatMoney } from '../../utils/price';

/**
 * The "+" sheet in a chat: share one of your lists, a list shared with you,
 * or an item on either. Only lists the user can see are offered, and the
 * database checks again when the message is sent.
 */
interface ShareCardPickerProps {
  visible: boolean;
  userId: string | undefined;
  onClose: () => void;
  onPick: (card: CardToSend) => void;
}

type Step = { kind: 'menu' } | { kind: 'lists'; sharing: 'item' | 'list' } | { kind: 'items'; list: GiftList };

/** Sheet for picking an item or list to send in a chat. */
export const ShareCardPicker = ({ visible, userId, onClose, onPick }: ShareCardPickerProps) => {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const { ownedLists, sharedLists, loading } = useLists(visible ? userId : undefined);
  const [step, setStep] = useState<Step>({ kind: 'menu' });
  const [items, setItems] = useState<GiftItem[] | null>(null);

  useEffect(() => {
    if (!visible) { setStep({ kind: 'menu' }); setItems(null); }
  }, [visible]);

  useEffect(() => {
    if (step.kind !== 'items') return;
    let live = true;
    setItems(null);
    ListService.getItems(step.list.id)
      .then((rows) => live && setItems(rows))
      .catch((err) => { CrashLogger.error(err, 'ShareCardPicker.items'); if (live) setItems([]); });
    return () => { live = false; };
  }, [step]);

  const lists = useMemo(
    () => [
      ...ownedLists.filter((l) => !l.archivedAt).map((l) => ({ list: l, mine: true })),
      ...sharedLists.filter((l) => !l.archivedAt).map((l) => ({ list: l, mine: false })),
    ],
    [ownedLists, sharedLists]
  );

  const pickList = (list: GiftList) => {
    if (step.kind === 'lists' && step.sharing === 'list') {
      onPick({ kind: 'list', id: list.id, fallback: cardFallbackText('list', list.title) });
    } else {
      setStep({ kind: 'items', list });
    }
  };

  const heading = step.kind === 'menu'
    ? 'Share in this chat'
    : step.kind === 'lists'
      ? step.sharing === 'list' ? 'Which list?' : 'Item from which list?'
      : step.list.title;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={[styles.backdrop, { backgroundColor: colors.overlay }]} onPress={onClose} />
      <View style={styles.sheet} testID="share-card-picker">
        <View style={styles.header}>
          {step.kind !== 'menu' && (
            <TouchableOpacity
              onPress={() => setStep(step.kind === 'items' ? { kind: 'lists', sharing: 'item' } : { kind: 'menu' })}
              accessibilityRole="button"
              accessibilityLabel="Back"
              style={styles.back}
            >
              <FontAwesome5 name="chevron-left" size={16} color={colors.primary} />
            </TouchableOpacity>
          )}
          <Text style={styles.title} numberOfLines={1}>{heading}</Text>
        </View>

        {step.kind === 'menu' && (
          <View>
            <Option styles={styles} colors={colors} icon="gift" label="An item" hint="From any list you can see" onPress={() => setStep({ kind: 'lists', sharing: 'item' })} testID="share-item" />
            <Option styles={styles} colors={colors} icon="list-ul" label="A list" hint="People not on it see its name, not its items" onPress={() => setStep({ kind: 'lists', sharing: 'list' })} testID="share-list" />
          </View>
        )}

        {step.kind === 'lists' && (loading ? (
          <ActivityIndicator style={{ margin: 24 }} color={colors.primary} />
        ) : (
          <FlatList
            data={lists}
            keyExtractor={(entry) => entry.list.id}
            style={styles.scroll}
            renderItem={({ item: entry }) => (
              <Option
                styles={styles}
                colors={colors}
                icon={entry.mine ? 'list-ul' : 'user-friends'}
                label={entry.list.title}
                hint={entry.mine ? 'Your list' : 'Shared with you'}
                onPress={() => pickList(entry.list)}
                testID={`pick-list-${entry.list.id}`}
              />
            )}
            ListEmptyComponent={<Text style={styles.empty}>No lists yet.</Text>}
          />
        ))}

        {step.kind === 'items' && (items === null ? (
          <ActivityIndicator style={{ margin: 24 }} color={colors.primary} />
        ) : (
          <FlatList
            data={items}
            keyExtractor={(item) => item.id}
            style={styles.scroll}
            renderItem={({ item }) => (
              <Option
                styles={styles}
                colors={colors}
                icon="gift"
                label={item.name}
                hint={item.price != null ? formatMoney(item.price) : undefined}
                onPress={() => onPick({ kind: 'item', id: item.id, fallback: cardFallbackText('item', item.name) })}
                testID={`pick-item-${item.id}`}
              />
            )}
            ListEmptyComponent={<Text style={styles.empty}>This list has no items yet.</Text>}
          />
        ))}
      </View>
    </Modal>
  );
};

/** One tappable row in the sheet. */
const Option = ({ styles, colors, icon, label, hint, onPress, testID }: {
  styles: ReturnType<typeof createStyles>;
  colors: ThemeColors;
  icon: string;
  label: string;
  hint?: string;
  onPress: () => void;
  testID?: string;
}) => (
  <TouchableOpacity style={styles.option} onPress={onPress} accessibilityRole="button" accessibilityLabel={label} testID={testID}>
    <View style={styles.optionIcon}>
      <FontAwesome5 name={icon} size={15} color={colors.primary} />
    </View>
    <View style={{ flex: 1 }}>
      <Text style={styles.optionLabel} numberOfLines={1}>{label}</Text>
      {!!hint && <Text style={styles.optionHint} numberOfLines={1}>{hint}</Text>}
    </View>
    <FontAwesome5 name="chevron-right" size={12} color={colors.textDim} />
  </TouchableOpacity>
);

const createStyles = (colors: ThemeColors) => StyleSheet.create({
  backdrop: { flex: 1 },
  sheet: {
    backgroundColor: colors.card, borderTopLeftRadius: 20, borderTopRightRadius: 20,
    padding: 20, paddingBottom: 32, maxHeight: '75%',
  },
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  back: { paddingRight: 12, paddingVertical: 4 },
  title: { flex: 1, fontSize: 18, fontWeight: '700', color: colors.text },
  scroll: { flexGrow: 0 },
  option: {
    flexDirection: 'row', alignItems: 'center', paddingVertical: 12,
    borderBottomWidth: 1, borderBottomColor: colors.border,
  },
  optionIcon: {
    width: 34, height: 34, borderRadius: 10, backgroundColor: colors.background,
    justifyContent: 'center', alignItems: 'center', marginRight: 12,
  },
  optionLabel: { fontSize: 15, fontWeight: '600', color: colors.text },
  optionHint: { fontSize: 12, color: colors.textDim, marginTop: 2 },
  empty: { color: colors.textDim, textAlign: 'center', marginVertical: 24 },
});
