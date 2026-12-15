import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Sentry from '@sentry/react-native';
import { posthog } from '../config/posthog';

/**
 * AppLogger
 * Used for tracking application flow and informational user actions.
 */
class AppLogger {
  /**
   * Logs an informational message.
   * In development, writes to console.
   * If 'debug_mode' is enabled in AsyncStorage, also forwards event to PostHog.
   */
  static async info(message: string, params: object = {}) {
    if (__DEV__) {
      console.log(`[INFO]: ${message}`, params);
    }
    try {
      Sentry.logger.info(message, params as Record<string, unknown>);
      const isDebug = (await AsyncStorage.getItem('debug_mode')) === 'true';
      if (isDebug) {
        posthog?.capture('app_info', { message, ...params });
      }
    } catch {
      // Telemetry errors must never crash the app
    }
  }
}

/**
 * CrashLogger
 * Used for tracking non-fatal errors, exceptions, and app diagnostics.
 * Reports to Sentry (the place to look for errors: grouped issues with stack
 * traces) and PostHog (errors alongside product analytics).
 */
class CrashLogger {
  private static contextAttributes: Record<string, string> = {};

  /**
   * Sets persistent key/value context attributes for error tracking.
   */
  static setContext(key: string, value: string) {
    CrashLogger.contextAttributes[key] = value;
    try {
      posthog?.register({ [key]: value });
      Sentry.setTag(key, value);
    } catch {
      // Non-fatal
    }
  }

  /**
   * Records a non-fatal error tagged with context.
   * 1. Logs to console.error in __DEV__.
   * 2. Captures the exception in Sentry with context and attributes.
   * 3. Forwards exception event to PostHog with session and device metadata.
   */
  static error(error: unknown, context: string = 'General') {
    const err = error instanceof Error ? error : new Error(String(error));
    if (__DEV__) {
      console.error(`[ERROR]: ${context}`, err);
    }

    // 1. Sentry exception capture
    try {
      Sentry.captureException(err, {
        tags: { context },
        extra: { ...CrashLogger.contextAttributes },
      });
    } catch {
      // Non-fatal
    }

    // 2. PostHog exception capture
    try {
      posthog?.captureException(err, {
        context,
        ...CrashLogger.contextAttributes,
      });
    } catch {
      // Non-fatal
    }
  }

  /**
   * Deliberately throws an error to test error boundary and crash capturing.
   */
  static testCrash() {
    throw new Error('Test crash triggered from CrashLogger.testCrash()');
  }
}

export { AppLogger, CrashLogger };
