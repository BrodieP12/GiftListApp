import { getUser } from '../_shared/supabase.ts';
import { json, preflight } from '../_shared/cors.ts';
import { generateJson, groqApiKey } from '../_shared/llm.ts';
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
 * 401 (signed out), 502 (the model gave no usable answer) or 503 (not set up).
 */
Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;

  // Signed-in app users only: this spends Gemini credit.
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

  if (!Deno.env.get('GEMINI_API_KEY') && !(await groqApiKey())) {
    console.error('refine-item-details: there is neither a Gemini nor a Groq key');
    return json({ error: 'Refine is not available right now.' }, 503);
  }

  const answer = await generateJson({
    prompt: buildRefinePrompt(input.value),
    schema: REFINE_RESPONSE_SCHEMA,
    temperature: 0.2,
    timeoutMs: 15_000,
    spanName: 'item_details_refinement',
  });
  const refined = answer ? readRefineOutput(JSON.stringify(answer.data), input.value) : null;
  if (!refined) {
    console.error('refine-item-details: no usable answer from either model');
    return json({ error: 'Could not refine these details. Please try again.' }, 502);
  }
  return json(refined);
});
