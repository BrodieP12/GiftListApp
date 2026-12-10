import { tokens, lightColors, ThemeDecor } from './palettes';

// Guards tokens.json, which is also edited by hand or imported from Figma.
const COLOR = /^(#[0-9A-F]{6}|rgba\(\d{1,3}, \d{1,3}, \d{1,3}, (0|1|0?\.\d+)\))$/i;
const ROLES = Object.keys(lightColors).sort();

const checkDecor = (decor: ThemeDecor, where: string) => {
  const { gradient, pattern, effect } = decor;
  if (gradient) {
    expect([where, gradient.from]).toEqual([where, expect.stringMatching(COLOR)]);
    expect([where, gradient.to]).toEqual([where, expect.stringMatching(COLOR)]);
    expect(typeof gradient.angle).toBe('number');
    if (gradient.text !== undefined) expect(gradient.text).toMatch(COLOR);
  }
  if (pattern) {
    expect(['snowflakes', 'hearts', 'dots']).toContain(pattern.kind);
    expect(pattern.opacity).toBeGreaterThan(0);
    expect(pattern.opacity).toBeLessThanOrEqual(0.2);
    expect(pattern.color).toMatch(COLOR);
  }
  if (effect) {
    expect(['snow', 'hearts', 'leaves']).toContain(effect.kind);
    expect(effect.count).toBeGreaterThan(0);
    expect(effect.count).toBeLessThanOrEqual(40);
    expect(effect.speed).toBeGreaterThan(0);
    expect(effect.color).toMatch(COLOR);
  }
};

describe('tokens.json', () => {
  it.each(['light', 'dark'] as const)('regular %s defines every color role', appearance => {
    const colors = tokens.regular[appearance].colors;
    expect(Object.keys(colors).sort()).toEqual(ROLES);
    for (const [role, value] of Object.entries(colors)) {
      expect([role, value]).toEqual([role, expect.stringMatching(COLOR)]);
    }
    checkDecor(tokens.regular[appearance].decor, `regular.${appearance}`);
  });

  it('seasons only override known roles, with valid values and decorations', () => {
    for (const [id, season] of Object.entries(tokens.seasons)) {
      for (const appearance of ['light', 'dark'] as const) {
        for (const [role, value] of Object.entries(season[appearance].colors)) {
          expect(ROLES).toContain(role);
          expect([id, role, value]).toEqual([id, role, expect.stringMatching(COLOR)]);
        }
        checkDecor(season[appearance].decor, `${id}.${appearance}`);
      }
    }
  });
});
