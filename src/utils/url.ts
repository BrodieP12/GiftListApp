/**
 * url.ts
 *
 * Store links on items are typed by a list's owner and opened by the people
 * the list is shared with, so only ordinary web links are accepted or opened.
 */
import { Linking } from 'react-native';

/** The longest link the database accepts (items.url, migration 012). */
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
 * Opens an item's store link in the browser. Anything that isn't an http(s)
 * link is ignored, so a list can't make someone's phone open another app.
 */
export async function openItemLink(url: string | null | undefined): Promise<void> {
  if (!url || !isWebUrl(url)) return;
  if (await Linking.canOpenURL(url)) {
    await Linking.openURL(url);
  }
}
