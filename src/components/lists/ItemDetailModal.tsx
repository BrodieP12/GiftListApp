/**
 * ItemDetailModal.tsx
 *
 * Bottom-sheet modal showing full detail for a single gift item (swipeable
 * photos, name, price, description, substitutions badge, external link with
 * a copy-link button, and a claim/unclaim button) — an expanded view compared to the compact
 * {@link GiftItemRow} used in list rows. Presence of `item` (non-null)
 * controls the modal's visibility, so the parent screen conditionally
 * renders this by passing the selected item or `null`.
 *
 * Also shows the item's priority ("Must Have" etc.) and all of its tags, and
 * when it was added.
 *
 * Shares the same "owner never sees claims" business rule as GiftItemRow:
 * the claim button is only rendered when `isOwner` is false. The owner gets
 * an "Edit Item" button instead. Someone who claimed the item is told when
 * the owner changed it after they claimed it.
 *
 * With `insights` (each part behind its own flag, see useItemInsights):
 * - a note when the link looks broken, with "Update link" for the owner;
 * - a lower tracked price, the 30-day price chart and, for people buying,
 *   "Watch price";
 * - "Open on <Shop>" with the shop's icon;
 * - for people buying, "Cheaper at <Shop>" under the price when another
 *   shop has it for less (tap to open it there);
 * - "See where it's sold": a sheet of every shop selling it, with prices.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Modal, View, Text, ScrollView, TouchableOpacity,
  StyleSheet, Pressable, useWindowDimensions,
} from 'react-native';
import { PhotoCarousel } from '../common/PhotoCarousel';
import { FontAwesome5 } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { ClaimStage, GiftItemUI, ItemClaim } from '../../types/models';
import { useAppTheme, ThemeColors } from '../../theme/ThemeContext';
import { linkDomain, openItemLink } from '../../utils/url';
import { isChangedSinceClaimed } from '../../utils/claims';
import { posthog } from '../../config/posthog';
import { PRIORITY_ICONS, PRIORITY_LABELS } from '../../constants/itemPriority';
import { addedAgo } from '../../utils/time';
import { getRetailerDisplayName } from '../../constants/retailers';
import { formatMoney } from '../../utils/price';
import { droppedPrice, ItemInsights } from '../../hooks/useItemInsights';
import { RetailerIcon } from '../common/RetailerIcon';
import { PriceHistoryCard } from './PriceHistoryCard';
import { WatchPriceRow } from './WatchPrice';
import { WhereToBuyRow } from './WhereToBuy';
import { cheaperOffer } from '../../services/OffersService';
import { FadeIn } from '../common/Motion';
import { ClaimStageCard } from './ClaimStageCard';
import { GiftOrderLine } from '../orders/GiftOrderLine';
import { GoInTogether, GroupGiftCard } from './GroupGift';
import { GroupGift } from '../../services/GroupGiftService';
import { claimStatusText } from '../../utils/claimStages';

/** How long the copy button shows "Copied!" before going back to "Copy Link". */
export const COPIED_FEEDBACK_MS = 2000;

/** Props for `ItemDetailModal`. */
interface Props {
  item: GiftItemUI | null;
  isOwner: boolean;
  currentUserId: string;
  onClose: () => void;
  onToggleClaim: (itemId: string, currentClaimer: string | null) => void;
  /** Opens the edit form; only used when `isOwner` is true. */
  onEdit?: (item: GiftItemUI) => void;
  /** Starts deleting the item (the caller confirms); only used when `isOwner` is true. */
  onDelete?: (item: GiftItemUI) => void;
  /** What the server knows about the list's items (broken links, prices, other shops). */
  insights?: ItemInsights;
  /** Claim stages (the claim-stages flag): Reserve, then the "Your gift" stepper. */
  claimStages?: boolean;
  /** Order tracking (email-tracking): the order behind a gift the viewer reserved. */
  emailTracking?: boolean;
  /** First name of whoever claimed it, for "Reserved by Jordan". */
  claimerName?: string | null;
  /** Moves the viewer's own claim on to a stage. */
  onSetStage?: (itemId: string, stage: ClaimStage) => void;
  /** Opens "Send in a chat" for this item (the `chat-cards` flag). */
  onSendToChat?: (item: GiftItemUI) => void;
  /** Group gifts (the `group-gifts` flag): "Go in on it together", or the item's group gift. */
  groupGifts?: boolean;
  /** This item's group gift, if one has started. */
  groupGift?: GroupGift | null;
  /** The list owner's first name, for "Sam won't see". */
  ownerName?: string | null;
  /** Reloads the list's group gifts after a change. */
  onGroupGiftChanged?: () => void;
  /** Opens a chat (a group gift's). */
  onOpenChat?: (conversationId: string) => void;
}

/** Bottom sheet with an item's full details, link, photo and (for non-owners) claim button. */
export const ItemDetailModal = ({
  item, isOwner, currentUserId, onClose, onToggleClaim, onEdit, onDelete, insights,
  claimStages = false, emailTracking = false, claimerName, onSetStage, onSendToChat,
  groupGifts = false, groupGift = null, ownerName, onGroupGiftChanged, onOpenChat,
}: Props) => {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  // The photo shown full screen, or null when none is.
  const [expandedIndex, setExpandedIndex] = useState<number | null>(null);
  const imageExpanded = expandedIndex !== null;
  const { height: windowHeight } = useWindowDimensions();

  // True for a moment after the link is copied, so the button can say so.
  const [linkCopied, setLinkCopied] = useState(false);
  // The viewer's alert price, for the chart's dashed line.
  const [alertTarget, setAlertTarget] = useState<number | null>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setExpandedIndex(null);
    setLinkCopied(false);
    setAlertTarget(null);
  }, [item?.id]);

  // Don't let the "Copied!" timer fire after the sheet closes.
  useEffect(() => () => {
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
  }, []);

  // No item selected -> render nothing (hooks must stay above this line).
  if (!item) return null;

  const claim = item.claimStatus as ItemClaim | null;
  const isClaimed = Boolean(claim?.claimedBy);
  const isClaimedByMe = claim?.claimedBy === currentUserId;
  const changedSinceMyClaim = isClaimedByMe && isChangedSinceClaimed(item, claim);
  const displayPrice = item.price && item.price > 0 ? `$${item.price.toFixed(2)}` : 'Price not set';
  const photos = item.imageUris?.length ? item.imageUris : item.imageUri ? [item.imageUri] : [];
  const addedLabel = addedAgo(item.createdAt);
  const domain = linkDomain(item.url);
  const linkBroken = Boolean(insights?.deadLinks && insights.brokenIds.has(item.id));
  const tracking = Boolean(insights?.priceTracking && item.url);
  const latest = tracking ? insights?.latestPrices.get(item.id) : undefined;
  const lowerPrice = tracking ? droppedPrice(item, latest) : null;
  // The price now, for alerts and comparing shops: the tracked one if it's in dollars.
  const priceNow = lowerPrice ?? (item.price && item.price > 0 ? item.price : null);
  const showShop = Boolean(insights?.shopIcons && domain);
  // Only for people buying, and not once someone else has claimed it.
  const cheaper =
    insights?.comparePrices && !isOwner && !(isClaimed && !isClaimedByMe)
      ? cheaperOffer(insights.offers.get(item.id)?.offers ?? [], priceNow)
      : null;

  /** Copies the item's link and briefly shows "Copied!" on the button. */
  const copyLink = async () => {
    if (!item.url) return;
    await Clipboard.setStringAsync(item.url);
    posthog?.capture('item_url_copied', { is_owner: isOwner, domain: linkDomain(item.url) });
    setLinkCopied(true);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setLinkCopied(false), COPIED_FEEDBACK_MS);
  };


  return (
    <Modal
      visible={!!item}
      transparent
      animationType="slide"
      onRequestClose={() => (imageExpanded ? setExpandedIndex(null) : onClose())}
    >
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={[styles.sheet, { backgroundColor: colors.card }]}>
        <TouchableOpacity
          style={styles.closeBtn}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close"
          hitSlop={12}
        >
          <FontAwesome5 name="times" size={18} color={colors.textDim} />
        </TouchableOpacity>

        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          {photos.length > 0 ? (
            <PhotoCarousel
              uris={photos}
              height={220}
              style={styles.imageWrapper}
              onPressPhoto={setExpandedIndex}
              accessibilityLabel={`${item.name}, photo`}
            />
          ) : (
            <View style={[styles.imagePlaceholder, { backgroundColor: colors.background }]}>
              <FontAwesome5 name="gift" size={48} color={colors.textDim} />
            </View>
          )}

          <Text style={[styles.name, { color: colors.text }]}>{item.name}</Text>
          {lowerPrice !== null ? (
            <View style={styles.priceDrop} testID="item-price-drop">
              <Text style={[styles.price, styles.priceNow, { color: colors.success }]}>{formatMoney(lowerPrice)}</Text>
              <Text
                style={[styles.priceWas, { color: colors.textDim }]}
                accessibilityLabel={`was ${displayPrice}`}
              >
                {displayPrice}
              </Text>
            </View>
          ) : (
            <Text style={[styles.price, { color: colors.primary }]}>{displayPrice}</Text>
          )}

          {cheaper && cheaper.price !== null && (
            <FadeIn style={styles.cheaperWrap}>
            <TouchableOpacity
              style={styles.cheaper}
              onPress={() => {
                posthog?.capture('item_offer_opened', { is_owner: false, domain: cheaper.domain, cheaper: true, source: 'cheaper_line' });
                openItemLink(cheaper.url, { toolbarColor: colors.card });
              }}
              accessibilityRole="link"
              accessibilityLabel={`Cheaper at ${getRetailerDisplayName(cheaper.domain)}, ${formatMoney(cheaper.price)}. Opens the shop.`}
              testID="item-cheaper"
            >
              {insights?.shopIcons && (
                <View style={{ marginRight: 6 }}>
                  <RetailerIcon domain={cheaper.domain} size={14} fallbackColor={colors.textDim} />
                </View>
              )}
              <Text style={[styles.cheaperText, { color: colors.textDim }]}>
                Cheaper at {getRetailerDisplayName(cheaper.domain)} ·{' '}
                <Text style={{ color: colors.success, fontWeight: '700' }}>{formatMoney(cheaper.price)}</Text>
              </Text>
            </TouchableOpacity>
            </FadeIn>
          )}

          {(item.priority || (item.tags?.length ?? 0) > 0) && (
            <View style={styles.chipRow} testID="item-priority-tags">
              {item.priority && (
                <View
                  style={[styles.chip, { backgroundColor: colors.primary }]}
                  accessibilityLabel={`Priority: ${PRIORITY_LABELS[item.priority]}`}
                >
                  <FontAwesome5 name={PRIORITY_ICONS[item.priority]} solid size={11} color={colors.onPrimary} style={{ marginRight: 6 }} />
                  <Text style={[styles.chipText, { color: colors.onPrimary }]}>{PRIORITY_LABELS[item.priority]}</Text>
                </View>
              )}
              {item.tags?.map((tag) => (
                <View key={tag} style={[styles.chip, { backgroundColor: colors.surfaceMuted }]}>
                  <FontAwesome5 name="tag" size={10} color={colors.textDim} style={{ marginRight: 6 }} />
                  <Text style={[styles.chipText, { color: colors.textDim }]}>{tag}</Text>
                </View>
              ))}
            </View>
          )}

          {item.description ? (
            <Text style={[styles.description, { color: colors.textDim }]}>{item.description}</Text>
          ) : null}

          {addedLabel && (
            <Text style={[styles.addedText, { color: colors.textDim }]}>{addedLabel}</Text>
          )}

          {item.substitutions && (
            <View style={styles.badge}>
              <FontAwesome5 name="sync-alt" size={12} color={colors.successText} style={{ marginRight: 6 }} />
              <Text style={styles.badgeText}>Substitutions OK</Text>
            </View>
          )}

          {item.url && (
            <View style={styles.linkRow}>
              <TouchableOpacity
                style={[styles.linkBtn, { borderColor: colors.primary }]}
                onPress={() => {
                  posthog?.capture('item_link_opened', { source: 'item_detail', is_owner: isOwner, domain: linkDomain(item.url) });
                  openItemLink(item.url, { toolbarColor: colors.card });
                }}
                accessibilityRole="link"
                accessibilityLabel="Open item link"
              >
                {showShop ? (
                  <View style={{ marginRight: 8 }}>
                    <RetailerIcon domain={domain} size={16} fallbackColor={colors.primary} />
                  </View>
                ) : (
                  <FontAwesome5 name="external-link-alt" size={14} color={colors.primary} style={{ marginRight: 8 }} />
                )}
                <Text style={[styles.linkBtnText, { color: colors.primary }]} numberOfLines={1}>
                  {showShop && domain ? `Open on ${getRetailerDisplayName(domain)}` : 'Open Link'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.linkBtn, { borderColor: colors.primary }]}
                onPress={copyLink}
                accessibilityRole="button"
                accessibilityLabel={linkCopied ? 'Link copied' : 'Copy item link'}
                testID="copy-item-link"
              >
                <FontAwesome5
                  name={linkCopied ? 'check' : 'copy'}
                  size={14}
                  color={colors.primary}
                  style={{ marginRight: 8 }}
                />
                <Text style={[styles.linkBtnText, { color: colors.primary }]}>
                  {linkCopied ? 'Copied!' : 'Copy Link'}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {linkBroken && (
            <FadeIn style={styles.noticeWrap}>
            <View
              style={[styles.notice, { backgroundColor: colors.dangerBg, borderColor: colors.dangerBorder }]}
              testID="item-link-broken"
            >
              <FontAwesome5 name="unlink" size={14} color={colors.dangerText} style={{ marginRight: 8 }} />
              <Text style={[styles.noticeText, { color: colors.dangerText }]}>
                {isOwner
                  ? "The shop's page wasn't found on our last two checks."
                  : "This link may not work. The shop may have moved or removed it."}
              </Text>
              {isOwner && onEdit && (
                <TouchableOpacity onPress={() => onEdit(item)} accessibilityRole="button" hitSlop={8} testID="update-link">
                  <Text style={[styles.noticeAction, { color: colors.dangerText }]}>Update link</Text>
                </TouchableOpacity>
              )}
            </View>
            </FadeIn>
          )}

          {tracking && <PriceHistoryCard itemId={item.id} target={alertTarget} />}

          {tracking && !isOwner && (
            <WatchPriceRow
              itemId={item.id}
              itemName={item.name}
              currentPrice={priceNow}
              onAlertChange={(a) => setAlertTarget(a?.isActive ? a.targetPrice : null)}
            />
          )}

          {insights?.comparePrices && item.url && (
            <WhereToBuyRow
              itemId={item.id}
              itemName={item.name}
              url={item.url}
              price={priceNow}
              saved={insights.offers.get(item.id) ?? null}
              isOwner={isOwner}
              shopIcons={insights.shopIcons}
              onFound={insights.setItemOffers}
            />
          )}

          {onSendToChat && (
            <TouchableOpacity
              style={[styles.chatRow, { borderColor: colors.border }]}
              onPress={() => onSendToChat(item)}
              accessibilityRole="button"
              accessibilityLabel="Send in a chat"
              testID="send-item-to-chat"
            >
              <FontAwesome5 name="paper-plane" size={15} color={colors.textDim} style={styles.chatRowIcon} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.chatRowTitle, { color: colors.text }]}>Send in a chat</Text>
                <Text style={[styles.chatRowSub, { color: colors.textDim }]}>
                  {isOwner ? 'Share it with friends' : 'Plan it with the other givers or a friend'}
                </Text>
              </View>
              <FontAwesome5 name="chevron-right" size={12} color={colors.textDim} />
            </TouchableOpacity>
          )}

          {changedSinceMyClaim && (
            <View style={[styles.notice, { backgroundColor: colors.background, borderColor: colors.primary }]}>
              <FontAwesome5 name="info-circle" size={14} color={colors.primary} style={{ marginRight: 8 }} />
              <Text style={[styles.noticeText, { color: colors.text }]}>
                The owner changed this item after you claimed it. Check it's still what you plan to get.
              </Text>
            </View>
          )}

          {isOwner && onEdit && (
            <TouchableOpacity
              style={[styles.claimBtn, { backgroundColor: colors.primary }]}
              onPress={() => onEdit(item)}
              accessibilityRole="button"
            >
              <Text style={styles.claimBtnText}>Edit Item</Text>
            </TouchableOpacity>
          )}

          {/* Also reachable by swiping the row, but a swipe is easy to miss. */}
          {isOwner && onDelete && (
            <TouchableOpacity
              style={styles.deleteBtn}
              onPress={() => onDelete(item)}
              accessibilityRole="button"
              testID="delete-item"
            >
              <FontAwesome5 name="trash" size={14} color={colors.danger} style={{ marginRight: 8 }} />
              <Text style={[styles.deleteBtnText, { color: colors.danger }]}>Delete Item</Text>
            </TouchableOpacity>
          )}

          {!isOwner && groupGift && (
            <GroupGiftCard
              gift={groupGift}
              currentUserId={currentUserId}
              onChanged={() => onGroupGiftChanged?.()}
              onOpenChat={onOpenChat ? (id) => { onClose(); onOpenChat(id); } : undefined}
            />
          )}

          {!isOwner && !groupGift && claimStages && claim && isClaimedByMe && onSetStage && (
            <ClaimStageCard
              claim={claim}
              onSetStage={(stage) => onSetStage(item.id, stage)}
              onRelease={() => {
                onToggleClaim(item.id, claim.claimedBy);
                onClose();
              }}
            />
          )}
          {!isOwner && !groupGift && claimStages && emailTracking && claim && isClaimedByMe && (
            <GiftOrderLine itemId={item.id} stage={claim.stage} />
          )}

          {!isOwner && !groupGift && claimStages && !isClaimedByMe && (
            <TouchableOpacity
              style={[styles.claimBtn, { backgroundColor: isClaimed ? colors.border : colors.primary }]}
              onPress={() => {
                onToggleClaim(item.id, null);
                onClose();
              }}
              disabled={isClaimed}
              accessibilityRole="button"
              testID="sheet-reserve"
            >
              <Text style={[styles.claimBtnText, isClaimed && { color: colors.textDim }]}>
                {isClaimed && claim ? claimStatusText(claim, currentUserId, claimerName) : 'Reserve This Item'}
              </Text>
            </TouchableOpacity>
          )}

          {!isOwner && !groupGift && !claimStages && (
            <TouchableOpacity
              style={[
                styles.claimBtn,
                { backgroundColor: isClaimedByMe ? colors.danger : isClaimed ? colors.border : colors.primary },
              ]}
              onPress={() => {
                onToggleClaim(item.id, claim?.claimedBy ?? null);
                onClose();
              }}
              disabled={isClaimed && !isClaimedByMe}
            >
              <Text style={[styles.claimBtnText, isClaimed && !isClaimedByMe && { color: colors.textDim }]}>
                {isClaimedByMe ? 'Unclaim' : isClaimed ? 'Already Claimed' : 'Claim This Item'}
              </Text>
            </TouchableOpacity>
          )}

          {!isOwner && groupGifts && !groupGift && (!isClaimed || (isClaimedByMe && (claim?.stage ?? 'reserved') === 'reserved')) && (
            <GoInTogether
              itemId={item.id}
              itemName={item.name}
              price={priceNow}
              ownerName={ownerName}
              onStarted={() => onGroupGiftChanged?.()}
            />
          )}
        </ScrollView>
      </View>

      {imageExpanded && photos.length > 0 && (
        <View style={styles.fullscreenOverlay}>
          <TouchableOpacity
            style={styles.fullscreenClose}
            onPress={() => setExpandedIndex(null)}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Close photo"
          >
            <FontAwesome5 name="times" size={20} color={colors.onPrimary} />
          </TouchableOpacity>
          <PhotoCarousel
            uris={photos}
            height={windowHeight * 0.8}
            resizeMode="contain"
            initialIndex={expandedIndex ?? 0}
            activeDotColor={colors.onPrimary}
            style={styles.fullscreenCarousel}
            accessibilityLabel={`${item.name}, photo`}
          />
        </View>
      )}
    </Modal>
  );
};

/** Styles for this screen, built from the active theme's colors. */
const createStyles = (colors: ThemeColors) => StyleSheet.create({
  chatRow: { width: '100%', flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 12 },
  chatRowIcon: { marginRight: 12, width: 18, textAlign: 'center' },
  chatRowTitle: { fontSize: 15, fontWeight: '600' },
  chatRowSub: { fontSize: 12, marginTop: 2 },
  backdrop: {
    flex: 1,
    backgroundColor: colors.overlay,
  },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '80%',
    paddingTop: 16,
  },
  closeBtn: {
    position: 'absolute',
    top: 16,
    right: 16,
    zIndex: 10,
    padding: 8,
  },
  content: {
    padding: 20,
    paddingTop: 8,
    paddingBottom: 40,
    alignItems: 'center',
  },
  imageWrapper: {
    width: '100%',
    marginBottom: 16,
  },
  imagePlaceholder: {
    width: '100%',
    height: 160,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  name: {
    fontSize: 22,
    fontWeight: 'bold',
    textAlign: 'center',
    marginBottom: 6,
  },
  price: {
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 12,
  },
  description: {
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 16,
  },
  addedText: {
    fontSize: 12,
    marginBottom: 16,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 14,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.successBg,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    marginBottom: 16,
  },
  badgeText: {
    color: colors.successText,
    fontWeight: '600',
    fontSize: 13,
  },
  deleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    marginTop: 4,
  },
  deleteBtnText: {
    fontWeight: '600',
    fontSize: 15,
  },
  linkRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 16,
  },
  linkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 20,
  },
  linkBtnText: {
    fontWeight: '600',
    fontSize: 15,
  },
  noticeWrap: { width: '100%' },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginBottom: 12,
    width: '100%',
  },
  noticeText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
  },
  noticeAction: {
    fontSize: 14,
    fontWeight: '700',
    marginLeft: 10,
  },
  priceDrop: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    marginBottom: 12,
  },
  priceNow: {
    marginBottom: 0,
  },
  priceWas: {
    fontSize: 15,
    textDecorationLine: 'line-through',
  },
  cheaperWrap: {
    marginTop: -6,
    marginBottom: 12,
  },
  cheaper: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 32,
  },
  cheaperText: {
    fontSize: 14,
  },
  claimBtn: {
    width: '100%',
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 4,
  },
  claimBtnText: {
    color: colors.onPrimary,
    fontWeight: 'bold',
    fontSize: 16,
  },
  fullscreenOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.mediaBackdrop,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 999,
  },
  fullscreenClose: {
    position: 'absolute',
    top: 48,
    right: 20,
    zIndex: 1000,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.mediaControl,
    justifyContent: 'center',
    alignItems: 'center',
  },
  fullscreenCarousel: {
    width: '100%',
  },
});