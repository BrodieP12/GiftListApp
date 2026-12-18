import {
  geminiBody,
  geminiText,
  groqBody,
  groqText,
  parseJsonObject,
  pickGroqModel,
  toJsonSchema,
} from './llmFormat';

const schema = {
  type: 'OBJECT',
  properties: {
    name: { type: 'STRING' },
    status: { type: 'STRING', enum: ['ordered', 'shipped'] },
    items: { type: 'ARRAY', items: { type: 'OBJECT', properties: { price: { type: 'NUMBER', nullable: true } } } },
  },
  required: ['name'],
};

describe('toJsonSchema', () => {
  it('turns a Gemini schema into ordinary JSON Schema', () => {
    expect(toJsonSchema(schema)).toEqual({
      type: 'object',
      properties: {
        name: { type: 'string' },
        status: { type: 'string', enum: ['ordered', 'shipped'] },
        items: { type: 'array', items: { type: 'object', properties: { price: { type: ['number', 'null'] } } } },
      },
      required: ['name'],
    });
  });
});

describe('pickGroqModel', () => {
  it('uses the best preferred model Groq offers', () => {
    expect(pickGroqModel(['llama-3.1-8b-instant', 'openai/gpt-oss-20b', 'whisper-large-v3'], false)).toBe('openai/gpt-oss-20b');
    expect(pickGroqModel(['meta-llama/llama-4-scout-17b-16e-instruct', 'openai/gpt-oss-120b'], true)).toBe(
      'meta-llama/llama-4-scout-17b-16e-instruct'
    );
  });

  it('gives null when none are offered, so the backup is skipped', () => {
    expect(pickGroqModel(['openai/gpt-oss-120b'], true)).toBeNull();
    expect(pickGroqModel([], false)).toBeNull();
  });
});

describe('request bodies', () => {
  const image = { base64: 'AAAA', mimeType: 'image/png' };

  it('asks Gemini for JSON, with the schema and image', () => {
    const body = geminiBody({ model: 'gemini-2.5-flash', prompt: 'p', image, schema, temperature: 0.1 }) as any;
    expect(body.contents[0].parts).toEqual([{ text: 'p' }, { inline_data: { mime_type: 'image/png', data: 'AAAA' } }]);
    expect(body.generationConfig).toMatchObject({
      temperature: 0.1,
      responseMimeType: 'application/json',
      responseSchema: schema,
      thinkingConfig: { thinkingBudget: 0 },
    });
  });

  it("doesn't turn thinking off for models that can't", () => {
    const body = geminiBody({ model: 'gemini-2.5-pro', prompt: 'p', temperature: 0 }) as any;
    expect(body.generationConfig.thinkingConfig).toBeUndefined();
  });

  it('asks Groq for a JSON object, with the schema in the instructions', () => {
    const body = groqBody({ model: 'openai/gpt-oss-120b', prompt: 'p', schema, temperature: 0 }) as any;
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages[0].content).toContain('JSON');
    expect(body.messages[0].content).toContain('"required":["name"]');
    expect(body.messages[1]).toEqual({ role: 'user', content: 'p' });
  });

  it('sends Groq the image as a data URL', () => {
    const body = groqBody({ model: 'm', prompt: 'p', image, temperature: 0 }) as any;
    expect(body.messages[1].content[1]).toEqual({ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } });
  });
});

describe('reading answers', () => {
  it('reads the text of each provider', () => {
    expect(geminiText({ candidates: [{ content: { parts: [{ text: '{"a":1}' }] } }] })).toBe('{"a":1}');
    expect(groqText({ choices: [{ message: { content: '{"a":1}' } }] })).toBe('{"a":1}');
    expect(geminiText({ candidates: [] })).toBeNull();
    expect(groqText({ choices: [{ message: { content: '  ' } }] })).toBeNull();
  });

  it('only accepts a JSON object', () => {
    expect(parseJsonObject('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJsonObject('[1,2]')).toBeNull();
    expect(parseJsonObject('not json')).toBeNull();
    expect(parseJsonObject(null)).toBeNull();
  });
});
