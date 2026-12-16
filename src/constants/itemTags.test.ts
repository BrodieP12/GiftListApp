import { addTag, cleanTag, hasTag, isPresetTag, MAX_ITEM_TAGS, MAX_TAG_LENGTH, removeTag, tagsInUse } from './itemTags';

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
