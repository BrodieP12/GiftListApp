-- 033_service_secrets_from_vault.sql
--
-- Lets the Edge Functions read outside services' API keys from Supabase
-- Vault, so they don't have to be copied into Edge Function secrets by hand
-- (an Edge Function secret with the same name in upper case still wins):
--
-- - groq_api_key: the backup AI provider when Gemini fails
--   (supabase/functions/_shared/llm.ts).
-- - linkup_api_key, exa_api_key, tavily_api_key, brightdata_api_key,
--   brightdata_serp_zone, serper_api_key, serpapi_api_key,
--   scraperapi_api_key, jina_api_key: the web search services, tried in that
--   order (supabase/functions/_shared/webSearch.ts).
-- - bestbuy_api_key: Best Buy's Products API, for exact Best Buy prices
--   (supabase/functions/_shared/bestBuy.ts).
--
-- Only these names can be read, and only by the service role (the Edge
-- Functions). Null when there is no such secret: that service is skipped.
--
-- Undo: supabase/rollbacks/033_rollback.sql

begin;

create or replace function public.service_secret(p_name text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_secret text;
begin
  if p_name is null or p_name not in (
    'groq_api_key',
    'linkup_api_key', 'exa_api_key', 'tavily_api_key',
    'brightdata_api_key', 'brightdata_serp_zone',
    'serper_api_key', 'serpapi_api_key', 'scraperapi_api_key', 'jina_api_key',
    'bestbuy_api_key'
  ) then
    return null;
  end if;
  select s.decrypted_secret into v_secret
  from vault.decrypted_secrets s
  where s.name = p_name
  limit 1;
  return nullif(trim(v_secret), '');
exception when others then
  return null;
end;
$$;

revoke all on function public.service_secret(text) from public, anon, authenticated;
grant execute on function public.service_secret(text) to service_role;

commit;
