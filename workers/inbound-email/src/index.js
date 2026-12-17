/**
 * GiftList order-tracking mail receiver (Cloudflare Email Worker).
 *
 * Cloudflare Email Routing sends every email for orders-…@gifttrack.app here
 * (a catch-all or an "orders-*" rule pointing at this Worker). It passes the
 * raw email straight to the Supabase inbound-email Edge Function, which reads
 * it and keeps only the order details; nothing is stored here.
 *
 * Settings (wrangler.jsonc / dashboard):
 *   INBOUND_URL     https://<project>.supabase.co/functions/v1/inbound-email
 *   INBOUND_SECRET  secret, the same value as INBOUND_EMAIL_SECRET in Supabase
 */
const MAX_BYTES = 2_000_000;

export default {
  async email(message, env) {
    if (!/^orders-[a-z0-9]{12}@/i.test(message.to)) {
      message.setReject('Unknown address');
      return;
    }
    if (message.rawSize > MAX_BYTES) {
      message.setReject('Message too large');
      return;
    }
    const raw = await new Response(message.raw).arrayBuffer();
    const res = await fetch(env.INBOUND_URL, {
      method: 'POST',
      headers: {
        'content-type': 'message/rfc822',
        'x-inbound-secret': env.INBOUND_SECRET,
        'x-email-to': message.to,
        'x-email-from': message.from,
      },
      body: raw,
    });
    if (res.status === 404) {
      message.setReject('Unknown address');
    } else if (res.status === 413) {
      message.setReject('Message too large');
    } else if (!res.ok) {
      // Throwing makes the sending server try again later.
      throw new Error(`inbound-email answered ${res.status}`);
    }
  },
};
