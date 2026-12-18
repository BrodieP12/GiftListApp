#!/usr/bin/env bash
# Runs the claim-stage database tests (migration 024) against a throwaway
# local Postgres (16+), on top of the push-notification migrations it sends
# pushes through. Reuses push_notifications/stubs.sql for Supabase's auth
# schema, pg_net and the tables.
#
# Usage: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/claim_stages/run.sh
# Creates and drops a database named claim_stages_test.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/../../.."
db=claim_stages_test

psql -q -d postgres -c "drop database if exists $db" -c "create database $db template template0 lc_collate 'C' lc_ctype 'C'"
trap 'psql -q -d postgres -c "drop database if exists $db"' EXIT

run() { psql -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
run -f "$here/../push_notifications/stubs.sql"
run -f "$here/stubs.sql"
for migration in 011_push_notifications 012_push_mutes; do
  grep -v 'create extension if not exists pg_net' "$root/supabase/migrations/$migration.sql" \
    | run 2>/dev/null
done
run -f "$root/supabase/migrations/024_claim_stages.sql"
# Applying it twice must be harmless.
run -f "$root/supabase/migrations/024_claim_stages.sql"
run -f "$here/tests.sql"
run -f "$root/supabase/rollbacks/024_rollback.sql"
run -c "do \$\$ begin if exists (select 1 from information_schema.columns where table_name = 'claims' and column_name = 'stage') then raise exception 'rollback left claims.stage'; end if; end \$\$"
# 024 must re-apply after the rollback.
run -f "$root/supabase/migrations/024_claim_stages.sql"
echo "claim_stages: all tests passed"
