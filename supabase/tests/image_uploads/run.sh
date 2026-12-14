#!/usr/bin/env bash
# Runs the 015_image_upload_moderation_log database tests against a throwaway
# local Postgres (16+). stubs.sql stands in for the parts of Supabase 015
# relies on (auth.users, storage.buckets and the API roles).
#
# Usage: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/image_uploads/run.sh
# Creates and drops a database named image_uploads_test.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/../../.."
db=image_uploads_test

psql -q -d postgres -c "drop database if exists $db" -c "create database $db"
trap 'psql -q -d postgres -c "drop database if exists $db"' EXIT

run() { psql -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
run -f "$here/stubs.sql"
run -f "$root/supabase/migrations/015_image_upload_moderation_log.sql"
# Applying it twice must be harmless.
run -f "$root/supabase/migrations/015_image_upload_moderation_log.sql"
run -f "$here/tests.sql"
# The rollback must apply cleanly too, and 015 must re-apply after it.
run -f "$root/supabase/rollbacks/015_rollback.sql"
run -f "$root/supabase/migrations/015_image_upload_moderation_log.sql"
echo "image_uploads: all tests passed"
