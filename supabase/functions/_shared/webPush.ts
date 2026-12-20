/**
 * Web push (notifications for the web version, including iPhone home-screen
 * apps): encrypts a message for one browser subscription and signs the
 * request with the site's VAPID key, so any browser's push service (Apple,
 * Google, Mozilla, Microsoft) will deliver it.
 *
 * - Encryption: RFC 8291 ("aes128gcm" content coding, RFC 8188), one record.
 * - Signing: RFC 8292 (VAPID), an ES256 JWT for the push service's origin.
 *
 * Uses only Web Crypto, so it runs in Deno (the web-push Edge Function) and
 * in Node (Jest, where the tests decrypt its output with an independent
 * implementation).
 */

/** The site's VAPID key pair: the public key as base64url (65-byte uncompressed point), the private key as a JWK JSON string. */
export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

/** A browser's push subscription, as `PushSubscription.toJSON()` gives it. */
export interface WebPushSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export type WebPushUrgency = 'very-low' | 'low' | 'normal' | 'high';

/** What to do after a push service answers. */
export type WebPushOutcome = 'sent' | 'gone' | 'failed';

/** One record holds the whole message (RFC 8188 record size). */
const RECORD_SIZE = 4096;
/** Header (86) + padding delimiter (1) + GCM tag (16) leave this much for the message. */
export const MAX_PAYLOAD_BYTES = RECORD_SIZE - 86 - 1 - 16;

const encoder = new TextEncoder();

/** Bytes backed by a plain ArrayBuffer, which is what Web Crypto and fetch take. */
type Bytes = Uint8Array<ArrayBuffer>;

function subtle(): SubtleCrypto {
  return globalThis.crypto.subtle;
}

function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlDecode(text: string): Bytes {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

async function hmacSha256(key: Bytes, data: Bytes): Promise<Bytes> {
  const cryptoKey = await subtle().importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await subtle().sign('HMAC', cryptoKey, data));
}

/** HKDF with SHA-256 for outputs of at most 32 bytes (one expand round). */
async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const prk = await hmacSha256(salt, ikm);
  const okm = await hmacSha256(prk, concat(info, new Uint8Array([1])));
  return okm.slice(0, length);
}

/** Makes a new VAPID key pair. Done once, on the server; the private key never leaves it. */
export async function generateVapidKeys(): Promise<VapidKeys> {
  const pair = (await subtle().generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const raw = new Uint8Array(await subtle().exportKey('raw', pair.publicKey));
  const jwk = await subtle().exportKey('jwk', pair.privateKey);
  return {
    publicKey: base64UrlEncode(raw),
    privateKey: JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d }),
  };
}

/** True for a usable key pair (a stored one that was cut short or edited by hand fails). */
export async function isValidVapidKeys(keys: unknown): Promise<boolean> {
  if (!keys || typeof keys !== 'object') return false;
  const { publicKey, privateKey } = keys as Record<string, unknown>;
  if (typeof publicKey !== 'string' || typeof privateKey !== 'string') return false;
  try {
    if (base64UrlDecode(publicKey).length !== 65) return false;
    await importSigningKey(privateKey);
    return true;
  } catch {
    return false;
  }
}

function importSigningKey(privateKey: string): Promise<CryptoKey> {
  const jwk = JSON.parse(privateKey) as JsonWebKey;
  return subtle().importKey('jwk', { ...jwk, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, [
    'sign',
  ]);
}

/**
 * The Authorization header for a push to `endpoint` (RFC 8292). `subject` is
 * a mailto: or https: contact for the push service; Apple refuses others.
 */
export async function vapidAuthorization(
  endpoint: string,
  keys: VapidKeys,
  subject: string,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): Promise<string> {
  const header = base64UrlEncode(encoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = base64UrlEncode(
    encoder.encode(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        // Push services accept at most 24 hours; an hour is plenty for one run.
        exp: nowSeconds + 60 * 60,
        sub: subject,
      })
    )
  );
  const unsigned = `${header}.${claims}`;
  // Web Crypto gives ECDSA signatures as r || s, which is exactly what JWS wants.
  const signature = new Uint8Array(
    await subtle().sign({ name: 'ECDSA', hash: 'SHA-256' }, await importSigningKey(keys.privateKey), encoder.encode(unsigned))
  );
  return `vapid t=${unsigned}.${base64UrlEncode(signature)}, k=${keys.publicKey}`;
}

/** Test hooks: a fixed salt and sender key pair instead of random ones. */
export interface EncryptOptions {
  salt?: Uint8Array;
  senderKeys?: CryptoKeyPair;
}

/**
 * Encrypts `payload` for one subscription (RFC 8291). Returns the request
 * body: the aes128gcm header (salt, record size, sender's public key) and one
 * encrypted record. Throws if the payload is too long or the subscription's
 * keys aren't valid.
 */
export async function encryptPayload(
  payload: Uint8Array,
  subscription: Pick<WebPushSubscription, 'p256dh' | 'auth'>,
  options: EncryptOptions = {}
): Promise<Bytes> {
  if (payload.length > MAX_PAYLOAD_BYTES) throw new Error('Push message too long');
  const receiverPublic = base64UrlDecode(subscription.p256dh);
  const authSecret = base64UrlDecode(subscription.auth);
  if (receiverPublic.length !== 65 || receiverPublic[0] !== 4) throw new Error('Invalid p256dh key');
  if (authSecret.length < 16) throw new Error('Invalid auth secret');

  const receiverKey = await subtle().importKey('raw', receiverPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const senderKeys =
    options.senderKeys ??
    ((await subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair);
  const senderPublic = new Uint8Array(await subtle().exportKey('raw', senderKeys.publicKey));
  const sharedSecret = new Uint8Array(
    await subtle().deriveBits({ name: 'ECDH', public: receiverKey }, senderKeys.privateKey, 256)
  );

  // RFC 8291 section 3.4: combine the shared secret with the auth secret.
  const keyInfo = concat(encoder.encode('WebPush: info\0'), receiverPublic, senderPublic);
  const ikm = await hkdf(authSecret, sharedSecret, keyInfo, 32);

  // RFC 8188: derive the content key and nonce from a random salt.
  const salt: Bytes = options.salt ? new Uint8Array(options.salt) : globalThis.crypto.getRandomValues(new Uint8Array(16));
  const contentKey = await hkdf(salt, ikm, encoder.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, encoder.encode('Content-Encoding: nonce\0'), 12);

  // One record, so it's the last: the message followed by the 0x02 delimiter.
  const aesKey = await subtle().importKey('raw', contentKey, 'AES-GCM', false, ['encrypt']);
  const ciphertext = new Uint8Array(
    await subtle().encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, concat(payload, new Uint8Array([2])))
  );

  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, RECORD_SIZE);
  return concat(salt, recordSize, new Uint8Array([senderPublic.length]), senderPublic, ciphertext);
}

/** Everything `fetch` needs to deliver one push. */
export interface WebPushRequest {
  url: string;
  init: { method: 'POST'; headers: Record<string, string>; body: Bytes };
}

/** Builds the encrypted, signed request that delivers `message` (JSON) to `subscription`. */
export async function buildWebPushRequest(
  subscription: WebPushSubscription,
  message: unknown,
  keys: VapidKeys,
  options: { subject: string; ttlSeconds: number; urgency: WebPushUrgency; nowSeconds?: number }
): Promise<WebPushRequest> {
  const body = await encryptPayload(encoder.encode(JSON.stringify(message)), subscription);
  return {
    url: subscription.endpoint,
    init: {
      method: 'POST',
      headers: {
        Authorization: await vapidAuthorization(subscription.endpoint, keys, options.subject, options.nowSeconds),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(Math.max(0, Math.floor(options.ttlSeconds))),
        Urgency: options.urgency,
      },
      body,
    },
  };
}

/**
 * What a push service's HTTP status means. 404 and 410: the browser
 * unsubscribed or the subscription expired, so forget it. Anything else
 * that isn't 2xx is logged and dropped; the next notification tries again.
 */
export function webPushOutcome(status: number): WebPushOutcome {
  if (status >= 200 && status < 300) return 'sent';
  if (status === 404 || status === 410) return 'gone';
  return 'failed';
}

/** Hosts of the browsers' push services; subscriptions elsewhere are refused (the database checks too). */
export function isPushServiceEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    if (url.protocol !== 'https:' || url.port !== '') return false;
    const host = url.hostname;
    return (
      host === 'web.push.apple.com' ||
      host === 'fcm.googleapis.com' ||
      host === 'updates.push.services.mozilla.com' ||
      /^[a-z0-9-]+\.notify\.windows\.com$/.test(host)
    );
  } catch {
    return false;
  }
}

/**
 * Fits a notification into one push message: shortens the body (then the
 * title) until the JSON is small enough. Data is kept whole so a tap still
 * opens the right screen; it's a handful of ids.
 */
export function fitMessage<T extends { title: string; body: string }>(message: T): T {
  const size = (m: T) => encoder.encode(JSON.stringify(m)).length;
  let fitted = message;
  while (size(fitted) > MAX_PAYLOAD_BYTES && fitted.body.length > 0) {
    fitted = { ...fitted, body: fitted.body.slice(0, Math.floor(fitted.body.length * 0.8)) };
  }
  while (size(fitted) > MAX_PAYLOAD_BYTES && fitted.title.length > 0) {
    fitted = { ...fitted, title: fitted.title.slice(0, Math.floor(fitted.title.length * 0.8)) };
  }
  return fitted;
}
