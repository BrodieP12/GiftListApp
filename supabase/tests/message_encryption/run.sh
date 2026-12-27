#!/usr/bin/env bash
# Runs the message encryption database tests (migration 037 and
# later/encrypt_messages.sql) against a throwaway local Postgres (16+, with
# pgcrypto), on top of the chat migrations. Vault is a plain-text stand-in, so
# this doesn't test how Supabase protects the key itself.
#
# Usage: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/message_encryption/run.sh
# Creates and drops a database named message_encryption_test.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/../../.."
db=message_encryption_test

psql -q -d postgres -c "drop database if exists $db" -c "create database $db template template0 lc_collate 'C' lc_ctype 'C' encoding 'UTF8'"
trap 'psql -q -d postgres -c "drop database if exists $db"' EXIT

run() { psql -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
run -f "$here/../push_notifications/stubs.sql"
run -f "$here/../group_chats/stubs.sql"
run -f "$here/../web_push/vault_stub.sql"
run -c "create schema if not exists extensions; grant usage on schema extensions to authenticated, service_role"
for migration in 011_push_notifications 012_push_mutes; do
  grep -v 'create extension if not exists pg_net' "$root/supabase/migrations/$migration.sql" \
    | run 2>/dev/null
done
run -f "$root/supabase/migrations/025_group_chats.sql"
# As on Supabase, where new functions are callable by every API role by default.
run -c "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role"

run -f "$here/before.sql"
# Applying each twice must be harmless.
run -f "$root/supabase/migrations/037_message_encryption.sql"
run -f "$root/supabase/migrations/037_message_encryption.sql"
run -f "$here/prepared.sql"
run -f "$root/supabase/later/encrypt_messages.sql"
run -f "$root/supabase/later/encrypt_messages.sql"
run -f "$here/encrypted.sql"

# A real dump must hold no readable message text.
dump="$(pg_dump -d "$db" --data-only --table=public.messages)"
if grep -qE 'surprise|café|After the switch' <<<"$dump"; then echo "FAILED: the dump has readable messages"; exit 1; fi
grep -q 'Update GiftList to read this message' <<<"$dump" || { echo "FAILED: the dump is missing the messages"; exit 1; }

run -f "$root/supabase/rollbacks/037_rollback.sql"
run -f "$here/rolled_back.sql"
# Both must re-apply after the rollback, with the same key.
run -f "$root/supabase/migrations/037_message_encryption.sql"
run -f "$root/supabase/later/encrypt_messages.sql"
run -c "do \$\$ begin if (select count(*) from vault.secrets where name = 'messages_key') <> 1 then raise exception 'FAILED: a second key was made'; end if; end \$\$"
echo "message_encryption: all tests passed"
