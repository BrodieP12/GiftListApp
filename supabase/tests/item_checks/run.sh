#!/usr/bin/env bash
# Runs the dead-link, price-tracking and other-shops database tests
# (migrations 022 and 023) and the search allowance (032)
# against a throwaway local Postgres (16+), on top of the push-notification
# migrations it sends price-drop pushes through. Reuses
# push_notifications/stubs.sql for Supabase's auth schema and pg_net, and
# stubs.sql here for the item access rules 022 relies on.
#
# Usage: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/item_checks/run.sh
# Creates and drops a database named item_checks_test.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/../../.."
db=item_checks_test

psql -q -d postgres -c "drop database if exists $db" -c "create database $db template template0 lc_collate 'C' lc_ctype 'C'"
trap 'psql -q -d postgres -c "drop database if exists $db"' EXIT

run() { psql -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
run -f "$here/../push_notifications/stubs.sql"
run -f "$here/stubs.sql"
for migration in 011_push_notifications 012_push_mutes; do
  grep -v 'create extension if not exists pg_net' "$root/supabase/migrations/$migration.sql" \
    | run 2>/dev/null
done
run -f "$root/supabase/migrations/022_link_health_and_price_tracking.sql"
# Applying it twice must be harmless.
run -f "$root/supabase/migrations/022_link_health_and_price_tracking.sql"
run -f "$here/tests.sql"
# 023 builds on 022.
run -f "$root/supabase/migrations/023_item_offers_and_retailer_icons.sql"
run -f "$root/supabase/migrations/023_item_offers_and_retailer_icons.sql"
run -f "$here/tests_023.sql"
# 032 builds on 023's search count.
run -f "$root/supabase/migrations/032_search_allowance.sql"
run -f "$root/supabase/migrations/032_search_allowance.sql"
run -f "$here/tests_032.sql"
run -f "$root/supabase/rollbacks/032_rollback.sql"
run -c "do \$\$ begin if to_regprocedure('public.use_search(uuid)') is not null then raise exception 'rollback left use_search'; end if; end \$\$"
run -f "$root/supabase/rollbacks/023_rollback.sql"
run -c "do \$\$ begin if to_regclass('public.item_offers') is not null then raise exception 'rollback left item_offers'; end if; end \$\$"
# The rollback must apply cleanly, and 022 must re-apply after it.
run -f "$root/supabase/rollbacks/022_rollback.sql"
run -c "do \$\$ begin if to_regclass('public.price_alerts') is not null then raise exception 'rollback left price_alerts'; end if; end \$\$"
run -f "$root/supabase/migrations/022_link_health_and_price_tracking.sql"
echo "item_checks: all tests passed"
