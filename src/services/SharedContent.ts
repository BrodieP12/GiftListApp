/**
 * SharedContent.ts
 *
 * Turns what another app shared to GiftList (#24, via the Android share
 * sheet) into the start of a new item: a product link, a name, and photos.
 *
 * Apps share in different shapes:
 * - Chrome: the page link as text, and the page title as the subject.
 * - Shopping apps: "Check out this product! https://amzn.eu/d/abc", or just
 *   the product name with a link after it.
 * - Gallery or a screenshot: one or more images, no text.
 * The link's page is read afterwards in the item form, like a pasted link,
 * so its name, price, description and photos come in too.
 */
import type { ShareIntent } from 'expo-share-intent';
import { isWebUrl, MAX_URL_LENGTH } from '../utils/url';

/** Most photos an item can have (migration 017; same as the item form). */
export const MAX_SHARED_PHOTOS = 6;

/** The longest name kept from shared text; longer text is not a product name. */
const MAX_SHARED_TITLE = 150;

/** The start of a new item, from something shared into the app. */
export interface SharedItemDraft {
  /** The product link, if one was shared. */
  url: string | null;
  /** A name to use if the link's page doesn't give one. */
  title: string | null;
  /** Shared photos, as files on this phone (copied by the share module). */
  imageUris: string[];
}

const URL_IN_TEXT = /https?:\/\/[^\s<>"']+/i;

/** Lead-ins shopping apps put before a link, which are not a product's name. */
const FILLER = /^(check (this|it) out|check out this (product|item|deal)|look what i found|i found this|shared? (from|via) [^:]*|see this)[\s:!.,-]*/i;

/** Trims punctuation a sentence leaves on the end of a link. */
const trimLink = (link: string) => link.replace(/[).,;:!?'"]+$/, '');

/** Tidies shared text into a possible product name, or null. */
function toTitle(text: string | null | undefined): string | null {
  if (!text) return null;
  const tidied = text
    .replace(FILLER, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s:–—-]+|[\s:–—-]+$/g, '')
    .trim();
  if (!tidied || tidied.length > MAX_SHARED_TITLE || isWebUrl(tidied)) return null;
  return tidied;
}

/**
 * Reads a share into an item draft. Returns null when nothing in it can
 * become an item (a video, a PDF, empty text).
 */
export function toSharedItemDraft(intent: ShareIntent | null | undefined): SharedItemDraft | null {
  if (!intent) return null;
  const text = intent.text?.trim() ?? '';

  const found = intent.webUrl ?? URL_IN_TEXT.exec(text)?.[0] ?? null;
  const link = found ? trimLink(found) : null;
  const url = link && isWebUrl(link) && link.length <= MAX_URL_LENGTH ? link : null;

  // The subject an app sent (Chrome's page title) is the best name; else the
  // text around the link.
  const leftover = found ? text.replace(found, ' ') : text;
  const title = toTitle(intent.meta?.title) ?? toTitle(leftover);

  const imageUris = (intent.files ?? [])
    .filter((file) => file.mimeType?.startsWith('image/') && file.path)
    .map((file) => file.path)
    .slice(0, MAX_SHARED_PHOTOS);

  if (!url && !title && imageUris.length === 0) return null;
  return { url, title, imageUris };
}
