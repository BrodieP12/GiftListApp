/**
 * WhatsNewPrompt.tsx
 *
 * Shows the installed version's "What's new" once, the first time a signed-in
 * user opens that version, and again for each over-the-air update's entry. Waits for a saved profile (so a brand-new account
 * mid-sign-up never sees it) and for a password reset to finish (it would
 * cover the new-password screen), and stays out of the way of a required update.
 */

import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { useAppUpdate } from '../../hooks/useAppUpdate';
import { UpdateService } from '../../services/UpdateService';
import { WhatsNewService, notesToShowOnLaunch, latestKeyFor } from '../../services/WhatsNewService';
import { RELEASE_NOTES, ReleaseNote } from '../../constants/releaseNotes';
import { WhatsNewModal } from './WhatsNewModal';
import { posthog } from '../../config/posthog';

/** Props for `WhatsNewPrompt`. */
interface WhatsNewPromptProps {
  /** Called once this launch's notes are closed, or when there are none to show. */
  onDone?: () => void;
}

/** Shows the release notes once after the app updates, for signed-in users. */
export const WhatsNewPrompt = ({ onDone }: WhatsNewPromptProps) => {
  const { user, isRecoveringPassword } = useAuth();
  const { updateInfo } = useAppUpdate();
  const [notes, setNotes] = useState<ReleaseNote[] | null>(null);
  const [showingAll, setShowingAll] = useState(false);
  const checkedThisLaunch = useRef(false);

  const hasSavedProfile = !!user?.createdAt;

  useEffect(() => {
    if (!hasSavedProfile || isRecoveringPassword || checkedThisLaunch.current) return;
    checkedThisLaunch.current = true;

    const currentVersion = UpdateService.getCurrentVersion();
    WhatsNewService.getSeenVersion().then((seen) => {
      const unseen = notesToShowOnLaunch(currentVersion, seen);
      if (unseen.length === 0) {
        onDone?.();
        return;
      }
      setNotes(unseen);
      posthog?.capture('whats_new_opened', { source: 'launch', notes: unseen.length });
      WhatsNewService.markSeen(latestKeyFor(currentVersion));
    });
  }, [hasSavedProfile, isRecoveringPassword, onDone]);

  return (
    <WhatsNewModal
      visible={!!notes && !updateInfo?.isForced}
      notes={notes ?? []}
      onClose={() => {
        setNotes(null);
        onDone?.();
      }}
      onShowAll={
        !showingAll && notes && notes.length < RELEASE_NOTES.length
          ? () => {
              setShowingAll(true);
              setNotes(RELEASE_NOTES);
              posthog?.capture('whats_new_show_all_tapped');
            }
          : undefined
      }
    />
  );
};
