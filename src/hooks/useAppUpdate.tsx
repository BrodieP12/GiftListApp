/**
 * useAppUpdate.tsx
 *
 * Provides application update state and actions to the component tree via
 * React context. Checks for updates on app load without blocking the first
 * render, then:
 * - below `minimum_version` (Supabase app_config): shows a blocking update
 *   dialog and starts Google Play's full-screen (immediate) update;
 * - otherwise, if Play has a newer version: shows Play's flexible prompt once
 *   per launch; when the download finishes, asks the user to restart.
 * Installs not from Play (iOS, sideloaded APKs) fall back to the download link.
 *
 * Separately, it keeps the JS bundle current with over-the-air (OTA) updates
 * from EAS Update; see `OtaUpdateService` for the full lifecycle.
 */

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { Alert, AppState } from 'react-native';
import { useUpdates } from 'expo-updates';
import { UpdateService } from '../services/UpdateService';
import { UpdatePromptPacing } from '../services/UpdatePromptPacing';
import {
  OtaUpdateService,
  OTA_CHECK_INTERVAL_MS,
  shouldApplyOnResume,
} from '../services/OtaUpdateService';
import { UpdateModal } from '../components/common/UpdateModal';
import { AppUpdateInfo } from '../types/updates';
import type { PlayUpdateState } from '../../modules/play-in-app-updates';

/** What `useAppUpdate` returns. */
interface UpdateContextType {
  isChecking: boolean;
  updateInfo: AppUpdateInfo | null;
  error: string | null;
  checkForUpdates: () => Promise<void>;
  openUpdate: () => Promise<boolean>;
}

const UpdateContext = createContext<UpdateContextType | undefined>(undefined);

/** Asks the user to restart so a downloaded Play update installs. */
const askToRestart = () => {
  Alert.alert('Update ready', 'Restart GiftList to finish installing the update.', [
    { text: 'Later', style: 'cancel' },
    { text: 'Restart', onPress: () => UpdateService.completePlayUpdate() },
  ]);
};

/** Checks for store and Play updates at launch and shares the result through `useAppUpdate`. */
export const UpdateProvider = ({ children }: { children: React.ReactNode }) => {
  const [isChecking, setIsChecking] = useState<boolean>(false);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [playUpdate, setPlayUpdate] = useState<PlayUpdateState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const promptedThisLaunch = useRef(false);

  /** Checks the store version config and Google Play for a newer version. */
  const checkForUpdates = useCallback(async () => {
    setIsChecking(true);
    setError(null);
    try {
      const [info, play] = await Promise.all([
        UpdateService.checkForUpdates(),
        UpdateService.checkPlayUpdate(),
      ]);
      setPlayUpdate(play);
      if (info) {
        setUpdateInfo(info);
      } else {
        setError('Unable to check for updates');
      }
    } catch {
      setError('Network error while checking for updates');
    } finally {
      setIsChecking(false);
    }
  }, []);

  /** Starts the update: Play's in-app flow when available, else the store link. Returns whether it started. */
  const openUpdate = useCallback(async (): Promise<boolean> => {
    if (playUpdate?.available || playUpdate?.inProgress) {
      const immediate =
        playUpdate.inProgress ||
        (playUpdate.immediateAllowed && (!!updateInfo?.isForced || !playUpdate.flexibleAllowed));
      if (await UpdateService.startPlayUpdate(immediate)) return true;
    }
    if (!updateInfo?.downloadUrl) return false;
    return await UpdateService.openUpdate(updateInfo.downloadUrl);
  }, [playUpdate, updateInfo]);

  // Check for updates automatically on app mount
  useEffect(() => {
    checkForUpdates();
  }, [checkForUpdates]);

  // A flexible download finished (now, or in an earlier session): ask to restart.
  useEffect(() => {
    return UpdateService.onPlayStatusChange((status) => {
      if (status === 'downloaded') askToRestart();
    });
  }, []);

  // OTA updates. Checks on every cold start (OtaUpdateService.checkOnLaunch:
  // started from JS so its download progress shows on Profile), and also
  // when the app comes back to the foreground (at most hourly), and
  // applies a downloaded update on return only if the user has been away a
  // while, so a reload never interrupts something they're in the middle of.
  // Otherwise the update simply applies on the next cold start.
  const { isUpdatePending } = useUpdates();
  const isUpdatePendingRef = useRef(isUpdatePending);
  isUpdatePendingRef.current = isUpdatePending;
  useEffect(() => {
    if (!OtaUpdateService.isEnabled()) return;
    OtaUpdateService.checkOnLaunch();
    let lastCheck = Date.now();
    let backgroundedAt: number | null = null;
    const sub = AppState.addEventListener('change', (state) => {
      const now = Date.now();
      if (state === 'background') {
        backgroundedAt = now;
        return;
      }
      if (state !== 'active') return;
      if (shouldApplyOnResume(isUpdatePendingRef.current, backgroundedAt, now)) {
        OtaUpdateService.applyUpdate();
        return;
      }
      backgroundedAt = null;
      if (now - lastCheck >= OTA_CHECK_INTERVAL_MS) {
        lastCheck = now;
        OtaUpdateService.fetchUpdate();
      }
    });
    return () => sub.remove();
  }, []);

  // The user tapped an "update ready" push while the launch check was still
  // downloading it (OtaUpdateService.updateNow): restart as soon as it lands.
  useEffect(() => {
    if (isUpdatePending && OtaUpdateService.takeApplyRequest()) {
      OtaUpdateService.applyUpdate();
    }
  }, [isUpdatePending]);

  // Once per launch: resume/force an update, or offer an optional one.
  // Optional prompts (restart to install, Play's flexible sheet) show at
  // most once every few days (UpdatePromptPacing), so "Later" is respected;
  // a required update is never held back.
  useEffect(() => {
    if (!playUpdate || promptedThisLaunch.current) return;
    const isForced = !!updateInfo?.isForced;
    const prompt = (show: () => void) => {
      promptedThisLaunch.current = true;
      if (isForced) {
        show();
        return;
      }
      UpdatePromptPacing.mayPrompt().then((may) => {
        if (!may) return;
        UpdatePromptPacing.markPrompted();
        show();
      });
    };
    if (playUpdate.installStatus === 'downloaded') {
      prompt(askToRestart);
    } else if (playUpdate.inProgress || (isForced && playUpdate.available)) {
      promptedThisLaunch.current = true;
      openUpdate();
    } else if (playUpdate.available && playUpdate.flexibleAllowed) {
      prompt(() => UpdateService.startPlayUpdate(false));
    }
  }, [playUpdate, updateInfo?.isForced, openUpdate]);

  return (
    <UpdateContext.Provider
      value={{
        isChecking,
        updateInfo,
        error,
        checkForUpdates,
        openUpdate,
      }}
    >
      {children}
      {/* Blocking: no "Later" button and the back button does nothing. */}
      <UpdateModal
        visible={!!updateInfo?.isForced}
        updateInfo={updateInfo}
        onClose={() => {}}
        onUpdate={openUpdate}
      />
    </UpdateContext.Provider>
  );
};

/** Update state and actions from the nearest `UpdateProvider`. */
export const useAppUpdate = (): UpdateContextType => {
  const context = useContext(UpdateContext);
  if (!context) {
    throw new Error('useAppUpdate must be used within an UpdateProvider');
  }
  return context;
};
