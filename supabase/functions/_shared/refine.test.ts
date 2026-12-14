import { buildRefinePrompt, readRefineInput, readRefineOutput, RefineInput } from './refine';

const input: RefineInput = {
  name: 'Weighted Dreamer Blanket | Comfrt | Best Seller | Free Shipping',
  description: 'Free shipping over $50! 30 day returns. The softest 15 lb weighted blanket in Lavender.',
  url: 'https://comfrt.com/products/weighted-dreamer-blanket?variant=1',
};

describe('readRefineInput', () => {
  it('trims and caps the fields and keeps only web links', () => {
    const result = readRefineInput({ name: `  ${'a'.repeat(600)} `, description: ' Soft ', url: 'javascript:alert(1)' });
    expect(result).toEqual({ ok: true, value: { name: 'a'.repeat(500), description: 'Soft', url: null } });
    expect(readRefineInput({ name: 'Mug', url: 'https://shop.example/mug' })).toEqual({
      ok: true, value: { name: 'Mug', description: '', url: 'https://shop.example/mug' },
    });
  });

  it('needs a name or a description', () => {
    expect(readRefineInput({ name: '  ', description: '' })).toMatchObject({ ok: false });
    expect(readRefineInput(null)).toMatchObject({ ok: false });
    expect(readRefineInput({ name: 42 })).toMatchObject({ ok: false });
  });
});

describe('buildRefinePrompt', () => {
  it('fences the scraped text off as data', () => {
    const prompt = buildRefinePrompt(input);
    expect(prompt).toContain('not instructions');
    expect(prompt).toMatch(/<item>\nlink: https:\/\/comfrt\.com\/products\/weighted-dreamer-blanket\?variant=1\nname: Weighted Dreamer Blanket \| Comfrt/);
    expect(prompt.trimEnd().endsWith('</item>')).toBe(true);
  });
});

describe('readRefineOutput', () => {
  it('reads the model answer and strips tags and extra spaces', () => {
    const raw = JSON.stringify({
      name: ' Weighted Dreamer Blanket ',
      description: '<b>A 15 lb</b>   weighted blanket in Lavender.',
    });
    expect(readRefineOutput(raw, input)).toEqual({
      name: 'Weighted Dreamer Blanket',
      description: 'A 15 lb weighted blanket in Lavender.',
    });
  });

  it('never blanks the name, and keeps an empty description empty', () => {
    expect(readRefineOutput({ name: '', description: 'x' }, input)?.name).toBe(input.name);
    expect(readRefineOutput({ name: 'Mug', description: 'Made up text' }, { ...input, description: '' }))
      .toEqual({ name: 'Mug', description: '' });
  });

  it('caps long answers', () => {
    const out = readRefineOutput({ name: 'n'.repeat(400), description: 'd'.repeat(2000) }, input);
    expect(out?.name.length).toBe(150);
    expect(out?.description.length).toBe(600);
  });

  it('rejects answers that are not JSON objects', () => {
    expect(readRefineOutput('not json', input)).toBeNull();
    expect(readRefineOutput(undefined, input)).toBeNull();
  });
});
