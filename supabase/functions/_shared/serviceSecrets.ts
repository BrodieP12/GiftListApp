/**
 * Outside services' API keys: the Edge Function secret (the name in upper
 * case, e.g. LINKUP_API_KEY) if set, else the same name in Supabase Vault
 * (e.g. linkup_api_key), read through service_secret() (migration 033).
 * Found keys are cached for the life of the function instance; a missing
 * one is looked up again next time, so adding it to Vault needs no deploy.
 */
import { secretFromEnvOrVault } from './scheduledJob.ts';
import { adminClient } from './supabase.ts';

export async function serviceSecret(name: string): Promise<string | undefined> {
  return await secretFromEnvOrVault(name, Deno.env.get(name.toUpperCase()), async () => {
    const { data, error } = await adminClient().rpc('service_secret', { p_name: name });
    if (error) throw error;
    return data;
  });
}
