/**
 * UpdateService.ts
 *
 * Handles remote version checking and update launching backed by Supabase
 * (`public.app_config` table).
 *
 * This covers store releases (new native builds). JS-only changes ship
 * over the air instead; see `OtaUpdateService`.
 */

import { Platform, Linking } from 'react-native';
import Constants from 'expo-constants';
import { supabase } from '../api/supabase';
import { AppLogger, CrashLogger } from './LoggingService';
import { AppUpdateConfig, AppUpdateInfo } from '../types/updates';
import {
  PlayInAppUpdates,
  PlayInstallStatus,
  PlayUpdateState,
} from '../../modules/play-in-app-updates';

/**
 * Pure semantic version comparison helper.
 * Returns:
 *   1 if v1 > v2
 *  -1 if v1 < v2
 *   0 if v1 === v2
 */
export function compareSemver(v1: string, v2: string): number {
  /** Strips a leading "v" and spaces. */
  const sanitize = (v: string) => v.replace(/^v/, '').trim();
  const parts1 = sanitize(v1).split('.').map(num => parseInt(num, 10) || 0);
  const parts2 = sanitize(v2).split('.').map(num => parseInt(num, 10) || 0);

  const length = Math.max(parts1.length, parts2.length);
  for (let i = 0; i < length; i++) {
    const p1 = parts1[i] ?? 0;
    const p2 = parts2[i] ?? 0;
    if (p1 > p2) return 1;
    if (p1 < p2) return -1;
  }
  return 0;
}

/** Store-release version checks and Google Play in-app updates. */
export const UpdateService = {
  /**
   * Retrieves the current installed app version from Expo constants.
   */
  getCurrentVersion(): string {
    return Constants.expoConfig?.version ?? '1.0.0';
  },

  /**
   * Checks Supabase `public.app_config` for the `app_version` remote config.
   * Compares the remote `latest_version` against the running version.
   */
  async checkForUpdates(): Promise<AppUpdateInfo | null> {
    const currentVersion = this.getCurrentVersion();

    try {
      const { data, error } = await supabase
        .from('app_config')
        .select('value')
        .eq('key', 'app_version')
        .maybeSingle();

      if (error) {
        CrashLogger.error(error, 'UpdateService.checkForUpdates');
        return null;
      }

      if (!data || !data.value) {
        // No version config entry present in database yet
        return {
          isAvailable: false,
          isForced: false,
          currentVersion,
          latestVersion: currentVersion,
        };
      }

      const config = data.value as AppUpdateConfig;
      const latestVersion = config.latest_version || currentVersion;
      const isAvailable = compareSemver(latestVersion, currentVersion) > 0;

      // force_update only applies to people who are actually behind; otherwise
      // the blocking update screen would lock out users already on the latest.
      const isForced =
        (!!config.minimum_version && compareSemver(config.minimum_version, currentVersion) > 0) ||
        (!!config.force_update && isAvailable);

      let downloadUrl: string | undefined;
      if (typeof config.download_url === 'string') {
        downloadUrl = config.download_url;
      } else if (config.download_url && typeof config.download_url === 'object') {
        downloadUrl = Platform.OS === 'ios' ? config.download_url.ios : config.download_url.android;
      }

      return {
        isAvailable,
        isForced,
        currentVersion,
        latestVersion,
        minimumVersion: config.minimum_version,
        releaseNotes: config.release_notes,
        downloadUrl,
      };
    } catch (err) {
      CrashLogger.error(err, 'UpdateService.checkForUpdates');
      return null;
    }
  },

  /**
   * Asks Google Play whether a newer version is live for this user. Null when
   * Play updates are unavailable (iOS, not installed from Play, no Play Store).
   */
  async checkPlayUpdate(): Promise<PlayUpdateState | null> {
    if (!PlayInAppUpdates) return null;
    try {
      return await PlayInAppUpdates.check();
    } catch (err) {
      // Expected on sideloaded APK installs.
      AppLogger.info('Play update check unavailable', { error: String(err) });
      return null;
    }
  },

  /**
   * Starts Play's update flow: immediate = full-screen, must finish first;
   * flexible = downloads in the background. Returns false if Play can't.
   */
  async startPlayUpdate(immediate: boolean): Promise<boolean> {
    if (!PlayInAppUpdates) return false;
    try {
      return await PlayInAppUpdates.start(immediate);
    } catch (err) {
      CrashLogger.error(err, 'UpdateService.startPlayUpdate');
      return false;
    }
  },

  /** Installs a downloaded flexible update; Play restarts the app. */
  async completePlayUpdate(): Promise<void> {
    try {
      await PlayInAppUpdates?.completeUpdate();
    } catch (err) {
      CrashLogger.error(err, 'UpdateService.completePlayUpdate');
    }
  },

  onPlayStatusChange(listener: (status: PlayInstallStatus) => void): () => void {
    const sub = PlayInAppUpdates?.addListener('onStatusChange', (e) => listener(e.status));
    return () => sub?.remove();
  },

  /**
   * Launches the download or store link using React Native's Linking API.
   */
  async openUpdate(url?: string): Promise<boolean> {
    if (!url) return false;

    try {
      const canOpen = await Linking.canOpenURL(url);
      if (canOpen) {
        await Linking.openURL(url);
        return true;
      } else {
        CrashLogger.error(new Error(`Cannot open URL: ${url}`), 'UpdateService.openUpdate');
        return false;
      }
    } catch (err) {
      CrashLogger.error(err, 'UpdateService.openUpdate');
      return false;
    }
  },
};
