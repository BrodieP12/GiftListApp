import { AppState, Linking, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import {
  NotificationService,
  renderNotificationTemplate,
  resolveNavigationTarget,
} from './NotificationService';
import {
  ANDROID_CHANNEL_IDS,
  NOTIFICATION_CATEGORIES,
  createDefaultNotificationPreferences,
  mergeNotificationPreferences,
} from '../constants/notifications';
import { PushNotificationService } from './PushNotificationService';
import { WebPushService } from './WebPushService';

describe('NotificationService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Platform.OS = 'android';
  });

  describe('renderNotificationTemplate', () => {
    it('interpolates template placeholders and strips missing tokens', () => {
      const result = renderNotificationTemplate(
        '{{senderName}} added "{{itemName}}" to {{missing}}',
        { senderName: 'Alex', itemName: 'Coffee Grinder' }
      );
      expect(result).toBe('Alex added "Coffee Grinder" to');
    });

    it('truncates excessively long placeholder values', () => {
      const longMsg = 'a'.repeat(200);
      const result = renderNotificationTemplate('{{messagePreview}}', {
        messagePreview: longMsg,
      });
      expect(result.length).toBeLessThanOrEqual(140);
      expect(result.endsWith('…')).toBe(true);
    });
  });

  describe('resolveNavigationTarget', () => {
    it('routes friend events to FriendsTab', () => {
      expect(
        resolveNavigationTarget({ eventType: 'friend_request_received', friendRowId: 'f1' })
      ).toEqual({ tab: 'FriendsTab' });
    });

    it('routes direct messages to Conversation screen', () => {
      expect(
        resolveNavigationTarget({ eventType: 'new_message', conversationId: 'conv-1' })
      ).toEqual({
        tab: 'MessagesTab',
        screen: 'Conversation',
        params: { conversationId: 'conv-1' },
      });
    });

    it('routes list events to ListDetail screen', () => {
      expect(
        resolveNavigationTarget({
          eventType: 'shared_list_item_added',
          listId: 'list-1',
          ownerId: 'owner-1',
        })
      ).toEqual({
        tab: 'ListsTab',
        screen: 'ListDetail',
        params: { listId: 'list-1', ownerId: 'owner-1' },
      });
    });

    it.each(['occasion_changed', 'share_ask'] as const)('routes %s to its list', (eventType) => {
      expect(resolveNavigationTarget({ eventType, listId: 'l1', ownerId: 'o1' })).toEqual({
        tab: 'ListsTab', screen: 'ListDetail', params: { listId: 'l1', ownerId: 'o1' },
      });
    });
  });

  describe('initializeNotifications', () => {
    it('registers Android channels and interactive action categories', async () => {
      const granted = await NotificationService.initializeNotifications(true);
      expect(granted).toBe(true);

      expect(Notifications.setNotificationChannelAsync).toHaveBeenCalledWith(
        ANDROID_CHANNEL_IDS.urgent,
        expect.objectContaining({ importance: Notifications.AndroidImportance.MAX })
      );
      expect(Notifications.setNotificationChannelAsync).toHaveBeenCalledWith(
        ANDROID_CHANNEL_IDS.standard,
        expect.objectContaining({ importance: Notifications.AndroidImportance.DEFAULT })
      );
      expect(Notifications.setNotificationChannelAsync).toHaveBeenCalledWith(
        ANDROID_CHANNEL_IDS.silent,
        expect.objectContaining({ importance: Notifications.AndroidImportance.LOW })
      );

      expect(Notifications.setNotificationCategoryAsync).toHaveBeenCalledWith(
        NOTIFICATION_CATEGORIES.FRIEND_REQUEST,
        expect.arrayContaining([
          expect.objectContaining({ identifier: 'ACCEPT_FRIEND' }),
          expect.objectContaining({ identifier: 'DECLINE_FRIEND' }),
        ])
      );
      expect(Notifications.setNotificationCategoryAsync).toHaveBeenCalledWith(
        NOTIFICATION_CATEGORIES.DIRECT_MESSAGE,
        expect.arrayContaining([
          expect.objectContaining({
            identifier: 'REPLY_MESSAGE',
            textInput: expect.objectContaining({ submitButtonTitle: 'Send' }),
          }),
        ])
      );
    });
  });

  describe('launch offer', () => {
    const permission = (granted: boolean, canAskAgain = true) =>
      ({ status: granted ? 'granted' : 'denied', granted, canAskAgain }) as never;

    beforeEach(async () => {
      await AsyncStorage.clear();
    });

    it('offers once, and only while notifications are not allowed', async () => {
      jest.mocked(Notifications.getPermissionsAsync).mockResolvedValueOnce(permission(true));
      expect(await NotificationService.shouldOfferOnLaunch()).toBe(false);

      jest.mocked(Notifications.getPermissionsAsync).mockResolvedValueOnce(permission(false));
      expect(await NotificationService.shouldOfferOnLaunch()).toBe(true);

      // Once offered, it never asks Android again on this phone.
      await NotificationService.markOffered();
      expect(await NotificationService.shouldOfferOnLaunch()).toBe(false);
    });

    it('Turn on asks Android, then registers for push when allowed', async () => {
      const register = jest.spyOn(PushNotificationService, 'register').mockResolvedValue('t');
      const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
      jest
        .mocked(Notifications.getPermissionsAsync)
        .mockResolvedValueOnce(permission(false))
        .mockResolvedValueOnce(permission(false));
      jest.mocked(Notifications.requestPermissionsAsync).mockResolvedValueOnce(permission(true));

      await NotificationService.enableFromOffer();

      expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
      expect(register).toHaveBeenCalledTimes(1);
      expect(openSettings).not.toHaveBeenCalled();
    });

    it('Turn on does not register when Android is refused', async () => {
      const register = jest.spyOn(PushNotificationService, 'register').mockResolvedValue('t');
      jest
        .mocked(Notifications.getPermissionsAsync)
        .mockResolvedValueOnce(permission(false))
        .mockResolvedValueOnce(permission(false));
      jest.mocked(Notifications.requestPermissionsAsync).mockResolvedValueOnce(permission(false));

      await NotificationService.enableFromOffer();

      expect(register).not.toHaveBeenCalled();
    });

    it('Turn on opens system settings when Android will not ask again', async () => {
      const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
      jest.mocked(Notifications.getPermissionsAsync).mockResolvedValueOnce(permission(false, false));

      await NotificationService.enableFromOffer();

      expect(openSettings).toHaveBeenCalledTimes(1);
      expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
    });
  });

  describe('dispatchNotification', () => {
    it('skips dispatch when globalEnabled or event is disabled', async () => {
      const prefs = createDefaultNotificationPreferences();
      prefs.globalEnabled = false;

      const res1 = await NotificationService.dispatchNotification({
        eventType: 'new_message',
        variables: { senderName: 'Sam', messagePreview: 'Hello' },
        data: { eventType: 'new_message', conversationId: 'c1' },
        preferences: prefs,
      });
      expect(res1).toBeNull();
      expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();

      prefs.globalEnabled = true;
      prefs.events.new_message.enabled = false;

      const res2 = await NotificationService.dispatchNotification({
        eventType: 'new_message',
        variables: { senderName: 'Sam', messagePreview: 'Hello' },
        data: { eventType: 'new_message', conversationId: 'c1' },
        preferences: prefs,
      });
      expect(res2).toBeNull();
      expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    });

    it('uses default wording and alert style even when custom values were saved', async () => {
      const prefs = createDefaultNotificationPreferences();
      // Shape saved by v1.0.14, which let users edit these fields.
      prefs.events.friend_request_received = {
        enabled: true,
        kind: 'in_app',
        titleTemplate: 'Invite from {{senderName}}',
        bodyTemplate: '{{senderName}} wants to connect!',
        includeActions: false,
      };
      const onInAppNotify = jest.fn();

      await NotificationService.dispatchNotification({
        eventType: 'friend_request_received',
        variables: { senderName: 'Jordan' },
        data: { eventType: 'friend_request_received', friendRowId: 'fr-99' },
        preferences: prefs,
        onInAppNotify,
      });

      expect(onInAppNotify).not.toHaveBeenCalled();
      expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith({
        content: expect.objectContaining({
          title: 'New Friend Request',
          body: 'Jordan sent you a friend request.',
          categoryIdentifier: NOTIFICATION_CATEGORIES.FRIEND_REQUEST,
          data: expect.objectContaining({
            eventType: 'friend_request_received',
            friendRowId: 'fr-99',
            notificationKind: 'urgent',
          }),
        }),
        trigger: { channelId: ANDROID_CHANNEL_IDS.urgent },
      });
    });

    it('skips muted chats and lists but still notifies for others', async () => {
      const prefs = createDefaultNotificationPreferences();
      prefs.mutedConversationIds = ['c1'];
      prefs.mutedListIds = ['list-1'];

      await expect(
        NotificationService.dispatchNotification({
          eventType: 'new_message',
          variables: { senderName: 'Sam', messagePreview: 'Hello' },
          data: { eventType: 'new_message', conversationId: 'c1' },
          preferences: prefs,
        })
      ).resolves.toBeNull();
      await expect(
        NotificationService.dispatchNotification({
          eventType: 'shared_list_item_added',
          variables: { senderName: 'Sam', listTitle: 'Xmas', itemName: 'Socks' },
          data: { eventType: 'shared_list_item_added', listId: 'list-1', ownerId: 'o1' },
          preferences: prefs,
        })
      ).resolves.toBeNull();
      expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();

      await NotificationService.dispatchNotification({
        eventType: 'new_message',
        variables: { senderName: 'Sam', messagePreview: 'Hello' },
        data: { eventType: 'new_message', conversationId: 'c2' },
        preferences: prefs,
      });
      expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    });

    it('keeps saved mutes and drops anything that is not an id', () => {
      const merged = mergeNotificationPreferences({
        mutedListIds: ['list-1', 42, null],
        mutedConversationIds: 'c1',
      } as any);
      expect(merged.mutedListIds).toEqual(['list-1']);
      expect(merged.mutedConversationIds).toEqual([]);
    });
  });

  describe('push notifications', () => {
    const dispatchMessage = () =>
      NotificationService.dispatchNotification({
        eventType: 'new_message',
        variables: { senderName: 'Sam', messagePreview: 'Hello' },
        data: { eventType: 'new_message', conversationId: 'c1' },
        preferences: createDefaultNotificationPreferences(),
      });

    afterEach(() => {
      jest.restoreAllMocks();
      (AppState as any).currentState = 'active';
    });

    it('hides pushes that arrive while the app is open (the realtime listener shows them)', async () => {
      let handler: any;
      jest.isolateModules(() => {
        const Isolated = require('expo-notifications');
        const { ensureNotificationHandlerConfigured } = require('./NotificationService');
        ensureNotificationHandlerConfigured();
        handler = (Isolated.setNotificationHandler as jest.Mock).mock.calls.at(-1)[0];
      });
      const asNotification = (data: Record<string, unknown>) => ({ request: { content: { data } } });

      await expect(
        handler.handleNotification(asNotification({ source: 'push', notificationKind: 'urgent' })),
      ).resolves.toEqual(expect.objectContaining({ shouldShowBanner: false, shouldShowList: false }));
      await expect(
        handler.handleNotification(asNotification({ notificationKind: 'urgent' })),
      ).resolves.toEqual(expect.objectContaining({ shouldShowBanner: true }));
    });

    it('leaves background alerts to push once this device is registered', async () => {
      jest.spyOn(PushNotificationService, 'isRegistered').mockReturnValue(true);
      (AppState as any).currentState = 'background';
      await expect(dispatchMessage()).resolves.toBeNull();
      expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    });

    it('still shows background alerts itself when push is not set up', async () => {
      jest.spyOn(PushNotificationService, 'isRegistered').mockReturnValue(false);
      (AppState as any).currentState = 'background';
      await dispatchMessage();
      expect(Notifications.scheduleNotificationAsync).toHaveBeenCalled();
    });

    it('shows alerts while the app is open even with push registered', async () => {
      jest.spyOn(PushNotificationService, 'isRegistered').mockReturnValue(true);
      await dispatchMessage();
      expect(Notifications.scheduleNotificationAsync).toHaveBeenCalled();
    });
  });

  describe('web version', () => {
    const savedDocument = (globalThis as any).document;
    const setVisibility = (visibilityState: string) => {
      (globalThis as any).document = { visibilityState };
    };
    const dispatch = (onInAppNotify = jest.fn()) =>
      NotificationService.dispatchNotification({
        eventType: 'new_message',
        variables: { senderName: 'Sam', messagePreview: 'Hello' },
        data: { eventType: 'new_message', conversationId: 'c1' },
        preferences: createDefaultNotificationPreferences(),
        onInAppNotify,
      });

    beforeEach(() => {
      Platform.OS = 'web' as any;
    });
    afterEach(() => {
      jest.restoreAllMocks();
      (globalThis as any).document = savedDocument;
    });

    it('shows the app’s own banner while GiftList is on screen (browsers have no local notifications)', async () => {
      setVisibility('visible');
      const onInAppNotify = jest.fn();
      await expect(dispatch(onInAppNotify)).resolves.toBe('in_app');
      expect(onInAppNotify).toHaveBeenCalledWith(
        expect.objectContaining({ title: expect.stringContaining('Sam'), navigationTarget: expect.objectContaining({ tab: 'MessagesTab' }) })
      );
      expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    });

    it('leaves it to push while GiftList is in the background', async () => {
      setVisibility('hidden');
      const onInAppNotify = jest.fn();
      await expect(dispatch(onInAppNotify)).resolves.toBeNull();
      expect(onInAppNotify).not.toHaveBeenCalled();
      expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    });

    it('asks the browser for permission straight away, and registers once allowed', async () => {
      const request = jest.spyOn(WebPushService, 'requestPermission').mockResolvedValue(true);
      const register = jest.spyOn(PushNotificationService, 'register').mockResolvedValue('https://web.push.apple.com/x');
      const pending = NotificationService.enableFromOffer();
      // Called before any await, so Safari treats it as part of the tap.
      expect(request).toHaveBeenCalledTimes(1);
      await pending;
      expect(register).toHaveBeenCalled();
      expect(Linking.openSettings).not.toHaveBeenCalled();
    });

    it('offers notifications on launch only where the browser can turn them on', async () => {
      jest.spyOn(AsyncStorage, 'getItem').mockResolvedValue(null);
      jest.spyOn(WebPushService, 'permission').mockReturnValue('default');
      const support = jest.spyOn(WebPushService, 'support');

      support.mockReturnValue('supported');
      await expect(NotificationService.shouldOfferOnLaunch()).resolves.toBe(true);
      support.mockReturnValue('needs-home-screen');
      await expect(NotificationService.shouldOfferOnLaunch()).resolves.toBe(false);
      support.mockReturnValue('unsupported');
      await expect(NotificationService.shouldOfferOnLaunch()).resolves.toBe(false);
    });
  });
});
