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

## Setting it up (once)

1. **Make a secret.** Any long random string, for example from
   `openssl rand -hex 32`. Don't paste it anywhere public.
2. **Supabase:** Edge Functions › Secrets, add `INBOUND_EMAIL_SECRET` with
   that value. (`GEMINI_API_KEY` is already set for other functions.) The
   `inbound-email` function is deployed with the others when the branch
   merges; `supabase/config.toml` turns off its sign-in check, since it checks
   the secret instead.
3. **Cloudflare Worker:** from this folder run `npx wrangler deploy`, then
   `npx wrangler secret put INBOUND_SECRET` and paste the same value.
4. **Cloudflare Email Routing:** in the dashboard, gifttrack.app › Email ›
   Email Routing. Turning it on adds Cloudflare's MX and SPF records to the
   domain (the site keeps working). Under Routing rules, set the
   **Catch-all address** to "Send to a Worker" › `giftlist-inbound-email`.
5. **Try it:** turn on the `email-tracking` flag for yourself, open Settings ›
   Deliveries › Set up, and forward an order email to the address shown. It
   should appear in Deliveries within a minute. The Worker's and the Edge
   Function's logs show the result (`order`, `not_an_order`, `gmail_code`),
   never the email's content.

## Behaviour

- Addresses that aren't `orders-<12 letters/digits>@…`, and tokens nobody
  has, are bounced ("Unknown address"), as are emails over 2 MB.
- If Supabase answers with an error, the Worker throws, so the sending server
  retries later.
