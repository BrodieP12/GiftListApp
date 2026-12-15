import { captureLlmGeneration, LlmProvider } from './aiObservability.ts';
import { classifyLlmStatus, LlmFailure, parseJsonObject } from './llmJson.ts';

/**
 * The one place Edge Functions call a language model. Gemini answers first;
 * if it fails for any reason (no credit, rate limit, timeout, an answer with
 * no JSON), the same prompt goes to Groq.
 *
 * Secrets: `GEMINI_API_KEY` and `GROQ_API_KEY`. Either alone works; a
 * provider without a key is skipped. `GEMINI_MODEL`, `GROQ_TEXT_MODEL` and
 * `GROQ_VISION_MODEL` override the default models, so a retired model can be
 * replaced without a deploy.
 */

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';
const DEFAULT_GROQ_TEXT_MODEL = 'openai/gpt-oss-20b';
const DEFAULT_GROQ_VISION_MODEL = 'qwen/qwen3.6-27b';

/** True when at least one provider has a key, so callers can skip work that needs one. */
export function llmConfigured(): boolean {
  return Boolean(Deno.env.get('GEMINI_API_KEY') || Deno.env.get('GROQ_API_KEY'));
}

export interface JsonCompletionRequest {
  /** Names the call in logs and AI observability. */
  spanName: string;
  /** Must ask for JSON. */
  prompt: string;
  /** A photo to send with the prompt. */
  image?: { base64: string; mimeType: string } | null;
  /** Gemini `responseSchema` for the answer; Groq relies on the prompt and JSON mode. */
  geminiSchema?: Record<string, unknown>;
  temperature: number;
  /** Per provider, so a fallback can take up to twice this. */
  timeoutMs: number;
}

export type JsonCompletionResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; reason: LlmFailure | 'not_configured' };

type ProviderResult = { ok: true; value: Record<string, unknown> } | { ok: false; reason: LlmFailure };

/** What one provider call needs, besides the request. */
interface ProviderCall {
  provider: LlmProvider;
  model: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
  /** The answer's text, token counts and stop reason from the provider's response. */
  // deno-lint-ignore no-explicit-any
  read: (data: any) => { text?: string; inputTokens?: number; outputTokens?: number; stopReason?: string };
}

/**
 * Sends one prompt (and optionally a photo) and reads a JSON object from the
 * answer: Gemini first, then Groq. Never throws.
 *
 * @returns The object, or why no provider gave one (the last one tried).
 */
export async function completeJson(request: JsonCompletionRequest): Promise<JsonCompletionResult> {
  const calls = [geminiCall(request), groqCall(request)].filter((c): c is ProviderCall => c !== null);
  if (calls.length === 0) {
    console.error(`${request.spanName}: neither GEMINI_API_KEY nor GROQ_API_KEY is set`);
    return { ok: false, reason: 'not_configured' };
  }

  let last: ProviderResult = { ok: false, reason: 'failed' };
  for (const [i, call] of calls.entries()) {
    last = await callProvider(request, call);
    if (last.ok) return last;
    if (i < calls.length - 1) {
      console.warn(`${request.spanName}: ${call.provider} failed (${last.reason}), trying ${calls[i + 1].provider}`);
    }
  }
  return last;
}

/** The Gemini call, or null without a key. */
function geminiCall(request: JsonCompletionRequest): ProviderCall | null {
  const apiKey = Deno.env.get('GEMINI_API_KEY') ?? '';
  if (!apiKey) return null;
  const model = Deno.env.get('GEMINI_MODEL') || DEFAULT_GEMINI_MODEL;
  const parts: unknown[] = [{ text: request.prompt }];
  if (request.image) {
    parts.push({ inline_data: { mime_type: request.image.mimeType, data: request.image.base64 } });
  }
  return {
    provider: 'gemini',
    model,
    url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    // In a header rather than the URL, so the key never shows in a logged URL.
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: {
      contents: [{ parts }],
      generationConfig: {
        temperature: request.temperature,
        responseMimeType: 'application/json',
        ...(request.geminiSchema ? { responseSchema: request.geminiSchema } : {}),
        thinkingConfig: { thinkingBudget: 0 },
      },
    },
    read: (data) => ({
      text: data?.candidates?.[0]?.content?.parts?.[0]?.text,
      inputTokens: data?.usageMetadata?.promptTokenCount,
      outputTokens: data?.usageMetadata?.candidatesTokenCount,
      stopReason: data?.candidates?.[0]?.finishReason,
    }),
  };
}

/** The Groq call (OpenAI-compatible chat API), or null without a key. */
function groqCall(request: JsonCompletionRequest): ProviderCall | null {
  const apiKey = Deno.env.get('GROQ_API_KEY') ?? '';
  if (!apiKey) return null;
  const vision = Boolean(request.image);
  const model = vision
    ? Deno.env.get('GROQ_VISION_MODEL') || DEFAULT_GROQ_VISION_MODEL
    : Deno.env.get('GROQ_TEXT_MODEL') || DEFAULT_GROQ_TEXT_MODEL;
  const content = request.image
    ? [
      { type: 'text', text: request.prompt },
      { type: 'image_url', image_url: { url: `data:${request.image.mimeType};base64,${request.image.base64}` } },
    ]
    : request.prompt;
  return {
    provider: 'groq',
    model,
    url: GROQ_CHAT_URL,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: {
      model,
      messages: [{ role: 'user', content }],
      temperature: request.temperature,
      max_completion_tokens: 2048,
      // JSON mode for text; with a photo the answer is read leniently instead.
      ...(vision ? {} : { response_format: { type: 'json_object' } }),
    },
    read: (data) => ({
      text: data?.choices?.[0]?.message?.content,
      inputTokens: data?.usage?.prompt_tokens,
      outputTokens: data?.usage?.completion_tokens,
      stopReason: data?.choices?.[0]?.finish_reason,
    }),
  };
}

/** Makes one provider call, logs it, and reads the JSON object from its answer. */
async function callProvider(request: JsonCompletionRequest, call: ProviderCall): Promise<ProviderResult> {
  const startedAt = performance.now();
  const capture = {
    traceId: crypto.randomUUID(),
    spanName: request.spanName,
    provider: call.provider,
    model: call.model,
    input: request.prompt,
    startedAt,
    temperature: request.temperature,
  };
  let status = 0;
  try {
    const res = await fetch(call.url, {
      method: 'POST',
      headers: call.headers,
      signal: AbortSignal.timeout(request.timeoutMs),
      body: JSON.stringify(call.body),
    });
    status = res.status;

    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 300);
      console.error(`${request.spanName}: ${call.provider} ${call.model} answered ${status}: ${detail}`);
      captureLlmGeneration({ ...capture, status });
      return { ok: false, reason: classifyLlmStatus(status) };
    }

    const answer = call.read(await res.json());
    const text = typeof answer.text === 'string' ? answer.text : undefined;
    captureLlmGeneration({
      ...capture,
      status,
      output: text,
      inputTokens: answer.inputTokens,
      outputTokens: answer.outputTokens,
      stopReason: answer.stopReason,
    });

    const value = parseJsonObject(text);
    if (!value) {
      console.error(`${request.spanName}: ${call.provider} ${call.model} gave no JSON object`);
      return { ok: false, reason: 'failed' };
    }
    return { ok: true, value };
  } catch (err) {
    console.error(`${request.spanName}: ${call.provider} ${call.model} call failed:`, err);
    if (!status) captureLlmGeneration({ ...capture, status: 0 });
    return { ok: false, reason: 'failed' };
  }
}
