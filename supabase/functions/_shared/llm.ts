import { captureLlmGeneration } from './aiObservability.ts';
import { classifyLlmStatus, LlmFailure, parseJsonObject } from './llmJson.ts';

/**
 * The one place Edge Functions call a language model. Today that is Groq's
 * OpenAI-compatible chat API; switching provider means changing this file.
 *
 * Secrets: `GROQ_API_KEY` (required). `GROQ_TEXT_MODEL` and
 * `GROQ_VISION_MODEL` override the default models, so a model Groq retires
 * can be replaced without a deploy.
 */

const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';
const DEFAULT_TEXT_MODEL = 'openai/gpt-oss-20b';
const DEFAULT_VISION_MODEL = 'qwen/qwen3.6-27b';

/** True when the API key is set, so callers can skip work that needs it. */
export function llmConfigured(): boolean {
  return Boolean(Deno.env.get('GROQ_API_KEY'));
}

export interface JsonCompletionRequest {
  /** Names the call in logs and AI observability. */
  spanName: string;
  prompt: string;
  /** A photo to send with the prompt; uses the vision model. */
  image?: { base64: string; mimeType: string } | null;
  temperature: number;
  timeoutMs: number;
}

export type JsonCompletionResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; reason: LlmFailure | 'not_configured' };

/**
 * Sends one prompt (and optionally a photo) and reads a JSON object from the
 * answer. Never throws. The prompt must ask for JSON.
 */
export async function completeJson(request: JsonCompletionRequest): Promise<JsonCompletionResult> {
  const apiKey = Deno.env.get('GROQ_API_KEY') ?? '';
  if (!apiKey) {
    console.error(`${request.spanName}: GROQ_API_KEY is not set`);
    return { ok: false, reason: 'not_configured' };
  }

  const vision = Boolean(request.image);
  const model = vision
    ? Deno.env.get('GROQ_VISION_MODEL') || DEFAULT_VISION_MODEL
    : Deno.env.get('GROQ_TEXT_MODEL') || DEFAULT_TEXT_MODEL;
  const content = request.image
    ? [
      { type: 'text', text: request.prompt },
      { type: 'image_url', image_url: { url: `data:${request.image.mimeType};base64,${request.image.base64}` } },
    ]
    : request.prompt;

  const startedAt = performance.now();
  const traceId = crypto.randomUUID();
  let status = 0;
  try {
    const res = await fetch(GROQ_CHAT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(request.timeoutMs),
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content }],
        temperature: request.temperature,
        max_completion_tokens: 2048,
        // JSON mode for text; with a photo the answer is read leniently instead.
        ...(vision ? {} : { response_format: { type: 'json_object' } }),
      }),
    });
    status = res.status;

    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 300);
      console.error(`${request.spanName}: ${model} answered ${status}: ${detail}`);
      captureLlmGeneration({ traceId, spanName: request.spanName, model, input: request.prompt, status, startedAt, temperature: request.temperature });
      return { ok: false, reason: classifyLlmStatus(status) };
    }

    const data = await res.json();
    const raw = data?.choices?.[0]?.message?.content;
    captureLlmGeneration({
      traceId,
      spanName: request.spanName,
      model,
      input: request.prompt,
      output: typeof raw === 'string' ? raw : undefined,
      inputTokens: data?.usage?.prompt_tokens,
      outputTokens: data?.usage?.completion_tokens,
      stopReason: data?.choices?.[0]?.finish_reason,
      status,
      startedAt,
      temperature: request.temperature,
    });

    const value = parseJsonObject(raw);
    if (!value) {
      console.error(`${request.spanName}: ${model} gave no JSON object`);
      return { ok: false, reason: 'failed' };
    }
    return { ok: true, value };
  } catch (err) {
    console.error(`${request.spanName}: ${model} call failed:`, err);
    if (!status) {
      captureLlmGeneration({ traceId, spanName: request.spanName, model, input: request.prompt, status: 0, startedAt, temperature: request.temperature });
    }
    return { ok: false, reason: 'failed' };
  }
}
