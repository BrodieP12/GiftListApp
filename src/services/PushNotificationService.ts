import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { supabase } from '../api/supabase';
import { CrashLogger } from './LoggingService';
import { WebPushService } from './WebPushService';

/**
 * Push notifications: alerts that arrive while the app is in the background
 * or closed.
 *
 * This module only registers the device. It gets the Expo push token and
 * saves it for the signed-in user with the `register_push_token` database
 * function. The database decides who to notify and sends pushes through
 * Expo itself (supabase/migrations/011_push_notifications.sql).
 *
 * Division of work with the realtime listener (notificationListener.ts):
 * - App open: the listener shows notifications, and NotificationService's
 *   handler hides incoming pushes (`data.source === 'push'`), so nothing
 *   shows twice.
 * - App in the background or closed: pushes do the job, and the listener
 *   stops showing OS notifications (see `isRegistered`).
 *
 * On Android, Expo delivers pushes through Firebase Cloud Messaging, so the
 * build needs google-services.json (app.config.js) and an FCM key uploaded
 * to EAS. Without them, registration fails quietly (logged) and the app
 * keeps its in-app notifications.
 *
 * In the web version the same calls subscribe the browser instead
 * (WebPushService, migration 034); there's no Expo token there.
 */

let currentToken: string | null = null;
let tokenListener: { remove: () => void } | null = null;
let registering: Promise<string | null> | null = null;

/** Set once this device has saved a token, so flag-off cleanup only calls the server when needed. */
const REGISTERED_KEY = 'push_token_registered';

/** The EAS project id Expo needs to issue a push token. */
function getProjectId(): string | undefined {
  return (
    (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ??
    (Constants as { easConfig?: { projectId?: string } }).easConfig?.projectId
  );
}

/** Gets this device's Expo push token and saves it for the signed-in user. Returns the token, or null. */
async function registerNow(): Promise<string | null> {
  // Emulators and simulators can't receive pushes.
  if (!Device.isDevice) return null;

  const permissions = await Notifications.getPermissionsAsync();
  if (!permissions.granted) return null;

  const projectId = getProjectId();
  if (!projectId) {
    CrashLogger.error(new Error('No EAS projectId in app config'), 'PushNotificationService.register');
    return null;
  }

  try {
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    const { error } = await supabase.rpc('register_push_token', {
      p_token: token,
      p_platform: Platform.OS,
      // Lets the server send update pushes only to phones they apply to (migration 021).
      p_app_version: Constants.expoConfig?.version ?? null,
    });
    if (error) throw error;
    currentToken = token;
    await AsyncStorage.setItem(REGISTERED_KEY, '1');

    // Android can rotate the underlying FCM token; save the new one.
    if (!tokenListener) {
      tokenListener = Notifications.addPushTokenListener(() => {
        PushNotificationService.register().catch(() => {});
      });
    }
    return token;
  } catch (error) {
    CrashLogger.error(error, 'PushNotificationService.register');
    return null;
  }
}

/** Registers and removes this device for remote push notifications. */
export const PushNotificationService = {
  /**
   * Saves this device's push token for the signed-in user. Needs
   * notification permission already granted (NotificationService asks).
   * Never throws; returns the token, or null if push isn't available.
   */
  register(): Promise<string | null> {
    if (!registering) {
      registering = (Platform.OS === 'web' ? WebPushService.register() : registerNow()).then(async (result) => {
        if (result && Platform.OS === 'web') await AsyncStorage.setItem(REGISTERED_KEY, '1').catch(() => {});
        return result;
      }).finally(() => {
        registering = null;
      });
    }
    return registering;
  },

  /**
   * Stops pushes to this device for the current user. Call before signing
   * out, while the session can still prove who owns the token.
   */
  async unregister(): Promise<void> {
    if (Platform.OS === 'web') return WebPushService.unregister();
    const token = currentToken;
    currentToken = null;
    tokenListener?.remove();
    tokenListener = null;
    if (!token) return;
    try {
      const { error } = await supabase.rpc('unregister_push_token', { p_token: token });
      if (error) throw error;
    } catch (error) {
      // The token stays linked to this account until another account signs
      // in on the device or Expo reports it dead.
      CrashLogger.error(error, 'PushNotificationService.unregister');
    }
  },

  /**
   * Removes every device of the signed-in user (unregister_my_push_tokens,
   * migration 012). Called when the `notifications` flag is off for them, so
   * the server stops pushing to phones that registered while it was on.
   * Never throws.
   */
  async unregisterAll(): Promise<void> {
    currentToken = null;
    WebPushService.forget();
    tokenListener?.remove();
    tokenListener = null;
    try {
      if ((await AsyncStorage.getItem(REGISTERED_KEY)) !== '1') return;
      const { error } = await supabase.rpc('unregister_my_push_tokens');
      if (error) throw error;
      await AsyncStorage.removeItem(REGISTERED_KEY);
    } catch (error) {
      CrashLogger.error(error, 'PushNotificationService.unregisterAll');
    }
  },

  /** True once this device is set up to receive pushes this session. */
  isRegistered(): boolean {
    if (Platform.OS === 'web') return WebPushService.isRegistered();
    return currentToken !== null;
  },
};
