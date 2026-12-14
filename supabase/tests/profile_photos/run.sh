#!/usr/bin/env bash
# Runs the 016_profile_photos database tests against a throwaway local
# Postgres (16+). stubs.sql stands in for the parts of Supabase 016 relies on
# (auth, storage.buckets, profiles with its 010 trigger and the API roles).
#
# Usage: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/profile_photos/run.sh
# Creates and drops a database named profile_photos_test.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/../../.."
db=profile_photos_test

psql -q -d postgres -c "drop database if exists $db" -c "create database $db"
trap 'psql -q -d postgres -c "drop database if exists $db"' EXIT

run() { psql -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
run -f "$here/stubs.sql"
run -f "$root/supabase/migrations/016_profile_photos.sql"
# Applying it twice must be harmless.
run -f "$root/supabase/migrations/016_profile_photos.sql"
run -f "$here/tests.sql"
# The rollback must apply cleanly and let the app write photo_url again,
# and 016 must re-apply after it.
run -f "$root/supabase/rollbacks/016_rollback.sql"
run -f "$here/rollback_tests.sql"
run -f "$root/supabase/migrations/016_profile_photos.sql"
echo "profile_photos: all tests passed"
