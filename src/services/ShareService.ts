/**
 * ShareService.ts
 *
 * Opens the system share sheet so a list's join code can be sent through any
 * app on the phone (Messages, WhatsApp, email…), not just in-app chat.
 *
 * The message always carries the tester invite link too: whoever receives it
 * can install GiftList first and then join the list, which turns every
 * shared list into a way to grow the tester group.
 *
 * Uses React Native's built-in `Share` API, so it needs no new native module
 * and ships fine in an OTA update.
 */
import { Share } from 'react-native';
import { TESTER_INVITE_URL } from '../constants/share';
import { posthog } from '../config/posthog';
import { CrashLogger } from './LoggingService';
import type { User } from '../types/models';

/** What `shareList` needs to build the share message. */
export interface ShareListOptions {
  shareCode: string;
  /** The list's title, shown in the message when known. */
  listTitle?: string;
  /** Who is sharing, shown as "<name> invited you…". */
  sharerName?: string;
  /** Where the share started, for analytics (e.g. 'list_edit'). */
  source: string;
}

/**
 * The name to show for the person sharing: their first name if they gave
 * one, otherwise their username. Undefined when neither is set.
 */
export const sharerNameFor = (
  user: Pick<User, 'givenName' | 'displayName'> | null | undefined,
): string | undefined =>
  user?.givenName?.trim() || user?.displayName?.trim() || undefined;

/** Builds the text that goes into the share sheet. Exported for tests. */
export const buildListShareMessage = (
  shareCode: string,
  listTitle?: string,
  inviteUrl: string = TESTER_INVITE_URL,
  sharerName?: string,
): string => {
  const title = listTitle?.trim();
  const name = sharerName?.trim();
  const list = title ? `gift list "${title}"` : 'gift list';
  const opener = name
    ? `🎁 ${name} invited you to their ${list} on GiftList!`
    : `🎁 Join my ${list} on GiftList!`;

  return [
    opener,
    '',
    `List code: ${shareCode}`,
    'Open GiftList, tap Join List and enter the code.',
    '',
    "Don't have the app yet? Become a tester and install it here:",
    inviteUrl,
  ].join('\n');
};

/** Shares list codes through the system share sheet. */
export const ShareService = {
  /**
   * Shows the share sheet. Resolves `true` if the user picked an app to share
   * to (iOS reports dismissals; Android always reports "shared"), `false` if
   * they dismissed it or it failed.
   */
  async shareList({ shareCode, listTitle, sharerName, source }: ShareListOptions): Promise<boolean> {
    const message = buildListShareMessage(shareCode, listTitle, TESTER_INVITE_URL, sharerName);
    try {
      const result = await Share.share(
        { message, title: 'Join my gift list' },
        {
          dialogTitle: 'Share your list',
          subject: sharerName
            ? `${sharerName.trim()} invited you to a gift list on GiftList`
            : 'Join my gift list on GiftList',
        },
      );
      const shared = result.action === Share.sharedAction;
      posthog?.capture(shared ? 'list_shared_external' : 'list_share_dismissed', {
        source,
        activity_type: shared ? result.activityType ?? null : null,
      });
      return shared;
    } catch (error) {
      CrashLogger.error(error, 'ShareService.shareList');
      return false;
    }
  },
};
