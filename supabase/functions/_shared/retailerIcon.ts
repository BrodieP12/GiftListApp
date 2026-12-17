/**
 * Finding a shop's icon for the retailer-icons function. Pure, so tested in
 * Jest.
 */

/**
 * A shop domain the function will look up: lower case, "www." dropped, a
 * plain public host name (no IPs, ports, paths or internal names). Null
 * otherwise.
 */
export function normalizeShopDomain(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const domain = raw.trim().toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  if (domain.length > 253) return null;
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(domain)) return null;
  if (/^\d+(\.\d+)*$/.test(domain)) return null;
  if (/\.(localhost|local|internal|lan|home|corp)$/.test(domain)) return null;
  return domain;
}

/** Image types the app can show; SVG is left out (Image can't draw it, and it can carry script). */
export const ICON_TYPES = ['image/png', 'image/x-icon', 'image/vnd.microsoft.icon', 'image/jpeg', 'image/webp', 'image/gif'];

/** Largest icon kept. */
export const MAX_ICON_BYTES = 256 * 1024;

/**
 * Icon addresses to try for a page, best first: apple-touch-icon (a crisp
 * 180 px square), then icons by declared size (largest first, ignoring
 * anything over 512 px), then /favicon.ico. SVG icons are skipped.
 */
export function iconCandidates(html: string, pageUrl: string): string[] {
  const found: { href: string; rank: number }[] = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = tag.match(/\brel=["']([^"']+)["']/i)?.[1].toLowerCase() ?? '';
    const href = tag.match(/\bhref=["']([^"']+)["']/i)?.[1];
    if (!href || !/\b(icon|apple-touch-icon(-precomposed)?)\b/.test(rel) || /mask-icon/.test(rel)) continue;
    const type = tag.match(/\btype=["']([^"']+)["']/i)?.[1].toLowerCase() ?? '';
    if (type.includes('svg') || /\.svg(\?|#|$)/i.test(href)) continue;
    const size = Number(tag.match(/\bsizes=["'](\d+)x\d+/i)?.[1] ?? 0);
    if (size > 512) continue;
    const rank = rel.includes('apple-touch-icon') ? 1000 + (size || 180) : size || 16;
    let absolute: string;
    try {
      absolute = new URL(href.replace(/&amp;/g, '&'), pageUrl).toString();
    } catch {
      continue;
    }
    if (!/^https?:/.test(absolute)) continue;
    found.push({ href: absolute, rank });
  }
  const ordered = found.sort((a, b) => b.rank - a.rank).map((f) => f.href);
  const fallbacks = ['/apple-touch-icon.png', '/favicon.ico'].map((p) => new URL(p, pageUrl).toString());
  return [...new Set([...ordered, ...fallbacks])];
}

/**
 * The image type of an icon, read from its first bytes rather than the
 * server's header (favicons are often sent as text/plain). Null for anything
 * that isn't one of ICON_TYPES, so SVG and HTML error pages are never kept.
 */
export function sniffIconType(bytes: Uint8Array): { contentType: string; ext: string } | null {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (bytes.length < 12) return null;
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { contentType: 'image/png', ext: 'png' };
  if (starts(0x00, 0x00, 0x01, 0x00)) return { contentType: 'image/x-icon', ext: 'ico' };
  if (starts(0xff, 0xd8, 0xff)) return { contentType: 'image/jpeg', ext: 'jpg' };
  if (starts(0x47, 0x49, 0x46, 0x38)) return { contentType: 'image/gif', ext: 'gif' };
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return { contentType: 'image/webp', ext: 'webp' };
  }
  return null;
}
