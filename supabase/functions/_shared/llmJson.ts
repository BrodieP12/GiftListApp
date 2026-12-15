/**
 * Reading a JSON object out of a model's text answer.
 *
 * Pure functions only (no Deno or network APIs), so they can be unit tested
 * from the app's Jest suite. `llm.ts` does the call.
 */

/**
 * Finds the JSON object in a model's answer. Models asked for JSON sometimes
 * wrap it in a ```json fence, put their reasoning in <think> tags first, or
 * add a sentence around it; all of that is dropped.
 *
 * @returns The object, or null if the answer holds no JSON object.
 */
export function parseJsonObject(text: unknown): Record<string, unknown> | null {
  if (typeof text !== 'string') return null;
  const cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

  const candidates = [cleaned];
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) candidates.push(fenced[1]);
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end > start) candidates.push(cleaned.slice(start, end + 1));

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate.trim());
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Try the next way of reading it.
    }
  }
  return null;
}

/** Why a model call gave no answer, from the provider's HTTP status. */
export type LlmFailure = 'unavailable' | 'rate_limited' | 'failed';

/**
 * Sorts a failed call: the account or model can't be used (bad key, no
 * credit, model retired), too many requests for now, or anything else.
 */
export function classifyLlmStatus(status: number): LlmFailure {
  if (status === 429) return 'rate_limited';
  if (status === 401 || status === 402 || status === 403 || status === 404) return 'unavailable';
  return 'failed';
}
