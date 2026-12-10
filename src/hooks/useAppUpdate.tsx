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
 */

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { Alert } from 'react-native';
import { UpdateService } from '../services/UpdateService';
import { UpdateModal } from '../components/common/UpdateModal';
import { AppUpdateInfo } from '../types/updates';
import type { PlayUpdateState } from '../../modules/play-in-app-updates';

interface UpdateContextType {
  isChecking: boolean;
  updateInfo: AppUpdateInfo | null;
  error: string | null;
  checkForUpdates: () => Promise<void>;
  openUpdate: () => Promise<boolean>;
}

const UpdateContext = createContext<UpdateContextType | undefined>(undefined);

const askToRestart = () => {
  Alert.alert('Update ready', 'Restart GiftList to finish installing the update.', [
    { text: 'Later', style: 'cancel' },
    { text: 'Restart', onPress: () => UpdateService.completePlayUpdate() },
  ]);
};

export const UpdateProvider = ({ children }: { children: React.ReactNode }) => {
  const [isChecking, setIsChecking] = useState<boolean>(false);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [playUpdate, setPlayUpdate] = useState<PlayUpdateState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const promptedThisLaunch = useRef(false);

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

  // Once per launch: resume/force an update, or offer Play's flexible prompt.
  useEffect(() => {
    if (!playUpdate || promptedThisLaunch.current) return;
    if (playUpdate.installStatus === 'downloaded') {
      promptedThisLaunch.current = true;
      askToRestart();
    } else if (playUpdate.inProgress || (updateInfo?.isForced && playUpdate.available)) {
      promptedThisLaunch.current = true;
      openUpdate();
    } else if (playUpdate.available && playUpdate.flexibleAllowed) {
      promptedThisLaunch.current = true;
      UpdateService.startPlayUpdate(false);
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

export const useAppUpdate = (): UpdateContextType => {
  const context = useContext(UpdateContext);
  if (!context) {
    throw new Error('useAppUpdate must be used within an UpdateProvider');
  }
  return context;
};
