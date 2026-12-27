import {
  NotificationCategoryId,
  NotificationEventConfig,
  NotificationEventMeta,
  NotificationEventType,
  NotificationKind,
  NotificationPreferences,
} from '../types/notifications';

/** Android notification channel id for each notification kind. */
export const ANDROID_CHANNEL_IDS: Record<Exclude<NotificationKind, 'in_app'>, string> = {
  urgent: 'giftlist_urgent',
  standard: 'giftlist_standard',
  silent: 'giftlist_silent',
};

/** Notification categories, which decide the action buttons shown. */
export const NOTIFICATION_CATEGORIES: Record<string, NotificationCategoryId> = {
  FRIEND_REQUEST: 'friend_request',
  DIRECT_MESSAGE: 'direct_message',
  LIST_ACTIVITY: 'list_activity',
};

/** Default on/off state and kind for each notification event. */
export const DEFAULT_EVENT_CONFIGS: Record<NotificationEventType, NotificationEventConfig> = {
  friend_request_received: {
    enabled: true,
    kind: 'urgent',
    titleTemplate: 'New Friend Request',
    bodyTemplate: '{{senderName}} sent you a friend request.',
    includeActions: true,
  },
  friend_request_accepted: {
    enabled: true,
    kind: 'standard',
    titleTemplate: 'Friend Request Accepted',
    bodyTemplate: '{{friendName}} accepted your friend request!',
    includeActions: true,
  },
  new_message: {
    enabled: true,
    kind: 'urgent',
    titleTemplate: 'Message from {{senderName}}',
    bodyTemplate: '{{messagePreview}}',
    includeActions: true,
  },
  shared_list_item_added: {
    enabled: true,
    kind: 'standard',
    titleTemplate: 'New Gift on {{listTitle}}',
    bodyTemplate: '{{senderName}} added "{{itemName}}" to {{listTitle}}.',
    includeActions: true,
  },
  list_member_joined: {
    enabled: true,
    kind: 'standard',
    titleTemplate: 'New List Member',
    bodyTemplate: '{{memberName}} joined your list "{{listTitle}}".',
    includeActions: true,
  },
  item_claimed: {
    enabled: false,
    kind: 'silent',
    titleTemplate: 'Item Claimed on {{listTitle}}',
    bodyTemplate: 'Someone claimed "{{itemName}}" on {{listTitle}}.',
    includeActions: true,
  },
  item_unclaimed: {
    enabled: false,
    kind: 'silent',
    titleTemplate: 'Item Available on {{listTitle}}',
    bodyTemplate: '"{{itemName}}" on {{listTitle}} is available again.',
    includeActions: true,
  },
  // Only sent as a push, by the server (migration 021): when a Play release
  // goes live or an over-the-air update is published with "Notify users".
  app_update: {
    enabled: true,
    kind: 'standard',
    titleTemplate: 'GiftList update ready',
    bodyTemplate: 'Tap to get the latest version.',
    includeActions: false,
  },
  // Only sent as a push, by the server (migration 022): a watched item's
  // price fell to the person's target. Listed in settings only while the
  // price-tracking flag is on.
  price_drop: {
    enabled: true,
    kind: 'standard',
    titleTemplate: 'Price drop',
    bodyTemplate: '"{{itemName}}" is now {{price}}.',
    includeActions: false,
  },
  // Only sent as a push, by the server (migration 024), while the
  // claim-stages flag is on: to a list's owner when a giver marks a gift
  // delivered (never what or from whom), and to a giver whose reservation
  // still isn't bought after 10 days.
  gift_delivered: {
    enabled: true,
    kind: 'standard',
    titleTemplate: 'A gift for you has arrived',
    bodyTemplate: 'Something from "{{listTitle}}" has been delivered. No peeking!',
    includeActions: false,
  },
  claim_reminder: {
    enabled: true,
    kind: 'standard',
    titleTemplate: 'Still getting this?',
    bodyTemplate: 'You reserved "{{itemName}}" on {{listTitle}}. Mark it bought, or it will be released in 4 days.',
    includeActions: false,
  },
  occasion_reminder: {
    enabled: true,
    kind: 'standard',
    titleTemplate: '{{occasion}} is in 2 weeks',
    bodyTemplate: '{{count}} gifts on the list are still unclaimed. Take a look?',
    includeActions: false,
  },
  // Migration 036: the date of a list shared with you (or your own day) was
  // set, moved or removed; and, the day after, whether to say what you gave.
  occasion_changed: {
    enabled: true,
    kind: 'standard',
    titleTemplate: '{{name}} changed the date of {{listTitle}}',
    bodyTemplate: 'It’s now {{date}}.',
    includeActions: false,
  },
  share_ask: {
    enabled: true,
    kind: 'standard',
    titleTemplate: 'Tell {{name}} what you gave?',
    bodyTemplate: 'It stays secret unless you say so. Tap to choose.',
    includeActions: false,
  },
  thank_you: {
    enabled: true,
    kind: 'standard',
    titleTemplate: '{{name}} says thank you',
    bodyTemplate: '{{message}}',
    includeActions: false,
  },
  group_gift_started: {
    enabled: true,
    kind: 'standard',
    titleTemplate: 'Group gift: {{itemName}}',
    bodyTemplate: '{{name}} started one on {{listTitle}}. Chip in?',
    includeActions: false,
  },
  group_gift_bought: {
    enabled: true,
    kind: 'standard',
    titleTemplate: '{{name}} bought the {{itemName}}',
    bodyTemplate: 'You pledged {{amount}}, so settle up with {{name}}.',
    includeActions: false,
  },
  group_gift_cancelled: {
    enabled: true,
    kind: 'standard',
    titleTemplate: 'Group gift called off',
    bodyTemplate: '{{name}} called off the group gift for the {{itemName}}. Nothing to pay.',
    includeActions: false,
  },
  exchange_drawn: {
    enabled: true,
    kind: 'standard',
    titleTemplate: 'Names drawn for {{exchangeName}}',
    bodyTemplate: 'Tap to see who you’re getting a gift for. Keep it secret!',
    includeActions: false,
  },
  order_tracking: {
    enabled: true,
    kind: 'standard',
    titleTemplate: '{{itemName}} marked bought',
    bodyTemplate: 'From your {{shop}} order. Other givers now see it as bought.',
    includeActions: false,
  },
};

/** A fresh copy of the default notification preferences. */
export function createDefaultNotificationPreferences(): NotificationPreferences {
  const events = {} as Record<NotificationEventType, NotificationEventConfig>;
  (Object.keys(DEFAULT_EVENT_CONFIGS) as NotificationEventType[]).forEach((key) => {
    events[key] = { ...DEFAULT_EVENT_CONFIGS[key] };
  });
  return {
    globalEnabled: true,
    events,
    mutedListIds: [],
    mutedConversationIds: [],
  };
}

const MAX_MUTED = 500;
const toIdList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((id): id is string => typeof id === 'string').slice(0, MAX_MUTED)
    : [];

/**
 * Merges a partial or persisted preferences payload with defaults so newly
 * introduced event types always have valid configuration values.
 *
 * Only the on/off switches are taken from saved data. Wording, alert style and
 * action buttons always use the defaults: customizing them is reserved for a
 * future premium tier, so values saved by v1.0.14 (which had the editor) are
 * ignored here.
 */
export function mergeNotificationPreferences(
  raw: Partial<NotificationPreferences> | null | undefined
): NotificationPreferences {
  const defaults = createDefaultNotificationPreferences();
  if (!raw || typeof raw !== 'object') return defaults;

  const events = { ...defaults.events };
  if (raw.events && typeof raw.events === 'object') {
    (Object.keys(DEFAULT_EVENT_CONFIGS) as NotificationEventType[]).forEach((eventType) => {
      const enabled = raw.events?.[eventType]?.enabled;
      if (typeof enabled === 'boolean') {
        events[eventType] = { ...defaults.events[eventType], enabled };
      }
    });
  }

  return {
    globalEnabled: typeof raw.globalEnabled === 'boolean' ? raw.globalEnabled : defaults.globalEnabled,
    events,
    mutedListIds: toIdList(raw.mutedListIds),
    mutedConversationIds: toIdList(raw.mutedConversationIds),
  };
}

export const NOTIFICATION_EVENT_META: NotificationEventMeta[] = [
  {
    type: 'friend_request_received',
    label: 'Friend Requests',
    description: 'When someone sends you a new friend request.',
    icon: 'user-plus',
    categoryId: 'friend_request',
    supportsActions: true,
    actionSummary: 'Android buttons: Accept, Decline, View',
    variables: [{ key: 'senderName', label: 'Sender Name', sample: 'Alex' }],
  },
  {
    type: 'friend_request_accepted',
    label: 'Friend Accepted',
    description: 'When someone accepts your friend request.',
    icon: 'user-check',
    categoryId: 'list_activity',
    supportsActions: true,
    actionSummary: 'Android buttons: View, Dismiss',
    variables: [{ key: 'friendName', label: 'Friend Name', sample: 'Jordan' }],
  },
  {
    type: 'new_message',
    label: 'Direct Messages',
    description: 'When you receive a new direct message.',
    icon: 'comment-dots',
    categoryId: 'direct_message',
    supportsActions: true,
    actionSummary: 'Android buttons: Inline Reply, Open Chat',
    variables: [
      { key: 'senderName', label: 'Sender Name', sample: 'Taylor' },
      { key: 'messagePreview', label: 'Message', sample: 'Did you check out that wishlist item?' },
    ],
  },
  {
    type: 'shared_list_item_added',
    label: 'New Shared List Item',
    description: 'When a friend adds a gift to a shared list you joined.',
    icon: 'gift',
    categoryId: 'list_activity',
    supportsActions: true,
    actionSummary: 'Android buttons: View List, Dismiss',
    variables: [
      { key: 'senderName', label: 'Owner Name', sample: 'Sam' },
      { key: 'listTitle', label: 'List Title', sample: 'Birthday Ideas' },
      { key: 'itemName', label: 'Item Name', sample: 'Espresso Grinder' },
    ],
  },
  {
    type: 'list_member_joined',
    label: 'Member Joined Your List',
    description: 'When someone joins one of your shared lists using a share code.',
    icon: 'users',
    categoryId: 'list_activity',
    supportsActions: true,
    actionSummary: 'Android buttons: View List, Dismiss',
    variables: [
      { key: 'memberName', label: 'Member Name', sample: 'Casey' },
      { key: 'listTitle', label: 'List Title', sample: 'Holiday List' },
    ],
  },
  {
    type: 'item_claimed',
    label: 'Co-Member Claimed Item',
    description: 'When another member claims an item on a shared list (never shown to list owners).',
    icon: 'check-circle',
    categoryId: 'list_activity',
    supportsActions: true,
    actionSummary: 'Android buttons: View List, Dismiss',
    variables: [
      { key: 'listTitle', label: 'List Title', sample: 'Holiday List' },
      { key: 'itemName', label: 'Item Name', sample: 'Noise-Canceling Headphones' },
    ],
  },
  {
    type: 'item_unclaimed',
    label: 'Co-Member Unclaimed Item',
    description: 'When a claimed item on a shared list becomes available again (never shown to list owners).',
    icon: 'undo',
    categoryId: 'list_activity',
    supportsActions: true,
    actionSummary: 'Android buttons: View List, Dismiss',
    variables: [
      { key: 'listTitle', label: 'List Title', sample: 'Holiday List' },
      { key: 'itemName', label: 'Item Name', sample: 'Noise-Canceling Headphones' },
    ],
  },
  {
    type: 'app_update',
    label: 'App Updates',
    description: 'When a new version of GiftList is ready.',
    icon: 'rocket',
    categoryId: 'list_activity',
    supportsActions: false,
    actionSummary: 'Tap to update',
    variables: [],
  },
  {
    type: 'price_drop',
    label: 'Price Drops',
    description: 'When an item you watch drops to your target price.',
    icon: 'tag',
    categoryId: 'list_activity',
    supportsActions: false,
    actionSummary: 'Tap to view the list',
    variables: [
      { key: 'itemName', label: 'Item Name', sample: 'Red Bike' },
      { key: 'price', label: 'Price', sample: '$199.50' },
    ],
  },
  {
    type: 'gift_delivered',
    label: 'Gift Arrivals',
    description: 'When someone marks a gift for you as delivered. It never says what or from whom.',
    icon: 'box-open',
    categoryId: 'list_activity',
    supportsActions: false,
    actionSummary: 'Tap to view the list',
    variables: [{ key: 'listTitle', label: 'List Title', sample: 'Holiday List' }],
  },
  {
    type: 'claim_reminder',
    label: 'Reservation Reminders',
    description: 'When a gift you reserved still isn’t marked bought after 10 days.',
    icon: 'bell',
    categoryId: 'list_activity',
    supportsActions: false,
    actionSummary: 'Tap to view the list',
    variables: [
      { key: 'itemName', label: 'Item Name', sample: 'Red Bike' },
      { key: 'listTitle', label: 'List Title', sample: 'Holiday List' },
    ],
  },
  {
    type: 'occasion_reminder',
    label: 'Occasion Reminders',
    description: 'Two weeks and three days before a birthday or other day on a list shared with you, if you haven’t claimed anything yet.',
    icon: 'calendar-day',
    categoryId: 'list_activity',
    supportsActions: false,
    actionSummary: 'Tap to view the list',
    variables: [
      { key: 'occasion', label: 'Occasion', sample: 'Sam’s birthday' },
      { key: 'count', label: 'Unclaimed Gifts', sample: '5' },
    ],
  },
  {
    type: 'occasion_changed',
    label: 'Date Changes',
    description: 'When the date of a list shared with you, or your own day for it, is set, moved or removed.',
    icon: 'calendar-alt',
    categoryId: 'list_activity',
    supportsActions: false,
    actionSummary: 'Tap to view the list',
    variables: [
      { key: 'name', label: 'Their Name', sample: 'Sam' },
      { key: 'listTitle', label: 'List Title', sample: 'Christmas' },
      { key: 'date', label: 'New Date', sample: 'December 25' },
    ],
  },
  {
    type: 'share_ask',
    label: 'Say What You Gave',
    description: 'The day after, asks whether to tell someone which gifts were from you. They’re never told unless you say so.',
    icon: 'gift',
    categoryId: 'list_activity',
    supportsActions: false,
    actionSummary: 'Tap to choose',
    variables: [{ key: 'name', label: 'Their Name', sample: 'Sam' }],
  },
  {
    type: 'thank_you',
    label: 'Thank-yous',
    description: 'When someone thanks you for a gift. Friends’ thank-yous come as chat messages instead.',
    icon: 'heart',
    categoryId: 'list_activity',
    supportsActions: false,
    actionSummary: 'Tap to open GiftList',
    variables: [
      { key: 'name', label: 'Their Name', sample: 'Sam' },
      { key: 'message', label: 'Their Message', sample: 'Thank you so much for the bike!' },
    ],
  },
  {
    type: 'group_gift_started',
    label: 'New Group Gifts',
    description: 'When someone starts a group gift on a list you’re giving from. The list’s owner is never told.',
    icon: 'hand-holding-heart',
    categoryId: 'list_activity',
    supportsActions: false,
    actionSummary: 'Tap to view the list',
    variables: [
      { key: 'name', label: 'Organiser', sample: 'Mum' },
      { key: 'itemName', label: 'Item Name', sample: 'Espresso machine' },
      { key: 'listTitle', label: 'List Title', sample: 'Sam’s 30th' },
    ],
  },
  {
    type: 'group_gift_bought',
    label: 'Group Gift Bought',
    description: 'When a group gift you chipped in to is bought, with what you owe.',
    icon: 'shopping-bag',
    categoryId: 'list_activity',
    supportsActions: false,
    actionSummary: 'Tap to view the list',
    variables: [
      { key: 'name', label: 'Organiser', sample: 'Mum' },
      { key: 'itemName', label: 'Item Name', sample: 'Espresso machine' },
      { key: 'amount', label: 'Your Share', sample: '$80' },
    ],
  },
  {
    type: 'group_gift_cancelled',
    label: 'Group Gift Called Off',
    description: 'When a group gift you chipped in to is called off.',
    icon: 'times-circle',
    categoryId: 'list_activity',
    supportsActions: false,
    actionSummary: 'Tap to view the list',
    variables: [
      { key: 'name', label: 'Organiser', sample: 'Mum' },
      { key: 'itemName', label: 'Item Name', sample: 'Espresso machine' },
    ],
  },
  {
    type: 'exchange_drawn',
    label: 'Secret Santa Draws',
    description: 'When names are drawn in a gift exchange you’re in.',
    icon: 'user-secret',
    categoryId: 'list_activity',
    supportsActions: false,
    actionSummary: 'Tap to see who you got',
    variables: [
      { key: 'exchangeName', label: 'Exchange Name', sample: 'Office Secret Santa' },
    ],
  },
  {
    type: 'order_tracking',
    label: 'Order Updates',
    description: 'When a forwarded order email marks a gift bought, or may include one.',
    icon: 'shipping-fast',
    categoryId: 'list_activity',
    supportsActions: false,
    actionSummary: 'Tap to see your deliveries',
    variables: [
      { key: 'itemName', label: 'Gift', sample: 'Red road bike' },
      { key: 'shop', label: 'Shop', sample: 'Walmart' },
    ],
  },
];
