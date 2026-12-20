import nodeCrypto from 'crypto';
import {
  MAX_PAYLOAD_BYTES,
  base64UrlDecode,
  base64UrlEncode,
  buildWebPushRequest,
  encryptPayload,
  fitMessage,
  generateVapidKeys,
  isPushServiceEndpoint,
  isValidVapidKeys,
  vapidAuthorization,
  webPushOutcome,
} from './webPush';

// Deno and browsers have Web Crypto globally; give Jest's environment Node's.
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: nodeCrypto.webcrypto, configurable: true });
}

/** A pretend browser subscription with its private key, to decrypt what was sent to it. */
function makeBrowser() {
  const ecdh = nodeCrypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = nodeCrypto.randomBytes(16);
  return {
    ecdh,
    auth,
    subscription: {
      endpoint: 'https://web.push.apple.com/QGuQyavXutnMH9Ah7aCeZ',
      p256dh: base64UrlEncode(ecdh.getPublicKey()),
      auth: base64UrlEncode(auth),
    },
  };
}

const hkdf = (salt: Buffer, ikm: Buffer, info: Buffer, length: number) =>
  Buffer.from(nodeCrypto.hkdfSync('sha256', ikm, salt, info, length));

/** RFC 8291 decryption written with Node's crypto module, independent of the Web Crypto code under test. */
function decrypt(body: Uint8Array, browser: ReturnType<typeof makeBrowser>): string {
  const buf = Buffer.from(body);
  const salt = buf.subarray(0, 16);
  const recordSize = buf.readUInt32BE(16);
  const idLength = buf[20];
  const senderPublic = buf.subarray(21, 21 + idLength);
  const record = buf.subarray(21 + idLength);
  expect(recordSize).toBe(4096);
  expect(idLength).toBe(65);

  const shared = browser.ecdh.computeSecret(senderPublic);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), browser.ecdh.getPublicKey(), senderPublic]);
  const ikm = hkdf(browser.auth, shared, keyInfo, 32);
  const key = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);

  const decipher = nodeCrypto.createDecipheriv('aes-128-gcm', key, nonce);
  decipher.setAuthTag(record.subarray(record.length - 16));
  const plain = Buffer.concat([decipher.update(record.subarray(0, record.length - 16)), decipher.final()]);
  // The last record ends with the 0x02 delimiter (no padding is added).
  expect(plain[plain.length - 1]).toBe(2);
  return plain.subarray(0, plain.length - 1).toString('utf8');
}

describe('base64url', () => {
  it('round-trips bytes without padding or + and /', () => {
    const bytes = new Uint8Array([251, 255, 191, 0, 1, 2, 3]);
    const text = base64UrlEncode(bytes);
    expect(text).not.toMatch(/[+/=]/);
    expect(Array.from(base64UrlDecode(text))).toEqual(Array.from(bytes));
  });
});

describe('encryptPayload', () => {
  it('encrypts so the browser can decrypt it', async () => {
    const browser = makeBrowser();
    const message = JSON.stringify({ title: 'Message from Sam', body: 'Héllo 🎁', data: { eventType: 'new_message' } });
    const body = await encryptPayload(new TextEncoder().encode(message), browser.subscription);
    expect(decrypt(body, browser)).toBe(message);
  });

  it('uses a new salt and sender key every time', async () => {
    const browser = makeBrowser();
    const payload = new TextEncoder().encode('same');
    const a = await encryptPayload(payload, browser.subscription);
    const b = await encryptPayload(payload, browser.subscription);
    expect(Buffer.from(a.subarray(0, 16)).equals(Buffer.from(b.subarray(0, 16)))).toBe(false);
    expect(Buffer.from(a.subarray(21, 86)).equals(Buffer.from(b.subarray(21, 86)))).toBe(false);
  });

  it('fits the largest message in one 4096-byte record and refuses more', async () => {
    const browser = makeBrowser();
    const largest = await encryptPayload(new Uint8Array(MAX_PAYLOAD_BYTES).fill(65), browser.subscription);
    expect(largest.length).toBe(4096);
    expect(decrypt(largest, browser)).toHaveLength(MAX_PAYLOAD_BYTES);
    await expect(encryptPayload(new Uint8Array(MAX_PAYLOAD_BYTES + 1), browser.subscription)).rejects.toThrow(
      'too long'
    );
  });

  it('refuses keys that are not a subscription’s', async () => {
    const { subscription } = makeBrowser();
    const payload = new Uint8Array([1]);
    await expect(encryptPayload(payload, { ...subscription, p256dh: base64UrlEncode(new Uint8Array(65)) })).rejects.toThrow();
    await expect(encryptPayload(payload, { ...subscription, auth: base64UrlEncode(new Uint8Array(8)) })).rejects.toThrow(
      'auth'
    );
  });
});

describe('VAPID', () => {
  it('makes a usable key pair and spots a broken one', async () => {
    const keys = await generateVapidKeys();
    expect(base64UrlDecode(keys.publicKey)).toHaveLength(65);
    expect(await isValidVapidKeys(keys)).toBe(true);
    expect(await isValidVapidKeys({ publicKey: keys.publicKey, privateKey: '{}' })).toBe(false);
    expect(await isValidVapidKeys({ publicKey: 'short', privateKey: keys.privateKey })).toBe(false);
    expect(await isValidVapidKeys(null)).toBe(false);
  });

  it('signs a JWT for the push service that the public key verifies', async () => {
    const keys = await generateVapidKeys();
    const header = await vapidAuthorization(
      'https://fcm.googleapis.com/fcm/send/abc:def',
      keys,
      'https://app.gifttrack.app',
      1_000
    );
    const match = header.match(/^vapid t=([^,]+), k=(.+)$/);
    expect(match?.[2]).toBe(keys.publicKey);
    const [head, claims, signature] = match![1].split('.');
    expect(JSON.parse(Buffer.from(head, 'base64url').toString())).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toEqual({
      aud: 'https://fcm.googleapis.com',
      exp: 4_600,
      sub: 'https://app.gifttrack.app',
    });

    const raw = Buffer.from(keys.publicKey, 'base64url');
    const publicKey = nodeCrypto.createPublicKey({
      key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') },
      format: 'jwk',
    });
    expect(
      nodeCrypto.verify(
        'sha256',
        Buffer.from(`${head}.${claims}`),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        Buffer.from(signature, 'base64url')
      )
    ).toBe(true);
  });
});

describe('buildWebPushRequest', () => {
  it('posts the encrypted message with the headers push services require', async () => {
    const browser = makeBrowser();
    const keys = await generateVapidKeys();
    const message = { title: 'Hi', body: 'There', data: { listId: 'l1' } };
    const request = await buildWebPushRequest(browser.subscription, message, keys, {
      subject: 'https://app.gifttrack.app',
      ttlSeconds: 86_400.7,
      urgency: 'high',
    });
    expect(request.url).toBe(browser.subscription.endpoint);
    expect(request.init.headers).toMatchObject({
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
      Urgency: 'high',
    });
    const jwt = request.init.headers.Authorization.match(/^vapid t=([^,]+), k=/)![1];
    const claims = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());
    expect(claims.aud).toBe('https://web.push.apple.com');
    expect(JSON.parse(decrypt(request.init.body, browser))).toEqual(message);
  });
});

describe('webPushOutcome', () => {
  it('forgets subscriptions the push service says are gone', () => {
    expect(webPushOutcome(201)).toBe('sent');
    expect(webPushOutcome(200)).toBe('sent');
    expect(webPushOutcome(404)).toBe('gone');
    expect(webPushOutcome(410)).toBe('gone');
    expect(webPushOutcome(400)).toBe('failed');
    expect(webPushOutcome(403)).toBe('failed');
    expect(webPushOutcome(429)).toBe('failed');
    expect(webPushOutcome(503)).toBe('failed');
  });
});

describe('isPushServiceEndpoint', () => {
  it('accepts the browsers’ push services only', () => {
    expect(isPushServiceEndpoint('https://web.push.apple.com/QGuQ')).toBe(true);
    expect(isPushServiceEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(isPushServiceEndpoint('https://updates.push.services.mozilla.com/wpush/v2/gAAA')).toBe(true);
    expect(isPushServiceEndpoint('https://wns2-par02p.notify.windows.com/w/?token=x')).toBe(true);

    expect(isPushServiceEndpoint('http://web.push.apple.com/QGuQ')).toBe(false);
    expect(isPushServiceEndpoint('https://web.push.apple.com:8443/QGuQ')).toBe(false);
    expect(isPushServiceEndpoint('https://web.push.apple.com.evil.example/x')).toBe(false);
    expect(isPushServiceEndpoint('https://evil.example/fcm.googleapis.com')).toBe(false);
    expect(isPushServiceEndpoint('not a url')).toBe(false);
  });
});

describe('fitMessage', () => {
  it('leaves a normal notification alone', () => {
    const message = { title: 'Message from Sam', body: 'See you soon', data: { conversationId: 'c1' } };
    expect(fitMessage(message)).toBe(message);
  });

  it('shortens a huge body so the message fits, keeping the data', () => {
    const message = { title: 'Long', body: 'é'.repeat(5_000), data: { conversationId: 'c1' } };
    const fitted = fitMessage(message);
    expect(new TextEncoder().encode(JSON.stringify(fitted)).length).toBeLessThanOrEqual(MAX_PAYLOAD_BYTES);
    expect(fitted.body.length).toBeGreaterThan(1_000);
    expect(fitted.data).toEqual(message.data);
    expect(fitted.title).toBe('Long');
  });
});
