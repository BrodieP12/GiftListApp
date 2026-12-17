/**
 * SharedItemSheet.tsx
 *
 * The "Add to which list?" sheet shown when someone shares a link or photo
 * to GiftList from another app (#24). It previews what was shared, lists the
 * user's own lists (only an owner can add items), and offers a new list.
 * Choosing a list opens the Add Item form with the shared details filled in.
 */
import React from 'react';
import { Modal, ScrollView, StyleSheet, Text, TouchableOpacity, TouchableWithoutFeedback, View } from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { useAppTheme, ThemeColors } from '../../theme/ThemeContext';
import { SharedItemDraft } from '../../services/SharedContent';
import { linkDomain } from '../../utils/url';
import { GiftList } from '../../types/models';

interface SharedItemSheetProps {
  draft: SharedItemDraft | null;
  /** The user's own (not archived) lists. */
  lists: GiftList[];
  loading?: boolean;
  onPick: (list: GiftList) => void;
  onNewList: () => void;
  onCancel: () => void;
}

/** One line saying what was shared: "amazon.com · 2 photos". */
export function describeDraft(draft: SharedItemDraft): string {
  const parts: string[] = [];
  const domain = linkDomain(draft.url);
  if (domain) parts.push(domain);
  const photos = draft.imageUris.length;
  if (photos > 0) parts.push(photos === 1 ? '1 photo' : `${photos} photos`);
  return parts.join(' · ');
}

export const SharedItemSheet = ({ draft, lists, loading, onPick, onNewList, onCancel }: SharedItemSheetProps) => {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const summary = draft ? describeDraft(draft) : '';

  return (
    <Modal visible={draft !== null} transparent animationType="slide" onRequestClose={onCancel}>
      <TouchableWithoutFeedback onPress={onCancel} accessibilityLabel="Cancel">
        <View style={styles.backdrop} />
      </TouchableWithoutFeedback>
      <View style={styles.sheet} testID="shared-item-sheet">
        <View style={styles.handle} />
        <Text style={styles.heading}>Add to a list</Text>
        {draft?.title ? (
          <Text style={styles.title} numberOfLines={2}>{draft.title}</Text>
        ) : null}
        {summary ? <Text style={styles.summary}>{summary}</Text> : null}

        <ScrollView style={styles.lists} contentContainerStyle={{ paddingBottom: 4 }}>
          {lists.map((list) => (
            <TouchableOpacity
              key={list.id}
              style={styles.row}
              onPress={() => onPick(list)}
              accessibilityRole="button"
              accessibilityLabel={`Add to ${list.title}`}
              testID={`shared-pick-${list.id}`}
            >
              <FontAwesome5 name="gift" size={15} color={colors.primary} solid />
              <Text style={styles.rowText} numberOfLines={1}>{list.title}</Text>
              {list.isPrivate && <FontAwesome5 name="lock" size={11} color={colors.textDim} />}
            </TouchableOpacity>
          ))}
          {!loading && lists.length === 0 && (
            <Text style={styles.empty}>You don’t have a list yet. Make one to add this to.</Text>
          )}
          <TouchableOpacity
            style={styles.row}
            onPress={onNewList}
            accessibilityRole="button"
            testID="shared-new-list"
          >
            <FontAwesome5 name="plus" size={14} color={colors.primary} />
            <Text style={[styles.rowText, { color: colors.primary }]}>New list</Text>
          </TouchableOpacity>
        </ScrollView>

        <TouchableOpacity style={styles.cancel} onPress={onCancel} accessibilityRole="button">
          <Text style={styles.cancelText}>Cancel</Text>
        </TouchableOpacity>
      </View>
    </Modal>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
    sheet: {
      backgroundColor: colors.card,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      paddingHorizontal: 20,
      paddingTop: 10,
      paddingBottom: 24,
      maxHeight: '75%',
    },
    handle: {
      alignSelf: 'center',
      width: 40,
      height: 4,
      borderRadius: 2,
      backgroundColor: colors.border,
      marginBottom: 14,
    },
    heading: { fontSize: 18, fontWeight: '700', color: colors.text },
    title: { fontSize: 14, color: colors.text, marginTop: 6 },
    summary: { fontSize: 12, color: colors.textDim, marginTop: 4 },
    lists: { marginTop: 12 },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 14,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    rowText: { flex: 1, fontSize: 16, color: colors.text },
    empty: { fontSize: 14, color: colors.textDim, paddingVertical: 12 },
    cancel: { alignItems: 'center', paddingTop: 16 },
    cancelText: { fontSize: 16, fontWeight: '600', color: colors.textDim },
  });
