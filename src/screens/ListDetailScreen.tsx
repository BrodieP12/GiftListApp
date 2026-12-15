import React, { useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, SafeAreaView, ActivityIndicator, Alert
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
import { MuteButton } from '../components/common/MuteButton';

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

  const currentUserId = user?.uid ?? '';
  const isOwner = currentUserId === ownerId;

  // Item list + claim-toggle logic extracted into useListDetail; notably it
  // only subscribes to claim data when !isOwner (see hook + comment above),
  // which is what actually keeps claims hidden from the list owner.
  const { items, loading, handleToggleClaim } = useListDetail(
    ownerId, listId, isOwner, currentUserId
  );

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
      posthog?.capture('item_claim_toggled', {
        action: currentClaimer === currentUserId ? 'unclaimed' : 'claimed',
      });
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
          data={items}
          keyExtractor={(item) => item.id}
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
              <Text style={[styles.emptyText, { color: colors.textDim }]}>No items in this list yet.</Text>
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

/** Styles for this screen, built from the active theme's colors. */
const createStyles = (colors: ThemeColors) => StyleSheet.create({
  container: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  listContent: { padding: 16 },
  emptyState: { marginTop: 50, alignItems: 'center' },
  emptyText: { fontSize: 16 },
  fab: {
    position: 'absolute', bottom: 30, right: 30, width: 120, height: 50, 
    borderRadius: 25, justifyContent: 'center', alignItems: 'center', 
    flexDirection: 'row', elevation: 5, shadowColor: colors.shadow, 
    shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.25, shadowRadius: 3.84,
  },
  fabText: { color: colors.onPrimary, fontWeight: 'bold', fontSize: 16 }
});

