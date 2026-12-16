#!/usr/bin/env bash
# Runs the app-update push tests (migration 021) against a throwaway local
# Postgres (16+), on top of the push-notification migrations they build on.
# Reuses push_notifications/stubs.sql for Supabase's auth schema and pg_net.
#
# Usage: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/update_push/run.sh
# Creates and drops a database named update_push_test.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/../../.."
db=update_push_test

psql -q -d postgres -c "drop database if exists $db" -c "create database $db template template0 lc_collate 'C' lc_ctype 'C'"
trap 'psql -q -d postgres -c "drop database if exists $db"' EXIT

run() { psql -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
run -f "$here/../push_notifications/stubs.sql"
# app_config as created by 004 (only what 021 uses).
run -c "create table public.app_config (key text primary key, value jsonb not null, updated_at timestamptz not null default now())"
for migration in 011_push_notifications 012_push_mutes 021_update_push; do
  grep -v 'create extension if not exists pg_net' "$root/supabase/migrations/$migration.sql" \
    | run 2>/dev/null
done
run -f "$here/tests.sql"
