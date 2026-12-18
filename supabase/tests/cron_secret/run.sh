#!/usr/bin/env bash
# Tests migrations 031 and 033 (the scheduler's secret and the Groq key read from Vault) against a
# throwaway local Postgres (16+).
#
# Usage: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/cron_secret/run.sh
# Creates and drops a database named cron_secret_test.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/../../.."
db=cron_secret_test

psql -q -d postgres -c "drop database if exists $db" -c "create database $db template template0"
trap 'psql -q -d postgres -c "drop database if exists $db"' EXIT

run() { psql -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
run -c "do \$\$ begin if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; create role authenticated; create role service_role; end if; end \$\$"
run -c "create schema vault; create table vault.decrypted_secrets (name text, decrypted_secret text); grant usage on schema public to anon, authenticated, service_role;"
run -f "$root/supabase/migrations/031_cron_secret_from_vault.sql"
# Applying it twice must be harmless.
run -f "$root/supabase/migrations/031_cron_secret_from_vault.sql"
run <<'SQL'
\set ON_ERROR_STOP on
do $$ begin
  if public.cron_secret() is not null then raise exception 'FAILED: no secret should give null'; end if;
end $$;
insert into vault.decrypted_secrets values ('inbound_email_secret', 'not-this-one'), ('cron_secret', 'the-scheduler-secret-1234');
do $$ begin
  if public.cron_secret() is distinct from 'the-scheduler-secret-1234' then raise exception 'FAILED: reads cron_secret'; end if;
end $$;
set role service_role;
select public.cron_secret();
reset role;
set role authenticated;
do $$ begin
  begin
    perform public.cron_secret();
    raise exception 'FAILED: the app could read the secret';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
set role anon;
do $$ begin
  begin
    perform public.cron_secret();
    raise exception 'FAILED: anyone could read the secret';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
SQL
# 033: the Groq key, read the same way.
run -f "$root/supabase/migrations/033_groq_key_from_vault.sql"
run -f "$root/supabase/migrations/033_groq_key_from_vault.sql"
run <<'SQL'
\set ON_ERROR_STOP on
do $$ begin
  if public.groq_api_key() is not null then raise exception 'FAILED: no Groq key should give null'; end if;
end $$;
insert into vault.decrypted_secrets values ('groq_api_key', '  gsk_example_key  ');
do $$ begin
  if public.groq_api_key() is distinct from 'gsk_example_key' then raise exception 'FAILED: reads groq_api_key'; end if;
end $$;
set role authenticated;
do $$ begin
  begin
    perform public.groq_api_key();
    raise exception 'FAILED: the app could read the Groq key';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
SQL
run -f "$root/supabase/rollbacks/033_rollback.sql"
run -c "do \$\$ begin if to_regprocedure('public.groq_api_key()') is not null then raise exception 'rollback left groq_api_key'; end if; end \$\$"
run -f "$root/supabase/rollbacks/031_rollback.sql"
run -c "do \$\$ begin if to_regprocedure('public.cron_secret()') is not null then raise exception 'rollback left cron_secret()'; end if; end \$\$"
echo "cron_secret: all tests passed"
