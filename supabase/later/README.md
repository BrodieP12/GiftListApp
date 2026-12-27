# Migrations waiting for their moment

Files here are NOT applied by the deploy workflow. Move one into
`supabase/migrations/` only when its condition is met.

- `009_remove_direct_profile_reads.sql`: only once nobody uses app v1.0.14 or
  older (check active versions in PostHog). Those versions read other users'
  profiles straight from the table and would show blank names after it.
- `schedule_item_checks.sql`: not a migration. Run it by hand once the
  Vault secrets it lists are set, to start the dead-link and
  price checks (migration 022). Turn on the `dead-link-detection` and
  `price-tracking` flags only after the first runs look right.
- `encrypt_messages.sql`: only once the app update that came with migration
  037 has reached people's phones (check active versions in PostHog). Older
  versions show "Update GiftList to read this message." in place of messages
  after it. Give it the next free number when you move it, then run the
  `vacuum full` line in its header by hand.
