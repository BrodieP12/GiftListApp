/**
 * UpdatePromptPacing.ts
 *
 * Optional update prompts (Google Play's "update available" sheet, and
 * "Restart to finish installing") appear at most once every few days, not
 * on every launch. Required updates (below `minimum_version`) aren't paced:
 * the app can't be used without them.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { CrashLogger } from './LoggingService';

/** How long after one optional update prompt before the next may show. */
export const UPDATE_PROMPT_INTERVAL_MS = 3 * 24 * 60 * 60 * 1000;

const LAST_PROMPT_KEY = 'giftlist:lastOptionalUpdatePromptAt';

export const UpdatePromptPacing = {
  /** Whether an optional update prompt may show now. Shows it if storage can't be read. */
  async mayPrompt(now: number = Date.now()): Promise<boolean> {
    try {
      const last = Number(await AsyncStorage.getItem(LAST_PROMPT_KEY));
      return !last || now - last >= UPDATE_PROMPT_INTERVAL_MS;
    } catch (err) {
      CrashLogger.error(err, 'UpdatePromptPacing.mayPrompt');
      return true;
    }
  },

  /** Records that an optional update prompt was just shown. */
  async markPrompted(now: number = Date.now()): Promise<void> {
    try {
      await AsyncStorage.setItem(LAST_PROMPT_KEY, String(now));
    } catch (err) {
      CrashLogger.error(err, 'UpdatePromptPacing.markPrompted');
    }
  },
};
