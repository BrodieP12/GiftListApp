#!/usr/bin/env bash
# Runs the web-push database tests (migration 034) against a throwaway local
# Postgres (16+), in two parts:
#   1. The phone-push tests (push_notifications/tests.sql) again with 034 on
#      top, so phone pushes are shown to be unchanged.
#   2. The web-push tests (tests.sql here).
# Reuses push_notifications/stubs.sql, plus a Vault stand-in.
#
# Usage: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/web_push/run.sh
# Creates and drops a database named web_push_test.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/../../.."
db=web_push_test

trap 'psql -q -d postgres -c "drop database if exists $db"' EXIT
run() { psql -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
fresh() {
  psql -q -d postgres -c "drop database if exists $db" -c "create database $db template template0 lc_collate 'C' lc_ctype 'C'"
  run -f "$root/supabase/tests/push_notifications/stubs.sql"
  run -f "$here/vault_stub.sql"
  for migration in 011_push_notifications 012_push_mutes 034_web_push; do
    grep -v 'create extension if not exists pg_net' "$root/supabase/migrations/$migration.sql" \
      | run 2>/dev/null
  done
}

echo '--- phone pushes with 034 applied'
fresh
run -f "$root/supabase/tests/push_notifications/tests.sql"

echo '--- web pushes'
fresh
run -f "$here/tests.sql"
