import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, TouchableOpacity, Alert, Modal, Pressable } from 'react-native';
import { FlatList } from 'react-native-gesture-handler';
import { useAuth } from '../hooks/useAuth';
import { useLists } from '../hooks/useLists';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';
import { ThemePattern } from '../theme/decor/ThemePattern';
import { GiftList } from '../types/models';
import { StackNavigationProp } from '@react-navigation/stack';
import { RouteProp } from '@react-navigation/native';
import { AppStackParamList } from '../navigation/AppNavigator';
import { Button } from '../components/common/Button';
import { CreateListModal } from '../components/modals/CreateList';
import { ShareCodeModal } from '../components/modals/ShareCodeModal';
import { sharerNameFor } from '../services/ShareService';
import { JoinListModal } from '../components/modals/JoinListModal';
import { FontAwesome5 } from '@expo/vector-icons';
import { GiftListRow } from '../components/lists/GiftListRow';
import { ConfirmationModal } from '../components/modals/Confirmation';
import { CrashLogger } from '../services/LoggingService';
import { posthog } from '../config/posthog';
import { FeatureFlags, useFlag } from '../hooks/useFlag';
import { MessageService } from '../services/MessageService';
import { PostHogLogger } from '../services/PostHogLogger';
import { ExchangeService, ExchangeSummary, exchangeIsCurrent, exchangeSubtitle } from '../services/ExchangeService';
import { ExchangeForm } from '../components/exchanges/ExchangeForm';
import { goToConversation } from '../navigation/goToConversation';

/**
 * DashboardScreen
 * ---------------------------------------------------------------------------
 * The "My Lists" home screen and landing tab of the app. Shows two sections:
 * lists the current user owns ("My Lists") and lists they've joined via a
 * share code ("Shared With Me"). Lets the user create a new list, join an
 * existing one by code, or delete one of their own lists.
 *
 * Navigation:
 * - Route: `AppStackParamList['Dashboard']`, no params.
 * - Tapping a list row navigates to `ListDetail` with
 *   `{ listId: item.id, ownerId: item.ownerId }`.
 *
 * Data/business rules:
 * - Backed by `useLists(user?.uid)`, which merges two realtime Supabase
 *   subscriptions (`listenToOwnedLists`, `listenToSharedLists`); `loading`
 *   only clears once both have reported in at least once.
 * - Only the owner of a list sees a delete affordance on its row
 *   (`item.ownerId === user?.uid`); shared/joined lists cannot be deleted by
 *   non-owners from this screen.
 * - Joining a list is done purely by a 7-character share code (uppercased
 *   and capped at 7 chars in the join modal) via `ListService.joinListByCode`
 *   -> the `join_list_by_code` Supabase RPC, which performs the actual
 *   membership check/insert server-side.
 */
type DashboardNavProp = StackNavigationProp<AppStackParamList, 'Dashboard'>;
type DashboardRouteProp = RouteProp<AppStackParamList, 'Dashboard'>;

/**
 * My Lists: the user's own lists and lists shared with them, with
 * create/join/archive/delete. `joinCode` (from an invite link, see
 * `InviteLinks`) opens the Join modal with that code filled in.
 */
export const DashboardScreen = ({ navigation, route }: { navigation: DashboardNavProp; route?: DashboardRouteProp }) => {
  const groupChats = useFlag(FeatureFlags.groupChats);
  const occasionsOn = useFlag(FeatureFlags.occasions);
  const secretSanta = useFlag(FeatureFlags.secretSanta);
  const { user } = useAuth();
  const { ownedLists, sharedLists, loading, createList, archiveList, deleteList, joinList } = useLists(user?.uid);
  const { colors } = useAppTheme();
  const styles = createStyles(colors);

  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [createLoading, setCreateLoading] = useState(false);
  const [shareCodeModalVisible, setShareCodeModalVisible] = useState(false);
  const [pendingShareCode, setPendingShareCode] = useState('');
  const [pendingShareTitle, setPendingShareTitle] = useState('');

  const [joinModalVisible, setJoinModalVisible] = useState(false);
  const [joinLoading, setJoinLoading] = useState(false);
  const [inviteCode, setInviteCode] = useState<string | undefined>(undefined);

  /** The user's own list with this share code, if it is one of theirs. */
  const ownListWithCode = (code: string) => {
    const wanted = code.trim().toUpperCase();
    return ownedLists.find((list) => list.shareCode?.toUpperCase() === wanted);
  };

  /** Tells the owner they can't join their own list, and offers to open it. */
  const showOwnListNotice = (list: GiftList, source: 'link' | 'code') => {
    posthog?.capture('join_own_list_blocked', { source });
    Alert.alert('That’s your list', `You can’t join a list you own. “${list.title}” is already in My Lists.`, [
      { text: 'OK', style: 'cancel' },
      { text: 'Open list', onPress: () => navigation.navigate('ListDetail', { listId: list.id, ownerId: list.ownerId }) },
    ]);
  };

  // An invite link was opened: offer to join that list (joining is still a tap).
  // Waits for the user's lists so a link to one of their own lists says so
  // instead of offering to join it.
  const joinCodeParam = route?.params?.joinCode;
  useEffect(() => {
    if (!joinCodeParam || loading) return;
    navigation.setParams({ joinCode: undefined });
    const own = ownListWithCode(joinCodeParam);
    if (own) {
      showOwnListNotice(own, 'link');
      return;
    }
    setInviteCode(joinCodeParam);
    setJoinModalVisible(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joinCodeParam, loading, navigation]);

  // Gift exchanges (the secret-santa flag): shown above the lists, and the
  // + button offers to start one.
  const [exchanges, setExchanges] = useState<ExchangeSummary[]>([]);
  const [plusMenu, setPlusMenu] = useState(false);
  const [exchangeForm, setExchangeForm] = useState(false);
  useEffect(() => {
    if (!secretSanta) return;
    const load = () => {
      ExchangeService.mine()
        .then((all) => setExchanges(all.filter((x) => exchangeIsCurrent(x))))
        .catch((error) => CrashLogger.error(error, 'DashboardScreen.loadExchanges'));
    };
    load();
    return navigation.addListener?.('focus', load);
  }, [secretSanta, navigation]);

  const [archiveDeleteTargetId, setArchiveDeleteTargetId] = useState<string | null>(null);
  const [confirmDeleteVisible1, setConfirmDeleteVisible1] = useState(false);
  const [confirmDeleteVisible2, setConfirmDeleteVisible2] = useState(false);

  /**
   * Creates a new gift list owned by the current user via
   * `useLists().createList` -> `ListService.createList`.
   *
   * If the list is created as sharable, the server generates a random
   * 7-character share code, which we immediately show the user in a
   * dedicated modal (`ShareCodeModal`) since it's their only chance to see
   * it right after creation without navigating into ListEdit.
   */
  const handleCreateList = async (name: string, isSharable: boolean) => {
    setCreateLoading(true);
    try {
      const result = await createList(name, isSharable);
      posthog?.capture('list_created', { is_shareable: isSharable });
      PostHogLogger.info('gift list created', { is_shareable: isSharable });
      setCreateModalVisible(false);
      if (result.shareCode) {
        setPendingShareCode(result.shareCode);
        setPendingShareTitle(name);
        setShareCodeModalVisible(true);
      }
    } catch (error) {
      CrashLogger.error(error, 'DashboardScreen.createList');
      Alert.alert('Error', (error as Error).message || 'Failed to create list');
    } finally {
      setCreateLoading(false);
    }
  };

  /**
   * Joins a shared list by its share code, entered by the user in the "Join
   * a List" modal. The code is trimmed and force-uppercased (share codes are
   * generated as uppercase alphanumeric — see `ListService.generateShareCode`)
   * before being sent to `ListService.joinListByCode`. An invalid/unknown
   * code surfaces the server's error message (or a generic fallback) rather
   * than failing silently.
   */
  /** Opens a list's givers' chat (made on first use) in the Messages tab. */
  const openGiversChat = async (listId: string) => {
    try {
      const conversationId = await MessageService.openListChat(listId);
      posthog?.capture('givers_chat_opened', { source: 'join' });
      goToConversation(navigation, conversationId);
    } catch (error) {
      Alert.alert('Couldn’t open the chat', (error as Error).message || 'Please try again.');
    }
  };

  const handleJoinList = async (code: string) => {
    if (!code.trim()) return;
    const own = ownListWithCode(code);
    if (own) {
      setJoinModalVisible(false);
      setInviteCode(undefined);
      showOwnListNotice(own, 'code');
      return;
    }
    setJoinLoading(true);
    try {
      // The same box takes gift exchange codes; a code that isn't one is a list's.
      if (secretSanta) {
        const exchangeId = await ExchangeService.join(code);
        if (exchangeId) {
          posthog?.capture('exchange_joined');
          setJoinModalVisible(false);
          setInviteCode(undefined);
          navigation.navigate('Exchange', { exchangeId });
          return;
        }
      }
      const { listId } = await joinList(code.trim().toUpperCase());
      posthog?.capture('list_joined');
      setJoinModalVisible(false);
      setInviteCode(undefined);
      if (groupChats) {
        // Offer the givers' chat straight away; the owner never sees it.
        Alert.alert('Joined!', 'You now have access to that list. Want to chat with the others giving? The list’s owner can’t see that chat.', [
          { text: 'Not now', style: 'cancel' },
          { text: 'Open givers’ chat', onPress: () => void openGiversChat(listId) },
        ]);
      } else {
        Alert.alert('Joined!', 'You now have access to that list.');
      }
    } catch (error) {
      Alert.alert('Error', (error as Error).message || 'Invalid share code.');
    } finally {
      setJoinLoading(false);
    }
  };


  // Stages a list for deletion and opens the confirmation modal; the actual
  // delete only happens in handleConfirmDelete after the user confirms, to
  // avoid an accidental tap destroying a list (deletion is irreversible and
  // cascades to its items/claims server-side).
  const handleDeletePress = (id: string) => {
    setArchiveDeleteTargetId(id);
    setConfirmDeleteVisible1(true);
  };

  /** Archives the list chosen in the archive-or-delete prompt. */
  const handleConfirmArchive = async () => {
    if(!archiveDeleteTargetId) return;
    try {
      await archiveList(archiveDeleteTargetId);
      posthog?.capture('list_archived');
    } catch (error) {
      CrashLogger.error(error, 'DashboardScreen.archiveList');
      Alert.alert('Error', 'Failed to archive list');
    } finally {
      setConfirmDeleteVisible1(false);
      setArchiveDeleteTargetId(null);
    }
  }

  /** Permanently deletes the list chosen in the archive-or-delete prompt. */
  const handleConfirmDelete = async () => {
    if (!archiveDeleteTargetId) return;
    try {
      await deleteList(archiveDeleteTargetId);
      posthog?.capture('list_deleted');
    } catch (error) {
      CrashLogger.error(error, 'DashboardScreen.deleteList');
      Alert.alert('Error', 'Failed to delete list');
    } finally {
      setConfirmDeleteVisible1(false);
      setArchiveDeleteTargetId(null);
    }
  };


  /** Renders one list row. */
  const renderList = ({ item }: { item: GiftList }) => (
    <GiftListRow
      list={item}
      onPress={() => navigation.navigate('ListDetail', { listId: item.id, ownerId: item.ownerId })}
      onDelete={item.ownerId === user?.uid ? handleDeletePress : undefined}
      showOccasion={occasionsOn}
    />
  );

  /** A row of the dashboard: a section header, an exchange or a list. */
  type SectionItem =
    | { type: 'header'; label: string }
    | { type: 'list'; data: GiftList }
    | { type: 'exchange'; data: ExchangeSummary }
    | { type: 'empty'; label: string };

  const sections: SectionItem[] = [];

  if (secretSanta && exchanges.length > 0) {
    sections.push({ type: 'header', label: 'Gift exchanges' });
    exchanges.forEach((x) => sections.push({ type: 'exchange', data: x }));
  }

  sections.push({ type: 'header', label: 'My Lists' });
  if (ownedLists.length === 0) {
    sections.push({ type: 'empty', label: 'No lists yet. Tap + to create one!' });
  } else {
    ownedLists.forEach(l => sections.push({ type: 'list', data: l }));
  }

  if (sharedLists.length > 0) {
    sections.push({ type: 'header', label: 'Shared With Me' });
    sharedLists.forEach(l => sections.push({ type: 'list', data: l }));
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ThemePattern />
      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <FlatList
          data={sections}
          keyExtractor={(item) => item.type === 'list' || item.type === 'exchange' ? `${item.type}-${item.data.id}` : `${item.type}-${item.label}`}
          contentContainerStyle={styles.listContent}
          renderItem={({ item }) => {
            if (item.type === 'header') {
              return <Text style={[styles.sectionTitle, { color: colors.text }]}>{item.label}</Text>;
            }
            if (item.type === 'empty') {
              return <Text style={[styles.empty, { color: colors.textDim }]}>{item.label}</Text>;
            }
            if (item.type === 'exchange') {
              const x = item.data;
              return (
                <TouchableOpacity
                  style={[styles.exchange, { backgroundColor: colors.card, borderColor: colors.border }]}
                  onPress={() => navigation.navigate('Exchange', { exchangeId: x.id })}
                  accessibilityRole="button"
                  testID={`exchange-row-${x.id}`}
                >
                  <View style={[styles.exchangeIcon, { backgroundColor: colors.primary }]}>
                    <FontAwesome5 name="user-secret" size={16} color={colors.onPrimary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.exchangeName, { color: colors.text }]} numberOfLines={1}>{x.name}</Text>
                    <Text style={{ color: colors.textDim, fontSize: 13 }} numberOfLines={1}>{exchangeSubtitle(x)}</Text>
                  </View>
                  <Text style={{ color: x.status === 'drawn' ? colors.primary : colors.textDim, fontSize: 12, fontWeight: '700' }}>
                    {x.status === 'drawn' ? 'See who you got' : 'Waiting for the draw'}
                  </Text>
                </TouchableOpacity>
              );
            }
            return renderList({ item: item.data });
          }}
        />
      )}

      {/* FABs */}
      <TouchableOpacity
        style={[styles.fab, { backgroundColor: colors.primary, right: 24 }]}
        onPress={() => (secretSanta ? setPlusMenu(true) : setCreateModalVisible(true))}
        accessibilityRole="button"
        accessibilityLabel={secretSanta ? 'Create a list or a gift exchange' : 'Create a list'}
        testID="dashboard-plus"
      >
        <FontAwesome5 name="plus" size={22} color={colors.onPrimary} />
      </TouchableOpacity>

      <TouchableOpacity
        style={[styles.fab, { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, right: 90 }]}
        onPress={() => setJoinModalVisible(true)}
        accessibilityRole="button"
        accessibilityLabel="Join a list with a code"
      >
        <FontAwesome5 name="sign-in-alt" size={20} color={colors.primary} />
      </TouchableOpacity>

      {/* The + menu, with gift exchanges on. */}
      <Modal visible={plusMenu} transparent animationType="fade" onRequestClose={() => setPlusMenu(false)}>
        <Pressable style={[styles.menuBackdrop, { backgroundColor: colors.overlay }]} onPress={() => setPlusMenu(false)}>
          <View style={[styles.menu, { backgroundColor: colors.card }]} testID="plus-menu">
            {[
              { icon: 'list', label: 'New gift list', id: 'plus-list', onPress: () => setCreateModalVisible(true) },
              { icon: 'user-secret', label: 'Start a gift exchange', id: 'plus-exchange', onPress: () => setExchangeForm(true) },
              { icon: 'sign-in-alt', label: 'Join with a code', id: 'plus-join', onPress: () => setJoinModalVisible(true) },
            ].map((o) => (
              <TouchableOpacity
                key={o.id}
                style={styles.menuRow}
                onPress={() => { setPlusMenu(false); o.onPress(); }}
                accessibilityRole="button"
                testID={o.id}
              >
                <FontAwesome5 name={o.icon} size={15} color={colors.primary} style={{ width: 22 }} />
                <Text style={{ color: colors.text, fontSize: 16, fontWeight: '600' }}>{o.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </Pressable>
      </Modal>

      <ExchangeForm
        visible={exchangeForm}
        onClose={() => setExchangeForm(false)}
        onSave={async (v) => {
          const exchangeId = await ExchangeService.create(v.name, v.budget, v.giftDate);
          posthog?.capture('exchange_created', { has_budget: v.budget !== null, has_date: v.giftDate !== null });
          navigation.navigate('Exchange', { exchangeId });
        }}
      />

      <CreateListModal
        visible={createModalVisible}
        onClose={() => setCreateModalVisible(false)}
        onCreate={handleCreateList}
        loading={createLoading}
      />

      <ShareCodeModal
        visible={shareCodeModalVisible}
        shareCode={pendingShareCode}
        listTitle={pendingShareTitle}
        sharerName={sharerNameFor(user)}
        onClose={() => setShareCodeModalVisible(false)}
      />

      {/* Join by Share Code Modal */}
      <JoinListModal
        visible={joinModalVisible}
        onClose={() => { setJoinModalVisible(false); setInviteCode(undefined); }}
        onJoin={handleJoinList}
        loading={joinLoading}
        initialCode={inviteCode}
        acceptsExchanges={secretSanta}
      />

      <ConfirmationModal
        visible={confirmDeleteVisible1}
        title="Archive or Delete List?"
        message="Archiving hides the list from you and everyone it's shared with. You can bring it back from Settings › Archived Lists. Deleting removes the list and its items for you and everyone it's shared with, for good."
        type="danger"
        buttons={[
          {text: 'Archive', onPress: () => handleConfirmArchive() },
          {text: 'Delete for Good', variant: 'danger', onPress: () => handleConfirmDelete() },
          {text: 'Cancel', variant: 'cancel', onPress: () => setConfirmDeleteVisible1(false)}
        ]}
      />
    </View>
  );
};

/** Styles for this screen, built from the active theme's colors. */
const createStyles = (colors: ThemeColors) => StyleSheet.create({
  container: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  listContent: { padding: 20, paddingBottom: 120 },
  sectionTitle: { fontSize: 20, fontWeight: '800', marginTop: 16, marginBottom: 8 },
  empty: { textAlign: 'center', marginVertical: 20 },
  exchange: {
    flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 14,
    padding: 12, marginBottom: 10,
  },
  exchangeIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  exchangeName: { fontSize: 16, fontWeight: '700' },
  menuBackdrop: { flex: 1, justifyContent: 'flex-end', alignItems: 'flex-end', padding: 24, paddingBottom: 100 },
  menu: { borderRadius: 14, paddingVertical: 6, minWidth: 240, elevation: 8 },
  menuRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 14, paddingHorizontal: 16 },
  fab: {
    position: 'absolute', bottom: 30, width: 56, height: 56, borderRadius: 28,
    justifyContent: 'center', alignItems: 'center', elevation: 6,
    shadowColor: colors.shadow, shadowOpacity: 0.2, shadowRadius: 6, shadowOffset: { width: 0, height: 3 },
  },
});
