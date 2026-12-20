/**
 * Checks for link-photo, which downloads a store's product photo for the web
 * version of the app. A browser can't download most store photos itself
 * (stores don't allow other sites to read them), so the function does it and
 * hands the bytes back; the app then resizes the photo and uploads it through
 * `moderation` like any picked photo.
 *
 * Pure functions only (no Deno or network APIs), so they can be unit tested
 * from the app's Jest suite.
 */

/** The biggest photo downloaded. Store photos are rarely over 2 MB. */
export const MAX_LINK_PHOTO_BYTES = 10 * 1024 * 1024;

/** Longest photo address accepted. */
const MAX_URL_LENGTH = 2048;

/**
 * The photo address in a request body (`{ url }`): an absolute http(s)
 * address, or null. Whether it is a public address is checked separately
 * (isPublicHttpUrl), on every redirect.
 */
export function readLinkPhotoUrl(body: unknown): string | null {
  const url = (body as { url?: unknown } | null)?.url;
  if (typeof url !== 'string' || !url || url.length > MAX_URL_LENGTH) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

const startsWith = (bytes: Uint8Array, signature: number[], offset = 0) =>
  bytes.byteLength >= offset + signature.length && signature.every((b, i) => bytes[offset + i] === b);
const ascii = (bytes: Uint8Array, start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));

/**
 * What kind of image `bytes` is, from its first bytes rather than the
 * server's Content-Type (which is often wrong, and could claim a web page is
 * a photo). Only types browsers can draw onto a canvas to resize; never SVG
 * or anything that can carry script.
 */
export function sniffImageType(bytes: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif' | 'image/avif' | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (bytes.byteLength >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'image/webp';
  if (bytes.byteLength >= 6 && /^GIF8[79]a$/.test(ascii(bytes, 0, 6))) return 'image/gif';
  if (bytes.byteLength >= 12 && ascii(bytes, 4, 8) === 'ftyp' && /^avi[fs]$/.test(ascii(bytes, 8, 12))) return 'image/avif';
  return null;
}

/** Encodes bytes as base64, in chunks so big photos don't overflow the call stack. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}
