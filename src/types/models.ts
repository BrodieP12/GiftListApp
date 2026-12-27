import type { NotificationPreferences } from './notifications';

/**
 * Domain model definitions for the Gift List app.
 *
 * These interfaces mirror the shape of rows returned from Supabase (see
 * src/api/supabase.ts) after they have been mapped from snake_case database
 * columns to camelCase application fields by the service layer. They are the
 * single source of truth for what a "user", "gift list", "item", "claim",
 * "friend", etc. looks like anywhere in the app.
 */

/**
 * An authenticated app user and their profile/compliance data.
 *
 * Business rules:
 * - `uid` is the Supabase auth user id and is used as the foreign key for
 *   ownership/ authorship everywhere else in the schema (lists, items,
 *   friends, messages).
 * - `minorProtection` and `legalAcceptance` exist to satisfy child-privacy
 *   and GDPR/consent requirements: a user under the minimum age must have
 *   `minorProtection.isMinor` set and a `parentEmail` on file, and every
 *   user must accept terms/privacy before using list-sharing features.
 * - `isPremium` is reserved for paid features (none ship yet). Only admin
 *   code can change it; the `protect_profile_flags` trigger (migration 010)
 *   ignores client writes.
 */
export interface User {
  uid: string;
  email: string;
  /** The username: unique (ignoring case), used by friends to find you. */
  displayName: string;
  givenName: string;
  familyName: string;
  photoURL: string | null;
  birthday: string | null; // ISO date string
  isPremium: boolean;
  createdAt: string | null; // ISO date string
  preferredRetailers?: string[];
  notificationPreferences?: NotificationPreferences;
  /**
   * Refine details every time they are filled in from a link, on all lists
   * (a list can override it). `null`: not chosen yet, so the app asks once.
   */
  autoRefineDetails?: boolean | null;
  /**
   * The user turned off "Share usage data" (Settings › Privacy). Accounts of
   * children under 13 are never tracked, whatever this says.
   */
  analyticsOptOut?: boolean;
  /**
   * "Always tell people what I gave" (Settings › Privacy): once the day is
   * over, a list's owner is told without asking each time (migration 036).
   */
  shareGiftsGiven?: boolean;

  /** Child-safety/compliance fields required before a minor can use sharing features. */
  minorProtection: {
    isMinor: boolean;
    parentEmail: string;
  };

  /** Consent/compliance tracking required for GDPR and terms-of-service acceptance. */
  legalAcceptance: {
    termsAccepted: boolean;
    privacyAccepted: boolean;
    acceptanceDate: string | null;
    isEUUser: boolean;
    gdprApplies: boolean;
    acceptedDataProcessing: boolean;
  };
}

/**
 * A gift wish-list owned by a single user and optionally shared with others.
 *
 * Business rules:
 * - `ownerId` identifies the only user who may edit the list's items or
 *   delete the list; other users interact with it only via claims.
 * - `isPrivate` lists are visible only to the owner; non-private lists can
 *   be joined by anyone who has the `shareCode`.
 * - `shareCode` is a short, human-shareable code (see ListService) used to
 *   let friends find and view a list without needing a direct invite link.
 */
/** Someone a list is shared with. */
export interface ListMember {
  userId: string;
  /** The day the owner celebrates with them ("YYYY-MM-DD"); null means the occasion's day. */
  celebrateOn: string | null;
}

/** What a list's occasion is; see `GiftList.occasionKind`. */
export type OccasionKind = 'birthday' | 'christmas' | 'wedding' | 'baby' | 'anniversary' | 'other';

export interface GiftList {
  id: string;
  ownerId: string;
  title: string;
  isPrivate: boolean;
  isArchived: boolean;
  archivedAt?: string| null;
  shareCode?: string | null;
  inheritStorePreferences?: boolean;
  preferredRetailers?: string[] | null;
  /** This list's "refine every time" choice; `null` uses the account setting. */
  autoRefineDetails?: boolean | null;
  /** The list's cover photo (stored in item-images after moderation), or null. */
  coverPhotoUrl?: string | null;
  /** What the list is for (#19, migration 026); null when it has no date. */
  occasionKind?: OccasionKind | null;
  /** The occasion's day as "YYYY-MM-DD"; for a yearly one, any year's (e.g. a birth date). */
  occasionDate?: string | null;
  /** It comes round every year, so countdowns and reminders aim at the next one. */
  occasionRepeats?: boolean;
  /** Remind people on the list 2 weeks and 3 days before, if they haven't claimed anything. */
  occasionReminders?: boolean;
  /**
   * On a list shared with you: the day you celebrate it with the owner, when
   * they set one just for you (migration 035). Null means the occasion's day.
   */
  celebrateOn?: string | null;
  createdAt: string | null;
  updatedAt?: string | null;
}

/**
 * A single wishlist item belonging to a `GiftList`.
 *
 * Business rules:
 * - `listId` ties the item to its parent list; items are always fetched
 *   scoped to a list, never globally.
 * - `substitutions` tells gift-givers whether the list owner is OK
 *   receiving a similar-but-not-identical item (e.g. different color/size).
 * - `price`/`imageUris`/`url` are optional enrichment fields, some of which
 *   may be auto-populated from a retailer link via RetailerService.
 * - `imageUris` are the item's photos in order (at most 6, migration 017);
 *   `imageUri` is the first one, the cover.
 * - `priority` and `tags` (migration 020) are set by the owner for the
 *   people buying: how much they want it, and labels to filter the list by.
 *   Changing them doesn't count as changing the item for anyone who claimed
 *   it (see `isChangedSinceClaimed`).
 */
export interface GiftItem {
  id: string;
  listId: string;
  name: string;
  description?: string;
  price?: number | null;
  imageUri?: string | null;
  imageUris?: string[];
  url?: string | null;
  substitutions: boolean;
  /** How much the owner wants it; `null` when they haven't said. */
  priority?: ItemPriority | null;
  /** Labels such as "Books" (at most 10, see `constants/itemTags`). */
  tags?: string[];
  createdAt: string | null;
  updatedAt?: string | null;
}

/**
 * How much the owner wants an item: `high` is "Must Have", `medium`
 * "Would Love" and `low` "Nice to Have" (see `constants/itemPriority`).
 */
export type ItemPriority = 'high' | 'medium' | 'low';

/**
 * Records that a specific user has claimed (intends to buy) a gift item.
 *
 * Business rules:
 * - Exactly one active claim may exist per item at a time — claiming an
 *   already-claimed item is rejected by ClaimService.
 * - `listOwnerId` is denormalized onto the claim so the list owner can be
 *   excluded from seeing claim status on their own list (a gift list owner
 *   must never see who claimed what on their own list, to preserve the
 *   surprise).
 * - `claimedBy` is who intends to purchase/gift the item; only that user
 *   (or an admin flow) may unclaim it.
 * - `stage` (migration 024): Reserved, then Bought, then Delivered. Only
 *   the claimer can move it. Reservations made with `autoRelease` get one
 *   reminder after 10 days and are released 4 days later if still not bought.
 */
export interface ItemClaim {
  itemId: string;
  claimedBy: string;
  listOwnerId: string;
  claimedAt: string | null;
  stage?: ClaimStage;
  boughtAt?: string | null;
  deliveredAt?: string | null;
  /** Whether an unbought reservation is released automatically. */
  autoRelease?: boolean;
}

/** How far a claimed gift has got. */
export type ClaimStage = 'reserved' | 'bought' | 'delivered';

/**
 * A `GiftItem` enriched with the current viewer's claim status.
 *
 * Used purely for UI rendering — `claimStatus` is `null`/`undefined` when
 * the item is unclaimed or when the viewer is the list owner (who must not
 * see claim state, per the "no spoilers for the owner" rule above).
 */
export interface GiftItemUI extends GiftItem {
  claimStatus?: ItemClaim | null;
}

/**
 * User-submitted feedback (bug report, feature request, or general note),
 * captured in-app via FeedbackModal/FeedbackService and reviewed out-of-band.
 */
export interface Feedback {
  id: string;
  userId: string;
  userEmail: string;
  text: string;
  type: 'bug' | 'feature' | 'general';
  createdAt: string | null;
}

/**
 * Lifecycle states of a friend request.
 * `pending` -> request sent, awaiting the recipient's response.
 * `accepted` -> both users are now friends and can see shared lists/message.
 * `declined` -> recipient rejected the request; it should not be re-shown.
 */
export type FriendStatus = 'pending' | 'accepted' | 'declined';

/**
 * A directed friend relationship/request between two users.
 *
 * Business rules:
 * - `userId` is the requester, `friendId` is the recipient; the row is the
 *   canonical record of the request regardless of who initiated it.
 * - `profile` is not stored in the database — it is populated client-side
 *   by FriendService when listing friends, by joining against `UserProfile`
 *   so the UI doesn't need a second round trip.
 */
export interface Friend {
  id: string;
  userId: string;
  friendId: string;
  status: FriendStatus;
  createdAt: string | null;
  // Populated when fetching friend list
  profile?: UserProfile;
}

/**
 * The public-facing subset of a `User`'s profile — safe to expose to other
 * users (friends, conversation participants, list share views) without
 * leaking private/compliance fields like `legalAcceptance` or `birthday`.
 */
export interface UserProfile {
  id: string;
  email: string;
  /** The username (see `User.displayName`). */
  displayName: string;
  givenName: string;
  familyName: string;
  photoURL: string | null;
  preferredRetailers?: string[];
}

/**
 * A direct-message thread between two or more users.
 *
 * Business rules:
 * - `participants` are resolved `UserProfile`s, not raw ids, so the UI can
 *   render avatars/names without extra lookups.
 * - `lastMessage` is a denormalized preview used for conversation list
 *   rows; it is not the source of truth for full message history (see
 *   `Message` / MessageService).
 */
export interface Conversation {
  id: string;
  createdAt: string | null;
  participants: UserProfile[];
  lastMessage?: Message | null;
  /**
   * `direct`: two friends. `group`: a named chat someone made. `list`: the
   * givers' chat of a shared list, which its owner can never see (migration
   * 025). Missing on servers before 025, so read it as `direct`.
   */
  kind?: ConversationKind;
  /** A group chat's name. */
  title?: string | null;
  /** The list a givers' chat belongs to. */
  listId?: string | null;
  listTitle?: string | null;
  /** Who owns that list, so the chat can say they can't see it. */
  listOwnerId?: string | null;
}

/** What kind of chat a `Conversation` is; see `Conversation.kind`. */
export type ConversationKind = 'direct' | 'group' | 'list' | 'gift' | 'exchange';

/**
 * Something shared into a chat. The database fills it in from the real item
 * or list when the message is sent, so it never holds who claimed what.
 */
export interface MessageCard {
  kind: 'item' | 'list';
  /** The item's or list's id. */
  id: string;
  listId: string;
  listTitle: string | null;
  ownerId: string;
  /** Items only. */
  name?: string | null;
  price?: number | null;
  imageUri?: string | null;
  /** Lists only. */
  ownerName?: string | null;
  itemCount?: number | null;
}

/** A single chat message within a `Conversation`. */
export interface Message {
  id: string;
  conversationId: string;
  senderId: string;
  content: string;
  createdAt: string | null;
  /** An item or list shared in the message. */
  card?: MessageCard | null;
  /**
   * True when `content` is only the stand-in text written for older app
   * versions ("Shared an item: …"), so a card bubble can leave it out.
   */
  contentIsFallback?: boolean;
}
