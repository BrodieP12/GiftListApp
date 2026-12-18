-- 033_groq_key_from_vault.sql
--
-- Lets the Edge Functions read the Groq API key (the backup AI provider when
-- Gemini fails; see supabase/functions/_shared/llm.ts) from Supabase Vault,
-- under the name 'groq_api_key'. A GROQ_API_KEY Edge Function secret, when
-- set, still wins.
--
-- Only the service role (the Edge Functions) can call it. Null when there is
-- no such secret: Gemini then has no backup.
--
-- Undo: supabase/rollbacks/033_rollback.sql

begin;

create or replace function public.groq_api_key()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_secret text;
begin
  select s.decrypted_secret into v_secret
  from vault.decrypted_secrets s
  where s.name = 'groq_api_key'
  limit 1;
  return nullif(trim(v_secret), '');
exception when others then
  return null;
end;
$$;

revoke all on function public.groq_api_key() from public, anon, authenticated;
grant execute on function public.groq_api_key() to service_role;

commit;
