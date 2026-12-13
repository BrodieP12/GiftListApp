#!/usr/bin/env bash
# Runs the 013_audit_fixes database tests against a throwaway local Postgres
# (16+). stubs.sql rebuilds the parts of the live schema 013 touches (tables,
# helper functions and the policies as they were before 013).
#
# Usage: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/audit_fixes/run.sh
# Creates and drops a database named audit_fixes_test.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/../../.."
db=audit_fixes_test

psql -q -d postgres -c "drop database if exists $db" -c "create database $db"
trap 'psql -q -d postgres -c "drop database if exists $db"' EXIT

run() { psql -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
run -f "$here/stubs.sql"
run -f "$root/supabase/migrations/013_audit_fixes.sql"
run -f "$here/tests.sql"
# The rollback must apply cleanly too, and 013 must re-apply after it.
run -f "$root/supabase/rollbacks/013_rollback.sql"
run -f "$root/supabase/migrations/013_audit_fixes.sql"
echo "audit_fixes: all tests passed"
