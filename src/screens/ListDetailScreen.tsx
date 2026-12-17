import React, { useEffect, useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, SafeAreaView, ActivityIndicator, Alert, ScrollView
} from 'react-native';
import { FlatList } from 'react-native-gesture-handler';
import { StackScreenProps } from '@react-navigation/stack';
import { AppStackParamList } from '../navigation/AppNavigator';
import { useAuth } from '../hooks/useAuth';
import { useListDetail } from '../hooks/useListDetail';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';
import { ThemePattern } from '../theme/decor/ThemePattern';
import { FontAwesome5 } from '@expo/vector-icons';
import { GiftItemRow } from '../components/lists/GiftItemRow';
import { ItemDetailModal } from '../components/lists/ItemDetailModal';
import { CrashLogger } from '../services/LoggingService';
import { GiftItemUI, ItemClaim } from '../types/models';
import { ConfirmationModal } from '../components/modals/Confirmation';
import { ListService } from '../services/ListService';
import { posthog } from '../config/posthog';
import { HapticsService } from '../services/HapticsService';
import { MuteButton } from '../components/common/MuteButton';
import { sortByPriority } from '../constants/itemPriority';
import { hasTag, isPresetTag, tagsInUse } from '../constants/itemTags';

/** How the items are ordered: as added (oldest first), or Must Have first. */
type ItemSort = 'added' | 'priority';

/**
 * ListDetailScreen
 * ---------------------------------------------------------------------------
 * Shows the items on a single gift list, viewed either by the list's owner
 * (who manages items but must never see who has claimed what — see below)
 * or by a friend/guest who can claim items they intend to buy.
 *
 * Navigation:
 * - Route: `AppStackParamList['ListDetail']` — expects
 *   `{ listId: string; ownerId: string }` in `route.params`, both supplied
 *   by the caller (DashboardScreen row tap) since they're already known
 *   there and avoid an extra fetch just to determine ownership.
 * - Owner-only header "edit" button navigates to `ListEdit` with
 *   `{ listId }`.
 * - Owner-only FAB navigates to `AddItem` with `{ listId }`; the owner's
 *   "Edit Item" button in the item sheet navigates to `EditItem`.
 * - Non-owners get a header "leave" button that removes them from the list
 *   (releasing their claims) and goes back to the dashboard.
 *
 * Business rule — the core "surprise" guarantee of this app:
 * - `isOwner` is derived by comparing the signed-in user's id to the route's
 *   `ownerId`. `useListDetail` uses `isOwner` to decide whether to even
 *   subscribe to claim data at all: when the viewer *is* the owner, it skips
 *   the claims subscription entirely (see useListDetail.ts), so
 *   `item.claimStatus` is always null for the owner and the UI has no way to
 *   accidentally reveal who claimed what on their own list.
 * - Non-owners see claim status and can toggle their own claim
 *   (claim/unclaim) via `handleToggleClaim`, but only for themselves —
 *   `ClaimService`/RLS is the actual enforcement point preventing a user
 *   from unclaiming someone else's claim.
 *
 * Sorting and filtering (#1, #8), for everyone looking at the list:
 * - Once any item has a priority, "Date Added" / "Priority" chips appear;
 *   Priority puts Must Have first and items with no priority last.
 * - Once any item has a tag, a row of tag chips appears; tapping one shows
 *   only items with that tag. A tag that's no longer on any item stops
 *   filtering by itself.
 * Both only change what this screen shows; nothing is saved.
 */
type Props = StackScreenProps<AppStackParamList, 'ListDetail'>;

/** Screen showing one list's items; see the file comment above. */
export const ListDetailScreen = ({ route, navigation }: Props) => {
  const { listId, ownerId } = route.params;
  const { user } = useAuth();
  const { colors } = useAppTheme();
  const styles = createStyles(colors);

  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [confirmVisible, setConfirmVisible] = useState(false);
  const [selectedItem, setSelectedItem] = useState<GiftItemUI | null>(null);
  const [leaveVisible, setLeaveVisible] = useState(false);
  const [sort, setSort] = useState<ItemSort>('added');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);

  const currentUserId = user?.uid ?? '';
  const isOwner = currentUserId === ownerId;

  // Item list + claim-toggle logic extracted into useListDetail; notably it
  // only subscribes to claim data when !isOwner (see hook + comment above),
  // which is what actually keeps claims hidden from the list owner.
  const { items, loading, handleToggleClaim } = useListDetail(
    ownerId, listId, isOwner, currentUserId
  );

  const availableTags = useMemo(() => tagsInUse(items), [items]);
  const hasPriorities = items.some((item) => item.priority);
  // The chosen tag, while some item still has it (spelled as its chip is).
  const activeTag = selectedTag
    ? availableTags.find((tag) => tag.toLowerCase() === selectedTag.toLowerCase()) ?? null
    : null;
  const visibleItems = useMemo(() => {
    const filtered = activeTag ? items.filter((item) => hasTag(item.tags ?? [], activeTag)) : items;
    return sort === 'priority' ? sortByPriority(filtered) : filtered;
  }, [items, activeTag, sort]);

  /** Switches between date-added and priority order. */
  const chooseSort = (next: ItemSort) => {
    if (next === sort) return;
    setSort(next);
    posthog?.capture('list_items_sorted', { sort: next, is_owner: isOwner });
  };

  /** Shows only items with `tag`, or everything when `tag` is null or already chosen. */
  const chooseTag = (tag: string | null) => {
    const next = tag && tag !== activeTag ? tag : null;
    setSelectedTag(next);
    if (next) posthog?.capture('list_items_filtered', { preset_tag: isPresetTag(next), is_owner: isOwner });
  };

  /**
   * Removes the current (non-owner) user from the list after they confirm.
   * The database releases their claims on it.
   */
  const handleConfirmLeave = async () => {
    setLeaveVisible(false);
    try {
      await ListService.removeMember(listId, currentUserId);
      posthog?.capture('list_left');
      navigation.goBack();
    } catch (error) {
      CrashLogger.error(error, 'ListDetailScreen.leaveList');
      Alert.alert('Error', 'Could not leave this list. Please try again.');
    }
  };

  // Stages an item for deletion and opens the confirmation modal; deletion
  // itself happens in handleConfirmDelete only after the owner confirms.
  const handleDeletePress = (id: string) => {
    setDeleteTargetId(id);
    setConfirmVisible(true);
  };

  /** Deletes the staged item once the owner confirms. */
  const handleConfirmDelete = async () => {
    if (!deleteTargetId) return;
    try {
      await ListService.deleteItem(listId, deleteTargetId);
      posthog?.capture('item_deleted');
    } catch (error) {
      CrashLogger.error(error);
      Alert.alert('Error', 'Failed to delete item');
    } finally {
      setConfirmVisible(false);
      setDeleteTargetId(null);
    }
  };

  /** Closes the item sheet and opens the edit form for that item (owner only). */
  const handleEditItem = (item: GiftItemUI) => {
    setSelectedItem(null);
    navigation.navigate('EditItem', { listId, itemId: item.id });
  };

  /** Claims or releases an item and records which one happened. */
  const handleClaimToggle = async (itemId: string, currentClaimer: string | null) => {
    const succeeded = await handleToggleClaim(itemId, currentClaimer);
    if (succeeded) {
      const action = currentClaimer === currentUserId ? 'unclaimed' : 'claimed';
      HapticsService.claimToggled(action);
      posthog?.capture('item_claim_toggled', { action });
    }
  };
  // Header: a mute bell for everyone, plus "Edit" for the owner or "Leave"
  // for someone the list was shared with.
  useEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <MuteButton target="list" id={listId} />
          {isOwner ? (
            <TouchableOpacity
              onPress={() => navigation.navigate('ListEdit', { listId })}
              style={{ marginRight: 15 }}
              accessibilityRole="button"
              accessibilityLabel="Edit list"
            >
              <FontAwesome5 name="edit" size={18} color={colors.primary} />
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              onPress={() => setLeaveVisible(true)}
              style={{ marginRight: 15 }}
              accessibilityRole="button"
              accessibilityLabel="Leave list"
            >
              <FontAwesome5 name="sign-out-alt" size={18} color={colors.danger} />
            </TouchableOpacity>
          )}
        </View>
      ),
    });
  }, [listId, isOwner, navigation, colors.primary, colors.danger]);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <ThemePattern />
      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <FlatList
          data={visibleItems}
          keyExtractor={(item) => item.id}
          ListHeaderComponent={
            hasPriorities || availableTags.length > 0 ? (
              <View style={styles.controls}>
                {hasPriorities && (
                  <View style={styles.controlRow} accessibilityRole="radiogroup" accessibilityLabel="Sort items">
                    <Text style={[styles.controlLabel, { color: colors.textDim }]}>Sort</Text>
                    {([['added', 'Date Added'], ['priority', 'Priority']] as const).map(([value, label]) => (
                      <FilterChip
                        key={value}
                        label={label}
                        selected={sort === value}
                        onPress={() => chooseSort(value)}
                        testID={`sort-${value}`}
                        colors={colors}
                      />
                    ))}
                  </View>
                )}
                {availableTags.length > 0 && (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.controlRow}
                    accessibilityRole="radiogroup"
                    accessibilityLabel="Filter by tag"
                  >
                    <FilterChip
                      label="All"
                      selected={!activeTag}
                      onPress={() => chooseTag(null)}
                      testID="tag-filter-all"
                      colors={colors}
                    />
                    {availableTags.map((tag) => (
                      <FilterChip
                        key={tag}
                        label={tag}
                        selected={activeTag === tag}
                        onPress={() => chooseTag(tag)}
                        testID={`tag-filter-${tag}`}
                        colors={colors}
                      />
                    ))}
                  </ScrollView>
                )}
              </View>
            ) : null
          }
          contentContainerStyle={[styles.listContent, { paddingBottom: 100 }]}
          renderItem={({ item }) => (
            <GiftItemRow
                {...item}
                item={item}
                claim={(item.claimStatus || { claimedBy: '' }) as ItemClaim}
                onPress={() => {
                  posthog?.capture('item_viewed', { is_owner: isOwner, claimed: Boolean(item.claimStatus?.claimedBy) });
                  setSelectedItem(item);
                }}
                onDelete={handleDeletePress}
                currentUserId={currentUserId}
                isOwner={isOwner}
                onToggleClaim={handleClaimToggle}
            />
          )}
          ListEmptyComponent={
            <View style={styles.emptyState}>
              {activeTag && items.length > 0 ? (
                <>
                  <Text style={[styles.emptyText, { color: colors.textDim }]}>No items tagged {activeTag}.</Text>
                  <TouchableOpacity onPress={() => chooseTag(null)} accessibilityRole="button" style={{ marginTop: 10 }}>
                    <Text style={[styles.emptyText, { color: colors.primary, fontWeight: '600' }]}>Show All Items</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <Text style={[styles.emptyText, { color: colors.textDim }]}>No items in this list yet.</Text>
              )}
            </View>
          }
        />
      )}

      {isOwner && (
        <TouchableOpacity 
          style={[styles.fab, { backgroundColor: colors.primary }]}
          onPress={() => navigation.navigate('AddItem', { listId: listId })}
        >
          <FontAwesome5 name="plus" size={20} color={colors.onPrimary} style={{ marginRight: 8 }} />
          <Text style={styles.fabText}>Add Item</Text>
        </TouchableOpacity>
      )}

      <ConfirmationModal
        visible={confirmVisible}
        title="Delete Item?"
        message="It will be removed from this list for everyone it's shared with. This can't be undone."
        confirmText="Delete"
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmVisible(false)}
      />

      <ConfirmationModal
        visible={leaveVisible}
        title="Leave List"
        message="You'll stop seeing this list, and anything you've claimed on it will be released. You can rejoin later with its share code."
        confirmText="Leave"
        onConfirm={handleConfirmLeave}
        onCancel={() => setLeaveVisible(false)}
      />

      <ItemDetailModal
        item={selectedItem}
        isOwner={isOwner}
        currentUserId={currentUserId}
        onClose={() => setSelectedItem(null)}
        onToggleClaim={handleClaimToggle}
        onEdit={handleEditItem}
        onDelete={(item) => {
          setSelectedItem(null);
          handleDeletePress(item.id);
        }}
      />
    </SafeAreaView>
  );
};

/** A sort or tag-filter chip above the items: one choice in a group. */
function FilterChip({ label, selected, onPress, testID, colors }: {
  label: string;
  selected: boolean;
  onPress: () => void;
  testID: string;
  colors: ThemeColors;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      testID={testID}
      style={[
        chipStyles.chip,
        { borderColor: selected ? colors.primary : colors.border, backgroundColor: selected ? colors.primary : colors.card },
      ]}
    >
      <Text style={[chipStyles.text, { color: selected ? colors.onPrimary : colors.text }]} numberOfLines={1}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

const chipStyles = StyleSheet.create({
  chip: { borderWidth: 1, borderRadius: 16, paddingVertical: 6, paddingHorizontal: 12, maxWidth: 180 },
  text: { fontSize: 13, fontWeight: '600' },
});

/** Styles for this screen, built from the active theme's colors. */
const createStyles = (colors: ThemeColors) => StyleSheet.create({
  container: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  listContent: { padding: 16 },
  emptyState: { marginTop: 50, alignItems: 'center' },
  emptyText: { fontSize: 16 },
  controls: { gap: 10, marginBottom: 12 },
  controlRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  controlLabel: { fontSize: 13, fontWeight: '600', marginRight: 2 },
  fab: {
    position: 'absolute', bottom: 30, right: 30, width: 120, height: 50, 
    borderRadius: 25, justifyContent: 'center', alignItems: 'center', 
    flexDirection: 'row', elevation: 5, shadowColor: colors.shadow, 
    shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.25, shadowRadius: 3.84,
  },
  fabText: { color: colors.onPrimary, fontWeight: 'bold', fontSize: 16 }
});

