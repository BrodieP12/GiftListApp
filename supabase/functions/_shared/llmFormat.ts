/**
 * Pure helpers for _shared/llm.ts: request bodies, answer reading and Groq
 * model choice. No Deno APIs, so Jest can test them.
 */

export type ImageInput = { base64: string; mimeType: string };

/** A Gemini `responseSchema` (OpenAPI subset with upper-case types). */
export type GeminiSchema = {
  type: string;
  properties?: Record<string, GeminiSchema>;
  items?: GeminiSchema;
  required?: string[];
  enum?: string[];
  nullable?: boolean;
};

/** The same schema as ordinary JSON Schema, for telling Groq what to return. */
export function toJsonSchema(schema: GeminiSchema): Record<string, unknown> {
  const type = schema.type.toLowerCase();
  const out: Record<string, unknown> = { type: schema.nullable ? [type, 'null'] : type };
  if (schema.properties) {
    out.properties = Object.fromEntries(
      Object.entries(schema.properties).map(([key, value]) => [key, toJsonSchema(value)])
    );
  }
  if (schema.items) out.items = toJsonSchema(schema.items);
  if (schema.required) out.required = schema.required;
  if (schema.enum) out.enum = schema.enum;
  return out;
}

/**
 * Groq models we'd use, best first. Groq retires models often, so the first
 * one its live model list offers is used, rather than one hard-coded name.
 */
export const GROQ_TEXT_MODELS = [
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
];
export const GROQ_VISION_MODELS = [
  'qwen/qwen3.8-27b',
  'qwen/qwen3.6-27b',
  'meta-llama/llama-4-maverick-17b-128e-instruct',
  'meta-llama/llama-4-scout-17b-16e-instruct',
];

/** The first preferred model Groq offers, or null if it offers none of them. */
export function pickGroqModel(available: string[], vision: boolean): string | null {
  const offered = new Set(available);
  return (vision ? GROQ_VISION_MODELS : GROQ_TEXT_MODELS).find((id) => offered.has(id)) ?? null;
}

/** The Gemini generateContent body. */
export function geminiBody(input: {
  model: string;
  prompt: string;
  image?: ImageInput | null;
  schema?: GeminiSchema;
  temperature: number;
}): Record<string, unknown> {
  const parts: unknown[] = [{ text: input.prompt }];
  if (input.image) parts.push({ inline_data: { mime_type: input.image.mimeType, data: input.image.base64 } });
  return {
    contents: [{ parts }],
    generationConfig: {
      temperature: input.temperature,
      responseMimeType: 'application/json',
      ...(input.schema ? { responseSchema: input.schema } : {}),
      // Flash models can skip thinking, which is faster; Pro can't.
      ...(/flash/i.test(input.model) ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
    },
  };
}

/**
 * The Groq (OpenAI-style) chat body. Groq's JSON mode needs the word "JSON"
 * in the messages, and doesn't take a schema on every model, so the schema
 * goes into the instructions instead.
 */
export function groqBody(input: {
  model: string;
  prompt: string;
  image?: ImageInput | null;
  schema?: GeminiSchema;
  temperature: number;
}): Record<string, unknown> {
  const system = input.schema
    ? `Reply with one JSON object only, matching this JSON Schema:\n${JSON.stringify(toJsonSchema(input.schema))}`
    : 'Reply with one JSON object only.';
  const content = input.image
    ? [
        { type: 'text', text: input.prompt },
        { type: 'image_url', image_url: { url: `data:${input.image.mimeType};base64,${input.image.base64}` } },
      ]
    : input.prompt;
  return {
    model: input.model,
    temperature: input.temperature,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: system },
      { role: 'user', content },
    ],
  };
}

/** The text of a Gemini answer, if any. */
export function geminiText(data: unknown): string | null {
  const text = (data as { candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }> })
    ?.candidates?.[0]?.content?.parts?.[0]?.text;
  return typeof text === 'string' && text.trim() ? text : null;
}

/** The text of a Groq answer, if any. */
export function groqText(data: unknown): string | null {
  const text = (data as { choices?: Array<{ message?: { content?: unknown } }> })?.choices?.[0]?.message?.content;
  return typeof text === 'string' && text.trim() ? text : null;
}

/** The JSON object in a model's answer (allowing a ```json fence), or null. */
export function parseJsonObject(text: string | null): Record<string, unknown> | null {
  if (!text) return null;
  const unfenced = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    const parsed = JSON.parse(unfenced);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
