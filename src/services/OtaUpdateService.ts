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
 * 1. Every cold start, `UpdateProvider` calls `checkOnLaunch`, which checks
 *    for a newer update and downloads it in the background. From 1.0.21 the
 *    app does this itself (`checkAutomatically: ON_ERROR_RECOVERY`) instead
 *    of expo-updates doing it natively, because expo-updates only reports
 *    download progress (`useUpdates().downloadProgress`, shown on Profile)
 *    for downloads started from JS. Startup never waits on the network
 *    (`fallbackToCacheTimeout: 0`). If an update crashes on launch,
 *    expo-updates still downloads a newer one natively (error recovery), so
 *    a bad update can be fixed by the next. Builds before 1.0.21 check
 *    natively (`ON_LOAD`), so `checkOnLaunch` does nothing there.
 * 2. `UpdateProvider` also calls `fetchUpdate()` when the app returns to the
 *    foreground, since Android can keep an app alive for days.
 * 3. A downloaded update is applied on the next cold start, or sooner by
 *    `UpdateProvider` once the user has been away long enough that reloading
 *    won't interrupt them (see `shouldApplyOnResume`).
 *
 * Tapping an "update ready" push (migration 021) skips the wait: `updateNow`
 * downloads the update and restarts into it straight away.
 *
 * Native changes (new native modules, permissions, app.json plugins) can't
 * ship this way: they need a store build with a new `version`.
 */

import * as Updates from 'expo-updates';
import { UpdatesCheckAutomaticallyValue } from 'expo-updates';
import { AppLogger, CrashLogger } from './LoggingService';

/** Don't check more than once per this interval when the app resumes. */
export const OTA_CHECK_INTERVAL_MS = 60 * 60 * 1000; // 1 hour

/** Apply a downloaded update on resume only if the user was away this long. */
export const OTA_APPLY_AFTER_BACKGROUND_MS = 30 * 60 * 1000; // 30 minutes

/**
 * How long a tap on an "update ready" push still counts. Past this, an update
 * that finishes downloading waits for the usual quiet moment instead of
 * restarting the app under the user.
 */
export const OTA_APPLY_REQUEST_TTL_MS = 5 * 60 * 1000; // 5 minutes

/** When `updateNow` was last asked for, until it's done; see `takeApplyRequest`. */
let applyRequestedAt: number | null = null;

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

  /**
   * The launch check: downloads a newer update in the background, as
   * expo-updates did natively before 1.0.21 (see the file comment). Only
   * when this build leaves the launch check to JS, so builds that still
   * check natively don't check twice. Never throws.
   */
  async checkOnLaunch(): Promise<boolean> {
    if (Updates.checkAutomatically !== UpdatesCheckAutomaticallyValue.ON_ERROR_RECOVERY) return false;
    return this.fetchUpdate();
  },

  /**
   * Gets the latest update and restarts into it now. For when the user asked
   * for it (tapped an "update ready" push), so the restart isn't a surprise.
   * Returns false if there's nothing newer or it couldn't download. If the
   * launch check is already downloading it, `UpdateProvider` restarts once
   * that finishes (`takeApplyRequest`). Never throws.
   */
  async updateNow(): Promise<boolean> {
    if (!this.isEnabled()) return false;
    applyRequestedAt = Date.now();
    try {
      const check = await Updates.checkForUpdateAsync();
      if (!check.isAvailable) {
        applyRequestedAt = null;
        return false;
      }
      await Updates.fetchUpdateAsync();
    } catch (err) {
      AppLogger.info('OTA update now failed', { error: String(err) });
      return false;
    }
    await this.applyUpdate();
    return true;
  },

  /**
   * True once if `updateNow` was asked for an update in the last few minutes
   * and didn't finish it itself, so `UpdateProvider` should restart as soon
   * as one is downloaded.
   */
  takeApplyRequest(now: number = Date.now()): boolean {
    const requestedAt = applyRequestedAt;
    applyRequestedAt = null;
    return requestedAt !== null && now - requestedAt <= OTA_APPLY_REQUEST_TTL_MS;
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
