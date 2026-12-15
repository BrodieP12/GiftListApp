/**
 * NotificationPrompt.tsx
 *
 * Asks once per phone, on launch, whether to turn on notifications, so people
 * don't have to find the setting. Explains first, then shows Android's dialog
 * (or the app's system settings if they blocked it before). Waits for `ready`
 * (What's New closed), a saved profile and the `notifications` flag, and stays
 * out of the way of a required update.
 */

import React, { useEffect, useRef, useState } from 'react';
import { ConfirmationModal } from '../modals/Confirmation';
import { useAuth } from '../../hooks/useAuth';
import { useAppUpdate } from '../../hooks/useAppUpdate';
import { FeatureFlags, useFlag } from '../../hooks/useFlag';
import { mergeNotificationPreferences } from '../../constants/notifications';
import { NotificationService } from '../../services/NotificationService';
import { posthog } from '../../config/posthog';

/** Props for `NotificationPrompt`. */
interface NotificationPromptProps {
  /** False while another launch pop-up (What's New) may still show. */
  ready: boolean;
}

/** Offers to turn on notifications the first time it's relevant on this phone. */
export const NotificationPrompt = ({ ready }: NotificationPromptProps) => {
  const { user } = useAuth();
  const { updateInfo } = useAppUpdate();
  const flagOn = useFlag(FeatureFlags.notifications);
  const [visible, setVisible] = useState(false);
  const checkedThisLaunch = useRef(false);

  // Someone who switched notifications off in the app isn't asked again.
  const wantsNotifications = mergeNotificationPreferences(
    user?.notificationPreferences
  ).globalEnabled;
  const hasSavedProfile = !!user?.createdAt;

  useEffect(() => {
    if (!ready || !flagOn || !hasSavedProfile || !wantsNotifications) return;
    if (checkedThisLaunch.current) return;
    checkedThisLaunch.current = true;

    NotificationService.shouldOfferOnLaunch().then((offer) => {
      if (!offer) return;
      setVisible(true);
      NotificationService.markOffered();
    });
  }, [ready, flagOn, hasSavedProfile, wantsNotifications]);

  return (
    <ConfirmationModal
      visible={visible && !updateInfo?.isForced}
      type="info"
      title="Turn on notifications?"
      message="Find out when friends send you a request or a message, add gifts to your lists, or join them. You can choose which ones in Settings › Notifications."
      confirmText="Turn on"
      cancelText="Not now"
      onConfirm={() => {
        setVisible(false);
        posthog?.capture('notification_prompt_answered', { enabled: true });
        NotificationService.enableFromOffer();
      }}
      onCancel={() => {
        setVisible(false);
        posthog?.capture('notification_prompt_answered', { enabled: false });
      }}
    />
  );
};
