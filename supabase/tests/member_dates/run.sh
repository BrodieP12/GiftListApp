#!/usr/bin/env bash
# Runs the tests for different days with different people (migration 035)
# against a throwaway local Postgres (16+). The occasion (026) and thank-you
# (027) tests run again on top of 035, as it replaces some of their functions.
#
# Usage: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/member_dates/run.sh
# Creates and drops a database named member_dates_test.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/../../.."
db=member_dates_test

run() { psql -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
trap 'psql -q -d postgres -c "drop database if exists $db"' EXIT

fresh() {
  psql -q -d postgres -c "drop database if exists $db" -c "create database $db template template0 lc_collate 'C' lc_ctype 'C'"
  run -f "$here/../push_notifications/stubs.sql"
  run -f "$here/../group_chats/stubs.sql"
  run -f "$here/../thank_yous/stubs.sql"
  for migration in 011_push_notifications 012_push_mutes; do
    grep -v 'create extension if not exists pg_net' "$root/supabase/migrations/$migration.sql" \
      | run 2>/dev/null
  done
  for migration in 025_group_chats 026_occasions 027_thank_yous 035_member_dates; do
    run -f "$root/supabase/migrations/$migration.sql"
  done
}

fresh
run -f "$here/../occasions/tests.sql"
fresh
run -f "$here/../thank_yous/tests.sql"
fresh
# Applying it twice must be harmless.
run -f "$root/supabase/migrations/035_member_dates.sql"
run -f "$here/tests.sql"
run -f "$root/supabase/rollbacks/035_rollback.sql"
run -c "do \$\$ begin if exists (select 1 from information_schema.columns where table_name = 'list_members' and column_name = 'celebrate_on') then raise exception 'rollback left celebrate_on'; end if; end \$\$"
# The restored functions must run without the column.
run -c "select public.process_occasion_reminders('2026-12-17')" >/dev/null
run -f "$root/supabase/migrations/035_member_dates.sql"
echo "member_dates: all tests passed"
