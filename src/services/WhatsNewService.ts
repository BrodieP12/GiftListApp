import AsyncStorage from '@react-native-async-storage/async-storage';
import { RELEASE_NOTES, ReleaseNote, noteKey } from '../constants/releaseNotes';

// Not sensitive: only remembers which notes were already shown, as the key
// of the newest one (see noteKey). Older app versions stored a bare version
// such as "1.0.18", which is the key of that version's first entry.
const SEEN_KEY = '@giftlist_whats_new_seen_version';

/**
 * The notes to pop up on launch: the installed version's entries (newest
 * first) that this phone hasn't shown yet. Empty when there are none.
 */
export function notesToShowOnLaunch(
  currentVersion: string,
  seenKey: string | null,
  notes: ReleaseNote[] = RELEASE_NOTES
): ReleaseNote[] {
  const forVersion = notes.filter((note) => note.version === currentVersion);
  const seenIndex = forVersion.findIndex((note) => noteKey(note) === seenKey);
  return seenIndex === -1 ? forVersion : forVersion.slice(0, seenIndex);
}

/** The key to store once everything for `currentVersion` has been shown. */
export function latestKeyFor(
  currentVersion: string,
  notes: ReleaseNote[] = RELEASE_NOTES
): string {
  const newest = notes.find((note) => note.version === currentVersion);
  return newest ? noteKey(newest) : currentVersion;
}

/** Remembers which release notes the user has already seen. */
export const WhatsNewService = {
  /** The last release-notes key the user saw, or null. */
  async getSeenVersion(): Promise<string | null> {
    try {
      return await AsyncStorage.getItem(SEEN_KEY);
    } catch {
      return null;
    }
  },

  /** Records the newest note shown (or not needed, e.g. a brand-new account); see latestKeyFor. */
  async markSeen(key: string): Promise<void> {
    try {
      await AsyncStorage.setItem(SEEN_KEY, key);
    } catch {
      // Worst case the notes show once more on the next launch.
    }
  },
};
