import { supabase } from '../api/supabase';
import { SearchLimitError } from './SearchAllowanceService';
import { CrashLogger } from './LoggingService';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

/**
 * RetailerService
 * ---------------
 * Auto-fills the "add gift item" form by scraping product metadata
 * (title, price, image, description) from a retailer URL the user pastes
 * in. The actual scraping happens server-side via a Supabase Edge Function
 * (`extractProduct`), not on-device — retailer sites commonly block
 * scraping from mobile app user agents/IPs, so the request is proxied
 * through Supabase's backend instead.
 *
 * This service is intentionally best-effort: any failure (invalid URL,
 * scrape error, edge function timeout) resolves to an empty `ScrapedData`
 * object rather than throwing, so the user can always fall back to typing
 * the item details in manually instead of being blocked by a broken
 * scrape.
 */

export interface ProductMatchCandidate {
  title: string;
  url: string;
  retailer: string;
  price: number | null;
  description: string | null;
  image: string | null;
  snippet: string;
}

/** What the find-product-listing function returns. */
export interface FindListingResponse {
  searchQuery: string;
  bestMatch: ProductMatchCandidate | null;
  candidates: ProductMatchCandidate[];
}
/** Product details read from a store page. */
export interface ScrapedData {
  title?: string;
  price?: number;
  image?: string;
  /** Every product photo found on the page (links on the store's site), best first. */
  images?: string[];
  description?: string;
}

/** An item's name and description, before or after Refine. */
export interface RefinedDetails {
  name: string;
  description: string;
}

/** Shown when Refine fails without a more specific message from the server. */
const REFINE_FAILED = 'Could not refine these details. Please try again.';

/** Returns true if `urlString` parses as a well-formed URL (protocol, host, etc. all valid). */
function isValidUrl(urlString: string): boolean {
  try { return Boolean(new URL(urlString)); } catch { return false; }
}

/** Product lookups through the extract-product and find-product-listing Edge Functions. */
export const RetailerService = {
  
  async findProductListing(
    productName: string,
    imageUri?: string | null,
    preferredRetailers?: string[]
  ): Promise<FindListingResponse> {
    const payload: {
      productName: string;
      imageUrl?: string;
      imageBase64?: string;
      contentType?: string;
      preferredRetailers?: string[];
    } = {
      productName: productName.trim(),
      ...(preferredRetailers && preferredRetailers.length > 0 ? { preferredRetailers } : {}),
    };

    if (imageUri) {
      if(/^https?:\/\//i.test(imageUri)) {
        payload.imageUrl = imageUri
      } else {
        const rendered = await ImageManipulator.manipulate(imageUri)
          .resize({ width: 800 })
          .renderAsync();
     
          const saved = await rendered.saveAsync({
            compress: 0.65,
            format: SaveFormat.JPEG,
            base64: true
          });
          if (saved.base64) {
            payload.imageBase64 = saved.base64;
            payload.contentType = 'image/jpeg';
          }
        }
      }

      const { data, error } = await supabase.functions.invoke<FindListingResponse>(
        'find-product-listing',
        { body: payload }
      );

      if (error) {
        // `FunctionsHttpError.context` is the raw Response from the function.
        const context = (error as { context?: Response }).context;
        if (context?.status === 429) {
          let message: string | undefined;
          try {
            const body = await context.json();
            if (typeof body?.error === 'string') message = body.error;
          } catch {
            // Not JSON: use the default message.
          }
          throw new SearchLimitError(message);
        }
        throw new Error(error.message || 'Could not search for product online.');
      }
      return data ?? { searchQuery: productName, bestMatch: null, candidates: [] };
      
    },
  
  
  
  /**
   * Fetches product metadata for a retailer product page URL.
   *
   * @param url - The product page URL pasted by the user.
   *
   * Validates the URL first and returns `{}` immediately if it's empty or malformed — no
   * network call is made for garbage input. Otherwise invokes the `extractProduct` Supabase
   * Edge Function, which does the actual scraping server-side and returns raw scraped fields.
   * Response fields are coerced to safe defaults (`price` falls back to `0` if it isn't a
   * number, other string fields fall back to `''`) so callers never have to null-check.
   *
   * On any error — the edge function invocation failing, the scrape itself failing, or an
   * unexpected exception — the error is logged via `CrashLogger.error` (tagged
   * `'RetailerService.fetchItemMetadata'`) and swallowed, resolving to `{}` rather than
   * rejecting, so a bad/unsupported URL never blocks the user from continuing to add the item
   * manually.
   *
   * @returns The scraped fields (whichever were found), or `{}` if the URL was invalid or the
   *   scrape failed. Never throws.
   */
  async fetchItemMetadata(url: string): Promise<ScrapedData> {
    if (!url || !isValidUrl(url)) return {};

    try {
      const { data, error } = await supabase.functions.invoke('extract-product', {
        body: { url },
      });
      if (error) throw error;
      return {
        title: data?.title ?? '',
        price: typeof data?.price === 'number' ? data.price : 0,
        image: data?.image ?? '',
        // `images` comes from extract-product versions with the carousel; older ones send just `image`.
        images: Array.isArray(data?.images)
          ? data.images.filter((u: unknown): u is string => typeof u === 'string' && /^https?:\/\//i.test(u))
          : data?.image ? [data.image] : [],
        description: data?.description ?? '',
      };
    } catch (error) {
      CrashLogger.error(error, 'RetailerService.fetchItemMetadata');
      return {};
    }
  },



  /**
   * Tidies up a name and description that came from a store page, through
   * the refine-item-details Edge Function (store names, SEO words, promo and
   * shipping text removed; nothing invented). The caller decides whether to
   * use the result.
   *
   * @param details - The current name and description.
   * @param url - The item's link, which helps the model tell what it is.
   * @returns The refined name and description.
   * @throws {Error} With a message to show the user if it could not be refined.
   */
  async refineItemDetails(details: RefinedDetails, url?: string | null): Promise<RefinedDetails> {
    const { data, error } = await supabase.functions.invoke('refine-item-details', {
      body: { name: details.name, description: details.description, url: url ?? null },
    });

    if (error) {
      // `FunctionsHttpError.context` is the raw Response from the function.
      let message: string | undefined;
      try {
        const context = (error as { context?: Response }).context;
        const payload = context ? await context.json() : null;
        if (typeof payload?.error === 'string' && payload.error !== 'unauthorized') message = payload.error;
      } catch {
        // Not JSON: fall back to the generic message.
      }
      CrashLogger.error(error, 'RetailerService.refineItemDetails');
      throw new Error(message ?? REFINE_FAILED);
    }
    if (!data || typeof data.name !== 'string') throw new Error(REFINE_FAILED);
    return {
      name: data.name,
      description: typeof data.description === 'string' ? data.description : '',
    };
  },

  /** Re-exported so callers (e.g. form validation in the UI) can validate a URL before submitting, without duplicating the parsing logic. */
  isValidUrl,
};
