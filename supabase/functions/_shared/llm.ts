/**
 * Asks an AI model for a JSON answer: Gemini first, Groq as the backup.
 *
 * Groq is used when Gemini fails, is rate limited, times out, or gives an
 * answer that isn't a JSON object, and only if there's a Groq key: the
 * GROQ_API_KEY Edge Function secret, or 'groq_api_key' in Vault. Image
 * questions go to Groq only if it offers a vision model; otherwise they just
 * fail as before, and callers already handle that.
 *
 * Models: Gemini is gemini-2.5-flash (GEMINI_MODEL to change it). For Groq,
 * GROQ_MODEL / GROQ_VISION_MODEL pin one; otherwise the best of
 * _shared/llmFormat.ts's lists that Groq currently offers is used, so a
 * retired model doesn't break the backup.
 */
import { captureGeneration } from './aiObservability.ts';
import { secretFromEnvOrVault } from './scheduledJob.ts';
import { adminClient } from './supabase.ts';
import {
  GeminiSchema,
  geminiBody,
  geminiText,
  groqBody,
  groqText,
  ImageInput,
  parseJsonObject,
  pickGroqModel,
} from './llmFormat.ts';

export type JsonRequest = {
  prompt: string;
  image?: ImageInput | null;
  /** A Gemini responseSchema; Groq gets it in its instructions. */
  schema?: GeminiSchema;
  temperature: number;
  /** Per provider. */
  timeoutMs: number;
  /** Names the call in PostHog AI observability. */
  spanName: string;
  /** False for private content (forwarded emails): nothing goes to PostHog. */
  observe?: boolean;
};

export type JsonAnswer = { data: Record<string, unknown>; provider: 'gemini' | 'groq'; model: string };

const GROQ_BASE = 'https://api.groq.com/openai/v1';
const MODEL_LIST_TTL_MS = 60 * 60 * 1000;
let groqModels: { ids: string[]; at: number } | null = null;

/** The answer as a JSON object, or null if neither provider gave one. */
export async function generateJson(request: JsonRequest): Promise<JsonAnswer | null> {
  const traceId = crypto.randomUUID();
  const fromGemini = await askGemini(request, traceId);
  if (fromGemini) return fromGemini;
  return await askGroq(request, traceId);
}

async function askGemini(request: JsonRequest, traceId: string): Promise<JsonAnswer | null> {
  const key = Deno.env.get('GEMINI_API_KEY') ?? '';
  if (!key) return null;
  const model = Deno.env.get('GEMINI_MODEL') || 'gemini-2.5-flash';
  const startedAt = performance.now();
  let status = 0;
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(request.timeoutMs),
        body: JSON.stringify(geminiBody({ ...request, model })),
      }
    );
    status = res.status;
    const body = res.ok ? await res.json() : null;
    const text = body ? geminiText(body) : null;
    observe(request, traceId, {
      provider: 'gemini', model, status, startedAt, output: text,
      inputTokens: body?.usageMetadata?.promptTokenCount,
      outputTokens: body?.usageMetadata?.candidatesTokenCount,
    });
    const data = parseJsonObject(text);
    if (!data) console.warn(`${request.spanName}: Gemini gave no usable answer (${status}), trying the backup`);
    return data ? { data, provider: 'gemini', model } : null;
  } catch (err) {
    observe(request, traceId, { provider: 'gemini', model, status: status || 599, startedAt, output: null });
    console.warn(`${request.spanName}: Gemini failed, trying the backup`, err instanceof Error ? err.message : err);
    return null;
  }
}

/** GROQ_API_KEY, else the copy in Vault ('groq_api_key', migration 033). */
export async function groqApiKey(): Promise<string | undefined> {
  try {
    return await secretFromEnvOrVault('groq_api_key', Deno.env.get('GROQ_API_KEY'), async () => {
      const { data, error } = await adminClient().rpc('groq_api_key');
      if (error) throw error;
      return data;
    });
  } catch (err) {
    console.warn('Groq key lookup failed', err instanceof Error ? err.message : err);
    return undefined;
  }
}

async function askGroq(request: JsonRequest, traceId: string): Promise<JsonAnswer | null> {
  const key = await groqApiKey();
  if (!key) return null;
  const model = await groqModel(key, Boolean(request.image));
  if (!model) return null;
  const startedAt = performance.now();
  let status = 0;
  try {
    const res = await fetch(`${GROQ_BASE}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(request.timeoutMs),
      body: JSON.stringify(groqBody({ ...request, model })),
    });
    status = res.status;
    const body = res.ok ? await res.json() : null;
    const text = body ? groqText(body) : null;
    observe(request, traceId, {
      provider: 'groq', model, status, startedAt, output: text,
      inputTokens: body?.usage?.prompt_tokens,
      outputTokens: body?.usage?.completion_tokens,
    });
    if (!res.ok) console.warn(`${request.spanName}: Groq answered ${status}`);
    const data = parseJsonObject(text);
    return data ? { data, provider: 'groq', model } : null;
  } catch (err) {
    observe(request, traceId, { provider: 'groq', model, status: status || 599, startedAt, output: null });
    console.warn(`${request.spanName}: Groq failed`, err instanceof Error ? err.message : err);
    return null;
  }
}

/** The pinned model, or the best one Groq offers now (list cached for an hour). */
async function groqModel(key: string, vision: boolean): Promise<string | null> {
  const pinned = Deno.env.get(vision ? 'GROQ_VISION_MODEL' : 'GROQ_MODEL');
  if (pinned) return pinned;
  if (!groqModels || Date.now() - groqModels.at > MODEL_LIST_TTL_MS) {
    try {
      const res = await fetch(`${GROQ_BASE}/models`, {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) throw new Error(`models ${res.status}`);
      const body = await res.json();
      const ids = Array.isArray(body?.data) ? body.data.map((m: { id?: unknown }) => String(m?.id ?? '')) : [];
      groqModels = { ids, at: Date.now() };
    } catch (err) {
      console.warn('Groq model list failed', err instanceof Error ? err.message : err);
      // Without the list, try the first preferred text model; images are skipped.
      return vision ? null : pickGroqModel(['openai/gpt-oss-120b'], false);
    }
  }
  return pickGroqModel(groqModels.ids, vision);
}

function observe(
  request: JsonRequest,
  traceId: string,
  call: {
    provider: 'gemini' | 'groq';
    model: string;
    status: number;
    startedAt: number;
    output: string | null;
    inputTokens?: number;
    outputTokens?: number;
  }
) {
  if (request.observe === false) return;
  captureGeneration({
    traceId,
    spanName: request.spanName,
    input: request.prompt,
    output: call.output ?? undefined,
    status: call.status,
    startedAt: call.startedAt,
    temperature: request.temperature,
    provider: call.provider,
    model: call.model,
    inputTokens: call.inputTokens,
    outputTokens: call.outputTokens,
  });
}
