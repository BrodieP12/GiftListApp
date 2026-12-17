/**
 * ShareCardService.ts
 *
 * Groundwork for the list Share Card (#92): a picture of a list to post to
 * social media or send in a chat. The native pieces (capturing a view as an
 * image, and the system share sheet for files) are in the app from 1.0.21,
 * so the card itself can ship later as an over-the-air update. Nothing
 * calls this yet.
 *
 * This draws the card on the phone, as an ordinary React Native view that
 * is captured to a PNG, instead of the server-rendered card in the plan
 * (PLANNED_FEATURES "92. Gift List as Share Card"): no Puppeteer function to
 * run, and the card can use the app's themes and fonts.
 */
import type { RefObject } from 'react';
import type { View } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import * as Sharing from 'expo-sharing';

/** A story-sized card: 1080 × 1920. */
export const SHARE_CARD_SIZE = { width: 1080, height: 1920 };

export const ShareCardService = {
  /**
   * Captures the view in `ref` (the card, laid out at any size; it's scaled
   * to SHARE_CARD_SIZE) as a PNG file and returns its path.
   */
  async capture(ref: RefObject<View | null>): Promise<string> {
    if (!ref.current) throw new Error('The card isn’t ready yet.');
    return captureRef(ref, { format: 'png', quality: 1, result: 'tmpfile', ...SHARE_CARD_SIZE });
  },

  /**
   * Captures the card and opens the share sheet with it. Returns false if
   * this phone can't share files.
   */
  async share(ref: RefObject<View | null>, dialogTitle = 'Share your list'): Promise<boolean> {
    if (!(await Sharing.isAvailableAsync())) return false;
    const uri = await this.capture(ref);
    await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle, UTI: 'public.png' });
    return true;
  },
};
