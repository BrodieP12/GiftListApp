import { AppState, Linking, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import {
  ANDROID_CHANNEL_IDS,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_EVENT_META,
  mergeNotificationPreferences,
} from '../constants/notifications';
import {
  InAppNotificationPayload,
  NotificationActionData,
  NotificationCategoryId,
  NotificationEventConfig,
  NotificationEventType,
  NotificationKind,
  NotificationNavigationTarget,
  NotificationPreferences,
} from '../types/notifications';
import { CrashLogger } from './LoggingService';
import { PushNotificationService } from './PushNotificationService';
import { WebPushService } from './WebPushService';

/** Set once the launch "Turn on notifications?" offer has been shown on this phone. */
const OFFERED_KEY = 'notification_offer_shown';

const MAX_VAR_LENGTH = 140;

let isHandlerConfigured = false;
let initializedPromise: Promise<boolean> | null = null;

/**
 * Configures how foreground OS notifications behave based on the `kind` stored in `data`.
 */
export function ensureNotificationHandlerConfigured(): void {
  if (isHandlerConfigured) return;
  isHandlerConfigured = true;

  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      // Pushes are for when the app is in the background. This handler only
      // runs while the app is open, where the realtime listener has already
      // shown the same event, so hide the push.
      if (notification.request.content.data?.source === 'push') {
        return {
          shouldShowBanner: false,
          shouldShowList: false,
          shouldPlaySound: false,
          shouldSetBadge: false,
        };
      }
      const kind = notification.request.content.data?.notificationKind as NotificationKind | undefined;
      if (kind === 'in_app') {
        return {
          shouldShowBanner: false,
          shouldShowList: false,
          shouldPlaySound: false,
          shouldSetBadge: false,
        };
      }
      if (kind === 'silent') {
        return {
          shouldShowBanner: false,
          shouldShowList: true,
          shouldPlaySound: false,
          shouldSetBadge: false,
          priority: Notifications.AndroidNotificationPriority.LOW,
        };
      }
      if (kind === 'urgent') {
        return {
          shouldShowBanner: true,
          shouldShowList: true,
          shouldPlaySound: true,
          shouldSetBadge: true,
          priority: Notifications.AndroidNotificationPriority.MAX,
        };
      }
      return {
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: true,
        priority: Notifications.AndroidNotificationPriority.DEFAULT,
      };
    },
  });
}

/**
 * Safely interpolates `{{placeholder}}` tokens in a user-defined template.
 */
export function renderNotificationTemplate(
  template: string,
  variables: Record<string, string | undefined>
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    const raw = variables[key];
    if (!raw) return '';
    const trimmed = raw.trim();
    if (trimmed.length <= MAX_VAR_LENGTH) return trimmed;
    return `${trimmed.slice(0, MAX_VAR_LENGTH - 1)}…`;
  }).trim();
}

/**
 * Maps notification payload metadata into a typed React Navigation destination.
 */
export function resolveNavigationTarget(
  data?: NotificationActionData
): NotificationNavigationTarget | undefined {
  if (!data) return undefined;

  switch (data.eventType) {
    case 'friend_request_received':
    case 'friend_request_accepted':
      return { tab: 'FriendsTab' };
    case 'new_message':
      if (data.conversationId) {
        return {
          tab: 'MessagesTab',
          screen: 'Conversation',
          params: { conversationId: data.conversationId },
        };
      }
      return undefined;
    case 'order_tracking':
      return { tab: 'ProfileTab', screen: 'Deliveries' };
    case 'exchange_drawn':
      if (data.exchangeId) {
        return { tab: 'ListsTab', screen: 'Exchange', params: { exchangeId: data.exchangeId } };
      }
      return undefined;
    case 'shared_list_item_added':
    case 'list_member_joined':
    case 'item_claimed':
    case 'item_unclaimed':
    case 'price_drop':
    case 'gift_delivered':
    case 'claim_reminder':
    case 'occasion_reminder':
    case 'occasion_changed':
    case 'share_ask':
    case 'group_gift_started':
    case 'group_gift_bought':
    case 'group_gift_cancelled':
      if (data.listId && data.ownerId) {
        return {
          tab: 'ListsTab',
          screen: 'ListDetail',
          params: { listId: data.listId, ownerId: data.ownerId },
        };
      }
      return undefined;
    default:
      return undefined;
  }
}

/** The notification category (action buttons) for an event. */
function getCategoryIdForEvent(eventType: NotificationEventType): NotificationCategoryId {
  const meta = NOTIFICATION_EVENT_META.find((item) => item.type === eventType);
  return meta?.categoryId ?? NOTIFICATION_CATEGORIES.LIST_ACTIVITY;
}

/** Creates the Android notification channels (no-op elsewhere). */
async function setupAndroidChannels(): Promise<void> {
  if (Platform.OS !== 'android') return;

  await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_IDS.urgent, {
    name: 'Urgent Alerts',
    description: 'Heads-up notifications with sound and vibration for messages and requests.',
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 220, 120, 220],
    enableVibrate: true,
    enableLights: true,
    sound: 'default',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });

  await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_IDS.standard, {
    name: 'Standard Updates',
    description: 'Standard notifications with sound for list activity and updates.',
    importance: Notifications.AndroidImportance.DEFAULT,
    enableVibrate: true,
    sound: 'default',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
  });

  await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_IDS.silent, {
    name: 'Silent Updates',
    description: 'Quiet notifications placed in the tray without sound or vibration.',
    importance: Notifications.AndroidImportance.LOW,
    enableVibrate: false,
    sound: null,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
  });
}

/** Registers the action buttons for each notification category. */
async function registerNotificationCategories(): Promise<void> {
  await Notifications.setNotificationCategoryAsync(NOTIFICATION_CATEGORIES.FRIEND_REQUEST, [
    {
      identifier: 'ACCEPT_FRIEND',
      buttonTitle: 'Accept',
      options: { opensAppToForeground: false },
    },
    {
      identifier: 'DECLINE_FRIEND',
      buttonTitle: 'Decline',
      options: { opensAppToForeground: false, isDestructive: true },
    },
    {
      identifier: 'VIEW_FRIENDS',
      buttonTitle: 'View',
      options: { opensAppToForeground: true },
    },
  ]);

  await Notifications.setNotificationCategoryAsync(NOTIFICATION_CATEGORIES.DIRECT_MESSAGE, [
    {
      identifier: 'REPLY_MESSAGE',
      buttonTitle: 'Reply',
      textInput: {
        submitButtonTitle: 'Send',
        placeholder: 'Write a reply...',
      },
      options: { opensAppToForeground: false },
    },
    {
      identifier: 'OPEN_CHAT',
      buttonTitle: 'Open Chat',
      options: { opensAppToForeground: true },
    },
  ]);

  await Notifications.setNotificationCategoryAsync(NOTIFICATION_CATEGORIES.LIST_ACTIVITY, [
    {
      identifier: 'VIEW_LIST',
      buttonTitle: 'View List',
      options: { opensAppToForeground: true },
    },
    {
      identifier: 'DISMISS',
      buttonTitle: 'Dismiss',
      options: { opensAppToForeground: false },
    },
  ]);
}

/** Builds the content of a local notification for an event. */
function buildContentInput(
  title: string,
  body: string,
  eventConfig: NotificationEventConfig,
  data: NotificationActionData
): Notifications.NotificationContentInput {
  const categoryIdentifier = eventConfig.includeActions
    ? getCategoryIdForEvent(data.eventType)
    : undefined;

  const isSilent = eventConfig.kind === 'silent';
  const isUrgent = eventConfig.kind === 'urgent';

  return {
    title,
    body,
    data: { ...data, notificationKind: eventConfig.kind },
    categoryIdentifier,
    sound: isSilent ? false : 'default',
    vibrate: isUrgent ? [0, 220, 120, 220] : undefined,
    priority: isUrgent
      ? Notifications.AndroidNotificationPriority.MAX
      : isSilent
        ? Notifications.AndroidNotificationPriority.LOW
        : Notifications.AndroidNotificationPriority.DEFAULT,
    autoDismiss: true,
  };
}

/** What `dispatchNotification` needs to show one event. */
export interface DispatchNotificationParams {
  eventType: NotificationEventType;
  variables: Record<string, string | undefined>;
  data: NotificationActionData;
  preferences?: NotificationPreferences | null;
  onInAppNotify?: (payload: InAppNotificationPayload) => void;
}

/** Local notifications: setup, permissions and showing events per the user's preferences. */
export const NotificationService = {
  /**
   * Requests notification permission and registers Android channels + interactive categories.
   */
  async initializeNotifications(requestPermission = true): Promise<boolean> {
    ensureNotificationHandlerConfigured();

    if (!initializedPromise) {
      initializedPromise = (async () => {
        try {
          await setupAndroidChannels();
          // Browsers have no action buttons (and expo-notifications throws there).
          if (Platform.OS !== 'web') await registerNotificationCategories();
          return true;
        } catch (err) {
          CrashLogger.error(err, 'NotificationService.initializeNotifications');
          return false;
        }
      })();
    }

    await initializedPromise;

    if (!requestPermission) {
      const existing = await Notifications.getPermissionsAsync();
      return existing.granted;
    }

    return this.requestPermissions();
  },

  /** The current notification permission. */
  async getPermissionStatus(): Promise<Notifications.PermissionStatus> {
    const perms = await Notifications.getPermissionsAsync();
    return perms.status;
  },

  /** Asks for notification permission. Returns whether it was granted. */
  async requestPermissions(): Promise<boolean> {
    // First, with no await before it: Safari only prompts in response to a tap.
    if (Platform.OS === 'web') return WebPushService.requestPermission();
    try {
      const existing = await Notifications.getPermissionsAsync();
      if (existing.granted) return true;
      if (!existing.canAskAgain) return false;
      const requested = await Notifications.requestPermissionsAsync();
      return requested.granted;
    } catch (err) {
      CrashLogger.error(err, 'NotificationService.requestPermissions');
      return false;
    }
  },

  /** Whether to offer notifications on launch: not allowed yet, and not offered on this phone before. */
  async shouldOfferOnLaunch(): Promise<boolean> {
    try {
      if (await AsyncStorage.getItem(OFFERED_KEY)) return false;
      // Web: only where the browser can actually turn them on (not an iPhone
      // in Safari, which needs the app on the Home Screen first).
      if (Platform.OS === 'web') {
        return WebPushService.support() === 'supported' && WebPushService.permission() === 'default';
      }
      const perms = await Notifications.getPermissionsAsync();
      return !perms.granted;
    } catch (err) {
      CrashLogger.error(err, 'NotificationService.shouldOfferOnLaunch');
      return false;
    }
  },

  /** Records that the launch offer was shown, so this phone never sees it again. */
  async markOffered(): Promise<void> {
    try {
      await AsyncStorage.setItem(OFFERED_KEY, '1');
    } catch (err) {
      CrashLogger.error(err, 'NotificationService.markOffered');
    }
  },

  /**
   * "Turn on" from the launch offer: shows Android's permission dialog, or
   * opens the app's system settings when Android won't show it again (the
   * user blocked it before). Registers for push once allowed.
   */
  async enableFromOffer(): Promise<void> {
    if (Platform.OS === 'web') {
      // The browser's prompt, straight from the tap (see requestPermissions).
      if (await WebPushService.requestPermission()) await PushNotificationService.register();
      return;
    }
    try {
      const existing = await Notifications.getPermissionsAsync();
      if (!existing.granted && !existing.canAskAgain) {
        await Linking.openSettings();
        return;
      }
      if (await this.requestPermissions()) await PushNotificationService.register();
    } catch (err) {
      CrashLogger.error(err, 'NotificationService.enableFromOffer');
    }
  },

  /**
   * Evaluates user preferences and dispatches either an in-app banner or an OS notification.
   */
  async dispatchNotification({
    eventType,
    variables,
    data,
    preferences,
    onInAppNotify,
  }: DispatchNotificationParams): Promise<string | null> {
    const resolvedPrefs = mergeNotificationPreferences(preferences);
    if (!resolvedPrefs.globalEnabled) return null;

    const eventConfig = resolvedPrefs.events[eventType];
    if (!eventConfig || !eventConfig.enabled) return null;
    if (data.listId && resolvedPrefs.mutedListIds.includes(data.listId)) return null;
    if (data.conversationId && resolvedPrefs.mutedConversationIds.includes(data.conversationId)) {
      return null;
    }

    const title = renderNotificationTemplate(eventConfig.titleTemplate, variables) || 'GiftListApp';
    const body = renderNotificationTemplate(eventConfig.bodyTemplate, variables);
    const navigationTarget = resolveNavigationTarget(data);

    if (eventConfig.kind === 'in_app') {
      onInAppNotify?.({
        id: `${eventType}:${Date.now()}`,
        eventType,
        title,
        body,
        navigationTarget,
        data,
      });
      return 'in_app';
    }

    // Web: there are no local OS notifications. While GiftList is on screen,
    // show the app's own banner; otherwise a push covers it (when this
    // browser is registered).
    if (Platform.OS === 'web') {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return null;
      onInAppNotify?.({ id: `${eventType}:${Date.now()}`, eventType, title, body, navigationTarget, data });
      return 'in_app';
    }

    // In the background a push covers this event; showing it here too would
    // double up. Without push (not set up on this device), keep showing it.
    if (AppState.currentState !== 'active' && PushNotificationService.isRegistered()) {
      return null;
    }

    await this.initializeNotifications(false);

    const channelId = ANDROID_CHANNEL_IDS[eventConfig.kind];
    const content = buildContentInput(title, body, eventConfig, data);
    const trigger: Notifications.NotificationTriggerInput =
      Platform.OS === 'android' ? { channelId } : null;

    return Notifications.scheduleNotificationAsync({ content, trigger });
  },
};
