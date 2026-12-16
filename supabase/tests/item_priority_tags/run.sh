#!/usr/bin/env bash
# Runs the 020_item_priority_and_tags database tests against a throwaway local
# Postgres (16+). stubs.sql stands in for the parts of Supabase 020 relies on
# (items with its 017 trigger and the API roles).
#
# Usage: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/item_priority_tags/run.sh
# Creates and drops a database named item_priority_tags_test.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/../../.."
db=item_priority_tags_test

psql -q -d postgres -c "drop database if exists $db" -c "create database $db"
trap 'psql -q -d postgres -c "drop database if exists $db"' EXIT

run() { psql -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
run -f "$here/stubs.sql"
run -f "$root/supabase/migrations/020_item_priority_and_tags.sql"
# Applying it twice must be harmless.
run -f "$root/supabase/migrations/020_item_priority_and_tags.sql"
run -f "$here/tests.sql"
# The rollback must apply cleanly, and 020 must re-apply after it.
run -f "$root/supabase/rollbacks/020_rollback.sql"
run -f "$here/rollback_tests.sql"
run -f "$root/supabase/migrations/020_item_priority_and_tags.sql"
echo "item_priority_tags: all tests passed"
