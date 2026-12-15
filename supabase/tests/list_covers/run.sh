#!/usr/bin/env bash
# Runs the 018_list_cover_photos database tests against a throwaway local
# Postgres (16+). stubs.sql stands in for the parts of Supabase 018 relies on
# (storage.objects, lists and the API roles); 017 is applied first because
# 018 uses its item_photos_are_stored.
#
# Usage: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/list_covers/run.sh
# Creates and drops a database named list_covers_test.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/../../.."
db=list_covers_test

psql -q -d postgres -c "drop database if exists $db" -c "create database $db"
trap 'psql -q -d postgres -c "drop database if exists $db"' EXIT

run() { psql -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
run -f "$here/stubs.sql"
run -f "$root/supabase/migrations/017_item_photo_carousel.sql"
run -f "$root/supabase/migrations/018_list_cover_photos.sql"
# Applying it twice must be harmless.
run -f "$root/supabase/migrations/018_list_cover_photos.sql"
run -f "$here/tests.sql"
# The rollback must apply cleanly, and 018 must re-apply after it.
run -f "$root/supabase/rollbacks/018_rollback.sql"
run -c "do \$\$ begin if exists (select 1 from information_schema.columns where table_name = 'lists' and column_name = 'cover_photo_url') then raise exception 'column still there'; end if; end \$\$;"
run -f "$root/supabase/migrations/018_list_cover_photos.sql"
echo "list_covers: all tests passed"
