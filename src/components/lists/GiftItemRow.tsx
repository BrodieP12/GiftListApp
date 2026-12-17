/**
 * GiftItemRow.tsx
 *
 * Renders a single gift item as a swipeable row (used inside a list's item
 * FlatList on the list detail screen). Shows the item's image/placeholder,
 * name, price, description, and optional "substitutions OK" badge, plus a
 * claim button. The store link isn't on the row: it's in the item sheet
 * ("Open on <Shop>", "See where it's sold"), which keeps rows short and
 * leaves room for the priority and tags.
 *
 * Also shows, for everyone looking at the list:
 * - the item's priority (#1): a coloured stripe down the left edge and a
 *   "Must Have" / "Would Love" / "Nice to Have" label;
 * - up to MAX_ROW_TAGS of its tags (#8), then "+N" for the rest;
 * - when it was added (#121), e.g. "Added 3 days ago";
 * - descriptions longer than DESCRIPTION_LINES lines cut short, with a
 *   "Read more" / "Show less" toggle (#150). To know whether it runs over,
 *   an invisible full copy is laid out once (again only if the description
 *   changes) and then removed, so screen readers never read it twice.
 *
 * With `insights` (each part behind its own flag, see useItemInsights), it
 * changes what's already there rather than adding badges: "Link may not
 * work" when the server found the link broken, and a lower tracked price
 * with the owner's price struck under it. Shops and their prices are left
 * to the item sheet.
 *
 * Key business rule: the list **owner** must never see who has claimed
 * their own gift items (to preserve the surprise), so the entire claim
 * button — and by extension any "claimed"/"claimed by me" state — is only
 * rendered when `isOwner` is false. The `claim` data passed in for an owner
 * view is expected to already be scrubbed upstream (see `ItemClaim` in
 * `types/models.ts`), but this component also enforces the rule locally by
 * gating the claim UI behind `!isOwner`.
 *
 * Swipe-to-delete: the row is wrapped in a `Swipeable` (from
 * react-native-gesture-handler) whose right-side reveal action calls
 * `onDelete`. It is only wired up when `isOwner` is true — non-owners have
 * no delete rights on someone else's items (the "List owner can manage
 * items" RLS policy on the `items` table would reject the request anyway),
 * so the swipe gesture is disabled for them entirely rather than revealing
 * a delete button that would just fail.
 */
import React, { useState } from 'react';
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
import {ClaimStage, GiftItem, GiftItemUI, ItemClaim} from '../../types/models';
import { useAppTheme } from '../../theme/ThemeContext';
import { ThemeColors } from '../../theme/ThemeContext';
import { posthog } from '../../config/posthog';
import { isChangedSinceClaimed } from '../../utils/claims';
import { addedAgo } from '../../utils/time';
import { PRIORITY_ICONS, PRIORITY_LABELS } from '../../constants/itemPriority';
import { ItemPriority } from '../../types/models';
import { formatMoney } from '../../utils/price';
import { droppedPrice, ItemInsights } from '../../hooks/useItemInsights';
import { FadeIn } from '../common/Motion';
import { claimStatusText, stageOf } from '../../utils/claimStages';
import { GroupGift, groupGiftLine } from '../../services/GroupGiftService';

/** Lines of description shown before "Read more". */
export const DESCRIPTION_LINES = 3;
/** Tags shown on a row; the rest are counted as "+N". */
export const MAX_ROW_TAGS = 2;

/** Colours of a priority's stripe and label. */
function priorityColors(priority: ItemPriority, colors: ThemeColors) {
  switch (priority) {
    case 'high':
      return { stripe: colors.primary, chipBg: colors.primary, chipText: colors.onPrimary, chipBorder: colors.primary };
    case 'medium':
      return { stripe: colors.primary, chipBg: 'transparent', chipText: colors.primary, chipBorder: colors.primary };
    default:
      return { stripe: colors.border, chipBg: colors.surfaceMuted, chipText: colors.textDim, chipBorder: colors.surfaceMuted };
  }
}

/**
 * Props for {@link GiftItemRow}.
 *
 * - `item`/`claim` are the underlying data; `claim` reflects the current
 *   viewer's visibility into claim state (should be empty/unclaimed-looking
 *   for the list owner — see file header).
 * - `currentUserId`/`isOwner` determine claim-button visibility and whether
 *   the claim is "mine" (togglable) vs. someone else's (locked).
 * - `onToggleClaim` claims the item if currently unclaimed by the caller, or
 *   unclaims it if the caller is already the claimer.
 * - `onDelete` is invoked when the swipe-to-delete action is used.
 * - The `*Style` props allow the parent list to override row styling.
 */
interface GiftItemRowProps extends GiftItemUI {
    item: GiftItem;
    claim: ItemClaim;

    onPress: () => void;
    onDelete: (id: string) => void;
    containerStyle?: StyleProp<ViewStyle>;
    cardStyle?: StyleProp<ViewStyle>;
    deleteActionStyle?: StyleProp<ViewStyle>;
    titleStyle?: StyleProp<ViewStyle>;
    subTitleStyle?: StyleProp<ViewStyle>;
    revealWidth?: number;

    currentUserId: string;
    isOwner: boolean;
    onToggleClaim: (itemId: string, currentClaimer: string | null) => void;
    /** What the server knows about the list's items (broken links, prices, other shops). */
    insights?: ItemInsights;
    /**
     * Claim stages (the claim-stages flag): "Reserve" and "I bought it" in
     * place of Claim/Unclaim, and a line saying where a claimed gift has got.
     */
    claimStages?: boolean;
    /** First name of whoever claimed it, for "Reserved by Jordan". */
    claimerName?: string | null;
    /** Moves the viewer's own claim on to a stage. */
    onSetStage?: (itemId: string, stage: ClaimStage) => void;
    /** This item's group gift (the `group-gifts` flag): its line replaces the claim status and buttons. */
    groupGift?: GroupGift | null;
}

/**
 * Individual Component row for a list item.
 */
export const GiftItemRow = ({ 
    item,
    claim,
    onPress,
    onDelete,
    containerStyle,
    cardStyle,
    deleteActionStyle,
    titleStyle,
    subTitleStyle,
    revealWidth = 100,
    currentUserId,
    isOwner,
    onToggleClaim,
    insights,
    claimStages = false,
    claimerName,
    onSetStage,
    groupGift = null,
}: GiftItemRowProps) => {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  // "Read more": whether the description is shown in full, whether it runs
  // past DESCRIPTION_LINES at all, and which description that was measured
  // for (see the hidden copy below).
  const [expanded, setExpanded] = useState(false);
  const [descriptionOverflows, setDescriptionOverflows] = useState(false);
  const [measuredDescription, setMeasuredDescription] = useState<string | null>(null);

  // Swipe-to-delete right-action UI, matching the pattern used by
  // GiftListRow. Only rendered for the list owner (see the Swipeable usage
  // below) — non-owners have no delete rights on someone else's items
  // (enforced server-side by the "List owner can manage items" RLS policy
  // on the `items` table), so they never even get the swipe gesture.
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
              onPress={() => onDelete(item.id)}
              accessibilityRole="button"
              accessibilityLabel={`Delete ${item.name}`}
          >
            <Animated.View style={{ transform: [{ scale }] }}>
              <FontAwesome5 name="trash" size={24} color={colors.onPrimary} />
            </Animated.View>
          </TouchableOpacity>
        </View>
    );
  };

  // Claim state is derived purely from `claim.claimedBy`. For the list
  // owner, `claim` is expected to arrive already stripped of claimer info
  // upstream, so these derived flags naturally read as "unclaimed" for them
  // — the `!isOwner` guard around the claim button below is the belt-and-
  // suspenders enforcement of the "owner never sees claims" rule.
  const isClaimed = Boolean(claim.claimedBy);
  const isClaimedByMe = claim.claimedBy === currentUserId;
  const displayPrice = item.price != undefined && item.price > 0 ? `$${item.price.toFixed(2)}` : 'Price Undetermined';

  const changedSinceMyClaim = isClaimedByMe && isChangedSinceClaimed(item, claim);
  const priority = item.priority ?? null;
  const priorityStyle = priority ? priorityColors(priority, colors) : null;
  const tags = item.tags ?? [];
  const addedLabel = addedAgo(item.createdAt);
  const linkBroken = Boolean(insights?.deadLinks && insights.brokenIds.has(item.id));
  const lowerPrice = insights?.priceTracking && item.url ? droppedPrice(item, insights.latestPrices.get(item.id)) : null;
  // With claim stages, a claimed gift says where it has got in place of
  // when it was added. Never for the owner, who sees no claims.
  const stagesShown = claimStages && !isOwner;
  const stage = stageOf(claim);
  const groupLine = !isOwner && groupGift ? groupGiftLine(groupGift) : null;
  const statusText = groupLine ?? (stagesShown && isClaimed ? claimStatusText(claim, currentUserId, claimerName) : null);
  const statusColor = groupLine ? colors.primary
    : stage === 'delivered' ? colors.successText : isClaimedByMe ? colors.primary : colors.textDim;

  /** Shows the whole description, or cuts it short again. */
  const toggleExpanded = () => {
    if (!expanded) posthog?.capture('item_description_expanded', { is_owner: isOwner });
    setExpanded(!expanded);
  };

  return (
    <View style={[styles.swipeContainer, containerStyle]}>
      <Swipeable
        renderRightActions={isOwner ? renderRightActions : undefined}
        friction={2}
        containerStyle={styles.swipeableElement}
      >
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={onPress}
          accessibilityRole="button"
          accessibilityHint="Shows the item's details"
          // Screen readers can't swipe: offer the swipe's action here.
          accessibilityActions={isOwner ? [{ name: 'delete', label: 'Delete' }] : undefined}
          onAccessibilityAction={(e) => {
            if (e.nativeEvent.actionName === 'delete') onDelete(item.id);
          }}
          style={[
            styles.card,
            { backgroundColor: colors.card, shadowColor: colors.border },
            isClaimed && !isClaimedByMe && styles.cardDimmed,
            priorityStyle && [styles.cardWithPriority, { borderLeftColor: priorityStyle.stripe }],
            cardStyle,
          ]}
        >
          {/* Image Section */}
          {item.imageUri ? (
            <View>
              <Image source={{ uri: item.imageUri }} style={styles.image} />
              {(item.imageUris?.length ?? 0) > 1 && (
                <View style={styles.photoCount} accessibilityLabel={`${item.imageUris!.length} photos`}>
                  <FontAwesome5 name="images" size={9} color={colors.onPrimary} />
                  <Text style={styles.photoCountText}>{item.imageUris!.length}</Text>
                </View>
              )}
            </View>
          ) : (
            <View style={[styles.placeholderImage, { backgroundColor: colors.background }]}>
              <FontAwesome5 name="image" size={24} color={colors.textDim} />
              <Text style={[styles.placeholderText, { color: colors.textDim }]}>No Image</Text>
            </View>
          )}

          {/* Content Section */}
          <View style={styles.contentContainer}>
            <View style={styles.headerRow}>
              <Text style={[styles.name, { color: colors.text }]} numberOfLines={2}>{item.name}</Text>
              {lowerPrice !== null ? (
                <View style={styles.priceStack} testID="row-price-drop">
                  <Text style={styles.price}>{formatMoney(lowerPrice)}</Text>
                  <Text style={[styles.priceWas, { color: colors.textDim }]} accessibilityLabel={`was ${displayPrice}`}>
                    {displayPrice}
                  </Text>
                </View>
              ) : (
                <Text style={styles.price}>{displayPrice}</Text>
              )}
            </View>

            {statusText ? (
              <FadeIn rise={0}>
                <Text style={[styles.addedText, styles.statusText, { color: statusColor }]} testID="row-claim-status">
                  {statusText}
                </Text>
              </FadeIn>
            ) : addedLabel ? (
              <Text style={[styles.addedText, { color: colors.textDim }]}>{addedLabel}</Text>
            ) : null}

            {item.description ? (
              <View style={styles.descriptionBlock}>
                <Text
                  style={[styles.description, { color: colors.textDim }]}
                  numberOfLines={expanded ? undefined : DESCRIPTION_LINES}
                  testID="item-description"
                >
                  {item.description}
                </Text>
                {/* The full description, invisible, laid out at the same
                    width so its line count tells whether "Read more" is
                    needed. (A cut-short Text reports its lines differently
                    on iOS and Android, so it can't be measured itself.)
                    Removed once measured. */}
                {measuredDescription !== item.description && (
                  <Text
                    style={[styles.description, styles.measureText]}
                    onTextLayout={(e) => {
                      setDescriptionOverflows(e.nativeEvent.lines.length > DESCRIPTION_LINES);
                      setMeasuredDescription(item.description ?? null);
                    }}
                    accessible={false}
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                    testID="item-description-measure"
                  >
                    {item.description}
                  </Text>
                )}
                {descriptionOverflows && (
                  <TouchableOpacity
                    onPress={toggleExpanded}
                    accessibilityRole="button"
                    accessibilityLabel={expanded ? 'Show less of the description' : 'Read more of the description'}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    style={styles.readMore}
                    testID="item-description-toggle"
                  >
                    <Text style={[styles.readMoreText, { color: colors.primary }]}>
                      {expanded ? 'Show less' : 'Read more'}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : null}

            <View style={styles.badgeRow}>
              {priority && priorityStyle && (
                <View
                  style={[styles.priorityChip, { backgroundColor: priorityStyle.chipBg, borderColor: priorityStyle.chipBorder }]}
                  accessibilityLabel={`Priority: ${PRIORITY_LABELS[priority]}`}
                >
                  <FontAwesome5 name={PRIORITY_ICONS[priority]} solid size={9} color={priorityStyle.chipText} style={{ marginRight: 4 }} />
                  <Text style={[styles.priorityChipText, { color: priorityStyle.chipText }]}>{PRIORITY_LABELS[priority]}</Text>
                </View>
              )}
              {tags.slice(0, MAX_ROW_TAGS).map((tag) => (
                <View key={tag} style={[styles.tagChip, { backgroundColor: colors.surfaceMuted }]}>
                  <Text style={[styles.tagChipText, { color: colors.textDim }]} numberOfLines={1}>{tag}</Text>
                </View>
              ))}
              {tags.length > MAX_ROW_TAGS && (
                <View
                  style={[styles.tagChip, { backgroundColor: colors.surfaceMuted }]}
                  accessibilityLabel={`and ${tags.length - MAX_ROW_TAGS} more tags`}
                >
                  <Text style={[styles.tagChipText, { color: colors.textDim }]}>+{tags.length - MAX_ROW_TAGS}</Text>
                </View>
              )}
              {item.substitutions && (
                <View style={styles.subBadge}>
                  <FontAwesome5 name="sync-alt" size={10} color={colors.successText} style={{ marginRight: 4 }} />
                  <Text style={styles.subBadgeText}>Substitutions OK</Text>
                </View>
              )}
              {changedSinceMyClaim && (
                <View style={[styles.changedBadge, { borderColor: colors.primary }]}>
                  <FontAwesome5 name="info-circle" size={10} color={colors.primary} style={{ marginRight: 4 }} />
                  <Text style={[styles.changedBadgeText, { color: colors.primary }]}>Changed since you claimed</Text>
                </View>
              )}
              {item.url && linkBroken && (
                <FadeIn rise={0}>
                  <View style={styles.linkContainer} testID="row-link-broken">
                    <FontAwesome5 name="unlink" size={11} color={colors.dangerText} style={{ marginRight: 4 }} />
                    <Text style={[styles.linkText, { color: colors.dangerText }]}>Link may not work</Text>
                  </View>
                </FadeIn>
              )}
            </View>

          </View>

          {/* Claim Action — hidden entirely for the list owner so they can never
              see whether/by whom an item has been claimed (spoiler prevention).
              For non-owners: unclaimed items show "Claim"; items claimed by the
              current viewer show "Unclaim" (and use the danger color to signal
              a destructive/undo action); items claimed by someone else show a
              disabled "Claimed" state. */}
          {groupLine ? null : stagesShown ? (
            // Reserve an unclaimed gift, or mark your reservation bought.
            // Everything else (delivered, releasing) is in the item sheet.
            !isClaimed ? (
              <TouchableOpacity
                style={[styles.claimBtn, { backgroundColor: colors.primary }]}
                onPress={() => onToggleClaim(item.id, null)}
                accessibilityRole="button"
                accessibilityLabel={`Reserve ${item.name}`}
                testID="row-reserve"
              >
                <Text style={styles.claimBtnText}>Reserve</Text>
              </TouchableOpacity>
            ) : isClaimedByMe && stage === 'reserved' && onSetStage ? (
              <TouchableOpacity
                style={[styles.claimBtn, { backgroundColor: colors.primary }]}
                onPress={() => onSetStage(item.id, 'bought')}
                accessibilityRole="button"
                accessibilityLabel={`Mark ${item.name} as bought`}
                testID="row-mark-bought"
              >
                <Text style={styles.claimBtnText}>I bought it</Text>
              </TouchableOpacity>
            ) : null
          ) : !isOwner && (
            <TouchableOpacity
              style={[
                styles.claimBtn,
                { backgroundColor: colors.primary },
                isClaimedByMe ? [styles.claimBtnMine, { backgroundColor: colors.danger }] : isClaimed ? styles.claimBtnTaken : null
              ]}
              onPress={() => onToggleClaim(item.id, claim.claimedBy || null)}
              disabled={isClaimed && !isClaimedByMe}
            >
              <Text style={[
                styles.claimBtnText,
                isClaimed && !isClaimedByMe && styles.claimBtnTextTaken
              ]}>
                {isClaimedByMe ? 'Unclaim' : isClaimed ? 'Claimed' : 'Claim'}
              </Text>
            </TouchableOpacity>
          )}
        </TouchableOpacity>
      </Swipeable>
    </View>
  );
};

/** Styles for this screen, built from the active theme's colors. */
const createStyles = (colors: ThemeColors) => StyleSheet.create({
  // Wraps the Swipeable so the reveal-to-delete action's rounded corners
  // and outer margin line up with the card underneath it (mirrors
  // GiftListRow's swipeContainer/swipeableElement split).
  swipeContainer: {
    marginBottom: 12,
    borderRadius: 12,
    overflow: 'hidden',
  },
  swipeableElement: {
    borderRadius: 12,
  },
  card: {
    flexDirection: 'row',
    borderRadius: 12,
    padding: 12,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 3,
    elevation: 2,
    alignItems: 'center',
  },
  cardDimmed: {
    opacity: 0.6,
  },
  cardWithPriority: {
    borderLeftWidth: 4,
  },
  image: {
    width: 70,
    height: 70,
    borderRadius: 8,
    backgroundColor: colors.surfaceMuted,
  },
  photoCount: {
    position: 'absolute', right: 4, bottom: 4, flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 5, paddingVertical: 2, borderRadius: 8, backgroundColor: colors.mediaControl,
  },
  photoCountText: { color: colors.onPrimary, fontSize: 10, fontWeight: '700', marginLeft: 3 },
  placeholderImage: {
    width: 70,
    height: 70,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  placeholderText: {
    fontSize: 10,
    marginTop: 4,
  },
  contentContainer: {
    flex: 1,
    marginLeft: 12,
    justifyContent: 'center',
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 4,
  },
  name: {
    flex: 1,
    fontSize: 16,
    fontWeight: 'bold',
    marginRight: 8,
  },
  price: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.success,
  },
  statusText: {
    fontWeight: '600',
  },
  addedText: {
    fontSize: 11,
    marginBottom: 4,
  },
  priceStack: {
    alignItems: 'flex-end',
  },
  priceWas: {
    fontSize: 12,
    textDecorationLine: 'line-through',
  },

  descriptionBlock: {
    marginBottom: 8,
  },
  description: {
    fontSize: 13,
  },
  // Off-screen copy of the description, only measured (see the component).
  measureText: {
    position: 'absolute',
    left: 0,
    right: 0,
    opacity: 0,
  },
  readMore: {
    alignSelf: 'flex-start',
    marginTop: 2,
  },
  readMoreText: {
    fontSize: 12,
    fontWeight: '600',
  },
  priorityChip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
  },
  priorityChipText: {
    fontSize: 11,
    fontWeight: '700',
  },
  tagChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
    maxWidth: 110,
  },
  tagChipText: {
    fontSize: 11,
    fontWeight: '600',
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
  },
  subBadge: {
    backgroundColor: colors.successBg,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
  },
  subBadgeText: {
    fontSize: 11,
    color: colors.successText,
    fontWeight: '600',
  },
  changedBadge: {
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
  },
  changedBadgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  linkContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  linkText: {
    fontSize: 12,
    fontWeight: '500',
  },
  claimBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 6,
    marginLeft: 10,
  },
  claimBtnMine: {
    // dynamically applied
  },
  claimBtnTaken: {
    backgroundColor: colors.border,
  },
  claimBtnText: {
    color: colors.onPrimary,
    fontWeight: 'bold',
    fontSize: 12,
  },
  claimBtnTextTaken: {
    color: colors.placeholder,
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