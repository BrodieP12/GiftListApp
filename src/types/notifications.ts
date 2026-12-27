/**
 * Notification domain models and preference types.
 */

export type NotificationEventType =
  | 'friend_request_received'
  | 'friend_request_accepted'
  | 'new_message'
  | 'shared_list_item_added'
  | 'list_member_joined'
  | 'item_claimed'
  | 'item_unclaimed'
  | 'app_update'
  | 'price_drop'
  | 'gift_delivered'
  | 'claim_reminder'
  | 'occasion_reminder'
  | 'occasion_changed'
  | 'share_ask'
  | 'thank_you'
  | 'group_gift_started'
  | 'group_gift_bought'
  | 'group_gift_cancelled'
  | 'exchange_drawn'
  | 'order_tracking';

/** How loudly a notification is shown. */
export type NotificationKind = 'urgent' | 'standard' | 'silent' | 'in_app';

/** Notification categories (which decide action buttons). */
export type NotificationCategoryId =
  | 'friend_request'
  | 'direct_message'
  | 'list_activity';

/** Action buttons a notification can have. */
export type NotificationActionId =
  | 'ACCEPT_FRIEND'
  | 'DECLINE_FRIEND'
  | 'VIEW_FRIENDS'
  | 'REPLY_MESSAGE'
  | 'OPEN_CHAT'
  | 'VIEW_LIST'
  | 'DISMISS';

/** The user's settings for one event. */
export interface NotificationEventConfig {
  enabled: boolean;
  kind: NotificationKind;
  titleTemplate: string;
  bodyTemplate: string;
  includeActions: boolean;
}

/** All of the user's notification settings. */
export interface NotificationPreferences {
  globalEnabled: boolean;
  events: Record<NotificationEventType, NotificationEventConfig>;
  /** Lists the user muted: nothing about them is notified (read by migration 011 too). */
  mutedListIds: string[];
  /** Chats the user muted. */
  mutedConversationIds: string[];
}

export type MuteTarget = 'list' | 'conversation';

/** Where tapping a notification takes the user. */
export type NotificationNavigationTarget =
  | { tab: 'FriendsTab' }
  | { tab: 'MessagesTab'; screen: 'Conversation'; params: { conversationId: string } }
  | { tab: 'ListsTab'; screen: 'ListDetail'; params: { listId: string; ownerId: string } }
  | { tab: 'ListsTab'; screen: 'Exchange'; params: { exchangeId: string } }
  | { tab: 'ProfileTab'; screen: 'Deliveries' };

/** Data attached to a notification, read when it is tapped or acted on. */
export interface NotificationActionData {
  eventType: NotificationEventType;
  friendRowId?: string;
  conversationId?: string;
  listId?: string;
  ownerId?: string;
  itemId?: string;
  /** exchange_drawn pushes: the gift exchange. */
  exchangeId?: string;
  /** order_tracking pushes: the order an email updated. */
  orderId?: string;
  /** app_update pushes: 'store' (new Play release) or 'ota' (over-the-air update). */
  updateKind?: 'store' | 'ota';
  [key: string]: unknown;
}

/** What the in-app banner shows. */
export interface InAppNotificationPayload {
  id: string;
  eventType: NotificationEventType;
  title: string;
  body: string;
  navigationTarget?: NotificationNavigationTarget;
  data?: NotificationActionData;
}

/** Display information about an event, for the settings screen. */
export interface NotificationEventMeta {
  type: NotificationEventType;
  label: string;
  description: string;
  icon: string;
  categoryId: NotificationCategoryId;
  variables: { key: string; label: string; sample: string }[];
  supportsActions: boolean;
  actionSummary: string;
}
