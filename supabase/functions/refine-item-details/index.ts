import { getUser } from '../_shared/supabase.ts';
import { json, preflight } from '../_shared/cors.ts';
import { completeJson } from '../_shared/llm.ts';
import {
  buildRefinePrompt,
  readRefineInput,
  readRefineOutput,
  REFINE_RESPONSE_SCHEMA,
} from '../_shared/refine.ts';

/**
 * refine-item-details
 * -------------------
 * Tidies up an item's name and description after they were read from a store
 * link (see `_shared/refine.ts` for the rules). Called by the item form's
 * "Refine" link, and by "Fill In Details From Link" when the user turned on
 * refining every time.
 *
 * Request: POST { name, description, url? } from a signed-in user.
 * Response: 200 { name, description }, or { error } with 400 (bad input),
 * 401 (signed out), 429 (too many requests to the model for now), 502 (no
 * usable answer) or 503 (no API key, or the provider's account can't be
 * used). Gemini answers first and Groq is the fallback (`_shared/llm.ts`), so
 * these come from the last provider tried.
 */
Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;

  // Signed-in app users only: this spends model quota.
  if (!(await getUser(req))) {
    return json({ error: 'unauthorized' }, 401);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Send a JSON body.' }, 400);
  }
  const input = readRefineInput(body);
  if (!input.ok) return json({ error: input.message }, 400);

  const result = await completeJson({
    spanName: 'item_details_refinement',
    prompt: buildRefinePrompt(input.value),
    geminiSchema: REFINE_RESPONSE_SCHEMA,
    temperature: 0.2,
    timeoutMs: 15000,
  });
  if (!result.ok) {
    if (result.reason === 'not_configured' || result.reason === 'unavailable') {
      return json({ error: 'Refine is not available right now.' }, 503);
    }
    if (result.reason === 'rate_limited') {
      return json({ error: 'Refine is busy right now. Please try again in a minute.' }, 429);
    }
    return json({ error: 'Could not refine these details. Please try again.' }, 502);
  }

  const refined = readRefineOutput(result.value, input.value);
  if (!refined) {
    console.error('refine-item-details: the answer had no usable name or description');
    return json({ error: 'Could not refine these details. Please try again.' }, 502);
  }
  return json(refined);
});
