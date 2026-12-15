#!/usr/bin/env bash
# Runs the 017_item_photo_carousel database tests against a throwaway local
# Postgres (16+). stubs.sql stands in for the parts of Supabase 017 relies on
# (storage.objects, items with its 013 trigger and the API roles).
#
# Usage: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/item_photos/run.sh
# Creates and drops a database named item_photos_test.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/../../.."
db=item_photos_test

psql -q -d postgres -c "drop database if exists $db" -c "create database $db"
trap 'psql -q -d postgres -c "drop database if exists $db"' EXIT

run() { psql -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
run -f "$here/stubs.sql"
run -f "$root/supabase/migrations/017_item_photo_carousel.sql"
# Applying it twice must be harmless.
run -f "$root/supabase/migrations/017_item_photo_carousel.sql"
run -f "$here/tests.sql"
# The rollback must apply cleanly and keep each item's cover,
# and 017 must re-apply after it.
run -f "$root/supabase/rollbacks/017_rollback.sql"
run -f "$here/rollback_tests.sql"
run -f "$root/supabase/migrations/017_item_photo_carousel.sql"
echo "item_photos: all tests passed"
