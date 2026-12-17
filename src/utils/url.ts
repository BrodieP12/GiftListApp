/**
 * url.ts
 *
 * Store links on items are typed by a list's owner and opened by the people
 * the list is shared with, so only ordinary web links are accepted or opened.
 */
import { Linking } from 'react-native';
import * as WebBrowser from 'expo-web-browser';

/** The longest link the database accepts (items.url, migration 013). */
export const MAX_URL_LENGTH = 2048;

/** The result of reading a link field. */
export type ParsedUrl =
  | { ok: true; value: string | null }
  | { ok: false; message: string };

/** Whether `url` is an http(s) link. */
export function isWebUrl(url: string): boolean {
  return /^https?:\/\/[^\s/$.?#][^\s]*$/i.test(url);
}

/**
 * Reads a link typed by the user. Blank means "no link" (`null`). A link
 * without a scheme ("amazon.com/...") gets `https://` added.
 *
 * @returns `{ ok: true, value }`, or `{ ok: false, message }` with text to
 *   show the user when it isn't a web link.
 */
export function parseUrlInput(text: string): ParsedUrl {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: true, value: null };

  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  if (!isWebUrl(withScheme) || withScheme.length > MAX_URL_LENGTH) {
    return { ok: false, message: 'Enter a web link that starts with https://' };
  }
  return { ok: true, value: withScheme };
}

/**
 * The site part of a link, without "www.", for analytics: "amazon.com" from
 * "https://www.amazon.com/dp/123". Null when it isn't a web link. Only the
 * domain is ever recorded, never the full link.
 */
export function linkDomain(url: string | null | undefined): string | null {
  if (!url || !isWebUrl(url)) return null;
  const host = /^https?:\/\/([^/:?#]+)/i.exec(url)?.[1];
  return host ? host.toLowerCase().replace(/^www\./, '') : null;
}

/** How the in-app browser should look. */
export interface InAppBrowserStyle {
  /** The browser's toolbar color, to match the app's theme. */
  toolbarColor?: string;
}

/**
 * Opens an item's store link in an in-app browser (#166): a Chrome Custom
 * Tab on Android, Safari View Controller on iOS. The person stays in
 * GiftList and closes the page to come straight back to the list. If no
 * in-app browser is available, it opens in the phone's browser instead.
 *
 * Anything that isn't an http(s) link is ignored, so a list can't make
 * someone's phone open another app.
 */
export async function openItemLink(
  url: string | null | undefined,
  style: InAppBrowserStyle = {},
): Promise<void> {
  if (!url || !isWebUrl(url)) return;
  try {
    await WebBrowser.openBrowserAsync(url, {
      toolbarColor: style.toolbarColor,
      showTitle: true,
      enableBarCollapsing: true,
      // Keep it part of GiftList in Android's recent apps, not a separate task.
      createTask: false,
    });
  } catch {
    if (await Linking.canOpenURL(url)) {
      await Linking.openURL(url);
    }
  }
}
