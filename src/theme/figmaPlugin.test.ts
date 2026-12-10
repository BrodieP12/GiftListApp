/**
 * Runs the Figma plugin (figma/theme-plugin/code.js) against a small fake of
 * the Figma API. It can't prove the layers look right in Figma, but it
 * catches script errors, checks every command finishes, and checks that
 * "Export" gives back exactly the tokens.json the plugin was built from.
 */
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import tokens from './tokens.json';

const ROOT = path.resolve(__dirname, '../..');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { build, OUT } = require(path.join(ROOT, 'figma/theme-plugin/build.js'));

type AnyNode = Record<string, any>;

/** Generic layer: stores whatever the plugin sets, supports tree methods. */
const makeNode = (type: string): AnyNode => {
  const node: AnyNode = {
    type,
    name: type,
    width: 100,
    height: 100,
    x: 0,
    y: 0,
    children: [] as AnyNode[],
    parent: null,
    bound: {} as Record<string, unknown>,
    explicitModes: {} as Record<string, string>,
    appendChild(child: AnyNode) {
      if (child.parent) child.parent.children.splice(child.parent.children.indexOf(child), 1);
      child.parent = node;
      node.children.push(child);
    },
    insertChild(i: number, child: AnyNode) {
      if (child.parent) child.parent.children.splice(child.parent.children.indexOf(child), 1);
      child.parent = node;
      node.children.splice(i, 0, child);
    },
    remove() {
      if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1);
      node.parent = null;
    },
    resize(w: number, h: number) {
      if (!(w > 0 && h > 0)) throw new Error(`bad resize ${w}x${h} on ${node.name}`);
      node.width = w;
      node.height = h;
    },
    rescale(s: number) {
      node.width *= s;
      node.height *= s;
    },
    findOne(pred: (n: AnyNode) => boolean): AnyNode | null {
      for (const c of node.children) {
        if (pred(c)) return c;
        const deep = c.findOne(pred);
        if (deep) return deep;
      }
      return null;
    },
    clone() {
      const copy = makeNode(type);
      Object.keys(node).forEach(k => {
        if (typeof node[k] !== 'function' && k !== 'children' && k !== 'parent') copy[k] = node[k];
      });
      node.children.forEach((c: AnyNode) => copy.appendChild(c.clone()));
      return copy;
    },
    setBoundVariable(field: string, variable: AnyNode) {
      if (!variable || !variable.id) throw new Error(`binding ${field} to a missing variable`);
      if (field === 'visible' && variable.resolvedType !== 'BOOLEAN') throw new Error('visible needs a BOOLEAN');
      node.bound[field] = variable.id;
    },
    setExplicitVariableModeForCollection(collection: AnyNode, modeId: string) {
      if (!collection.modes.some((m: AnyNode) => m.modeId === modeId)) throw new Error('unknown mode');
      node.explicitModes[collection.id] = modeId;
    },
    createInstance() {
      if (node.type !== 'COMPONENT') throw new Error('createInstance on ' + node.type);
      const inst = node.clone();
      inst.type = 'INSTANCE';
      inst.mainComponent = node;
      return inst;
    },
    setProperties(props: Record<string, string>) {
      const set = node.mainComponent && node.mainComponent.parent;
      if (!set || set.type !== 'COMPONENT_SET') throw new Error('setProperties on a non-variant');
      const wanted = Object.entries(props).map(([k, val]) => `${k}=${val}`).join(', ');
      if (!set.children.some((c: AnyNode) => c.name === wanted)) throw new Error('no variant ' + wanted);
    },
    swapComponent(c: AnyNode) {
      node.mainComponent = c;
    },
  };
  return node;
};

const runPlugin = async (command: string, opts: { modeLimit?: number; state?: AnyNode } = {}) => {
  const state = opts.state ?? { collections: [] as AnyNode[], variables: [] as AnyNode[] };
  const limit = opts.modeLimit ?? 10;
  let id = state.nextId ?? 0;
  const next = (p: string) => `${p}${id++}`;
  const pages: AnyNode[] = [makeNode('PAGE')];
  let done!: (v: { closed?: string; posted?: AnyNode }) => void;
  const finished = new Promise<{ closed?: string; posted?: AnyNode }>(r => (done = r));

  const figma: AnyNode = {
    command,
    root: { children: pages },
    currentPage: pages[0],
    async setCurrentPageAsync(p: AnyNode) {
      figma.currentPage = p;
    },
    createPage() {
      const p = makeNode('PAGE');
      pages.push(p);
      return p;
    },
    async loadFontAsync() {},
    notify() {},
    viewport: { scrollAndZoomIntoView() {} },
    showUI() {},
    ui: {
      postMessage(m: AnyNode) {
        done({ posted: m });
      },
    },
    closePlugin(msg?: string) {
      done({ closed: msg });
    },
    variables: {
      async getLocalVariableCollectionsAsync() {
        return state.collections;
      },
      async getLocalVariablesAsync() {
        return state.variables;
      },
      createVariableCollection(name: string) {
        const c: AnyNode = {
          id: next('c'),
          name,
          modes: [{ modeId: next('m'), name: 'Mode 1' }],
          renameMode(modeId: string, n: string) {
            c.modes.find((m: AnyNode) => m.modeId === modeId).name = n;
          },
          addMode(n: string) {
            if (c.modes.length >= limit) throw new Error('Mode limit reached');
            const modeId = next('m');
            c.modes.push({ modeId, name: n });
            return modeId;
          },
        };
        state.collections.push(c);
        return c;
      },
      createVariable(name: string, collection: AnyNode, type: string) {
        const v: AnyNode = {
          id: next('v'),
          name,
          variableCollectionId: collection.id,
          resolvedType: type,
          valuesByMode: {},
          setValueForMode(modeId: string, value: unknown) {
            if (!collection.modes.some((m: AnyNode) => m.modeId === modeId)) throw new Error('bad mode');
            if (type === 'COLOR' && typeof value === 'object' && (value as AnyNode).type !== 'VARIABLE_ALIAS') {
              const c = value as AnyNode;
              if (![c.r, c.g, c.b].every(n => n >= 0 && n <= 1)) throw new Error('bad color ' + name);
            }
            if (type === 'BOOLEAN' && typeof value !== 'boolean' && (value as AnyNode).type !== 'VARIABLE_ALIAS') {
              throw new Error('bad boolean ' + name);
            }
            if (type === 'FLOAT' && typeof value !== 'number' && (value as AnyNode).type !== 'VARIABLE_ALIAS') {
              throw new Error('bad float ' + name);
            }
            v.valuesByMode[modeId] = value;
          },
        };
        state.variables.push(v);
        return v;
      },
      createVariableAlias(v: AnyNode) {
        if (!v) throw new Error('alias to missing variable');
        return { type: 'VARIABLE_ALIAS', id: v.id };
      },
      async getVariableByIdAsync(vid: string) {
        return state.variables.find((v: AnyNode) => v.id === vid) ?? null;
      },
      setBoundVariableForPaint(paint: AnyNode, field: string, variable: AnyNode) {
        if (!variable) throw new Error('paint bound to missing variable');
        return { ...paint, boundVariables: { [field]: { type: 'VARIABLE_ALIAS', id: variable.id } } };
      },
    },
    createFrame: () => makeNode('FRAME'),
    createText: () => makeNode('TEXT'),
    createRectangle: () => makeNode('RECTANGLE'),
    createEllipse: () => makeNode('ELLIPSE'),
    createVector: () => makeNode('VECTOR'),
    createComponent: () => {
      const n = makeNode('COMPONENT');
      figma.currentPage.appendChild(n);
      return n;
    },
    createComponentFromNode(n: AnyNode) {
      n.type = 'COMPONENT';
      return n;
    },
    combineAsVariants(components: AnyNode[], parent: AnyNode) {
      const set = makeNode('COMPONENT_SET');
      components.forEach(c => set.appendChild(c));
      set.defaultVariant = components[0];
      parent.appendChild(set);
      return set;
    },
  };

  const code = fs.readFileSync(OUT, 'utf8');
  vm.runInNewContext(code, { figma, __html__: '<html></html>', console });
  const result = await finished;
  state.nextId = id;
  return { ...result, state, pages };
};

describe('Figma plugin', () => {
  it('code.js is up to date with tokens.json and plugin.js', () => {
    expect(fs.readFileSync(OUT, 'utf8')).toBe(build());
  });

  it('builds the whole file without errors', async () => {
    const { closed, pages } = await runPlugin('build');
    expect(closed).toMatch(/^Done/);
    const names = pages.map(p => p.name);
    expect(names).toEqual(expect.arrayContaining(['Theme', 'Components', 'Screens', 'Theme previews']));
    const screens = pages.find(p => p.name === 'Screens')!.children;
    expect(screens.length).toBeGreaterThanOrEqual(12);
  });

  it('export returns exactly the tokens it was built from', async () => {
    const first = await runPlugin('sync');
    expect(first.closed).toMatch(/updated/);
    const { posted } = await runPlugin('export', { state: first.state });
    expect(JSON.parse(posted!.json)).toEqual(tokens);
  });

  it('reports modes the plan would not allow instead of failing', async () => {
    const { closed } = await runPlugin('sync', { modeLimit: 2 });
    expect(closed).toMatch(/Skipped \(plan limit\)/);
  });
});
