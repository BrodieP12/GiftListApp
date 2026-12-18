-- Undoes 033_groq_key_from_vault.sql. The Groq backup then needs a
-- GROQ_API_KEY Edge Function secret.

begin;
drop function if exists public.groq_api_key();
commit;
