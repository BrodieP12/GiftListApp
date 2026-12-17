import {
  tagChoices,
  MAX_SAVED_TAGS, addTag, cleanTag, hasTag, isPresetTag, MAX_ITEM_TAGS, MAX_TAG_LENGTH, removeTag, tagsInUse } from './itemTags';

describe('item tags', () => {
  it('cleans typed tags the way the database requires', () => {
    expect(cleanTag('  board   games ')).toBe('board games');
    expect(cleanTag('   ')).toBe('');
    // Cut to the limit, with no space left at the end.
    expect(cleanTag(`${'a'.repeat(MAX_TAG_LENGTH - 1)} b`)).toBe('a'.repeat(MAX_TAG_LENGTH - 1));
  });

  it('adds a tag once, ignoring case, and stops at the limit', () => {
    expect(addTag(['Books'], ' tech ')).toEqual(['Books', 'tech']);
    expect(addTag(['Books'], 'books')).toEqual(['Books']);
    expect(addTag(['Books'], '  ')).toEqual(['Books']);
    const full = Array.from({ length: MAX_ITEM_TAGS }, (_, i) => `t${i}`);
    expect(addTag(full, 'one more')).toBe(full);
  });

  it('removes a tag ignoring case', () => {
    expect(removeTag(['Books', 'Tech'], 'books')).toEqual(['Tech']);
  });

  it('knows the presets', () => {
    expect(isPresetTag('art & crafts')).toBe(true);
    expect(isPresetTag('Signed copy')).toBe(false);
    expect(hasTag(['Tech'], 'TECH')).toBe(true);
  });

  it('lists the tags in use, most used first, merging case', () => {
    expect(tagsInUse([
      { tags: ['Tech', 'Books'] },
      { tags: ['books'] },
      { tags: undefined },
      { tags: ['Art & Crafts'] },
    ])).toEqual(['Books', 'Art & Crafts', 'Tech']);
  });
});

describe('tagChoices', () => {
  it('puts the owner\'s own tags first, then presets, then this item\'s others, without repeats', () => {
    const choices = tagChoices(['Beach Days', 'books', 'Vinyl'], ['Signed', 'beach days']);
    expect(choices.slice(0, 2)).toEqual(['Beach Days', 'Vinyl']);
    expect(choices).toContain('Books');
    expect(choices.filter((t) => t.toLowerCase() === 'books')).toHaveLength(1);
    expect(choices.filter((t) => t.toLowerCase() === 'beach days')).toHaveLength(1);
    expect(choices[choices.length - 1]).toBe('Signed');
  });

  it('offers at most MAX_SAVED_TAGS of the owner\'s own tags', () => {
    const many = Array.from({ length: 30 }, (_, i) => `Mine ${i}`);
    expect(tagChoices(many, []).filter((t) => t.startsWith('Mine'))).toHaveLength(MAX_SAVED_TAGS);
  });
});
