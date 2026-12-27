#!/usr/bin/env bash
# Runs the tests for givers choosing whether to say what they gave, and for
# dates that can't be moved to see gifts early (migration 036), against a
# throwaway local Postgres (16+). The occasion (026) tests run again on top of
# it, as it adds triggers to the lists they change. The 027 and 035 tests
# don't: they expect every gift to be shown.
#
# Usage: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/giver_reveals/run.sh
# Creates and drops a database named giver_reveals_test.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/../../.."
db=giver_reveals_test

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
  for migration in 025_group_chats 026_occasions 027_thank_yous 035_member_dates 036_giver_reveals; do
    run -f "$root/supabase/migrations/$migration.sql"
  done
}

fresh
run -f "$here/../occasions/tests.sql"
fresh
# Applying it twice must be harmless.
run -f "$root/supabase/migrations/036_giver_reveals.sql"
run -f "$here/tests.sql"
run -f "$root/supabase/rollbacks/036_rollback.sql"
run -c "do \$\$ begin if exists (select 1 from information_schema.columns where column_name in ('shared_with_owner', 'share_asked_for', 'share_gifts_given', 'occasion_set_at', 'celebrate_set_at')) then raise exception 'rollback left a column'; end if; end \$\$"
# The restored functions must run without the columns.
run -c "select public.revealed_occasion(gen_random_uuid())" >/dev/null
run -f "$root/supabase/migrations/036_giver_reveals.sql"
echo "giver_reveals: all tests passed"
