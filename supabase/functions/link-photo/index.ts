// link-photo
// ---------------------------------------------------------------------------
// Downloads a product photo from a store's site for the web version of the
// app, which can't download it itself: browsers only let a page read images
// from other sites that allow it, and most stores don't.
//
// Body: { url } (the photo's address, from extract-product).
// Answers { imageBase64, contentType } with the photo as it was served. The
// app then resizes it and uploads it through `moderation`, so it is
// moderated and stored like any other item photo; nothing is stored here.
//
// Only for signed-in users. Only public addresses are fetched, checked again
// on every redirect (fetchPublicUrl), and only real images up to 10 MB are
// handed back (checked from the bytes, not the server's Content-Type), so it
// can't be used to read web pages or reach internal addresses.
//
// The phone app downloads link photos itself and doesn't call this.

import { json, preflight } from '../_shared/cors.ts';
import { getUser } from '../_shared/supabase.ts';
import { fetchPublicUrl, isPublicHttpUrl } from '../_shared/net.ts';
import { BROWSER_HEADERS } from '../_shared/product.ts';
import { readStartBytes } from '../_shared/readStart.ts';
import { MAX_LINK_PHOTO_BYTES, bytesToBase64, readLinkPhotoUrl, sniffImageType } from '../_shared/linkPhoto.ts';

const TIMEOUT_MS = 15_000;

const failed = (message: string, status = 502) => json({ error: 'download_failed', message }, status);

export async function handleLinkPhoto(req: Request): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const user = await getUser(req);
  if (!user) {
    return json({ error: 'unauthorized', message: 'Missing Authorization header or invalid session.' }, 401);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad_request', message: 'Expected a JSON body.' }, 400);
  }
  const url = readLinkPhotoUrl(body);
  if (!url || !isPublicHttpUrl(url)) {
    return json({ error: 'bad_request', message: 'url must be a public http(s) address.' }, 400);
  }

  let res: Response;
  try {
    res = await fetchPublicUrl(url, {
      headers: { ...BROWSER_HEADERS, Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    console.warn('link-photo: fetch failed', String(error).slice(0, 200));
    return failed("Couldn't reach the store's photo.");
  }
  if (!res.ok) {
    await res.body?.cancel();
    return failed(`The store answered ${res.status} for the photo.`);
  }
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_LINK_PHOTO_BYTES) {
    await res.body?.cancel();
    return failed('The photo is too big.', 413);
  }

  let bytes: Uint8Array;
  try {
    bytes = await readStartBytes(res, MAX_LINK_PHOTO_BYTES + 1);
  } catch {
    return failed("Couldn't download the store's photo.");
  }
  if (bytes.byteLength > MAX_LINK_PHOTO_BYTES) return failed('The photo is too big.', 413);
  const contentType = sniffImageType(bytes);
  if (!contentType) return failed("The link isn't a photo the app can use.", 415);

  return json({ imageBase64: bytesToBase64(bytes), contentType }, 200);
}

Deno.serve(handleLinkPhoto);
