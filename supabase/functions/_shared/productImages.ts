/**
 * Product photos read from a store page, for the item photo carousel.
 *
 * Pure functions only (no Deno or network APIs), so they can be unit tested
 * from the app's Jest suite. extract-product does the fetching.
 */

/** Most photos returned for one link (an item holds at most 6, migration 017). */
export const MAX_PRODUCT_IMAGES = 6;

/**
 * An absolute http(s) URL for an image link found on a page, resolving
 * relative (`/img/a.jpg`) and protocol-relative (`//cdn/a.jpg`) links against
 * the page. Null for anything else, and for SVGs and inline data, which the
 * app can't turn into a photo.
 */
export function absoluteImageUrl(raw: unknown, pageUrl: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('data:')) return null;
  let url: URL;
  try {
    url = new URL(trimmed, pageUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (/\.svg$/i.test(url.pathname)) return null;
  return url.toString();
}

/**
 * The image links in a schema.org `image` value: a URL, an ImageObject
 * (`{ url }` or `{ contentUrl }`), or a list of those.
 */
export function jsonLdImages(value: unknown): unknown[] {
  if (Array.isArray(value)) return value.flatMap(jsonLdImages);
  if (typeof value === 'string') return [value];
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return [record.url ?? record.contentUrl].filter((v) => typeof v === 'string');
  }
  return [];
}

/**
 * What makes two links the same photo: for links to an image file, the same
 * address without its query (stores add `?width=800`, `?v=123`); otherwise
 * the whole link.
 */
function sameImageKey(url: string): string {
  const parsed = new URL(url);
  const isFile = /\.(jpe?g|png|webp|gif|avif)$/i.test(parsed.pathname);
  return `${parsed.host}${parsed.pathname}${isFile ? '' : parsed.search}`;
}

/**
 * The page's photos, best source first: each list's links made absolute,
 * duplicates and unusable links dropped, at most `max`.
 */
export function collectProductImages(
  sources: readonly unknown[][],
  pageUrl: string,
  max = MAX_PRODUCT_IMAGES,
): string[] {
  const seen = new Set<string>();
  const images: string[] = [];
  for (const source of sources) {
    for (const raw of source) {
      const url = absoluteImageUrl(raw, pageUrl);
      if (!url) continue;
      const key = sameImageKey(url);
      if (seen.has(key)) continue;
      seen.add(key);
      images.push(url);
      if (images.length >= max) return images;
    }
  }
  return images;
}
