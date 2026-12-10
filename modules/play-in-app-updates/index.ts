/**
 * Google Play in-app updates (Android only). `PlayInAppUpdates` is null on iOS,
 * web, Expo Go and in tests, so callers fall back to the download link.
 */

import { requireOptionalNativeModule } from 'expo';

export type PlayInstallStatus =
  | 'pending'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'installed'
  | 'failed'
  | 'canceled'
  | 'unknown';

export interface PlayUpdateState {
  /** A newer version is live on this user's Play track. */
  available: boolean;
  /** An immediate update was interrupted and must be resumed. */
  inProgress: boolean;
  immediateAllowed: boolean;
  flexibleAllowed: boolean;
  installStatus: PlayInstallStatus;
}

interface PlayInAppUpdatesModule {
  check(): Promise<PlayUpdateState>;
  start(immediate: boolean): Promise<boolean>;
  completeUpdate(): Promise<void>;
  addListener(
    eventName: 'onStatusChange',
    listener: (event: { status: PlayInstallStatus }) => void,
  ): { remove(): void };
}

export const PlayInAppUpdates =
  requireOptionalNativeModule<PlayInAppUpdatesModule>('PlayInAppUpdates');
