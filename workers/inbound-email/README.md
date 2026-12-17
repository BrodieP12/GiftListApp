# Order-tracking mail receiver

Receives order and shipping emails people forward to their private
`orders-<token>@gifttrack.app` address (migration 030, app flag
`email-tracking`) and passes each one to the Supabase `inbound-email` Edge
Function. Nothing is stored here; the Edge Function keeps only the order
details and never the email.

```
Gmail filter / forward → Cloudflare Email Routing (gifttrack.app)
  → this Worker → Supabase inbound-email → record_tracked_order (database)
```

## How it's set up (done 2026-12-17)

- **Secret:** a random 64-character value, generated in the database and
  kept in Supabase Vault as `inbound_email_secret`. The Edge Function reads
  it from there (`public.inbound_email_secret()`, migration 030), unless an
  Edge Function secret `INBOUND_EMAIL_SECRET` is set, which then wins. The
  Worker holds the same value as its `INBOUND_SECRET` secret.
- **Worker:** `giftlist-inbound-email`, deployed with this folder's code; it
  only handles email, and its workers.dev address is off.
- **Email Routing:** on for gifttrack.app (Cloudflare's MX, SPF and DKIM
  records were added; the site's record is unchanged). The catch-all rule
  sends every address to the Worker, which bounces anything that isn't an
  `orders-…` address.
- **Edge Function:** `inbound-email` deploys with the others when the branch
  merges (`supabase/config.toml` turns off its sign-in check, since it checks
  the secret instead). Until then the Worker bounces every email.

To change the secret: update `inbound_email_secret` in Vault, then
`npx wrangler secret put INBOUND_SECRET` here with the same value. To
redeploy the Worker after changing its code: `npx wrangler deploy`.

To try it: turn on the `email-tracking` flag for yourself, open Settings ›
Deliveries › Set up, and forward an order email to the address shown. It
should appear in Deliveries within a minute. The Worker's and the Edge
Function's logs show the result (`order`, `not_an_order`, `gmail_code`),
never the email's content.

## Behaviour

- Addresses that aren't `orders-<12 letters/digits>@…`, and tokens nobody
  has, are bounced ("Unknown address"), as are emails over 2 MB.
- If Supabase answers with an error, the Worker throws, so the sending server
  retries later.
