#!/usr/bin/env node
/**
 * Imports a theme exported from Figma ("GiftList Theme" plugin > Export theme
 * for the app) into src/theme/tokens.json, then rebuilds the Figma plugin so
 * the two stay in step.
 *
 *   node scripts/import-figma-theme.js ~/Downloads/tokens.json
 *   node scripts/import-figma-theme.js ~/Downloads/tokens.json --dry-run
 *
 * It checks the file, lists every value that changes, and warns about things
 * that need code too (a new season needs dates in src/theme/seasons.ts).
 * Afterwards: run the tests, commit, and publish an OTA update.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TOKENS = path.join(ROOT, 'src/theme/tokens.json');
const SEASONS_TS = path.join(ROOT, 'src/theme/seasons.ts');

const COLOR = /^(#[0-9A-F]{6}|rgba\(\d{1,3}, \d{1,3}, \d{1,3}, (0|1|0?\.\d+)\))$/i;
const PATTERNS = ['snowflakes', 'hearts', 'dots'];
const EFFECTS = ['snow', 'hearts', 'leaves'];

function fail(msg) {
  console.error('✗ ' + msg);
  process.exit(1);
}

function checkDecor(decor, where, errors) {
  if (!decor || typeof decor !== 'object') return errors.push(where + '.decor is missing');
  const { gradient: g, pattern: p, effect: e } = decor;
  if (g) {
    if (!COLOR.test(g.from) || !COLOR.test(g.to)) errors.push(where + ': gradient colors must be hex');
    if (typeof g.angle !== 'number') errors.push(where + ': gradient angle must be a number');
  }
  if (p) {
    if (!PATTERNS.includes(p.kind)) errors.push(where + ': unknown pattern ' + p.kind);
    if (!(p.opacity > 0 && p.opacity <= 0.2)) errors.push(where + ': pattern opacity should be between 0 and 0.2 (it was ' + p.opacity + ')');
  }
  if (e) {
    if (!EFFECTS.includes(e.kind)) errors.push(where + ': unknown effect ' + e.kind);
    if (!(e.count > 0 && e.count <= 40)) errors.push(where + ': effect count should be 1-40 (it was ' + e.count + ')');
    if (!(e.speed > 0)) errors.push(where + ': effect speed must be above 0');
  }
}

/** Flattens to "a.b.c" -> value for a readable diff. */
function flatten(obj, prefix, out) {
  out = out || {};
  Object.keys(obj || {}).forEach(k => {
    const key = prefix ? prefix + '.' + k : k;
    const val = obj[k];
    if (val && typeof val === 'object') flatten(val, key, out);
    else out[key] = val;
  });
  return out;
}

function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const file = args.find(a => !a.startsWith('--'));
  if (!file) fail('Usage: node scripts/import-figma-theme.js <exported tokens.json> [--dry-run]');

  let next;
  try {
    next = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
  } catch (err) {
    fail('Could not read ' + file + ': ' + err.message);
  }
  const current = JSON.parse(fs.readFileSync(TOKENS, 'utf8'));

  const errors = [];
  const warnings = [];
  if (!next.regular || !next.regular.light || !next.regular.dark || !next.seasons) {
    fail('This does not look like a theme export (needs regular.light, regular.dark and seasons).');
  }

  const roles = Object.keys(current.regular.light.colors);
  ['light', 'dark'].forEach(a => {
    const colors = next.regular[a].colors || {};
    roles.forEach(r => {
      if (!(r in colors)) errors.push('regular.' + a + ' is missing color "' + r + '"');
    });
    Object.keys(colors).forEach(r => {
      if (!COLOR.test(colors[r])) errors.push('regular.' + a + '.' + r + ' is not a valid color: ' + colors[r]);
      if (!roles.includes(r)) warnings.push('New color "' + r + '" — add it to ThemeColors in src/theme/palettes.ts before using it in code.');
    });
    checkDecor(next.regular[a].decor, 'regular.' + a, errors);
  });

  const dated = (fs.readFileSync(SEASONS_TS, 'utf8').match(/id: '([a-z0-9-]+)'/gi) || []).map(m => m.split("'")[1]);
  Object.keys(next.seasons).forEach(id => {
    const s = next.seasons[id];
    if (!dated.includes(id)) {
      warnings.push('Season "' + id + '" has no dates yet — add it to SEASON_DATES in src/theme/seasons.ts (tests fail until you do).');
    }
    ['light', 'dark'].forEach(a => {
      if (!s[a]) return errors.push(id + ' is missing ' + a);
      Object.entries(s[a].colors || {}).forEach(([r, c]) => {
        if (!COLOR.test(c)) errors.push(id + '.' + a + '.' + r + ' is not a valid color: ' + c);
      });
      checkDecor(s[a].decor, id + '.' + a, errors);
    });
  });
  Object.keys(current.seasons).forEach(id => {
    if (!next.seasons[id]) warnings.push('Season "' + id + '" is not in the export, so it will be removed. Remove its dates from seasons.ts too.');
  });

  if (errors.length) {
    console.error('Not imported — fix these in Figma and export again:');
    errors.forEach(e => console.error('  ✗ ' + e));
    process.exit(1);
  }

  const before = flatten(current);
  const after = flatten(next);
  const keys = Array.from(new Set(Object.keys(before).concat(Object.keys(after)))).sort();
  const changes = keys.filter(k => before[k] !== after[k]);

  if (!changes.length) {
    console.log('No changes: tokens.json already matches the export.');
  } else {
    console.log(changes.length + ' change' + (changes.length === 1 ? '' : 's') + ':');
    changes.forEach(k => {
      const from = before[k] === undefined ? '(none)' : before[k];
      const to = after[k] === undefined ? '(removed)' : after[k];
      console.log('  ' + k + ': ' + from + ' → ' + to);
    });
  }
  warnings.forEach(w => console.warn('⚠ ' + w));

  if (dryRun) {
    console.log('Dry run: nothing written.');
    return;
  }
  if (changes.length) {
    fs.writeFileSync(TOKENS, JSON.stringify(next, null, 2) + '\n');
    console.log('Wrote src/theme/tokens.json');
  }
  const plugin = require(path.join(ROOT, 'figma/theme-plugin/build.js'));
  fs.writeFileSync(plugin.OUT, plugin.build());
  console.log('Rebuilt figma/theme-plugin/code.js');
  console.log('Next: npm test, commit, then publish an OTA update (see docs/CI_CD.md).');
}

main();
