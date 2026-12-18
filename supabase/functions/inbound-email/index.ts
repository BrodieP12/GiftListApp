/**
 * Order tracking from email (migration 030). Receives one email sent to a
 * forwarding address (orders-<token>@gifttrack.app) from the Cloudflare Email
 * Worker in workers/inbound-email, reads the order details out of it and
 * saves only those. The email itself is never stored or logged.
 *
 * - Gmail's "confirm forwarding" email: its code and confirmation link are
 *   saved for the app to show. It never goes on to be read as an order.
 * - Order details come from the schema.org data many shops put in their
 *   emails, or else from Gemini reading the text (Groq if Gemini fails).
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
import { hasSecretHeader, secretFromEnvOrVault } from '../_shared/scheduledJob.ts';
import {
  buildOrderPrompt,
  emailText,
  forwardingToken,
  gmailForwardingConfirmation,
  isGmailForwardingEmail,
  matchOrderItems,
  ORDER_RESPONSE_SCHEMA,
  readOrderFromJsonLd,
  readOrderOutput,
  type GiftCandidate,
  type OrderDetails,
} from '../_shared/orderEmail.ts';
import { generateJson } from '../_shared/llm.ts';

/** Bigger emails are almost always attachments we don't need. */
const MAX_EMAIL_BYTES = 2_000_000;

async function readWithModel(from: string, subject: string, text: string): Promise<OrderDetails | null> {
  if (!text.trim()) return null;
  const answer = await generateJson({
    prompt: buildOrderPrompt({ from, subject, text, today: new Date().toISOString().slice(0, 10) }),
    schema: ORDER_RESPONSE_SCHEMA,
    temperature: 0,
    timeoutMs: 20_000,
    spanName: 'order_email_reading',
    // Forwarded emails are private: nothing about them goes to analytics.
    observe: false,
  });
  return answer ? readOrderOutput(JSON.stringify(answer.data)) : null;
}

/** INBOUND_EMAIL_SECRET, else the copy in Vault (migration 030). */
function inboundSecret(db: ReturnType<typeof adminClient>): Promise<string | undefined> {
  return secretFromEnvOrVault('inbound_email_secret', Deno.env.get('INBOUND_EMAIL_SECRET'), async () => {
    const { data, error } = await db.rpc('inbound_email_secret');
    if (error) throw error;
    return data;
  });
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

  if (isGmailForwardingEmail(from)) {
    const confirm = gmailForwardingConfirmation(from, subject, text, email.html);
    if (!confirm) {
      // Only that it happened: the email itself is never logged.
      console.warn('inbound-email: Gmail forwarding email with no code or link');
      return json({ result: 'gmail_unreadable' });
    }
    const { error: codeError } = await db.rpc('record_gmail_forwarding_code', {
      p_token: token,
      p_code: confirm.code,
      p_link: confirm.link,
    });
    if (codeError) {
      console.error('inbound-email: saving Gmail confirmation failed', codeError.message);
      return json({ error: 'Save failed' }, 500);
    }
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
