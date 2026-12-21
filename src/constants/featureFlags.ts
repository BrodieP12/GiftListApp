/**
 * featureFlags.ts
 *
 * The keys of the PostHog feature flags the app reads (see `useFlag`). Kept
 * apart from the hook so plain modules, like the feature packs in
 * `FeaturePacks`, can name flags without importing PostHog.
 */

/** PostHog feature flags the app reads. */
export const FeatureFlags = {
  /** Event notifications: permission prompt, alerts, and the preferences screen. */
  notifications: 'notifications',
  /**
   * Photo uploads for accounts of children under 13, one flag per kind of
   * photo (no other account checks these). The server checks the same flags
   * (supabase/functions/_shared/minorPhotoFlags.ts), so keep the keys equal.
   */
  under13ProfilePhotos: 'under-13-profile-photos',
  under13ItemPhotos: 'under-13-item-photos',
  under13ListCovers: 'under-13-list-covers',
  /** "Continue with Google" on the login screen (#178); see GoogleSignInService. */
  googleSignIn: 'google-sign-in',
  /** Tappable invite links (https://gifttrack.app/list/CODE) in share messages, and opening them; see InviteLinks. */
  inviteLinks: 'invite-links',
  /** "Link may be broken" warnings from the server's link checks (#142/#165); see LinkHealthService. */
  deadLinkDetection: 'dead-link-detection',
  /** Price alerts, price history and the "Price drops" notification setting (#67/#227); see PriceTrackingService. */
  priceTracking: 'price-tracking',
  /** Shop icons and names on item links ("View on Amazon"); see RetailerIconService. */
  shopIcons: 'shop-icons',
  /** "Other shops" for an item and "Cheaper at…" hints; see OffersService. Each search spends Tavily credit. */
  comparePrices: 'compare-prices',
  /** Reserved, Bought and Delivered in place of "Claimed", with reminders and arrival pings (#2/#5/#25); see ClaimService.setStage. */
  claimStages: 'claim-stages',
  /** Named group chats and each shared list's givers' chat, which the owner can't see; see MessageService. */
  groupChats: 'group-chats',
  /** Sharing items and lists into chats as cards ("Send in a chat", the + in a chat). */
  chatCards: 'chat-cards',
  /** Occasion dates on lists, countdowns, reminders to givers and "Add to calendar" (#19/#20/#34). */
  occasions: 'occasions',
  /** After a list's day, "Who gave what" for its owner, with thank-yous (#18); see ThankYouService. */
  thankYous: 'thank-yous',
  /** Group gifts, or chip in (#73): pledges towards an item, with its own chat; see GroupGiftService. */
  groupGifts: 'group-gifts',
  /** Gift exchanges / Secret Santa (#66): join by code, the server draws names, with its own chat; see ExchangeService. */
  secretSanta: 'secret-santa',
  /** Order tracking from forwarded emails (#204, #221, #46): Deliveries; see OrderTrackingService. */
  emailTracking: 'email-tracking',
} as const;

/** The name of one feature flag. */
export type FeatureFlag = (typeof FeatureFlags)[keyof typeof FeatureFlags];
