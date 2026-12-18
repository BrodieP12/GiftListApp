/** The parts of a Gemini REST response that are logged. */
type GeminiResponse = {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
    finishReason?: string;
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
  };
};

/** What `captureGeminiGeneration` records about one call. */
type CaptureGeminiGenerationOptions = {
  traceId: string;
  spanName: string;
  input: string;
  output?: string;
  response?: GeminiResponse;
  status: number;
  startedAt: number;
  temperature: number;
};

/** One generation from any provider (see _shared/llm.ts). */
type CaptureGenerationOptions = {
  traceId: string;
  spanName: string;
  input: string;
  output?: string;
  status: number;
  startedAt: number;
  temperature: number;
  provider: string;
  model: string;
  inputTokens?: number;
  outputTokens?: number;
  stopReason?: string;
};

const projectToken = Deno.env.get('POSTHOG_PROJECT_TOKEN');
const host = Deno.env.get('POSTHOG_HOST');
const isProduction =
  Deno.env.get('NODE_ENV') === 'production' || Boolean(Deno.env.get('DENO_DEPLOYMENT_ID'));

if ((!projectToken || !host) && !isProduction) {
  const variable = projectToken ? 'POSTHOG_HOST' : 'POSTHOG_PROJECT_TOKEN';
  console.warn(
    `${variable} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${variable} is configured`
  );
}

/** Queues one raw Gemini REST response for AI Observability (see captureGeneration). */
export function captureGeminiGeneration({
  traceId,
  spanName,
  input,
  output,
  response,
  status,
  startedAt,
  temperature,
}: CaptureGeminiGenerationOptions): void {
  const usage = response?.usageMetadata;
  captureGeneration({
    traceId,
    spanName,
    input,
    output,
    status,
    startedAt,
    temperature,
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    inputTokens: usage?.promptTokenCount,
    outputTokens: usage?.candidatesTokenCount,
    stopReason: response?.candidates?.[0]?.finishReason,
  });
}

/**
 * Queues one AI generation for AI Observability without delaying the Edge Function.
 * Each Edge Function request is a one-shot trace, so its AI session is explicitly null.
 */
export function captureGeneration({
  traceId,
  spanName,
  input,
  output,
  status,
  startedAt,
  temperature,
  provider,
  model,
  inputTokens,
  outputTokens,
  stopReason,
}: CaptureGenerationOptions): void {
  if (!projectToken || !host) return;

  const properties: Record<string, unknown> = {
    distinct_id: 'anonymous',
    $ai_trace_id: traceId,
    $ai_session_id: null,
    $ai_span_id: crypto.randomUUID(),
    $ai_span_name: spanName,
    $ai_model: model,
    $ai_provider: provider,
    $ai_input: [{ role: 'user', content: input }],
    $ai_latency: (performance.now() - startedAt) / 1000,
    $ai_http_status: status,
    $ai_temperature: temperature,
    $ai_input_tokens: inputTokens,
    $ai_output_tokens: outputTokens,
    $ai_stop_reason: stopReason,
  };

  if (output) {
    properties.$ai_output_choices = [{ role: 'assistant', content: output }];
  }

  if (status < 200 || status >= 300) {
    properties.$ai_is_error = true;
  }

  const delivery = fetch(`${host.replace(/\/$/, '')}/i/v0/e/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(2000),
    body: JSON.stringify({
      api_key: projectToken,
      event: '$ai_generation',
      properties,
    }),
  }).catch(() => undefined);

  const edgeRuntime = (globalThis as typeof globalThis & {
    EdgeRuntime?: { waitUntil: (promise: Promise<unknown>) => void };
  }).EdgeRuntime;
  if (edgeRuntime) {
    edgeRuntime.waitUntil(delivery);
  }
}
