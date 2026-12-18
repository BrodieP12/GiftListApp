#!/usr/bin/env bash
# Runs the thank-you tracker database tests (migration 027) against a
# throwaway local Postgres (16+), on top of what it builds on: the push
# migrations, group chats (025, for thanking friends in their chat) and
# occasions (026). Reuses push_notifications/stubs.sql and group_chats/stubs.sql.
#
# Usage: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/thank_yous/run.sh
# Creates and drops a database named thank_yous_test.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/../../.."
db=thank_yous_test

psql -q -d postgres -c "drop database if exists $db" -c "create database $db template template0 lc_collate 'C' lc_ctype 'C'"
trap 'psql -q -d postgres -c "drop database if exists $db"' EXIT

run() { psql -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
run -f "$here/../push_notifications/stubs.sql"
run -f "$here/../group_chats/stubs.sql"
run -f "$here/stubs.sql"
for migration in 011_push_notifications 012_push_mutes; do
  grep -v 'create extension if not exists pg_net' "$root/supabase/migrations/$migration.sql" \
    | run 2>/dev/null
done
run -f "$root/supabase/migrations/025_group_chats.sql"
run -f "$root/supabase/migrations/026_occasions.sql"
run -f "$root/supabase/migrations/027_thank_yous.sql"
# Applying it twice must be harmless.
run -f "$root/supabase/migrations/027_thank_yous.sql"
run -f "$here/tests.sql"
run -f "$root/supabase/rollbacks/027_rollback.sql"
run -c "do \$\$ begin if to_regclass('public.gift_thanks') is not null then raise exception 'rollback left gift_thanks'; end if; end \$\$"
run -f "$root/supabase/migrations/027_thank_yous.sql"
echo "thank_yous: all tests passed"
