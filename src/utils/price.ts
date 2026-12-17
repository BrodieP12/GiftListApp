/**
 * price.ts
 *
 * Turns what someone typed in a price field into a stored price. Prices are
 * shown to gift-givers only; they are never charged.
 */

/** The largest price accepted, so a typo can't store an absurd number. */
export const MAX_PRICE = 1_000_000;

/** The result of reading a price field. */
export type ParsedPrice =
  | { ok: true; value: number | null }
  | { ok: false; message: string };

/**
 * Reads a price typed by the user. Blank means "no price" (`null`). A leading
 * currency symbol, spaces and thousands separators are ignored, and the
 * result is rounded to cents.
 *
 * @returns `{ ok: true, value }`, or `{ ok: false, message }` with text to
 *   show the user when the input isn't a usable price.
 */
export function parsePriceInput(text: string): ParsedPrice {
  const cleaned = text.trim().replace(/^[$£€]/, '').replace(/[,\s]/g, '');
  if (cleaned === '') return { ok: true, value: null };

  if (!/^\d*\.?\d*$/.test(cleaned) || cleaned === '.') {
    return { ok: false, message: 'Enter the price as a number, like 24.99.' };
  }
  const value = Math.round(Number(cleaned) * 100) / 100;
  if (value > MAX_PRICE) {
    return { ok: false, message: 'That price is too high. Check it and try again.' };
  }
  return { ok: true, value };
}

/** Formats a stored price for an input field: "24.99", or "" when there is none. */
export function formatPriceForInput(price: number | null | undefined): string {
  return price !== null && price !== undefined && price > 0 ? price.toFixed(2) : '';
}

/**
 * A price to show: "$24.99" in dollars (the app's prices have no currency,
 * so dollars is assumed), otherwise "24.99 EUR".
 */
export function formatMoney(price: number, currency?: string | null): string {
  const amount = price.toFixed(2);
  return !currency || currency.toUpperCase() === 'USD' ? `$${amount}` : `${amount} ${currency.toUpperCase()}`;
}
