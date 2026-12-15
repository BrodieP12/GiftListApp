import {
  DEFAULT_MODERATION_RULES,
  evaluateModeration,
  modelsFor,
  readUploadSource,
  summarizeModeration,
} from './moderationRules';

const answer = (nudity: Record<string, number>) => ({ status: 'success', nudity });

describe('modelsFor', () => {
  it('lists each model once', () => {
    expect(modelsFor(DEFAULT_MODERATION_RULES)).toBe('nudity-2.1');
    expect(modelsFor([
      ...DEFAULT_MODERATION_RULES,
      { model: 'gore-2.0', path: 'gore.prob', threshold: 0.5, label: 'gore' },
    ])).toBe('nudity-2.1,gore-2.0');
  });
});

describe('evaluateModeration', () => {
  it('passes an image under every threshold', () => {
    expect(evaluateModeration(answer({ sexual_display: 0.1, erotica: 0.49, none: 0.9 }), DEFAULT_MODERATION_RULES))
      .toEqual([]);
  });

  it('flags scores at or over their threshold, highest first', () => {
    const flags = evaluateModeration(answer({ erotica: 0.5, very_suggestive: 0.93, suggestive: 0.99 }), DEFAULT_MODERATION_RULES);
    expect(flags.map((f) => f.label)).toEqual(['very suggestive', 'erotica']);
    expect(flags[0]).toEqual({ label: 'very suggestive', path: 'nudity.very_suggestive', score: 0.93, threshold: 0.5 });
  });

  it('ignores missing or non-numeric scores', () => {
    expect(evaluateModeration({ status: 'success' }, DEFAULT_MODERATION_RULES)).toEqual([]);
    expect(evaluateModeration(answer({ erotica: '0.9' as unknown as number }), DEFAULT_MODERATION_RULES)).toEqual([]);
    expect(evaluateModeration(null, DEFAULT_MODERATION_RULES)).toEqual([]);
  });
});

describe('summarizeModeration', () => {
  it('says whether the image passed, and if not why', () => {
    expect(summarizeModeration('passed', [])).toBe('Passed');
    expect(summarizeModeration('flagged', evaluateModeration(answer({ erotica: 0.821, sexual_display: 0.6 }), DEFAULT_MODERATION_RULES)))
      .toBe('Flagged: erotica (0.82), sexual display (0.60)');
    expect(summarizeModeration('error', [], 'Sightengine answered with status 500'))
      .toBe('Not checked: Sightengine answered with status 500');
  });
});

describe('readUploadSource', () => {
  it('keeps a page name and refuses anything else', () => {
    expect(readUploadSource(' AddItem ')).toBe('AddItem');
    expect(readUploadSource('Profile/avatar')).toBe('Profile/avatar');
    expect(readUploadSource(undefined)).toBe('unknown');
    expect(readUploadSource('<script>')).toBe('unknown');
    expect(readUploadSource('')).toBe('unknown');
    expect(readUploadSource('a'.repeat(100))).toBe('a'.repeat(64));
  });
});
