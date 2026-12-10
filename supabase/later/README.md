# Migrations waiting for their moment

Files here are NOT applied by the deploy workflow. Move one into
`supabase/migrations/` only when its condition is met.

- `009_remove_direct_profile_reads.sql`: only once nobody uses app v1.0.14 or
  older (check active versions in PostHog). Those versions read other users'
  profiles straight from the table and would show blank names after it.
