import { classifyLlmStatus, parseJsonObject } from './llmJson';

describe('parseJsonObject', () => {
  it('reads a plain JSON object', () => {
    expect(parseJsonObject('{"name":"Mug","description":""}')).toEqual({ name: 'Mug', description: '' });
  });

  it('reads JSON inside a code fence or surrounded by text', () => {
    expect(parseJsonObject('```json\n{"searchQuery":"lego 10305"}\n```')).toEqual({ searchQuery: 'lego 10305' });
    expect(parseJsonObject('Here you go: {"a": 1} Hope that helps!')).toEqual({ a: 1 });
  });

  it('skips reasoning in think tags', () => {
    expect(parseJsonObject('<think>The user wants {braces}</think>\n{"a": 2}')).toEqual({ a: 2 });
  });

  it('returns null for anything that is not a JSON object', () => {
    expect(parseJsonObject(undefined)).toBeNull();
    expect(parseJsonObject('')).toBeNull();
    expect(parseJsonObject('[1, 2]')).toBeNull();
    expect(parseJsonObject('no json here')).toBeNull();
    expect(parseJsonObject('{"cut off": ')).toBeNull();
  });
});

describe('classifyLlmStatus', () => {
  it('sorts provider errors', () => {
    expect(classifyLlmStatus(429)).toBe('rate_limited');
    for (const status of [401, 402, 403, 404]) expect(classifyLlmStatus(status)).toBe('unavailable');
    expect(classifyLlmStatus(500)).toBe('failed');
    expect(classifyLlmStatus(400)).toBe('failed');
  });
});
