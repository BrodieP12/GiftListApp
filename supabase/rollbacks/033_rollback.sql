-- Undoes 033_service_secrets_from_vault.sql. The Groq backup and the search
-- services then need their keys as Edge Function secrets.

begin;
drop function if exists public.service_secret(text);
commit;
