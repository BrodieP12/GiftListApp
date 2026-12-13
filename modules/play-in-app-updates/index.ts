/**
 * Google Play in-app updates (Android only). `PlayInAppUpdates` is null on iOS,
 * web, Expo Go and in tests, so callers fall back to the download link.
 */

import { requireOptionalNativeModule } from 'expo';

/** Where a flexible Play update download/install currently is. */
export type PlayInstallStatus =
  | 'pending'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'installed'
  | 'failed'
  | 'canceled'
  | 'unknown';

/** What Google Play reports about an available update for this install. */
export interface PlayUpdateState {
  /** A newer version is live on this user's Play track. */
  available: boolean;
  /** An immediate update was interrupted and must be resumed. */
  inProgress: boolean;
  immediateAllowed: boolean;
  flexibleAllowed: boolean;
  installStatus: PlayInstallStatus;
}

/** The native module's API (Android only; `null` elsewhere). */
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
