#!/usr/bin/env bash
# Runs the push-notification database tests against a throwaway local
# Postgres (16+). Supabase's auth schema and pg_net are replaced by small
# stand-ins (stubs.sql) that record what would be sent to Expo.
#
# Usage: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/push_notifications/run.sh
# Creates and drops a database named push_notifications_test.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/../../.."
db=push_notifications_test

psql -q -d postgres -c "drop database if exists $db" -c "create database $db template template0 lc_collate 'C' lc_ctype 'C'"
trap 'psql -q -d postgres -c "drop database if exists $db"' EXIT

run() { psql -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
run -f "$here/stubs.sql"
# pg_net itself isn't available locally; stubs.sql provides net.http_post.
for migration in 011_push_notifications 012_push_mutes; do
  grep -v 'create extension if not exists pg_net' "$root/supabase/migrations/$migration.sql" \
    | run 2>/dev/null
done
run -f "$here/tests.sql"
