import { getUser } from '../_shared/supabase.ts';
import { json, preflight } from '../_shared/cors.ts';
import { captureGeminiGeneration } from '../_shared/aiObservability.ts';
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

  const geminiKey = Deno.env.get('GEMINI_API_KEY') ?? '';
  if (!geminiKey) {
    console.error('refine-item-details: GEMINI_API_KEY is not set');
    return json({ error: 'Refine is not available right now.' }, 503);
  }

  const prompt = buildRefinePrompt(input.value);
  const traceId = crypto.randomUUID();
  const startedAt = performance.now();
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json',
            responseSchema: REFINE_RESPONSE_SCHEMA,
            thinkingConfig: { thinkingBudget: 0 },
          },
        }),
      }
    );

    const data = res.ok ? await res.json() : null;
    const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    captureGeminiGeneration({
      traceId,
      spanName: 'item_details_refinement',
      input: prompt,
      output: raw,
      response: data ?? undefined,
      status: res.status,
      startedAt,
      temperature: 0.2,
    });

    const refined = res.ok ? readRefineOutput(raw, input.value) : null;
    if (!refined) {
      console.error('refine-item-details: no usable answer, status', res.status);
      return json({ error: 'Could not refine these details. Please try again.' }, 502);
    }
    return json(refined);
  } catch (err) {
    console.error('refine-item-details failed:', err);
    return json({ error: 'Could not refine these details. Please try again.' }, 502);
  }
});
