/**
 * AppUpdatePush.ts
 *
 * What happens when someone taps an "update ready" push. The server sends
 * these (supabase/migrations/020_update_push.sql):
 * - `updateKind: 'store'` when a Play release goes live (latest_version
 *   raised in app_config): opens GiftList's Play listing.
 * - `updateKind: 'ota'` when an over-the-air update is published with
 *   "Notify users": downloads it and restarts into it.
 */

import Constants from 'expo-constants';
import { OtaUpdateService } from './OtaUpdateService';
import { UpdateService } from './UpdateService';
import { NotificationActionData } from '../types/notifications';

/** GiftList's Play Store page. The Play app opens it on Android. */
export function playStoreUrl(): string {
  const packageName = Constants.expoConfig?.android?.package ?? 'com.brodiepasker.giftlistapp';
  return `https://play.google.com/store/apps/details?id=${packageName}`;
}

/** Handles a tap on an app_update push. Never throws. */
export async function openFromUpdatePush(data: NotificationActionData | undefined): Promise<void> {
  if (data?.updateKind === 'ota') {
    // Nothing newer (already applied) just leaves the user in the app.
    await OtaUpdateService.updateNow();
  } else if (data?.updateKind === 'store') {
    await UpdateService.openUpdate(playStoreUrl());
  }
}
