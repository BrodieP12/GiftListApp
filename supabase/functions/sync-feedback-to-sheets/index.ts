import { adminClient } from '../_shared/supabase.ts';

const SPREADSHEET_ID = '1oIwXAT0ZUatXFEXWERG4dZAMIYQSmVq6foRPHhLN8uU';
const SHEET_RANGE = 'Sheet1!A2';

/** Base64url-encodes bytes or UTF-8 text (no padding), as JWTs need. */
function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Converts a PEM-encoded PKCS#8 private key into raw DER bytes for WebCrypto. */
function pemToArrayBuffer(pem: string): ArrayBuffer {
  const b64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\s+/g, '');
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

/**
 * Exchanges a signed service-account JWT for a short-lived Google OAuth token
 * with the Sheets scope.
 * @throws {Error} If Google rejects the assertion.
 */
async function getGoogleAccessToken(serviceAccount: {
  client_email: string;
  private_key: string;
}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope: 'https://www.googleapis.com/auth/spreadsheets',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    })
  );

  const signingInput = `${header}.${claimSet}`;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(serviceAccount.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(signingInput)
  );
  const jwt = `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });

  if (!tokenRes.ok) {
    throw new Error(`Google OAuth failed: ${await tokenRes.text()}`);
  }
  const { access_token } = await tokenRes.json();
  return access_token;
}

/**
 * Whether the request carries the shared webhook secret. When
 * FEEDBACK_WEBHOOK_SECRET is set, the database webhook must send it in the
 * `x-webhook-secret` header; without it, any holder of the public anon key
 * could make the function re-append rows to the sheet.
 */
function hasWebhookSecret(req: Request): boolean {
  const expected = Deno.env.get('FEEDBACK_WEBHOOK_SECRET');
  if (!expected) return true;
  return req.headers.get('x-webhook-secret') === expected;
}

Deno.serve(async (req) => {
  if (!hasWebhookSecret(req)) {
    return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
  }
  try {
    const rawCreds = Deno.env.get('GOOGLE_SERVICE_ACCOUNT_JSON');
    if (!rawCreds) {
      return new Response(JSON.stringify({ error: 'GOOGLE_SERVICE_ACCOUNT_JSON not set' }), {
        status: 500,
      });
    }

    // Called by the feedback-insert database webhook. Only the row id is taken
    // from the request; the row itself is re-read from the database, so a
    // caller can't push made-up text, emails or ids into the sheet.
    const payload = await req.json().catch(() => null);
    const id = payload?.record?.id;
    if (typeof id !== 'string' || !id) {
      return new Response(JSON.stringify({ error: 'record.id required' }), { status: 400 });
    }
    const { data: record, error: readError } = await adminClient()
      .from('feedback')
      .select('created_at, user_email, user_id, text, platform, type')
      .eq('id', id)
      .maybeSingle();
    if (readError) throw readError;
    if (!record) {
      return new Response(JSON.stringify({ error: 'feedback not found' }), { status: 404 });
    }

    const row = [
      record.created_at ?? new Date().toISOString(),
      record.user_email ?? 'Anonymous',
      record.user_id ?? 'N/A',
      record.text ?? '',
      record.platform ?? 'mobile',
      record.type ?? 'general',
    ];

    const serviceAccount = JSON.parse(rawCreds);
    const accessToken = await getGoogleAccessToken(serviceAccount);

    const sheetsRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/${encodeURIComponent(SHEET_RANGE)}:append?valueInputOption=RAW`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ values: [row] }),
      }
    );

    if (!sheetsRes.ok) {
      throw new Error(`Sheets API error (${sheetsRes.status}): ${await sheetsRes.text()}`);
    }

    return new Response(JSON.stringify({ success: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (error) {
    return new Response(
      JSON.stringify({ success: false, error: error instanceof Error ? error.message : 'Error' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
});