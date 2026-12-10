// GiftList Theme — Figma plugin source.
//
// `node figma/theme-plugin/build.js` turns this file plus src/theme/tokens.json
// into ../code.js, which is what Figma runs. TOKENS (the parsed tokens.json)
// is defined above this file in code.js.
//
// Written as plain ES2017 (no ?. ?? or object spread) because Figma's plugin
// sandbox doesn't accept newer syntax.
//
// Commands (Plugins > Development > GiftList Theme):
//   build  - creates the variables, components, screens and theme previews
//   sync   - updates the variables' values from tokens.json (no layers touched)
//   export - shows the variables as tokens.json for the app
//
// Variables live in two collections so every theme fits within plan limits
// on modes per collection:
//   "Season (source)" - modes: regular + one per season. Holds the raw values,
//                       e.g. light/primary, dark/decor/effect/snow.
//   "Theme"           - modes: Light, Dark. What designs bind to, e.g. primary.
//                       Each value is an alias of the Season variable for that
//                       appearance, so a frame's (Theme mode, Season mode) pair
//                       picks one value from the 2-D grid.

/* global TOKENS */

var ROLES = Object.keys(TOKENS.regular.light.colors);
var SEASON_IDS = Object.keys(TOKENS.seasons);
var SEASON_MODES = ['regular'].concat(SEASON_IDS);
var APPEARANCES = ['light', 'dark'];
var THEME_MODE_NAMES = { light: 'Light', dark: 'Dark' };
var SEASON_COLLECTION = 'Season (source)';
var THEME_COLLECTION = 'Theme';

var PATTERN_KINDS = ['snowflakes', 'hearts', 'dots'];
var EFFECT_KINDS = ['snow', 'hearts', 'leaves'];

var DECOR_DEFS = [
  ['decor/gradient/on', 'BOOLEAN'],
  ['decor/gradient/from', 'COLOR'],
  ['decor/gradient/to', 'COLOR'],
  ['decor/gradient/angle', 'FLOAT'],
  ['decor/gradient/text', 'COLOR'],
  ['decor/pattern/snowflakes', 'BOOLEAN'],
  ['decor/pattern/hearts', 'BOOLEAN'],
  ['decor/pattern/dots', 'BOOLEAN'],
  // Pattern opacity is the alpha of this color (keeps it to one variable).
  ['decor/pattern/color', 'COLOR'],
  ['decor/effect/snow', 'BOOLEAN'],
  ['decor/effect/hearts', 'BOOLEAN'],
  ['decor/effect/leaves', 'BOOLEAN'],
  ['decor/effect/color', 'COLOR'],
  ['decor/effect/count', 'FLOAT'],
  ['decor/effect/speed', 'FLOAT'],
];

var W = 390; // iPhone-sized screens
var H = 844;
var STATUS_H = 47;
var HEADER_H = 56;
var TAB_H = 83;

// ---------------------------------------------------------------------------
// Colors
// ---------------------------------------------------------------------------

function parseColor(str) {
  var s = String(str).trim();
  var m = /^#([0-9a-f]{6})$/i.exec(s);
  if (m) {
    var n = parseInt(m[1], 16);
    return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255, a: 1 };
  }
  m = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/i.exec(s);
  if (m) {
    return { r: +m[1] / 255, g: +m[2] / 255, b: +m[3] / 255, a: +m[4] };
  }
  throw new Error('Unsupported color: ' + str);
}

function formatColor(c) {
  var to255 = function (x) { return Math.round(x * 255); };
  var a = c.a === undefined ? 1 : Math.round(c.a * 100) / 100;
  if (a >= 1) {
    var hex = [to255(c.r), to255(c.g), to255(c.b)]
      .map(function (x) { return ('0' + x.toString(16)).slice(-2); })
      .join('');
    return '#' + hex.toUpperCase();
  }
  return 'rgba(' + to255(c.r) + ', ' + to255(c.g) + ', ' + to255(c.b) + ', ' + a + ')';
}

// ---------------------------------------------------------------------------
// Token values per (season mode, appearance)
// ---------------------------------------------------------------------------

function resolvedTokens(seasonMode, appearance) {
  var base = TOKENS.regular[appearance];
  if (seasonMode === 'regular') return { colors: base.colors, decor: base.decor || {} };
  var s = TOKENS.seasons[seasonMode][appearance];
  return { colors: Object.assign({}, base.colors, s.colors), decor: s.decor || {} };
}

/** Flat name -> value map for the decor variables. */
function decorValues(colors, decor) {
  var g = decor.gradient;
  var p = decor.pattern;
  var e = decor.effect;
  var v = {
    'decor/gradient/on': !!g,
    'decor/gradient/from': g ? g.from : colors.primary,
    'decor/gradient/to': g ? g.to : colors.primary,
    'decor/gradient/angle': g ? g.angle : 135,
    // Header title color: on a gradient it's the gradient's text color,
    // otherwise the normal text color. Screens bind their header title to it.
    'decor/gradient/text': g ? (g.text || colors.onPrimary) : colors.text,
    'decor/pattern/color': withAlpha(p ? p.color : colors.text, p ? p.opacity : 0.05),
    'decor/effect/color': e ? e.color : colors.card,
    'decor/effect/count': e ? e.count : 0,
    'decor/effect/speed': e ? e.speed : 1,
  };
  PATTERN_KINDS.forEach(function (k) { v['decor/pattern/' + k] = !!p && p.kind === k; });
  EFFECT_KINDS.forEach(function (k) { v['decor/effect/' + k] = !!e && e.kind === k; });
  return v;
}

function withAlpha(color, alpha) {
  var c = parseColor(color);
  return { r: c.r, g: c.g, b: c.b, a: alpha };
}

function variableValue(type, raw) {
  return type === 'COLOR' && typeof raw === 'string' ? parseColor(raw) : raw;
}

// ---------------------------------------------------------------------------
// Variables
// ---------------------------------------------------------------------------

async function findOrCreateCollection(name) {
  var all = await figma.variables.getLocalVariableCollectionsAsync();
  for (var i = 0; i < all.length; i++) if (all[i].name === name) return { collection: all[i], created: false };
  return { collection: figma.variables.createVariableCollection(name), created: true };
}

/** Makes sure the collection has these modes. Returns name -> modeId, plus
 * the names that couldn't be added (plan limit on modes per collection). */
function ensureModes(collection, names, created) {
  var ids = {};
  var skipped = [];
  if (created) collection.renameMode(collection.modes[0].modeId, names[0]);
  names.forEach(function (name) {
    var existing = collection.modes.filter(function (m) { return m.name === name; })[0];
    if (existing) {
      ids[name] = existing.modeId;
      return;
    }
    try {
      ids[name] = collection.addMode(name);
    } catch (err) {
      skipped.push(name);
    }
  });
  return { ids: ids, skipped: skipped };
}

async function variablesByName(collection) {
  var all = await figma.variables.getLocalVariablesAsync();
  var map = {};
  all.forEach(function (v) {
    if (v.variableCollectionId === collection.id) map[v.name] = v;
  });
  return map;
}

function getOrCreateVariable(map, name, collection, type) {
  if (map[name]) return map[name];
  map[name] = figma.variables.createVariable(name, collection, type);
  return map[name];
}

function hideFromPickers(variable) {
  try {
    variable.scopes = [];
  } catch (err) {
    // Some variable types don't take scopes; harmless.
  }
}

/**
 * Creates or updates both collections from TOKENS. Returns what the layer
 * builders need: the Theme variables by name, both collections, mode ids and
 * any modes the plan wouldn't allow.
 */
async function syncVariables() {
  var s = await findOrCreateCollection(SEASON_COLLECTION);
  var t = await findOrCreateCollection(THEME_COLLECTION);
  var seasonModes = ensureModes(s.collection, SEASON_MODES, s.created);
  var themeModes = ensureModes(t.collection, [THEME_MODE_NAMES.light, THEME_MODE_NAMES.dark], t.created);
  try {
    s.collection.hiddenFromPublishing = true;
  } catch (err) {}

  var seasonVars = await variablesByName(s.collection);
  var themeVars = await variablesByName(t.collection);

  var defs = ROLES.map(function (r) { return [r, 'COLOR']; }).concat(DECOR_DEFS);

  // Raw values: one Season variable per appearance per token.
  APPEARANCES.forEach(function (appearance) {
    defs.forEach(function (def) {
      var name = def[0];
      var type = def[1];
      var v = getOrCreateVariable(seasonVars, appearance + '/' + name, s.collection, type);
      hideFromPickers(v);
      SEASON_MODES.forEach(function (mode) {
        var modeId = seasonModes.ids[mode];
        if (!modeId) return;
        var r = resolvedTokens(mode, appearance);
        var raw = type === 'COLOR' && r.colors[name] !== undefined ? r.colors[name] : decorValues(r.colors, r.decor)[name];
        v.setValueForMode(modeId, variableValue(type, raw));
      });
    });
  });

  // Theme variables alias the Season variable for their appearance.
  defs.forEach(function (def) {
    var name = def[0];
    var v = getOrCreateVariable(themeVars, name, t.collection, def[1]);
    APPEARANCES.forEach(function (appearance) {
      var modeId = themeModes.ids[THEME_MODE_NAMES[appearance]];
      if (!modeId) return;
      v.setValueForMode(modeId, figma.variables.createVariableAlias(seasonVars[appearance + '/' + name]));
    });
  });

  return {
    vars: themeVars,
    season: s.collection,
    theme: t.collection,
    seasonModes: seasonModes.ids,
    themeModes: themeModes.ids,
    skipped: seasonModes.skipped.concat(themeModes.skipped),
  };
}

// ---------------------------------------------------------------------------
// Export: variables -> tokens.json
// ---------------------------------------------------------------------------

async function exportTokens() {
  var all = await figma.variables.getLocalVariableCollectionsAsync();
  var season = all.filter(function (c) { return c.name === SEASON_COLLECTION; })[0];
  if (!season) throw new Error('No "' + SEASON_COLLECTION + '" collection. Run "Build design file" first.');
  var vars = await variablesByName(season);
  var modes = {};
  season.modes.forEach(function (m) { modes[m.name] = m.modeId; });
  if (!modes.regular) throw new Error('The Season collection needs a mode named "regular".');

  async function read(appearance, name, modeId) {
    var v = vars[appearance + '/' + name];
    if (!v) return undefined;
    var value = v.valuesByMode[modeId];
    // Follow aliases (e.g. a season value pointing at another variable).
    var guard = 0;
    while (value && typeof value === 'object' && value.type === 'VARIABLE_ALIAS' && guard++ < 10) {
      var target = await figma.variables.getVariableByIdAsync(value.id);
      if (!target) return undefined;
      value = target.valuesByMode[modeId] !== undefined ? target.valuesByMode[modeId] : target.valuesByMode[Object.keys(target.valuesByMode)[0]];
    }
    return value;
  }

  // Roles = every "light/<name>" color variable outside decor/.
  var roles = Object.keys(vars)
    .filter(function (n) { return n.indexOf('light/') === 0 && n.indexOf('light/decor/') !== 0 && vars[n].resolvedType === 'COLOR'; })
    .map(function (n) { return n.slice('light/'.length); });

  async function readMode(modeId, appearance) {
    var colors = {};
    for (var i = 0; i < roles.length; i++) {
      var c = await read(appearance, roles[i], modeId);
      if (c) colors[roles[i]] = formatColor(c);
    }
    var d = {};
    for (var j = 0; j < DECOR_DEFS.length; j++) {
      var def = DECOR_DEFS[j];
      var val = await read(appearance, def[0], modeId);
      if (def[0] === 'decor/pattern/color' && val) {
        d['decor/pattern/opacity'] = val.a === undefined ? 1 : val.a;
        val = { r: val.r, g: val.g, b: val.b, a: 1 };
      }
      d[def[0]] = def[1] === 'COLOR' && val ? formatColor(val) : val;
    }
    var decor = {};
    if (d['decor/gradient/on']) {
      decor.gradient = {
        from: d['decor/gradient/from'],
        to: d['decor/gradient/to'],
        angle: Math.round(d['decor/gradient/angle']),
        text: d['decor/gradient/text'],
      };
    }
    var pk = PATTERN_KINDS.filter(function (k) { return d['decor/pattern/' + k]; })[0];
    if (pk) {
      decor.pattern = {
        kind: pk,
        color: d['decor/pattern/color'],
        opacity: Math.round(d['decor/pattern/opacity'] * 100) / 100,
      };
    }
    var ek = EFFECT_KINDS.filter(function (k) { return d['decor/effect/' + k]; })[0];
    if (ek) {
      decor.effect = {
        kind: ek,
        color: d['decor/effect/color'],
        count: Math.round(d['decor/effect/count']),
        speed: Math.round(d['decor/effect/speed'] * 100) / 100,
      };
    }
    return { colors: colors, decor: decor };
  }

  var out = { regular: {}, seasons: {} };
  for (var a = 0; a < APPEARANCES.length; a++) {
    out.regular[APPEARANCES[a]] = await readMode(modes.regular, APPEARANCES[a]);
  }
  for (var m = 0; m < season.modes.length; m++) {
    var mode = season.modes[m];
    if (mode.name === 'regular') continue;
    var entry = {};
    for (var k = 0; k < APPEARANCES.length; k++) {
      var app = APPEARANCES[k];
      var full = await readMode(mode.modeId, app);
      var changed = {};
      Object.keys(full.colors).forEach(function (role) {
        if (full.colors[role] !== out.regular[app].colors[role]) changed[role] = full.colors[role];
      });
      entry[app] = { colors: changed, decor: full.decor };
    }
    out.seasons[mode.name] = entry;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Layer helpers
// ---------------------------------------------------------------------------

var V = {}; // Theme variables by name, set by build()

function v(name) {
  if (!V[name]) throw new Error('Missing variable ' + name);
  return V[name];
}

function solid(varName) {
  return figma.variables.setBoundVariableForPaint(
    { type: 'SOLID', color: { r: 0.5, g: 0.5, b: 0.5 } },
    'color',
    v(varName)
  );
}

/** Gradient paint whose two stops are bound to the decor gradient colors. */
function gradientPaint(angle) {
  var rad = ((angle - 90) * Math.PI) / 180;
  var dx = Math.cos(rad) / 2;
  var dy = Math.sin(rad) / 2;
  var p0 = [0.5 - dx, 0.5 - dy];
  var vx = 2 * dx;
  var vy = 2 * dy;
  var l2 = vx * vx + vy * vy;
  // Maps the layer's box onto gradient space, where the gradient runs from
  // (0, 0.5) to (1, 0.5).
  var transform = [
    [vx / l2, vy / l2, -(p0[0] * vx + p0[1] * vy) / l2],
    [-vy / l2, vx / l2, 0.5 + (p0[0] * vy - p0[1] * vx) / l2],
  ];
  // Placeholder colors; the bound variables decide what's shown.
  var from = parseColor(TOKENS.regular.light.colors.primary);
  var to = parseColor(TOKENS.regular.light.colors.primary);
  /** @type {GradientPaint} */
  var paint = {
    type: 'GRADIENT_LINEAR',
    gradientTransform: /** @type {Transform} */ (transform),
    gradientStops: [
      { position: 0, color: from, boundVariables: { color: figma.variables.createVariableAlias(v('decor/gradient/from')) } },
      { position: 1, color: to, boundVariables: { color: figma.variables.createVariableAlias(v('decor/gradient/to')) } },
    ],
  };
  return paint;
}

function bindVisible(node, varName) {
  node.setBoundVariable('visible', v(varName));
}

/** Auto-layout frame. */
function stack(name, o) {
  o = o || {};
  var f = figma.createFrame();
  f.name = name;
  f.layoutMode = o.dir === 'row' ? 'HORIZONTAL' : 'VERTICAL';
  f.itemSpacing = o.gap === undefined ? 0 : o.gap;
  var p = o.pad === undefined ? 0 : o.pad;
  var py = o.padY === undefined ? p : o.padY;
  var px = o.padX === undefined ? p : o.padX;
  f.paddingTop = py;
  f.paddingBottom = py;
  f.paddingLeft = px;
  f.paddingRight = px;
  f.fills = o.fill ? [solid(o.fill)] : [];
  if (o.stroke) {
    f.strokes = [solid(o.stroke)];
    f.strokeWeight = 1;
  }
  if (o.radius) f.cornerRadius = o.radius;
  f.primaryAxisSizingMode = 'AUTO';
  f.counterAxisSizingMode = 'AUTO';
  if (o.align === 'center') {
    f.counterAxisAlignItems = 'CENTER';
  }
  if (o.justify === 'center') f.primaryAxisAlignItems = 'CENTER';
  if (o.justify === 'between') f.primaryAxisAlignItems = 'SPACE_BETWEEN';
  if (o.w) {
    f.resize(o.w, o.h || 10);
    if (f.layoutMode === 'HORIZONTAL') f.primaryAxisSizingMode = 'FIXED';
    else f.counterAxisSizingMode = 'FIXED';
  }
  if (o.h) {
    f.resize(o.w || f.width, o.h);
    if (f.layoutMode === 'VERTICAL') f.primaryAxisSizingMode = 'FIXED';
    else f.counterAxisSizingMode = 'FIXED';
  }
  if (o.clip !== undefined) f.clipsContent = o.clip;
  else f.clipsContent = false;
  return f;
}

/** Appends child; `fill` stretches it across the parent's width. */
function add(parent, child, o) {
  parent.appendChild(child);
  o = o || {};
  if (o.fill) child.layoutSizingHorizontal = 'FILL';
  if (o.grow) child.layoutGrow = 1;
  return child;
}

var WEIGHTS = { regular: 'Regular', medium: 'Medium', semibold: 'Semi Bold', bold: 'Bold' };

function text(str, o) {
  o = o || {};
  var t = figma.createText();
  t.fontName = { family: 'Inter', style: WEIGHTS[o.weight || 'regular'] };
  t.characters = str;
  t.fontSize = o.size || 15;
  t.fills = [solid(o.color || 'text')];
  if (o.name) t.name = o.name;
  if (o.center) t.textAlignHorizontal = 'CENTER';
  return t;
}

function rect(name, w, h, fill, radius) {
  var r = figma.createRectangle();
  r.name = name;
  r.resize(w, h);
  r.fills = fill ? [solid(fill)] : [];
  if (radius) r.cornerRadius = radius;
  return r;
}

function circle(name, size, fill) {
  var e = figma.createEllipse();
  e.name = name;
  e.resize(size, size);
  e.fills = [solid(fill)];
  return e;
}

/** Sets a named text layer's characters inside an instance or frame. */
function setText(node, layerName, value) {
  var t = node.findOne(function (n) { return n.type === 'TEXT' && n.name === layerName; });
  if (t) t.characters = value;
}

function shadow(node) {
  node.effects = [
    {
      type: 'DROP_SHADOW',
      color: { r: 0, g: 0, b: 0, a: 0.08 },
      offset: { x: 0, y: 2 },
      radius: 8,
      spread: 0,
      visible: true,
      blendMode: 'NORMAL',
    },
  ];
}

// Shapes for patterns and effects, drawn in a 16x16 box.
var SHAPES = {
  snowflake: { path: 'M 8 1 L 8 15 M 2 4.5 L 14 11.5 M 2 11.5 L 14 4.5', stroke: true },
  heart: {
    path: 'M 8 14 C 1 9 1 3 4.5 2.5 C 6.5 2.2 8 4 8 5 C 8 4 9.5 2.2 11.5 2.5 C 15 3 15 9 8 14 Z',
    stroke: false,
  },
  leaf: { path: 'M 2 14 C 2 6 6 2 14 2 C 14 10 10 14 2 14 Z M 2 14 L 9 7', stroke: false },
  dot: { path: 'M 8 5 C 9.7 5 11 6.3 11 8 C 11 9.7 9.7 11 8 11 C 6.3 11 5 9.7 5 8 C 5 6.3 6.3 5 8 5 Z', stroke: false },
};

function shape(kind, colorVar, size) {
  var s = SHAPES[kind];
  var vec = figma.createVector();
  vec.name = kind;
  vec.vectorPaths = [{ windingRule: 'NONZERO', data: s.path }];
  if (s.stroke) {
    vec.fills = [];
    vec.strokes = [solid(colorVar)];
    vec.strokeWeight = 1.6;
    vec.strokeCap = 'ROUND';
  } else {
    vec.fills = [solid(colorVar)];
    vec.strokes = [];
  }
  var scale = (size || 16) / 16;
  vec.rescale(scale);
  return vec;
}

/** Deterministic pseudo-random numbers so rebuilds look the same. */
function seeded(seed) {
  var x = seed;
  return function () {
    x = (x * 16807) % 2147483647;
    return (x - 1) / 2147483646;
  };
}

// ---------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------

var C = {}; // components by name

function component(name, build) {
  var c = figma.createComponent();
  c.name = name;
  build(c);
  C[name] = c;
  return c;
}

/** Turns an auto-layout frame's settings into the component itself. */
function asStackComponent(name, o, fill) {
  var c = figma.createComponentFromNode(stack(name, o));
  if (fill) fill(c);
  C[name] = c;
  return c;
}

function buildComponents(page) {
  var made = [];

  // Buttons: one component set with four variants.
  var variants = [
    ['Primary', 'primary', 'onPrimary'],
    ['Secondary', 'border', 'text'],
    ['Danger', 'danger', 'onPrimary'],
    ['Disabled', 'disabled', 'onPrimary'],
  ].map(function (b) {
    return asStackComponent('Variant=' + b[0], { dir: 'row', padX: 20, padY: 14, radius: 10, fill: b[1], align: 'center', justify: 'center' }, function (c) {
      add(c, text('Button', { name: 'Label', weight: 'semibold', size: 16, color: b[2] }));
    });
  });
  variants.forEach(function (c) { page.appendChild(c); });
  var buttons = figma.combineAsVariants(variants, page);
  buttons.name = 'Button';
  buttons.layoutMode = 'HORIZONTAL';
  buttons.itemSpacing = 16;
  buttons.paddingLeft = buttons.paddingRight = buttons.paddingTop = buttons.paddingBottom = 16;
  C.Button = buttons;
  made.push(buttons);

  made.push(asStackComponent('Input', { dir: 'row', padX: 14, h: 48, w: 358, radius: 10, fill: 'card', stroke: 'border', align: 'center' }, function (c) {
    add(c, text('Placeholder', { name: 'Placeholder', color: 'placeholder', size: 16 }));
  }));

  made.push(asStackComponent('Field', { gap: 6, w: 358 }, function (c) {
    add(c, text('Label', { name: 'Label', weight: 'semibold', size: 14 }));
    add(c, C.Input.createInstance(), { fill: true });
  }));

  ['On', 'Off'].forEach(function (state) {
    made.push(asStackComponent('Switch/' + state, { dir: 'row', padX: 2, padY: 2, w: 51, h: 31, radius: 16, fill: state === 'On' ? 'primary' : 'border', align: 'center', justify: state === 'On' ? 'between' : 'between' }, function (c) {
      if (state === 'On') {
        add(c, rect('spacer', 20, 27, null));
        add(c, circle('Thumb', 27, 'switchThumb'));
      } else {
        add(c, circle('Thumb', 27, 'switchThumb'));
        add(c, rect('spacer', 20, 27, null));
      }
    }));
  });

  made.push(asStackComponent('Switch row', { dir: 'row', padX: 16, padY: 12, w: 358, fill: 'card', radius: 12, align: 'center', justify: 'between' }, function (c) {
    add(c, text('Setting', { name: 'Label', size: 16 }));
    add(c, C['Switch/On'].createInstance());
  }));

  made.push(asStackComponent('Avatar', { dir: 'row', w: 44, h: 44, radius: 22, fill: 'primary', align: 'center', justify: 'center' }, function (c) {
    add(c, text('AB', { name: 'Initials', weight: 'bold', size: 16, color: 'onPrimary' }));
  }));

  made.push(asStackComponent('Badge', { dir: 'row', padX: 8, padY: 4, radius: 12, fill: 'successBg', align: 'center', gap: 4 }, function (c) {
    add(c, text('Substitutions OK', { name: 'Label', weight: 'semibold', size: 11, color: 'successText' }));
  }));

  made.push(asStackComponent('Section header', { dir: 'row', padX: 4, padY: 6, w: 358 }, function (c) {
    add(c, text('Section', { name: 'Label', weight: 'bold', size: 13, color: 'textDim' }));
  }));

  made.push(asStackComponent('List row', { dir: 'row', pad: 16, gap: 12, w: 358, fill: 'card', radius: 12, align: 'center' }, function (c) {
    var icon = stack('Icon', { dir: 'row', w: 44, h: 44, radius: 10, fill: 'surfaceMuted', align: 'center', justify: 'center' });
    add(icon, text('🎁', { size: 20 }));
    add(c, icon);
    var col = stack('Text', { gap: 2 });
    add(col, text('List name', { name: 'Title', weight: 'semibold', size: 16 }));
    add(col, text('12 items • Dec 25', { name: 'Subtitle', size: 13, color: 'textDim' }));
    add(c, col, { grow: true });
    add(c, text('›', { size: 22, color: 'textDim' }));
  }));

  ['Available', 'Claimed'].forEach(function (state) {
    made.push(asStackComponent('Gift row/' + state, { dir: 'row', pad: 12, gap: 12, w: 358, fill: 'card', radius: 12 }, function (c) {
      add(c, rect('Image', 70, 70, 'surfaceMuted', 8));
      var col = stack('Content', { gap: 6 });
      var top = stack('Top', { dir: 'row', gap: 8, justify: 'between' });
      add(top, text('Item name', { name: 'Name', weight: 'bold', size: 16 }), { grow: true });
      add(top, text('$49.99', { name: 'Price', weight: 'semibold', size: 16, color: 'success' }));
      add(col, top, { fill: true });
      add(col, text('Size, color, or details', { name: 'Description', size: 13, color: 'textDim' }));
      var bottom = stack('Bottom', { dir: 'row', gap: 8, align: 'center', justify: 'between' });
      add(bottom, C.Badge.createInstance());
      var claim = stack('Claim', { dir: 'row', padX: 12, padY: 8, radius: 6, fill: state === 'Claimed' ? 'border' : 'primary' });
      add(claim, text(state === 'Claimed' ? 'Taken' : 'Claim', { name: 'Claim label', weight: 'bold', size: 12, color: state === 'Claimed' ? 'placeholder' : 'onPrimary' }));
      add(bottom, claim);
      add(col, bottom, { fill: true });
      add(c, col, { grow: true });
    }));
  });

  ['Mine', 'Theirs'].forEach(function (who) {
    made.push(asStackComponent('Chat bubble/' + who, { dir: 'row', padX: 14, padY: 10, radius: 18, fill: who === 'Mine' ? 'primary' : 'card' }, function (c) {
      add(c, text('Message', { name: 'Message', size: 15, color: who === 'Mine' ? 'onPrimary' : 'text' }));
    }));
  });

  // Header: solid bar, gradient layer shown when the theme has one, title in
  // decor/gradient/text (white on gradients, normal text color otherwise).
  made.push(component('Header', function (c) {
    c.resize(W, STATUS_H + HEADER_H);
    c.fills = [solid('card')];
    var g = rect('Gradient', W, STATUS_H + HEADER_H, null);
    g.fills = [gradientPaint(135)];
    bindVisible(g, 'decor/gradient/on');
    c.appendChild(g);
    var line = rect('Divider', W, 1, 'border');
    line.y = STATUS_H + HEADER_H - 1;
    c.appendChild(line);
    var t = text('Title', { name: 'Title', weight: 'semibold', size: 17, color: 'decor/gradient/text', center: true });
    t.textAutoResize = 'WIDTH_AND_HEIGHT';
    c.appendChild(t);
    t.x = (W - t.width) / 2;
    t.y = STATUS_H + (HEADER_H - t.height) / 2;
    t.constraints = { horizontal: 'CENTER', vertical: 'MAX' };
    var back = text('‹', { name: 'Back', size: 30, color: 'decor/gradient/text' });
    c.appendChild(back);
    back.x = 12;
    back.y = STATUS_H + (HEADER_H - back.height) / 2;
    var time = text('9:41', { name: 'Time', weight: 'semibold', size: 15, color: 'decor/gradient/text' });
    c.appendChild(time);
    time.x = 32;
    time.y = 16;
  }));

  made.push(component('Tab bar', function (c) {
    c.resize(W, TAB_H);
    c.fills = [solid('card')];
    var line = rect('Divider', W, 1, 'border');
    c.appendChild(line);
    ['Lists', 'Friends', 'Messages', 'Profile'].forEach(function (label, i) {
      var tab = stack('Tab ' + label, { gap: 4, align: 'center', w: W / 4 });
      tab.counterAxisAlignItems = 'CENTER';
      var color = i === 0 ? 'primary' : 'textDim';
      add(tab, rect('Icon', 22, 22, color, 6));
      add(tab, text(label, { name: label, size: 10, weight: 'medium', color: color }));
      c.appendChild(tab);
      tab.x = (W / 4) * i;
      tab.y = 8;
    });
  }));

  // Pattern: one tile component per kind, tiled across the screen. The whole
  // layer's opacity follows decor/pattern/opacity; each kind's grid shows
  // only when that pattern is on.
  var tiles = {};
  [['snowflakes', 'snowflake'], ['hearts', 'heart'], ['dots', 'dot']].forEach(function (k) {
    // Same density as the app (two shapes per 56 px), in 112 px tiles to
    // keep the layer count down.
    tiles[k[0]] = component('Pattern tile/' + k[0], function (c) {
      c.resize(112, 112);
      c.fills = [];
      [[0, 0], [56, 0], [0, 56], [56, 56]].forEach(function (o) {
        var a = shape(k[1], 'decor/pattern/color', 14);
        c.appendChild(a);
        a.x = o[0] + 7;
        a.y = o[1] + 7;
        var b = shape(k[1], 'decor/pattern/color', 10);
        c.appendChild(b);
        b.x = o[0] + 37;
        b.y = o[1] + 37;
      });
    });
    made.push(tiles[k[0]]);
  });
  made.push(component('Pattern', function (c) {
    c.resize(W, H);
    c.fills = [];
    c.clipsContent = true;
    PATTERN_KINDS.forEach(function (kind) {
      var grid = figma.createFrame();
      grid.name = kind;
      grid.fills = [];
      grid.resize(W, H);
      for (var y = 0; y < H; y += 112) {
        for (var x = 0; x < W; x += 112) {
          var inst = tiles[kind].createInstance();
          grid.appendChild(inst);
          inst.x = x;
          inst.y = y;
        }
      }
      bindVisible(grid, 'decor/pattern/' + kind);
      c.appendChild(grid);
    });
  }));

  // Falling effect preview: a still frame of the shapes. The motion itself
  // (count, speed) is in the app; count/speed variables only feed export.
  made.push(component('Effect', function (c) {
    c.resize(W, H);
    c.fills = [];
    c.clipsContent = true;
    [['snow', 'snowflake'], ['hearts', 'heart'], ['leaves', 'leaf']].forEach(function (k, idx) {
      var layer = figma.createFrame();
      layer.name = k[0];
      layer.fills = [];
      layer.resize(W, H);
      var rnd = seeded(7 + idx * 101);
      for (var i = 0; i < 18; i++) {
        var depth = rnd();
        var s = shape(k[1], 'decor/effect/color', 8 + depth * 10);
        layer.appendChild(s);
        s.x = rnd() * (W - 20);
        s.y = rnd() * (H - 20);
        s.opacity = 0.45 + depth * 0.45;
        if (k[0] === 'leaves') s.rotation = rnd() * 360;
      }
      bindVisible(layer, 'decor/effect/' + k[0]);
      c.appendChild(layer);
    });
  }));

  made.push(component('Modal', function (c) {
    c.resize(W, H);
    c.fills = [solid('overlay')];
    var card = stack('Card', { gap: 12, pad: 24, w: 320, fill: 'card', radius: 16, align: 'center' });
    add(card, text('Delete Item', { name: 'Title', weight: 'bold', size: 20 }));
    add(card, text('Are you sure? This can’t be undone.', { name: 'Body', size: 15, color: 'textDim', center: true }));
    var row = stack('Buttons', { dir: 'row', gap: 12 });
    var cancel = add(row, C.Button.defaultVariant.createInstance(), { grow: true });
    cancel.setProperties({ Variant: 'Secondary' });
    setText(cancel, 'Label', 'Cancel');
    var del = add(row, C.Button.defaultVariant.createInstance(), { grow: true });
    del.setProperties({ Variant: 'Danger' });
    setText(del, 'Label', 'Delete');
    add(card, row, { fill: true });
    shadow(card);
    c.appendChild(card);
    card.x = (W - card.width) / 2;
    card.y = (H - card.height) / 2;
  }));

  // Lay the components out in a grid on the page.
  var x = 0;
  var y = buttons.y + buttons.height + 60;
  made.forEach(function (n) {
    if (n === buttons) return;
    if (n.parent !== page) page.appendChild(n);
    if (x + n.width > 2400) {
      x = 0;
      y += 900;
    }
    n.x = x;
    n.y = y;
    x += n.width + 60;
  });
}

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------

function button(label, variant) {
  var b = C.Button.defaultVariant.createInstance();
  if (variant) b.setProperties({ Variant: variant });
  setText(b, 'Label', label);
  return b;
}

function field(label, placeholder) {
  var f = C.Field.createInstance();
  setText(f, 'Label', label);
  setText(f, 'Placeholder', placeholder);
  return f;
}

function listRow(title, subtitle) {
  var r = C['List row'].createInstance();
  setText(r, 'Title', title);
  setText(r, 'Subtitle', subtitle);
  return r;
}

function giftRow(state, name, price, desc) {
  var r = C['Gift row/' + state].createInstance();
  setText(r, 'Name', name);
  setText(r, 'Price', price);
  setText(r, 'Description', desc);
  return r;
}

function section(label) {
  var s = C['Section header'].createInstance();
  setText(s, 'Label', label);
  return s;
}

function switchRow(label, on) {
  var r = C['Switch row'].createInstance();
  setText(r, 'Label', label);
  if (!on) {
    var sw = r.findOne(function (n) { return n.type === 'INSTANCE' && n.name === 'Switch/On'; });
    if (sw) sw.swapComponent(C['Switch/Off']);
  }
  return r;
}

/**
 * A 390x844 screen: background, optional pattern, header, scrolling body
 * (auto layout), optional tab bar, then the falling-effect preview on top.
 */
function screen(page, name, o, fillBody) {
  var f = figma.createFrame();
  f.name = name;
  f.resize(W, H);
  f.fills = [solid(o.bodyFill || 'background')];
  f.clipsContent = true;
  page.appendChild(f);

  if (o.pattern) f.appendChild(C.Pattern.createInstance());

  var top = o.header === false ? STATUS_H : STATUS_H + HEADER_H;
  var bottom = o.tabs === false ? 0 : TAB_H;
  var body = stack('Body', { gap: o.gap === undefined ? 12 : o.gap, pad: 16, w: W, h: H - top - bottom, clip: true });
  f.appendChild(body);
  body.x = 0;
  body.y = top;
  fillBody(body);

  if (o.header !== false) {
    var hdr = C.Header.createInstance();
    f.appendChild(hdr);
    setText(hdr, 'Title', o.title || name);
    var back = hdr.findOne(function (n) { return n.name === 'Back'; });
    if (back) back.visible = !!o.back;
  }
  if (o.tabs !== false) {
    var tabs = C['Tab bar'].createInstance();
    f.appendChild(tabs);
    tabs.y = H - TAB_H;
  }
  if (o.fab) {
    var fab = stack('Add button', { dir: 'row', w: 56, h: 56, radius: 28, fill: 'primary', align: 'center', justify: 'center' });
    add(fab, text('+', { size: 28, color: 'onPrimary', weight: 'semibold' }));
    shadow(fab);
    f.appendChild(fab);
    fab.x = W - 56 - 20;
    fab.y = H - TAB_H - 56 - 20;
  }
  var fx = C.Effect.createInstance();
  f.appendChild(fx);
  return f;
}

function buildScreens(page) {
  var screens = [];
  function addScreen(s) { screens.push(s); }

  addScreen(screen(page, 'Login', { header: false, tabs: false, pattern: true, gap: 16 }, function (b) {
    b.paddingTop = 80;
    b.counterAxisAlignItems = 'CENTER';
    var logo = stack('Logo', { dir: 'row', w: 88, h: 88, radius: 24, fill: 'primary', align: 'center', justify: 'center' });
    add(logo, text('🎁', { size: 40 }));
    add(b, logo);
    add(b, text('Welcome Back', { weight: 'bold', size: 28 }));
    add(b, text('Sign in to view your lists.', { size: 16, color: 'textDim' }));
    add(b, rect('gap', 10, 12, null));
    add(b, C.Input.createInstance(), { fill: true });
    setText(b.children[b.children.length - 1], 'Placeholder', 'Email Address');
    add(b, C.Input.createInstance(), { fill: true });
    setText(b.children[b.children.length - 1], 'Placeholder', 'Password');
    add(b, text('Forgot password?', { size: 14, color: 'primary', weight: 'medium' }));
    add(b, button('Login'), { fill: true });
    add(b, text("Don't have an account? Sign Up", { size: 14, color: 'primary', weight: 'medium' }));
  }));

  addScreen(screen(page, 'Dashboard', { title: 'My Lists', pattern: true, fab: true }, function (b) {
    add(b, section('MY LISTS'), { fill: true });
    add(b, listRow('Christmas 2026', '14 items • Dec 25'), { fill: true });
    add(b, listRow('Birthday', '8 items • Mar 3'), { fill: true });
    add(b, listRow('Housewarming', '5 items'), { fill: true });
    add(b, section('SHARED WITH ME'), { fill: true });
    add(b, listRow("Sam's Wishlist", 'From Sam • 9 items'), { fill: true });
    add(b, listRow('Family Secret Santa', 'From Alex • 21 items'), { fill: true });
  }));

  addScreen(screen(page, 'List Detail', { title: 'List Details', back: true, pattern: true }, function (b) {
    var head = stack('List info', { gap: 4, pad: 16, fill: 'card', radius: 12 });
    add(head, text('Christmas 2026', { weight: 'bold', size: 22 }));
    add(head, text('Dec 25 • Shared with 6 people', { size: 14, color: 'textDim' }));
    add(b, head, { fill: true });
    add(b, giftRow('Available', 'Lego Star Wars Set', '$79.99', 'The big one with the Falcon'), { fill: true });
    add(b, giftRow('Claimed', 'Wool Scarf', '$35.00', 'Green or red, any brand'), { fill: true });
    add(b, giftRow('Available', 'Coffee Grinder', '$49.99', 'Burr grinder, not blade'), { fill: true });
    add(b, button('Add Item'), { fill: true });
  }));

  addScreen(screen(page, 'Add Item', { title: 'Add Item', back: true, tabs: false }, function (b) {
    var photo = stack('Add Photo', { dir: 'row', h: 120, w: 358, radius: 12, fill: 'surfaceMuted', align: 'center', justify: 'center' });
    add(photo, text('Add Photo', { color: 'textDim', weight: 'medium' }));
    add(b, photo, { fill: true });
    add(b, field('Item Name', 'e.g. Lego Star Wars Set'), { fill: true });
    add(b, field('Price (Optional)', '0.00'), { fill: true });
    add(b, field('Link (Optional)', 'https://...'), { fill: true });
    add(b, field('Description (Optional)', 'Size, color, or specific details'), { fill: true });
    add(b, switchRow('Allow Substitutions?', true), { fill: true });
    add(b, button('Save Item'), { fill: true });
  }));

  addScreen(screen(page, 'Edit List', { title: 'Edit List', back: true }, function (b) {
    add(b, field('List Title', 'Enter list title'), { fill: true });
    add(b, section('PRIVACY SETTINGS'), { fill: true });
    add(b, switchRow('Hide claimed items from me', true), { fill: true });
    add(b, switchRow('Friends can see this list', false), { fill: true });
    add(b, section('SHARE CODE'), { fill: true });
    var code = stack('Share code', { dir: 'row', pad: 16, w: 358, fill: 'card', radius: 12, align: 'center', justify: 'between' });
    add(code, text('XMAS-4821', { weight: 'bold', size: 20, color: 'primary' }));
    add(code, button('Copy'));
    add(b, code, { fill: true });
    add(b, button('Save Changes'), { fill: true });
    add(b, button('Delete List', 'Danger'), { fill: true });
  }));

  addScreen(screen(page, 'Friends', { title: 'Friends', pattern: true }, function (b) {
    add(b, C.Input.createInstance(), { fill: true });
    setText(b.children[0], 'Placeholder', 'Find by @username or email...');
    [['Sam Lee', '@samlee'], ['Alex Kim', '@alexk'], ['Jordan P', '@jordanp']].forEach(function (p, i) {
      var row = stack('Friend', { dir: 'row', pad: 12, gap: 12, w: 358, fill: 'card', radius: 12, align: 'center' });
      var av = C.Avatar.createInstance();
      setText(av, 'Initials', p[0].split(' ').map(function (s) { return s[0]; }).join(''));
      add(row, av);
      var col = stack('Name', { gap: 2 });
      add(col, text(p[0], { weight: 'semibold', size: 16 }));
      add(col, text(p[1], { size: 13, color: 'textDim' }));
      add(row, col, { grow: true });
      var msg = stack('Message', { dir: 'row', w: 36, h: 36, radius: 18, fill: 'primary', align: 'center', justify: 'center' });
      add(msg, text('✉', { size: 14, color: 'onPrimary' }));
      add(row, msg);
      if (i === 2) {
        var rm = stack('Remove', { dir: 'row', w: 36, h: 36, radius: 18, fill: 'danger', align: 'center', justify: 'center' });
        add(rm, text('×', { size: 18, color: 'onPrimary' }));
        add(row, rm);
      }
      add(b, row, { fill: true });
    });
  }));

  addScreen(screen(page, 'Messages', { title: 'Messages', pattern: true }, function (b) {
    [['Sam Lee', 'Did you see the scarf?'], ['Alex Kim', 'Secret Santa is set!'], ['Jordan P', 'Thanks for the gift 🎉']].forEach(function (p) {
      var row = stack('Conversation', { dir: 'row', pad: 12, gap: 12, w: 358, fill: 'card', radius: 12, align: 'center' });
      var av = C.Avatar.createInstance();
      setText(av, 'Initials', p[0].split(' ').map(function (s) { return s[0]; }).join(''));
      add(row, av);
      var col = stack('Text', { gap: 2 });
      add(col, text(p[0], { weight: 'semibold', size: 16 }));
      add(col, text(p[1], { size: 14, color: 'textDim' }));
      add(row, col, { grow: true });
      add(b, row, { fill: true });
    });
  }));

  addScreen(screen(page, 'Chat', { title: 'Chat', back: true, tabs: false, gap: 8 }, function (b) {
    [['Theirs', 'Hey! What do you want for Christmas?'], ['Mine', 'Check my list 😄'], ['Theirs', 'Is the scarf still free?'], ['Mine', 'Someone already claimed it']].forEach(function (m) {
      var line = stack(m[0], { dir: 'row' });
      if (m[0] === 'Mine') line.primaryAxisAlignItems = 'MAX';
      var bubble = C['Chat bubble/' + m[0]].createInstance();
      setText(bubble, 'Message', m[1]);
      add(line, bubble);
      add(b, line, { fill: true });
    });
    var spacer = add(b, rect('spacer', 10, 10, null), { grow: true });
    spacer.layoutGrow = 1;
    var bar = stack('Composer', { dir: 'row', gap: 8, align: 'center' });
    var input = C.Input.createInstance();
    add(bar, input, { grow: true });
    setText(input, 'Placeholder', 'Message...');
    var send = stack('Send', { dir: 'row', w: 44, h: 44, radius: 22, fill: 'primary', align: 'center', justify: 'center' });
    add(send, text('➤', { size: 16, color: 'onPrimary' }));
    add(bar, send);
    add(b, bar, { fill: true });
  }));

  addScreen(screen(page, 'Profile', { title: 'Profile' }, function (b) {
    var card = stack('Profile card', { gap: 8, pad: 20, w: 358, fill: 'card', radius: 16, align: 'center' });
    card.counterAxisAlignItems = 'CENTER';
    var av = C.Avatar.createInstance();
    av.rescale(1.8);
    setText(av, 'Initials', 'BP');
    add(card, av);
    add(card, text('Your Name', { weight: 'bold', size: 20 }));
    add(card, text('@username', { size: 14, color: 'textDim' }));
    shadow(card);
    add(b, card, { fill: true });
    add(b, section('PREFERENCES'), { fill: true });
    add(b, listRow('Store Preferences', 'Where to look for gifts'), { fill: true });
    add(b, listRow('Notification Preferences', 'Reminders and updates'), { fill: true });
    add(b, section('SUPPORT'), { fill: true });
    add(b, listRow('Send Feedback', "We'd love to hear from you!"), { fill: true });
    add(b, listRow("What's new", 'Up to date • Tap to check'), { fill: true });
    add(b, button('Logout', 'Secondary'), { fill: true });
  }));

  addScreen(screen(page, 'Store Preferences', { title: 'Store Preferences', back: true, tabs: false }, function (b) {
    add(b, section('RECOMMENDED'), { fill: true });
    ['Amazon', 'Target', 'Best Buy', 'Etsy'].forEach(function (s, i) { add(b, switchRow(s, i < 2), { fill: true }); });
    add(b, field('Add Custom Store', 'e.g. bhphotovideo.com'), { fill: true });
    add(b, button('Save'), { fill: true });
  }));

  addScreen(screen(page, 'Notification Preferences', { title: 'Notification Preferences', back: true, tabs: false }, function (b) {
    add(b, switchRow('Enable System Notifications', true), { fill: true });
    add(b, switchRow('Receive Event Notifications', true), { fill: true });
    add(b, switchRow('Someone claims from my list', false), { fill: true });
    add(b, button('Save'), { fill: true });
  }));

  addScreen(screen(page, 'Create Account', { title: 'Create Account', back: true, tabs: false }, function (b) {
    var track = stack('Progress', { dir: 'row', w: 358, h: 4, fill: 'border' });
    add(track, rect('Bar', 179, 4, 'primary'));
    add(b, track, { fill: true });
    add(b, text('Personal Information', { weight: 'bold', size: 20 }));
    add(b, field('First Name', 'First Name'), { fill: true });
    add(b, field('Last Name', 'Last Name'), { fill: true });
    add(b, field('Birthday', 'Select your birthday'), { fill: true });
    var warn = stack('Warning', { gap: 4, pad: 12, w: 358, fill: 'dangerBg', stroke: 'dangerBorder', radius: 10 });
    add(warn, text('⚠ Parent permission needed', { weight: 'bold', size: 14, color: 'dangerText' }));
    add(warn, text("Enter a parent's email address to continue.", { size: 13, color: 'dangerText' }));
    add(b, warn, { fill: true });
    var row = stack('Buttons', { dir: 'row', gap: 12 });
    add(row, button('Back', 'Secondary'), { grow: true });
    add(row, button('Continue'), { grow: true });
    add(b, row, { fill: true });
  }));

  // Popups over a screen.
  var detail = screen(page, 'Item Detail (popup)', { title: 'List Details', back: true, pattern: true }, function (b) {
    add(b, giftRow('Available', 'Lego Star Wars Set', '$79.99', 'The big one with the Falcon'), { fill: true });
  });
  var sheet = figma.createFrame();
  sheet.name = 'Overlay';
  sheet.resize(W, H);
  sheet.fills = [solid('overlay')];
  detail.insertChild(detail.children.length - 1, sheet);
  var card = stack('Item detail', { gap: 12, pad: 20, w: W - 32, fill: 'card', radius: 16 });
  add(card, rect('Photo', W - 72, 200, 'surfaceMuted', 12), { fill: true });
  add(card, text('Lego Star Wars Set', { weight: 'bold', size: 22 }));
  add(card, text('$79.99', { weight: 'semibold', size: 18, color: 'success' }));
  add(card, C.Badge.createInstance());
  add(card, text('The big one with the Falcon. Any store is fine.', { size: 15, color: 'textDim' }));
  add(card, button('Claim this gift'), { fill: true });
  sheet.appendChild(card);
  card.x = 16;
  card.y = 160;
  addScreen(detail);

  var confirm = screen(page, 'Confirm Delete (popup)', { title: 'List Details', back: true, pattern: true }, function (b) {
    add(b, giftRow('Available', 'Coffee Grinder', '$49.99', 'Burr grinder, not blade'), { fill: true });
  });
  confirm.insertChild(confirm.children.length - 1, C.Modal.createInstance());
  addScreen(confirm);

  var x = 0;
  screens.forEach(function (s) {
    s.x = x;
    s.y = 0;
    x += W + 80;
  });
  return screens;
}

// ---------------------------------------------------------------------------
// Theme board and previews
// ---------------------------------------------------------------------------

function setModes(node, ctx, seasonMode, appearance) {
  var sm = ctx.seasonModes[seasonMode];
  var tm = ctx.themeModes[THEME_MODE_NAMES[appearance]];
  if (sm) node.setExplicitVariableModeForCollection(ctx.season, sm);
  if (tm) node.setExplicitVariableModeForCollection(ctx.theme, tm);
}

function comboLabel(seasonMode, appearance) {
  return seasonMode + ' · ' + THEME_MODE_NAMES[appearance];
}

function buildThemeBoard(page, ctx) {
  var board = stack('Palette', { gap: 16, pad: 24, w: 760, fill: 'background', radius: 20 });
  add(board, text('Palette', { name: 'Heading', weight: 'bold', size: 24 }));
  var grid = stack('Colors', { dir: 'row', gap: 12, w: 712 });
  grid.layoutWrap = 'WRAP';
  grid.counterAxisSpacing = 12;
  ROLES.forEach(function (role) {
    var sw = stack(role, { gap: 6, w: 110 });
    var chip = rect('Swatch', 110, 56, role, 10);
    chip.strokes = [solid('border')];
    chip.strokeWeight = 1;
    add(sw, chip);
    add(sw, text(role, { size: 12, weight: 'medium' }));
    add(grid, sw);
  });
  add(board, grid, { fill: true });

  add(board, text('Decorations', { weight: 'bold', size: 18 }));
  var deco = stack('Decor', { dir: 'row', gap: 16 });
  var g = component('Swatch/Gradient', function (c) {
    c.resize(220, 120);
    c.cornerRadius = 12;
    c.fills = [solid('border')];
    var r = rect('Gradient', 220, 120, null, 12);
    r.fills = [gradientPaint(135)];
    bindVisible(r, 'decor/gradient/on');
    c.appendChild(r);
    var t = text('Header title', { size: 15, weight: 'semibold', color: 'decor/gradient/text' });
    c.appendChild(t);
    t.x = 16;
    t.y = 16;
  });
  page.appendChild(g);
  g.x = -400;
  add(deco, g.createInstance());
  var p = stack('Pattern', { w: 220, h: 120, radius: 12, fill: 'card', clip: true });
  var pi = C.Pattern.createInstance();
  p.appendChild(pi);
  pi.layoutPositioning = 'ABSOLUTE';
  add(deco, p);
  var e = stack('Effect', { w: 220, h: 120, radius: 12, fill: 'background', clip: true });
  var ei = C.Effect.createInstance();
  e.appendChild(ei);
  ei.layoutPositioning = 'ABSOLUTE';
  add(deco, e);
  add(board, deco);
  add(board, text('Pattern opacity is the alpha of decor/pattern/color. Count and speed of the falling effect are variables too (decor/effect/count, speed); they only show in the app.', { size: 12, color: 'textDim' }));

  page.appendChild(board);
  var x = 0;
  var y = 0;
  SEASON_MODES.forEach(function (sm, si) {
    APPEARANCES.forEach(function (a, ai) {
      var b = si === 0 && ai === 0 ? board : board.clone();
      if (b !== board) page.appendChild(b);
      setModes(b, ctx, sm, a);
      setText(b, 'Heading', comboLabel(sm, a));
      b.x = x + ai * 820;
      b.y = y;
    });
    y += board.height + 80;
  });
}

function buildPreviews(page, ctx, screens) {
  var pick = ['Login', 'Dashboard', 'List Detail', 'Chat', 'Item Detail (popup)'];
  var chosen = screens.filter(function (s) { return pick.indexOf(s.name) >= 0; });
  var y = 0;
  SEASON_MODES.forEach(function (sm) {
    APPEARANCES.forEach(function (a) {
      var label = text(comboLabel(sm, a), { weight: 'bold', size: 32 });
      label.fills = [{ type: 'SOLID', color: { r: 0.1, g: 0.1, b: 0.1 } }];
      page.appendChild(label);
      label.x = 0;
      label.y = y;
      var row = figma.createFrame();
      row.name = comboLabel(sm, a);
      row.fills = [];
      row.resize(chosen.length * (W + 60), H);
      page.appendChild(row);
      row.x = 0;
      row.y = y + 60;
      chosen.forEach(function (s, i) {
        var c = s.clone();
        row.appendChild(c);
        c.x = i * (W + 60);
        c.y = 0;
        // The originals carry explicit regular/Light modes; override them.
        setModes(c, ctx, sm, a);
      });
      y += H + 160;
    });
  });
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

function uniquePageName(base) {
  var names = figma.root.children.map(function (p) { return p.name; });
  if (names.indexOf(base) < 0) return base;
  var i = 2;
  while (names.indexOf(base + ' (' + i + ')') >= 0) i++;
  return base + ' (' + i + ')';
}

function newPage(name) {
  var p = figma.createPage();
  p.name = uniquePageName(name);
  return p;
}

async function loadFonts() {
  await Promise.all(
    ['Regular', 'Medium', 'Semi Bold', 'Bold'].map(function (style) {
      return figma.loadFontAsync({ family: 'Inter', style: style });
    })
  );
}

async function build() {
  figma.notify('Building GiftList theme… this takes a little while.', { timeout: 4000 });
  await loadFonts();
  var ctx = await syncVariables();
  V = ctx.vars;

  var themePage = newPage('Theme');
  var compPage = newPage('Components');
  var screensPage = newPage('Screens');
  var previewPage = newPage('Theme previews');

  // New layers land on the current page, so switch pages as we go to keep
  // everything off the page the plugin was started from.
  await figma.setCurrentPageAsync(compPage);
  buildComponents(compPage);

  await figma.setCurrentPageAsync(screensPage);
  var screens = buildScreens(screensPage);
  screens.forEach(function (s) { setModes(s, ctx, 'regular', 'light'); });

  await figma.setCurrentPageAsync(themePage);
  buildThemeBoard(themePage, ctx);

  await figma.setCurrentPageAsync(previewPage);
  buildPreviews(previewPage, ctx, screens);

  await figma.setCurrentPageAsync(previewPage);
  figma.viewport.scrollAndZoomIntoView(previewPage.children.slice(0, 12));

  var msg = 'Done: variables, components, ' + screens.length + ' screens and theme previews.';
  if (ctx.skipped.length) {
    msg += ' Your plan limited modes, so these were skipped: ' + ctx.skipped.join(', ') + '.';
  }
  figma.closePlugin(msg);
}

async function sync() {
  var ctx = await syncVariables();
  var msg = 'Variables updated from the app’s tokens.json.';
  if (ctx.skipped.length) msg += ' Skipped (plan limit): ' + ctx.skipped.join(', ') + '.';
  figma.closePlugin(msg);
}

async function exportCommand() {
  var data = await exportTokens();
  figma.showUI(__html__, { width: 520, height: 600, title: 'Export theme for the app' });
  figma.ui.postMessage({ type: 'tokens', json: JSON.stringify(data, null, 2) + '\n' });
  figma.ui.onmessage = function (msg) {
    if (msg && msg.type === 'close') figma.closePlugin();
  };
}

function run(fn) {
  fn().catch(function (err) {
    console.error(err);
    figma.closePlugin('GiftList Theme failed: ' + (err && err.message ? err.message : String(err)));
  });
}

if (figma.command === 'sync') run(sync);
else if (figma.command === 'export') run(exportCommand);
else run(build);
