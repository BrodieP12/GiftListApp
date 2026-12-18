#!/usr/bin/env bash
# Runs the order-tracking database tests (migrations 030 and 034) against a throwaway
# local Postgres (16+), on top of the push-notification and claim-stage
# migrations it builds on. Reuses push_notifications/stubs.sql for Supabase's auth
# schema, pg_net and the tables.
#
# Usage: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/claim_stages/run.sh
# Creates and drops a database named order_tracking_test.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/../../.."
db=order_tracking_test

psql -q -d postgres -c "drop database if exists $db" -c "create database $db template template0 lc_collate 'C' lc_ctype 'C'"
trap 'psql -q -d postgres -c "drop database if exists $db"' EXIT

run() { psql -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
run -f "$here/../push_notifications/stubs.sql"
run -f "$here/../claim_stages/stubs.sql"
run -f "$here/stubs.sql"
for migration in 011_push_notifications 012_push_mutes; do
  grep -v 'create extension if not exists pg_net' "$root/supabase/migrations/$migration.sql" \
    | run 2>/dev/null
done
run -f "$root/supabase/migrations/024_claim_stages.sql"
run -f "$root/supabase/migrations/030_order_tracking.sql"
# Applying it twice must be harmless.
run -f "$root/supabase/migrations/030_order_tracking.sql"
run -f "$root/supabase/migrations/034_gmail_forwarding_link.sql"
run -f "$root/supabase/migrations/034_gmail_forwarding_link.sql"
run -f "$here/tests.sql"
run -f "$root/supabase/rollbacks/034_rollback.sql"
run -f "$root/supabase/rollbacks/030_rollback.sql"
run -c "do \$\$ begin if to_regclass('public.tracked_orders') is not null then raise exception 'rollback left tracked_orders'; end if; end \$\$"
# 030 must re-apply after the rollback.
run -f "$root/supabase/migrations/030_order_tracking.sql"
echo "order_tracking: all tests passed"
