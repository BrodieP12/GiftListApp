import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { mergeNotificationPreferences } from '../constants/notifications';
import { NotificationBanner } from '../components/common/NotificationBanner';
import { NotificationService } from '../services/NotificationService';
import { startNotificationListener } from '../services/notificationListener';
import { PushNotificationService } from '../services/PushNotificationService';
import { UserService } from '../services/UserService';
import { CrashLogger } from '../services/LoggingService';
import { useAuth } from './useAuth';
import { FeatureFlags, useFlag } from './useFlag';
import {
  InAppNotificationPayload,
  NotificationNavigationTarget,
  NotificationPreferences,
} from '../types/notifications';

const BANNER_TIMEOUT_MS = 4500;

/** What `useNotifications` returns. */
interface NotificationContextValue {
  preferences: NotificationPreferences;
  showInAppBanner: (payload: InAppNotificationPayload) => void;
  dismissBanner: () => void;
  savePreferences: (next: NotificationPreferences) => Promise<void>;
}

const NotificationContext = createContext<NotificationContextValue | undefined>(undefined);

/** Props for `NotificationProvider`. */
interface NotificationProviderProps {
  navigationRef: React.RefObject<any>;
  children: React.ReactNode;
}

/** Runs notifications for the signed-in user: preferences, the realtime listener, push registration and in-app banners. */
export const NotificationProvider = ({ navigationRef, children }: NotificationProviderProps) => {
  const { user, updateNotificationPreferences } = useAuth();
  const notificationsEnabled = useFlag(FeatureFlags.notifications);
  const [activeBanner, setActiveBanner] = useState<InAppNotificationPayload | null>(null);
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const preferences = useMemo(
    () => mergeNotificationPreferences(user?.notificationPreferences),
    [user?.notificationPreferences]
  );

  const preferencesRef = useRef<NotificationPreferences>(preferences);
  preferencesRef.current = preferences;

  /** Hides the in-app banner and cancels its auto-hide timer. */
  const dismissBanner = useCallback(() => {
    if (bannerTimerRef.current) {
      clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = null;
    }
    setActiveBanner(null);
  }, []);

  const showInAppBanner = useCallback(
    (payload: InAppNotificationPayload) => {
      if (bannerTimerRef.current) {
        clearTimeout(bannerTimerRef.current);
      }
      setActiveBanner(payload);
      bannerTimerRef.current = setTimeout(() => {
        setActiveBanner(null);
        bannerTimerRef.current = null;
      }, BANNER_TIMEOUT_MS);
    },
    []
  );

  const navigateToTarget = useCallback(
    (target: NotificationNavigationTarget) => {
      const nav = navigationRef.current;
      if (!nav) return;

      if (target.tab === 'FriendsTab') {
        nav.navigate('FriendsTab');
        return;
      }

      if (target.tab === 'MessagesTab') {
        nav.navigate('MessagesTab', {
          screen: target.screen,
          params: target.params,
        });
        return;
      }

      nav.navigate('ListsTab', {
        screen: target.screen,
        params: target.params,
      });
    },
    [navigationRef]
  );

  const handleBannerPress = useCallback(
    (payload: InAppNotificationPayload) => {
      dismissBanner();
      if (payload.navigationTarget) {
        navigateToTarget(payload.navigationTarget);
      }
    },
    [dismissBanner, navigateToTarget]
  );

  const savePreferences = useCallback(
    async (next: NotificationPreferences) => {
      if (!user?.uid) return;
      const normalized = mergeNotificationPreferences(next);
      await UserService.updateNotificationPreferences(user.uid, normalized);
      updateNotificationPreferences(normalized);
    },
    [user?.uid, updateNotificationPreferences]
  );

  useEffect(() => {
    // Off until the `notifications` feature flag is on for this user: no
    // permission prompt, no listener, no alerts.
    if (!user?.uid || !notificationsEnabled) {
      dismissBanner();
      return;
    }

    let isCancelled = false;

    NotificationService.initializeNotifications(true)
      .then((granted) => {
        // Push (background/closed alerts) needs the permission just asked for.
        if (granted && !isCancelled) return PushNotificationService.register();
        return null;
      })
      .catch((err) => {
        if (!isCancelled) {
          CrashLogger.error(err, 'NotificationProvider.initialize');
        }
      });

    const stopListener = startNotificationListener({
      userId: user.uid,
      getPreferences: () => preferencesRef.current,
      onInAppNotification: showInAppBanner,
      onNavigate: navigateToTarget,
    });

    return () => {
      isCancelled = true;
      stopListener();
    };
  }, [user?.uid, notificationsEnabled, showInAppBanner, navigateToTarget, dismissBanner]);

  useEffect(() => {
    return () => {
      if (bannerTimerRef.current) {
        clearTimeout(bannerTimerRef.current);
      }
    };
  }, []);

  return (
    <NotificationContext.Provider
      value={{
        preferences,
        showInAppBanner,
        dismissBanner,
        savePreferences,
      }}
    >
      {children}
      <NotificationBanner
        notification={activeBanner}
        onPress={handleBannerPress}
        onDismiss={dismissBanner}
      />
    </NotificationContext.Provider>
  );
};

/** Notification state and actions from the nearest `NotificationProvider`. */
export const useNotifications = (): NotificationContextValue => {
  const ctx = useContext(NotificationContext);
  if (!ctx) {
    throw new Error('useNotifications must be used within a NotificationProvider');
  }
  return ctx;
};
