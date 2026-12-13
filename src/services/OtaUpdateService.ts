/**
 * OtaUpdateService.ts
 *
 * Over-the-air (OTA) JavaScript updates via EAS Update (`expo-updates`).
 *
 * An OTA update replaces the app's JS bundle and assets without a Play Store
 * release. It only reaches store builds with the same runtime version, which
 * is the app version in `app.json` (`runtimeVersion.policy: appVersion`). So
 * an update published while `version` is 1.0.17 reaches 1.0.17 builds only.
 *
 * Lifecycle:
 * 1. Every cold start, expo-updates checks for a newer update and downloads it
 *    in the background (`checkAutomatically: ON_LOAD`,
 *    `fallbackToCacheTimeout: 0`, so startup never waits on the network).
 * 2. `UpdateProvider` also calls `fetchUpdate()` when the app returns to the
 *    foreground, since Android can keep an app alive for days.
 * 3. A downloaded update is applied on the next cold start, or sooner by
 *    `UpdateProvider` once the user has been away long enough that reloading
 *    won't interrupt them (see `shouldApplyOnResume`).
 *
 * Native changes (new native modules, permissions, app.json plugins) can't
 * ship this way: they need a store build with a new `version`.
 */

import * as Updates from 'expo-updates';
import { AppLogger, CrashLogger } from './LoggingService';

/** Don't check more than once per this interval when the app resumes. */
export const OTA_CHECK_INTERVAL_MS = 60 * 60 * 1000; // 1 hour

/** Apply a downloaded update on resume only if the user was away this long. */
export const OTA_APPLY_AFTER_BACKGROUND_MS = 30 * 60 * 1000; // 30 minutes

/**
 * Whether a downloaded update should be applied (app reloaded) as the app
 * returns to the foreground. Only when one is waiting and the user has been
 * away long enough that they aren't mid-task.
 */
export const shouldApplyOnResume = (
  isUpdatePending: boolean,
  backgroundedAt: number | null,
  now: number,
): boolean =>
  isUpdatePending && backgroundedAt !== null && now - backgroundedAt >= OTA_APPLY_AFTER_BACKGROUND_MS;

/** Over-the-air (JS-only) updates through expo-updates. */
export const OtaUpdateService = {
  /** False in development, Expo Go and dev-client builds. */
  isEnabled(): boolean {
    return Updates.isEnabled && !__DEV__;
  },

  /**
   * Checks EAS Update for a newer bundle for this build and downloads it.
   * Returns true if a new update was downloaded (it applies on next start).
   * Never throws: an offline or failed check just returns false.
   */
  async fetchUpdate(): Promise<boolean> {
    if (!this.isEnabled()) return false;
    try {
      const check = await Updates.checkForUpdateAsync();
      if (!check.isAvailable) return false;
      const result = await Updates.fetchUpdateAsync();
      if (result.isNew) AppLogger.info('OTA update downloaded', { updateId: result.manifest?.id });
      return result.isNew;
    } catch (err) {
      // Usually just offline; not worth a crash report.
      AppLogger.info('OTA update check failed', { error: String(err) });
      return false;
    }
  },

  /** Restarts the JS app on the downloaded update. */
  async applyUpdate(): Promise<void> {
    if (!this.isEnabled()) return;
    try {
      await Updates.reloadAsync();
    } catch (err) {
      CrashLogger.error(err, 'OtaUpdateService.applyUpdate');
    }
  },

  /** Which bundle is running, for logs and bug reports. */
  getRunningUpdate() {
    return {
      updateId: Updates.updateId,
      channel: Updates.channel,
      runtimeVersion: Updates.runtimeVersion,
      isEmbeddedLaunch: Updates.isEmbeddedLaunch,
      createdAt: Updates.createdAt?.toISOString() ?? null,
    };
  },
};
