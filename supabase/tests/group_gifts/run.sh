#!/usr/bin/env bash
# Runs the group gift database tests (migration 028) against a throwaway
# local Postgres (16+), on top of what it builds on: the push migrations,
# claim stages (024) and group chats (025).
#
# Usage: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/group_gifts/run.sh
# Creates and drops a database named group_gifts_test.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/../../.."
db=group_gifts_test

psql -q -d postgres -c "drop database if exists $db" -c "create database $db template template0 lc_collate 'C' lc_ctype 'C'"
trap 'psql -q -d postgres -c "drop database if exists $db"' EXIT

run() { psql -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
run -f "$here/../push_notifications/stubs.sql"
run -f "$here/../group_chats/stubs.sql"
run -f "$here/../claim_stages/stubs.sql"
for migration in 011_push_notifications 012_push_mutes; do
  grep -v 'create extension if not exists pg_net' "$root/supabase/migrations/$migration.sql" \
    | run 2>/dev/null
done
run -f "$root/supabase/migrations/024_claim_stages.sql"
run -f "$root/supabase/migrations/025_group_chats.sql"
run -f "$root/supabase/migrations/028_group_gifts.sql"
# Applying it twice must be harmless.
run -f "$root/supabase/migrations/028_group_gifts.sql"
run -f "$here/tests.sql"
run -f "$root/supabase/rollbacks/028_rollback.sql"
run -c "do \$\$ begin if to_regclass('public.group_gifts') is not null then raise exception 'rollback left group_gifts'; end if; end \$\$"
run -f "$root/supabase/migrations/028_group_gifts.sql"
echo "group_gifts: all tests passed"
