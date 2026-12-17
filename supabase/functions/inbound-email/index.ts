/**
 * Order tracking from email (migration 030). Receives one email sent to a
 * forwarding address (orders-<token>@gifttrack.app) from the Cloudflare Email
 * Worker in workers/inbound-email, reads the order details out of it and
 * saves only those. The email itself is never stored or logged.
 *
 * - Gmail's "confirm forwarding" email: its code is saved for the app to show.
 * - Order details come from the schema.org data many shops put in their
 *   emails, or else from Gemini reading the text.
 * - What was ordered is matched to the gifts the person reserved; the
 *   database (record_tracked_order) checks every link and moves the gifts on.
 *
 * Request: POST, body = the raw email (message/rfc822), headers
 *   x-inbound-secret: INBOUND_EMAIL_SECRET, or the 'inbound_email_secret'
 *     kept in Supabase Vault when that isn't set
 *   x-email-to: the envelope recipient (our address; a forwarded email's own
 *     To: header is the person's inbox, so it can't be used)
 *   x-email-from: the envelope sender
 * Answers 200 { result }, 404 for an unknown address (the Worker then
 * bounces the email), 403 without the secret, 413 when too large.
 */
import PostalMime from 'npm:postal-mime@4.2.1';
import { adminClient } from '../_shared/supabase.ts';
import { json } from '../_shared/cors.ts';
import { hasSecretHeader } from '../_shared/scheduledJob.ts';
import {
  buildOrderPrompt,
  emailText,
  forwardingToken,
  gmailForwardingCode,
  matchOrderItems,
  ORDER_RESPONSE_SCHEMA,
  readOrderFromJsonLd,
  readOrderOutput,
  type GiftCandidate,
  type OrderDetails,
} from '../_shared/orderEmail.ts';

/** Bigger emails are almost always attachments we don't need. */
const MAX_EMAIL_BYTES = 2_000_000;

async function readWithModel(from: string, subject: string, text: string): Promise<OrderDetails | null> {
  const key = Deno.env.get('GEMINI_API_KEY') ?? '';
  if (!key || !text.trim()) return null;
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(20_000),
        body: JSON.stringify({
          contents: [{ parts: [{ text: buildOrderPrompt({ from, subject, text, today: new Date().toISOString().slice(0, 10) }) }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
            responseSchema: ORDER_RESPONSE_SCHEMA,
            thinkingConfig: { thinkingBudget: 0 },
          },
        }),
      }
    );
    if (!res.ok) {
      console.error('inbound-email: model answered', res.status);
      return null;
    }
    const data = await res.json();
    return readOrderOutput(data?.candidates?.[0]?.content?.parts?.[0]?.text);
  } catch (err) {
    console.error('inbound-email: model failed', err instanceof Error ? err.name : 'error');
    return null;
  }
}

/** INBOUND_EMAIL_SECRET, else the copy in Vault (migration 030); kept for the instance's life. */
let cachedSecret: string | null = null;
async function inboundSecret(db: ReturnType<typeof adminClient>): Promise<string | undefined> {
  const fromEnv = Deno.env.get('INBOUND_EMAIL_SECRET');
  if (fromEnv) return fromEnv;
  if (cachedSecret) return cachedSecret;
  const { data, error } = await db.rpc('inbound_email_secret');
  if (error || typeof data !== 'string') return undefined;
  cachedSecret = data;
  return data;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const db = adminClient();
  if (!hasSecretHeader(req.headers, 'x-inbound-secret', await inboundSecret(db))) {
    return json({ error: 'Forbidden' }, 403);
  }
  if (Number(req.headers.get('content-length') ?? 0) > MAX_EMAIL_BYTES) return json({ error: 'Too large' }, 413);

  const token = forwardingToken(req.headers.get('x-email-to'));
  if (!token) return json({ error: 'Unknown address' }, 404);

  const { data: context, error } = await db.rpc('order_email_context', { p_token: token });
  if (error) {
    console.error('inbound-email: lookup failed', error.message);
    return json({ error: 'Lookup failed' }, 500);
  }
  if (!context) return json({ error: 'Unknown address' }, 404);

  const raw = new Uint8Array(await req.arrayBuffer());
  if (raw.byteLength > MAX_EMAIL_BYTES) return json({ error: 'Too large' }, 413);

  let email: { subject?: string; text?: string; html?: string; from?: { address?: string; name?: string } };
  try {
    email = await PostalMime.parse(raw, { attachmentEncoding: 'arraybuffer' });
  } catch {
    return json({ result: 'unreadable' });
  }
  const subject = (email.subject ?? '').slice(0, 300);
  const from = email.from?.address ?? req.headers.get('x-email-from') ?? '';
  const text = emailText(email.text, email.html);

  const code = gmailForwardingCode(from, subject, text);
  if (code) {
    await db.rpc('record_gmail_forwarding_code', { p_token: token, p_code: code });
    return json({ result: 'gmail_code' });
  }

  const order = readOrderFromJsonLd(email.html) ?? (await readWithModel(from, subject, text));
  if (!order) return json({ result: 'not_an_order' });

  const gifts = (context.gifts ?? []) as GiftCandidate[];
  const items = matchOrderItems(order, gifts);
  const { data: saved, error: saveError } = await db.rpc('record_tracked_order', {
    p_user: context.user_id,
    p_order: { ...order, items },
  });
  if (saveError) {
    console.error('inbound-email: save failed', saveError.message);
    return json({ error: 'Save failed' }, 500);
  }
  return json({
    result: 'order',
    linked: Array.isArray(saved?.linked) ? saved.linked.length : 0,
    suggested: saved?.suggested ?? 0,
  });
});
