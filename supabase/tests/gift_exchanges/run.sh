#!/usr/bin/env bash
# Runs the gift exchange (Secret Santa) database tests (migration 029) against a throwaway
# local Postgres (16+), on top of what it builds on: the push migrations,
# claim stages (024), group chats (025) and group gifts (028, whose chat rules 029 extends).
#
# Usage: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/gift_exchanges/run.sh
# Creates and drops a database named gift_exchanges_test.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/../../.."
db=gift_exchanges_test

psql -q -d postgres -c "drop database if exists $db" -c "create database $db template template0 lc_collate 'C' lc_ctype 'C'"
trap 'psql -q -d postgres -c "drop database if exists $db"' EXIT

run() { psql -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
run -f "$here/../push_notifications/stubs.sql"
run -f "$here/../group_chats/stubs.sql"
run -f "$here/../claim_stages/stubs.sql"
run -f "$here/stubs.sql"
for migration in 011_push_notifications 012_push_mutes; do
  grep -v 'create extension if not exists pg_net' "$root/supabase/migrations/$migration.sql" \
    | run 2>/dev/null
done
run -f "$root/supabase/migrations/024_claim_stages.sql"
run -f "$root/supabase/migrations/025_group_chats.sql"
run -f "$root/supabase/migrations/028_group_gifts.sql"
run -f "$root/supabase/migrations/029_gift_exchanges.sql"
# Applying it twice must be harmless.
run -f "$root/supabase/migrations/029_gift_exchanges.sql"
run -f "$here/tests.sql"
run -f "$root/supabase/rollbacks/029_rollback.sql"
run -c "do \$\$ begin if to_regclass('public.gift_exchanges') is not null then raise exception 'rollback left gift_exchanges'; end if; end \$\$"
run -f "$root/supabase/migrations/029_gift_exchanges.sql"
echo "gift_exchanges: all tests passed"
