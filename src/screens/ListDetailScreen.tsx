import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, SafeAreaView, ActivityIndicator, Alert, TextInput
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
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
import { ClaimStage, GiftItemUI, GiftList, ItemClaim } from '../types/models';
import { FeatureFlags, useFlag } from '../hooks/useFlag';
import { ConfirmationModal } from '../components/modals/Confirmation';
import { ListService } from '../services/ListService';
import { posthog } from '../config/posthog';
import { HapticsService } from '../services/HapticsService';
import { MuteButton } from '../components/common/MuteButton';
import { OccasionHeader } from '../components/lists/OccasionHeader';
import { ShareGiftsCard } from '../components/lists/ShareGiftsCard';
import { GroupGift, GroupGiftService } from '../services/GroupGiftService';
import { SendToChatSheet } from '../components/messages/SendToChatSheet';
import { CardToSend, MessageService, cardFallbackText } from '../services/MessageService';
import { UserService } from '../services/UserService';
import { isPresetTag, tagsInUse } from '../constants/itemTags';
import { applyItemView, itemCountLabel, ItemSort, PriceDirection } from '../utils/itemFilters';
import { useItemInsights } from '../hooks/useItemInsights';
import { FadeIn, Reveal, RotatingChevron } from '../components/common/Motion';
import { goToConversation } from '../navigation/goToConversation';
import { useListAddress } from '../navigation/webLinking';

/** What the "Show" chips limit the list to: everything, a tag, unclaimed items, or broken links. */
type ItemFilter = { kind: 'all' } | { kind: 'tag'; tag: string } | { kind: 'unclaimed' } | { kind: 'broken' };

/** Where the owner's "When's the day?" card remembers being closed, per list. */
export const occasionPromptKey = (listId: string) => `occasionPrompt:${listId}`;

/** Where the owner's "links may not work" banner remembers being closed, per list. */
export const brokenBannerKey = (listId: string) => `brokenLinksBanner:${listId}`;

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
 * Finding things (#1, #8), for everyone looking at the list:
 * - A search box over names, descriptions, tags and shops, and beside it a
 *   "Filter" button that opens a panel, so the choices take no room
 *   until wanted. The button shows how many choices are active.
 * - In the panel, sort chips once there's something to sort by: "Date
 *   Added", "Priority" (Must Have first) and "Price" (tap again to flip
 *   cheapest/dearest first; items with no price always last); and "Show"
 *   chips: All, Unclaimed (people buying only, since the owner never sees
 *   claims), Broken links (owner, see below) and each tag in use. A choice
 *   that stops applying (its tag removed, say) stops filtering.
 * - The item count ("4 items", or "2 of 4 items" with "Clear" while
 *   something is hidden).
 * None of this is saved.
 *
 * With `dead-link-detection` on, the owner gets one banner when links look
 * broken ("2 links may not work"), whose Review shows just those items. It
 * can be closed, and stays closed until another link breaks.
 */
type Props = StackScreenProps<AppStackParamList, 'ListDetail'>;

/** Screen showing one list's items; see the file comment above. */
export const ListDetailScreen = ({ route, navigation }: Props) => {
  const { listId, ownerId, shareCode } = route.params;
  useListAddress(navigation, listId, shareCode);
  const { user } = useAuth();
  const { colors } = useAppTheme();
  const styles = createStyles(colors);

  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [confirmVisible, setConfirmVisible] = useState(false);
  const [selectedItem, setSelectedItem] = useState<GiftItemUI | null>(null);
  const [leaveVisible, setLeaveVisible] = useState(false);
  const [sort, setSort] = useState<ItemSort>('added');
  const [priceDirection, setPriceDirection] = useState<PriceDirection>('low');
  const [filter, setFilter] = useState<ItemFilter>({ kind: 'all' });
  const [search, setSearch] = useState('');
  // Whether the sort and filter panel is open.
  const [toolsOpen, setToolsOpen] = useState(false);
  // The broken links the owner closed the banner for (sorted ids), once read.
  const [bannerClosedFor, setBannerClosedFor] = useState<string | null | undefined>(undefined);

  const currentUserId = user?.uid ?? '';
  const isOwner = currentUserId === ownerId;

  // Item list + claim-toggle logic extracted into useListDetail; notably it
  // only subscribes to claim data when !isOwner (see hook + comment above),
  // which is what actually keeps claims hidden from the list owner.
  // Reserved / Bought / Delivered in place of Claim (the claim-stages flag).
  const claimStages = useFlag(FeatureFlags.claimStages);
  const emailTracking = useFlag(FeatureFlags.emailTracking);
  const { items, loading, handleToggleClaim, handleSetStage, claimerNames = {} } = useListDetail(
    ownerId, listId, isOwner, currentUserId, claimStages
  );
  // The givers' chat (group-chats flag) and "Send in a chat" (chat-cards flag).
  const groupChats = useFlag(FeatureFlags.groupChats);
  const chatCards = useFlag(FeatureFlags.chatCards);
  const [chatCard, setChatCard] = useState<CardToSend | null>(null);
  const [ownerFirstName, setOwnerFirstName] = useState<string | null>(null);

  // The list itself, for its occasion (the occasions flag); reloaded when the
  // screen comes back from list settings.
  const occasionsOn = useFlag(FeatureFlags.occasions);
  const thankYousOn = useFlag(FeatureFlags.thankYous);
  // Group gifts on this list (the group-gifts flag; never for the owner).
  const groupGiftsOn = useFlag(FeatureFlags.groupGifts) && !isOwner;
  const [listInfo, setListInfo] = useState<GiftList | null>(null);
  // The days the owner celebrates with particular people; a member only gets their own.
  const [memberDates, setMemberDates] = useState<(string | null)[]>([]);
  const [occasionPromptClosed, setOccasionPromptClosed] = useState(true);
  useEffect(() => {
    if (!occasionsOn) return;
    let live = true;
    const load = () => {
      ListService.getList?.(listId)
        .then((l) => { if (live) setListInfo(l); })
        .catch(() => { /* no countdown, nothing else lost */ });
      ListService.getMembers?.(listId)
        .then((members) => { if (live) setMemberDates(members.map((m) => m.celebrateOn)); })
        .catch(() => { /* the list's own day is shown */ });
    };
    load();
    if (isOwner) {
      AsyncStorage.getItem(occasionPromptKey(listId))
        .then((v) => { if (live) setOccasionPromptClosed(v === 'closed'); })
        .catch(() => {});
    }
    const unsubscribe = navigation.addListener?.('focus', load);
    return () => { live = false; unsubscribe?.(); };
  }, [occasionsOn, listId, isOwner, navigation]);

  /** Closes the "When's the day?" card on this list for good. */
  const closeOccasionPrompt = () => {
    setOccasionPromptClosed(true);
    AsyncStorage.setItem(occasionPromptKey(listId), 'closed').catch(() => {});
    posthog?.capture('occasion_prompt_closed');
  };

  // The owner's first name, for "Sam will see this item…" when sending to
  // them, and "Sam's birthday" in calendars.
  useEffect(() => {
    if ((!chatCards && !occasionsOn && !groupGiftsOn) || isOwner) return;
    let live = true;
    UserService.getUserProfiles([ownerId])
      .then(([owner]) => { if (live) setOwnerFirstName(owner?.givenName || owner?.displayName || null); })
      .catch(() => { /* the sheet falls back to "The list's owner" */ });
    return () => { live = false; };
  }, [chatCards, occasionsOn, groupGiftsOn, isOwner, ownerId]);

  /** Opens this list's givers' chat, making it the first time anyone does. */
  const openGiversChat = async () => {
    try {
      const conversationId = await MessageService.openListChat(listId);
      posthog?.capture('givers_chat_opened', { source: 'list' });
      goToConversation(navigation, conversationId);
    } catch (error: any) {
      Alert.alert('Couldn’t open the chat', error?.message || 'Please try again.');
    }
  };

  const [groupGifts, setGroupGifts] = useState<Map<string, GroupGift>>(new Map());
  const loadGroupGifts = useCallback(() => {
    if (!groupGiftsOn) return;
    GroupGiftService.forList(listId)
      .then(setGroupGifts)
      .catch((error) => CrashLogger.error(error, 'ListDetail.loadGroupGifts'));
  }, [groupGiftsOn, listId]);
  // Reloaded on focus and whenever a reservation on the list changes.
  const claimKey = items.map((i) => `${i.id}:${i.claimStatus?.claimedBy ?? ''}:${i.claimStatus?.stage ?? ''}`).join(',');
  useEffect(loadGroupGifts, [loadGroupGifts, claimKey]);
  useEffect(() => navigation.addListener?.('focus', loadGroupGifts), [navigation, loadGroupGifts]);
  const openChat = (conversationId: string) =>
    goToConversation(navigation, conversationId);

  /** Opens "Send in a chat" for the whole list. */
  const sendListToChat = async () => {
    const list = await ListService.getList(listId).catch(() => null);
    setChatCard({ kind: 'list', id: listId, fallback: cardFallbackText('list', list?.title ?? '') });
  };
  // The open item as it is now, so the sheet follows live changes such as
  // its stage moving on.
  const openItem = selectedItem ? items.find((i) => i.id === selectedItem.id) ?? selectedItem : null;

  const insights = useItemInsights(items);
  const availableTags = useMemo(() => tagsInUse(items), [items]);
  const hasPriorities = items.some((item) => item.priority);
  const hasPrices = items.some((item) => item.price && item.price > 0);
  const anyClaimed = !isOwner && items.some((item) => item.claimStatus?.claimedBy);
  const brokenIds = insights.deadLinks && isOwner ? insights.brokenIds : null;
  const brokenCount = brokenIds ? items.filter((item) => brokenIds.has(item.id)).length : 0;
  // Keeps the banner's wording steady while it slides away after the last link is fixed.
  const lastBrokenCount = useRef(0);
  if (brokenCount > 0) lastBrokenCount.current = brokenCount;
  const bannerCount = brokenCount || lastBrokenCount.current;
  const brokenSignature = brokenIds ? [...brokenIds].sort().join(',') : '';

  // The chosen filter while it still applies (a tag spelled as its chip is).
  const activeTag =
    filter.kind === 'tag'
      ? availableTags.find((tag) => tag.toLowerCase() === filter.tag.toLowerCase()) ?? null
      : null;
  const activeFilter: ItemFilter =
    filter.kind === 'tag' ? (activeTag ? { kind: 'tag', tag: activeTag } : { kind: 'all' })
    : filter.kind === 'unclaimed' ? (anyClaimed ? filter : { kind: 'all' })
    : filter.kind === 'broken' ? (brokenCount > 0 ? filter : { kind: 'all' })
    : filter;
  const activeSort: ItemSort =
    (sort === 'priority' && !hasPriorities) || (sort === 'price' && !hasPrices) ? 'added' : sort;

  const visibleItems = useMemo(
    () =>
      applyItemView(items, {
        sort: activeSort,
        priceDirection,
        tag: activeTag,
        unclaimedOnly: activeFilter.kind === 'unclaimed',
        onlyIds: activeFilter.kind === 'broken' ? brokenIds : null,
        search,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, activeSort, priceDirection, activeTag, activeFilter.kind, brokenIds, search]
  );
  const isFiltered = activeFilter.kind !== 'all' || search.trim() !== '';

  useEffect(() => {
    if (!isOwner) return;
    AsyncStorage.getItem(brokenBannerKey(listId))
      .then((v) => setBannerClosedFor(v))
      .catch(() => setBannerClosedFor(null));
  }, [isOwner, listId]);
  const showBrokenBanner =
    brokenCount > 0 && bannerClosedFor !== undefined && bannerClosedFor !== brokenSignature && activeFilter.kind !== 'broken';

  /** Chooses an order; tapping Price again flips cheapest/dearest first. */
  const chooseSort = (next: ItemSort) => {
    if (next === activeSort && next !== 'price') return;
    const direction = next === 'price' && activeSort === 'price' ? (priceDirection === 'low' ? 'high' : 'low') : priceDirection;
    setSort(next);
    setPriceDirection(direction);
    posthog?.capture('list_items_sorted', {
      sort: next,
      ...(next === 'price' ? { direction } : {}),
      is_owner: isOwner,
    });
  };

  /** Limits the list (tapping the chosen chip again, or All, shows everything). */
  const chooseFilter = (next: ItemFilter) => {
    const same =
      next.kind === activeFilter.kind && (next.kind !== 'tag' || (activeFilter.kind === 'tag' && activeFilter.tag === next.tag));
    const chosen: ItemFilter = same ? { kind: 'all' } : next;
    setFilter(chosen);
    if (chosen.kind === 'tag') posthog?.capture('list_items_filtered', { preset_tag: isPresetTag(chosen.tag), is_owner: isOwner });
    else if (chosen.kind !== 'all') posthog?.capture('list_items_filtered', { filter: chosen.kind, is_owner: isOwner });
  };

  /** Shows everything again. */
  const clearFilters = () => {
    setFilter({ kind: 'all' });
    setSearch('');
  };

  /** Closes the broken-links banner until another link breaks. */
  const closeBrokenBanner = () => {
    setBannerClosedFor(brokenSignature);
    AsyncStorage.setItem(brokenBannerKey(listId), brokenSignature).catch(() => {});
    posthog?.capture('broken_links_banner_closed', { count: brokenCount });
  };

  /** Searches once someone stops typing for a moment, so it isn't one event per letter. */
  useEffect(() => {
    if (!search.trim()) return;
    const timer = setTimeout(() => posthog?.capture('list_items_searched', { is_owner: isOwner }), 1500);
    return () => clearTimeout(timer);
  }, [search, isOwner]);

  const sortChoices: [ItemSort, string][] = [
    ['added', 'Date Added'],
    ...(hasPriorities ? ([['priority', 'Priority']] as [ItemSort, string][]) : []),
    ...(hasPrices ? ([['price', 'Price']] as [ItemSort, string][]) : []),
  ];
  const showSort = items.length > 1 && sortChoices.length > 1;
  const showFilters = availableTags.length > 0 || anyClaimed || brokenCount > 0;
  const showTools = showSort || showFilters;
  // Choices in effect besides the defaults, for the button's badge.
  const activeChoices = (activeSort !== 'added' ? 1 : 0) + (activeFilter.kind !== 'all' ? 1 : 0);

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
      posthog?.capture('item_claim_toggled', { action, stages: claimStages });
    }
  };

  /** Moves the viewer's claim on an item to a stage (bought, delivered). */
  const handleStageChange = async (itemId: string, stage: ClaimStage) => {
    if (!handleSetStage) return;
    const succeeded = await handleSetStage(itemId, stage);
    if (succeeded) {
      HapticsService.claimToggled('claimed');
      posthog?.capture('claim_stage_changed', { stage });
    }
  };

  /** The first name of whoever claimed an item, if known. */
  const claimerNameOf = (item: GiftItemUI | null) => {
    const by = item?.claimStatus?.claimedBy;
    return by ? claimerNames[by] || null : null;
  };
  // Header: a mute bell for everyone, plus "Edit" for the owner or "Leave"
  // for someone the list was shared with.
  useEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <MuteButton target="list" id={listId} />
          {chatCards && (
            <TouchableOpacity
              onPress={sendListToChat}
              style={{ marginRight: 15 }}
              accessibilityRole="button"
              accessibilityLabel="Send list in a chat"
              testID="send-list-to-chat"
            >
              <FontAwesome5 name="paper-plane" size={17} color={colors.primary} />
            </TouchableOpacity>
          )}
          {groupChats && !isOwner && (
            <TouchableOpacity
              onPress={openGiversChat}
              style={{ marginRight: 15 }}
              accessibilityRole="button"
              accessibilityLabel="Givers’ chat"
              accessibilityHint="Chat with the other people giving. The list’s owner can’t see it."
              testID="givers-chat"
            >
              <FontAwesome5 name="comments" size={18} color={colors.primary} />
            </TouchableOpacity>
          )}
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
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the handlers only read listId
  }, [listId, isOwner, navigation, colors.primary, colors.danger, groupChats, chatCards]);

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
            <>
            {occasionsOn && listInfo && (
              <OccasionHeader
                list={isOwner ? listInfo : { ...listInfo, celebrateOn: memberDates[0] }}
                memberDates={isOwner ? memberDates : undefined}
                isOwner={isOwner}
                ownerName={isOwner ? null : ownerFirstName}
                onAddDate={isOwner ? () => navigation.navigate('ListEdit', { listId }) : undefined}
                promptClosed={occasionPromptClosed}
                onClosePrompt={closeOccasionPrompt}
                onWhoGaveWhat={isOwner && thankYousOn ? () => navigation.navigate('WhoGaveWhat', { listId }) : undefined}
              />
            )}
            {!isOwner && thankYousOn && occasionsOn && listInfo?.occasionDate && (
              // A new listInfo arrives each time the screen is shown, which reloads the card.
              <ShareGiftsCard listId={listId} ownerName={ownerFirstName} refreshKey={listInfo} />
            )}
            {items.length > 0 ? (
              <View style={styles.controls}>
                <Reveal visible={showBrokenBanner}>
                  <View
                    style={[styles.banner, { backgroundColor: colors.dangerBg, borderColor: colors.dangerBorder }]}
                    testID="broken-links-banner"
                  >
                    <FontAwesome5 name="unlink" size={14} color={colors.dangerText} style={{ marginRight: 10 }} />
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.bannerTitle, { color: colors.dangerText }]}>
                        {bannerCount === 1 ? '1 link may not work' : `${bannerCount} links may not work`}
                      </Text>
                      <Text style={[styles.bannerText, { color: colors.dangerText }]}>
                        The shop may have moved or removed {bannerCount === 1 ? 'this item' : 'these items'}.
                      </Text>
                    </View>
                    <TouchableOpacity
                      onPress={() => {
                        posthog?.capture('broken_links_reviewed', { count: brokenCount });
                        setSearch('');
                        setFilter({ kind: 'broken' });
                      }}
                      accessibilityRole="button"
                      hitSlop={8}
                      testID="broken-links-review"
                    >
                      <Text style={[styles.bannerAction, { color: colors.dangerText }]}>Review</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={closeBrokenBanner}
                      accessibilityRole="button"
                      accessibilityLabel="Close"
                      hitSlop={10}
                      style={{ marginLeft: 12 }}
                      testID="broken-links-close"
                    >
                      <FontAwesome5 name="times" size={14} color={colors.dangerText} />
                    </TouchableOpacity>
                  </View>
                </Reveal>

                {(items.length > 1 || showTools) && (
                  <View style={styles.toolsRow}>
                    {items.length > 1 && (
                      <View style={[styles.search, { backgroundColor: colors.card, borderColor: colors.border }]}>
                        <FontAwesome5 name="search" size={13} color={colors.textDim} style={{ marginRight: 8 }} />
                        <TextInput
                          value={search}
                          onChangeText={setSearch}
                          placeholder="Search items"
                          placeholderTextColor={colors.placeholder}
                          style={[styles.searchInput, { color: colors.text }]}
                          returnKeyType="search"
                          autoCorrect={false}
                          accessibilityLabel="Search items"
                          testID="item-search"
                        />
                        {search !== '' && (
                          <FadeIn rise={0}>
                            <TouchableOpacity onPress={() => setSearch('')} accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={10} testID="item-search-clear">
                              <FontAwesome5 name="times-circle" solid size={14} color={colors.textDim} />
                            </TouchableOpacity>
                          </FadeIn>
                        )}
                      </View>
                    )}
                    {showTools && (
                      <TouchableOpacity
                        onPress={() => {
                          if (!toolsOpen) posthog?.capture('list_tools_opened', { is_owner: isOwner });
                          setToolsOpen(!toolsOpen);
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={`Sort and filter${activeChoices ? `, ${activeChoices} on` : ''}`}
                        accessibilityState={{ expanded: toolsOpen }}
                        style={[
                          styles.toolsBtn,
                          {
                            borderColor: activeChoices || toolsOpen ? colors.primary : colors.border,
                            backgroundColor: toolsOpen ? colors.primary : colors.card,
                          },
                        ]}
                        testID="list-tools-toggle"
                      >
                        <FontAwesome5 name="sliders-h" size={13} color={toolsOpen ? colors.onPrimary : colors.primary} />
                        <Text style={[styles.toolsText, { color: toolsOpen ? colors.onPrimary : colors.primary }]}>
                          Filter
                        </Text>
                        {activeChoices > 0 && (
                          <View style={[styles.badge, { backgroundColor: toolsOpen ? colors.onPrimary : colors.primary }]}>
                            <Text style={[styles.badgeText, { color: toolsOpen ? colors.primary : colors.onPrimary }]}>{activeChoices}</Text>
                          </View>
                        )}
                        <RotatingChevron open={toolsOpen} color={toolsOpen ? colors.onPrimary : colors.primary} />
                      </TouchableOpacity>
                    )}
                  </View>
                )}

                <Reveal visible={toolsOpen && showTools}>
                  <View style={[styles.panel, { backgroundColor: colors.card, borderColor: colors.border }]} testID="list-tools-panel">
                    {showSort && (
                      <>
                        <Text style={[styles.panelLabel, { color: colors.textDim }]}>Sort by</Text>
                        <View style={styles.chipWrap} accessibilityRole="radiogroup" accessibilityLabel="Sort items">
                          {sortChoices.map(([value, label]) => (
                            <FilterChip
                              key={value}
                              label={label}
                              selected={activeSort === value}
                              onPress={() => chooseSort(value)}
                              testID={`sort-${value}`}
                              colors={colors}
                              icon={value === 'price' && activeSort === 'price' ? (priceDirection === 'low' ? 'arrow-up' : 'arrow-down') : undefined}
                              accessibilityLabel={
                                value === 'price'
                                  ? activeSort === 'price'
                                    ? `Price, ${priceDirection === 'low' ? 'lowest' : 'highest'} first. Tap to flip.`
                                    : 'Price, lowest first'
                                  : undefined
                              }
                            />
                          ))}
                        </View>
                      </>
                    )}
                    {showFilters && (
                      <>
                        <Text style={[styles.panelLabel, { color: colors.textDim }]}>Show</Text>
                        <View style={styles.chipWrap} accessibilityRole="radiogroup" accessibilityLabel="Show">
                          <FilterChip
                            label="All"
                            selected={activeFilter.kind === 'all'}
                            onPress={() => chooseFilter({ kind: 'all' })}
                            testID="tag-filter-all"
                            colors={colors}
                          />
                          {anyClaimed && (
                            <FilterChip
                              label="Unclaimed"
                              selected={activeFilter.kind === 'unclaimed'}
                              onPress={() => chooseFilter({ kind: 'unclaimed' })}
                              testID="filter-unclaimed"
                              colors={colors}
                            />
                          )}
                          {brokenCount > 0 && (
                            <FilterChip
                              label="Broken links"
                              selected={activeFilter.kind === 'broken'}
                              onPress={() => chooseFilter({ kind: 'broken' })}
                              testID="filter-broken"
                              colors={colors}
                            />
                          )}
                          {availableTags.map((tag) => (
                            <FilterChip
                              key={tag}
                              label={tag}
                              selected={activeTag === tag}
                              onPress={() => chooseFilter({ kind: 'tag', tag })}
                              testID={`tag-filter-${tag}`}
                              colors={colors}
                            />
                          ))}
                        </View>
                      </>
                    )}
                  </View>
                </Reveal>

                <View style={styles.countRow}>
                  <Text style={[styles.count, { color: colors.textDim }]} testID="item-count">
                    {isOwner ? 'Your list · ' : ''}{itemCountLabel(visibleItems.length, items.length)}
                  </Text>
                  {isFiltered && (
                    <FadeIn rise={0}>
                      <TouchableOpacity onPress={clearFilters} accessibilityRole="button" accessibilityLabel="Clear search and filters" hitSlop={8} testID="clear-filters">
                        <Text style={[styles.count, { color: colors.primary }]}>Clear</Text>
                      </TouchableOpacity>
                    </FadeIn>
                  )}
                </View>
              </View>
            ) : null}
            </>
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
                insights={insights}
                claimStages={claimStages}
                claimerName={claimerNameOf(item)}
                onSetStage={handleStageChange}
                groupGift={groupGiftsOn ? groupGifts.get(item.id) ?? null : null}
            />
          )}
          ListEmptyComponent={
            <View style={styles.emptyState}>
              {isFiltered && items.length > 0 ? (
                <>
                  <Text style={[styles.emptyText, { color: colors.textDim }]}>
                    {search.trim()
                      ? 'No items match your search.'
                      : activeTag
                        ? `No items tagged ${activeTag}.`
                        : activeFilter.kind === 'unclaimed'
                          ? 'Everything has been claimed.'
                          : 'No items to show.'}
                  </Text>
                  <TouchableOpacity onPress={clearFilters} accessibilityRole="button" style={{ marginTop: 10 }} testID="show-all-items">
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
        item={openItem}
        isOwner={isOwner}
        currentUserId={currentUserId}
        onClose={() => setSelectedItem(null)}
        onToggleClaim={handleClaimToggle}
        onEdit={handleEditItem}
        onDelete={(item) => {
          setSelectedItem(null);
          handleDeletePress(item.id);
        }}
        insights={insights}
        claimStages={claimStages}
        emailTracking={emailTracking}
        claimerName={claimerNameOf(openItem)}
        onSetStage={handleStageChange}
        onSendToChat={chatCards
          ? (item) => setChatCard({ kind: 'item', id: item.id, fallback: cardFallbackText('item', item.name) })
          : undefined}
        groupGifts={groupGiftsOn}
        groupGift={openItem && groupGiftsOn ? groupGifts.get(openItem.id) ?? null : null}
        ownerName={ownerFirstName}
        onGroupGiftChanged={loadGroupGifts}
        onOpenChat={openChat}
      />
      <SendToChatSheet
        visible={!!chatCard}
        userId={currentUserId}
        card={chatCard}
        ownerId={ownerId}
        ownerName={ownerFirstName}
        onClose={() => setChatCard(null)}
      />
    </SafeAreaView>
  );
};

/** A sort or tag-filter chip above the items: one choice in a group. */
function FilterChip({ label, selected, onPress, testID, colors, icon, accessibilityLabel }: {
  label: string;
  selected: boolean;
  onPress: () => void;
  testID: string;
  colors: ThemeColors;
  /** A small icon after the label (the price sort's direction). */
  icon?: string;
  accessibilityLabel?: string;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={accessibilityLabel}
      testID={testID}
      style={[
        chipStyles.chip,
        { borderColor: selected ? colors.primary : colors.border, backgroundColor: selected ? colors.primary : colors.card },
      ]}
    >
      <Text style={[chipStyles.text, { color: selected ? colors.onPrimary : colors.text }]} numberOfLines={1}>
        {label}
      </Text>
      {icon && <FontAwesome5 name={icon} size={10} color={selected ? colors.onPrimary : colors.text} style={{ marginLeft: 5 }} />}
    </TouchableOpacity>
  );
}

const chipStyles = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 16, paddingVertical: 6, paddingHorizontal: 12, maxWidth: 180 },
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
  count: { fontSize: 13, fontWeight: '600' },
  countRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  toolsRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  search: { flex: 1, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, height: 40 },
  toolsBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, height: 40 },
  toolsText: { fontSize: 14, fontWeight: '600' },
  badge: { minWidth: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 },
  badgeText: { fontSize: 11, fontWeight: '700' },
  panel: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 8 },
  panelLabel: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  searchInput: { flex: 1, fontSize: 15, paddingVertical: 0 },
  banner: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, padding: 12 },
  bannerTitle: { fontSize: 14, fontWeight: '700' },
  bannerText: { fontSize: 12, marginTop: 2 },
  bannerAction: { fontSize: 14, fontWeight: '700' },
  fab: {
    position: 'absolute', bottom: 30, right: 30, width: 120, height: 50, 
    borderRadius: 25, justifyContent: 'center', alignItems: 'center', 
    flexDirection: 'row', elevation: 5, shadowColor: colors.shadow, 
    shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.25, shadowRadius: 3.84,
  },
  fabText: { color: colors.onPrimary, fontWeight: 'bold', fontSize: 16 }
});

