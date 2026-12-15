/**
 * Shopify product links.
 *
 * Shopify stores (comfrt.com and many others) serve every product page at
 * `/products/<handle>`, with `?variant=<id>` naming the colour/size the
 * shopper picked. They also serve the same product as JSON at
 * `/products/<handle>.js`, which lists every variant with its own title and
 * price. That endpoint is often reachable when the HTML page is not, and it
 * is the only reliable way to get the picked variant's price: the page's
 * JSON-LD and meta tags usually describe the first variant.
 *
 * Pure functions only (no Deno or network APIs), so they can be unit tested
 * from the app's Jest suite.
 */

/** A product link on a Shopify-style store, broken into the parts we need. */
export interface ShopifyProductLink {
  /** `https://store.example/products/<handle>.js`, with any locale prefix kept. */
  jsonUrl: string;
  handle: string;
  /** The `?variant=` id from the link, or null if there was none. */
  variantId: string | null;
}

/** What we read from a store's `/products/<handle>.js` answer. */
export interface ShopifyProductDetails {
  /** Product title, plus the picked variant's options when the link named one. */
  name: string;
  /** The picked variant's price (or the first variant's), in the store's currency units. */
  price: number | null;
  description: string;
  image: string;
  /** Every product photo, the picked variant's first. */
  images: string[];
  brand: string;
}

/**
 * Recognises `/products/<handle>` links, optionally under a collection
 * (`/collections/x/products/<handle>`) or a market/locale prefix (`/en-ca/...`).
 * @returns The parts of the link, or null if it isn't one.
 */
export function parseShopifyProductUrl(raw: string): ShopifyProductLink | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const match = url.pathname.match(
    /^(\/[a-z]{2}(?:-[a-z]{2})?)?(?:\/collections\/[^/]+)?\/products\/([^/?#.]+)\/?$/i
  );
  if (!match) return null;

  const locale = match[1] ?? '';
  const handle = match[2];
  const variant = url.searchParams.get('variant');
  return {
    jsonUrl: `${url.origin}${locale}/products/${handle}.js`,
    handle,
    variantId: variant && /^\d+$/.test(variant) ? variant : null,
  };
}

/** Turns Shopify's protocol-relative image links ("//cdn.shopify.com/...") into https ones. */
function absoluteImage(src: unknown): string {
  if (typeof src !== 'string' || !src) return '';
  return src.startsWith('//') ? `https:${src}` : src;
}

/** Plain text from a product description's HTML, cut to `max` characters. */
export function htmlToText(html: string, max = 400): string {
  return html
    .replace(/<(br|\/p|\/li|\/h\d)\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/**
 * Describes a variant's options, e.g. "Color: Lavender, Size: XL". Falls back
 * to the variant's own title ("Lavender / XL") when the option names are
 * missing. Empty for a product with no real options ("Default Title").
 */
function describeVariant(product: Record<string, unknown>, variant: Record<string, unknown>): string {
  const title = typeof variant.title === 'string' ? variant.title.trim() : '';
  if (!title || /^default title$/i.test(title)) return '';

  const optionNames = Array.isArray(product.options)
    ? product.options.map((o) =>
        typeof o === 'string' ? o : typeof (o as { name?: unknown })?.name === 'string'
          ? String((o as { name: string }).name)
          : ''
      )
    : [];
  const values = [variant.option1, variant.option2, variant.option3]
    .filter((v): v is string => typeof v === 'string' && v.trim() !== '');

  if (values.length && optionNames.length >= values.length && optionNames.every(Boolean)) {
    return values.map((value, i) => `${optionNames[i]}: ${value}`).join(', ');
  }
  return title;
}

/**
 * Reads a store's `/products/<handle>.js` JSON. Picks the variant the link
 * named, otherwise the first one, for the price and photo; names the variant
 * in `name` only when the link named it, since otherwise the shopper hasn't
 * chosen one yet.
 *
 * @param data - The parsed JSON body.
 * @param variantId - The link's `?variant=` id, if any.
 * @returns The details, or null if `data` isn't a Shopify product.
 */
export function readShopifyProduct(data: unknown, variantId: string | null): ShopifyProductDetails | null {
  if (!data || typeof data !== 'object') return null;
  const product = data as Record<string, unknown>;
  const title = typeof product.title === 'string' ? product.title.trim() : '';
  const variants = Array.isArray(product.variants)
    ? (product.variants.filter((v) => v && typeof v === 'object') as Record<string, unknown>[])
    : [];
  if (!title || variants.length === 0) return null;

  const named = variantId ? variants.find((v) => String(v.id) === variantId) : undefined;
  const variant = named ?? variants[0];

  // product.js prices are whole cents (15900 = 159.00).
  const cents = Number(variant.price ?? product.price);
  const price = Number.isFinite(cents) && cents > 0 ? Math.round(cents) / 100 : null;

  const options = named ? describeVariant(product, named) : '';
  const variantImage = (variant.featured_image as { src?: unknown } | null | undefined)?.src;
  const productImages = Array.isArray(product.images) ? product.images.map(absoluteImage) : [];
  const images = [absoluteImage(variantImage), ...productImages].filter(
    (src, i, all) => src && all.indexOf(src) === i,
  );

  return {
    name: options ? `${title} (${options})` : title,
    price,
    description: typeof product.description === 'string' ? htmlToText(product.description) : '',
    image: absoluteImage(variantImage) || absoluteImage(product.featured_image),
    images,
    brand: typeof product.vendor === 'string' ? product.vendor.trim() : '',
  };
}

/**
 * Picks the JSON-LD offer for the variant in the link (Shopify themes give
 * each variant its own offer whose `url` ends in `?variant=<id>`), otherwise
 * the first offer.
 */
export function pickOffer(offers: unknown, variantId: string | null): Record<string, unknown> | null {
  const list = (Array.isArray(offers) ? offers : [offers])
    .filter((o) => o && typeof o === 'object') as Record<string, unknown>[];
  if (list.length === 0) return null;
  if (variantId) {
    const match = list.find((o) =>
      [o.url, o['@id']].some((v) => typeof v === 'string' && new RegExp(`variant=${variantId}\\b`).test(v))
    );
    if (match) return match;
  }
  return list[0];
}
