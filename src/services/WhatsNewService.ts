import AsyncStorage from '@react-native-async-storage/async-storage';
import { RELEASE_NOTES, ReleaseNote } from '../constants/releaseNotes';

// Not sensitive: only remembers which version's notes were already shown.
const SEEN_KEY = '@giftlist_whats_new_seen_version';

/**
 * The note to pop up on launch: the installed version's entry, if there is one
 * and this phone hasn't shown it yet. Otherwise null.
 */
export function noteToShowOnLaunch(
  currentVersion: string,
  seenVersion: string | null,
  notes: ReleaseNote[] = RELEASE_NOTES
): ReleaseNote | null {
  if (seenVersion === currentVersion) return null;
  return notes.find((note) => note.version === currentVersion) ?? null;
}

export const WhatsNewService = {
  async getSeenVersion(): Promise<string | null> {
    try {
      return await AsyncStorage.getItem(SEEN_KEY);
    } catch {
      return null;
    }
  },

  /** Records that this version's notes were shown (or aren't needed, e.g. a brand-new account). */
  async markSeen(version: string): Promise<void> {
    try {
      await AsyncStorage.setItem(SEEN_KEY, version);
    } catch {
      // Worst case the notes show once more on the next launch.
    }
  },
};
