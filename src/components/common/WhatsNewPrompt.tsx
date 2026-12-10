/**
 * WhatsNewPrompt.tsx
 *
 * Shows the installed version's "What's new" once, the first time a signed-in
 * user opens that version. Waits for a saved profile (so a brand-new account
 * mid-sign-up never sees it) and stays out of the way of a required update.
 */

import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { useAppUpdate } from '../../hooks/useAppUpdate';
import { UpdateService } from '../../services/UpdateService';
import { WhatsNewService, noteToShowOnLaunch } from '../../services/WhatsNewService';
import { RELEASE_NOTES, ReleaseNote } from '../../constants/releaseNotes';
import { WhatsNewModal } from './WhatsNewModal';

export const WhatsNewPrompt = () => {
  const { user } = useAuth();
  const { updateInfo } = useAppUpdate();
  const [notes, setNotes] = useState<ReleaseNote[] | null>(null);
  const checkedThisLaunch = useRef(false);

  const hasSavedProfile = !!user?.createdAt;

  useEffect(() => {
    if (!hasSavedProfile || checkedThisLaunch.current) return;
    checkedThisLaunch.current = true;

    const currentVersion = UpdateService.getCurrentVersion();
    WhatsNewService.getSeenVersion().then((seen) => {
      const note = noteToShowOnLaunch(currentVersion, seen);
      if (!note) return;
      setNotes([note]);
      WhatsNewService.markSeen(currentVersion);
    });
  }, [hasSavedProfile]);

  const showingLatestOnly = notes?.length === 1;

  return (
    <WhatsNewModal
      visible={!!notes && !updateInfo?.isForced}
      notes={notes ?? []}
      onClose={() => setNotes(null)}
      onShowAll={showingLatestOnly && RELEASE_NOTES.length > 1 ? () => setNotes(RELEASE_NOTES) : undefined}
    />
  );
};
