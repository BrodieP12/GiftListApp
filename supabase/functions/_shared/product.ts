/**
 * Helpers shared by the product-lookup functions (extract-product and
 * find-product-listing).
 */

/** Headers that make product pages answer as they would a desktop browser. */
export const BROWSER_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
};

/**
 * Finds the first US-dollar price (e.g. "$1,299.99") in free text.
 * @returns The price, or null if there is none or it isn't positive.
 */
export function parsePriceFromText(text: string): number | null {
  const match = text.match(/\$\s?(\d{1,4}(?:,\d{3})*(?:\.\d{2})?)/);
  if (!match) return null;
  const num = Number.parseFloat(match[1].replace(/,/g, ''));
  return Number.isFinite(num) && num > 0 ? num : null;
}
