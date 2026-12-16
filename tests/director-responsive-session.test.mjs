import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const core = {};
runInNewContext(ts.transpileModule(readFileSync(new URL('../src/director-mobile-core.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, { exports: core });

function media(width, height = 800, touch = false) {
  let state = { width, height, touch };
  const queries = new Map();
  const match = q => q === core.QUERIES.touch ? state.touch
    : q === core.QUERIES.compact ? state.width <= core.COMPACT_MAX
    : q === core.QUERIES.medium ? state.width > core.COMPACT_MAX && state.width <= core.MEDIUM_MAX
    : q === core.QUERIES.short ? state.height <= core.SHORT_MAX
    : q === core.QUERIES.desk ? state.width >= core.DESK_MIN : false;
  return {
    mm(q) {
      if (!queries.has(q)) queries.set(q, { get matches() { return match(q); }, listeners: [], addEventListener(_, fn) { this.listeners.push(fn); } });
      return queries.get(q);
    },
    set(next) {
      state = { ...state, ...next };
      // Browsers may emit several media-query events for one resize. They all read the latest state.
      for (const query of queries.values()) for (const fn of query.listeners) fn();
    },
  };
}

test('tier changes across desktop/compact and back notify once per state, with no delayed transition', () => {
  const m = media(1280), seen = [];
  core.watchTier(q => m.mm(q), next => seen.push(next.tier));
  m.set({ width: 879 }); m.set({ width: 880 }); m.set({ width: 879 });
  assert.deepEqual(seen, ['medium', null, 'medium']);
  m.set({ width: 879 }); assert.equal(seen.length, 3, 'duplicate events do not remount the shell');
  m.set({ width: 390 }); m.set({ width: 844, height: 390, touch: true }); m.set({ width: 1280, height: 800 });
  assert.deepEqual(seen, ['medium', null, 'medium', 'compact', 'compact', null]);
});

test('touch tablet changes both sides of1024 without a page lifecycle', () => {
  const m = media(1023, 800, true), seen = [];
  core.watchTier(q => m.mm(q), next => seen.push(next.tier));
  m.set({ width: 1024 }); m.set({ width: 1023 });
  assert.deepEqual(seen, [null, 'medium']);
});

class Node {
  constructor(name, doc) { this.name = name; this.ownerDocument = doc; this.children = []; this.parentNode = null; }
  get nextSibling() { const i = this.parentNode?.children.indexOf(this); return this.parentNode?.children[i + 1] ?? null; }
  insertBefore(node, before) {
    if (node.parentNode) node.parentNode.children.splice(node.parentNode.children.indexOf(node), 1);
    const i = before ? this.children.indexOf(before) : this.children.length;
    assert.ok(i >= 0); this.children.splice(i, 0, node); node.parentNode = this;
  }
  append(...nodes) { for (const node of nodes) this.insertBefore(node, null); }
}
const names = node => node.children.filter(n => !n.comment).map(n => n.name);

test('responsive homes restore exact input/media nodes and ordering through repeated moves', () => {
  const doc = { createComment: () => Object.assign(new Node('slot', doc), { comment: true }) };
  const desktop = new Node('desktop', doc), compact = new Node('compact', doc);
  const title = new Node('title', doc), undo = new Node('undo', doc), player = new Node('player', doc);
  title.value = 'Unsaved title'; player.currentTime = 3.25; player.handler = () => 'same handler';
  desktop.append(title, undo, player);
  const homes = core.nodeHomes([title, undo, player, title]);
  for (let i = 0; i < 3; i++) {
    compact.append(player, title, undo); homes.restore();
    assert.deepEqual(names(desktop), ['title', 'undo', 'player']); assert.deepEqual(names(compact), []);
    assert.equal(desktop.children.filter(n => n.name === 'title')[0], title);
    assert.equal(title.value, 'Unsaved title'); assert.equal(player.currentTime, 3.25); assert.equal(player.handler(), 'same handler');
  }
});

test('mobile tab/radio navigation wraps and supports Home/End while unrelated keys remain untouched', () => {
  assert.equal(core.groupIndex('ArrowLeft', 0, 3), 2);
  assert.equal(core.groupIndex('ArrowDown', 2, 3), 0);
  assert.equal(core.groupIndex('Home', 2, 3), 0);
  assert.equal(core.groupIndex('End', 0, 3), 2);
  assert.equal(core.groupIndex('Tab', 1, 3), null);
});


test('desktop pointers bypass mobile gestures; leaving mobile cancels a pending gesture without committing', () => {
  const output = ts.transpileModule(readFileSync(new URL('../src/director-mobile-gestures.ts', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const api = {}, listeners = new Map(), pending = new Set();
  let enabled = false, picks = 0, commits = 0, timer = 0;
  const canvas = { addEventListener() {} };
  runInNewContext(output, {
    exports: api, require: name => name.includes('mobile-core') ? core : {},
    addEventListener: (name, fn) => listeners.set(name, fn),
    setTimeout: () => { pending.add(++timer); return timer; }, clearTimeout: id => pending.delete(id),
    window: { setTimeout: () => { pending.add(++timer); return timer; } }, performance: { now: () => 0 }, navigator: {},
  });
  const controls = api.installGestures({
    viewport: { querySelector: () => canvas }, step: () => 'build',
    scene: { view: () => 'set', pick: () => { picks++; return null; } }, entity: () => null,
    selection: { has: () => false }, runEntry: () => { commits++; },
  }, () => enabled);
  const down = listeners.get('pointerdown'), up = listeners.get('pointerup');
  const pointer = { pointerId: 1, pointerType: 'touch', target: canvas, clientX: 10, clientY: 10, stopImmediatePropagation() { assert.fail('unowned pointer swallowed'); }, preventDefault() { assert.fail('unowned pointer prevented'); } };
  down(pointer); assert.equal(picks, 0); assert.equal(pending.size, 0);
  enabled = true; down(pointer); assert.equal(picks, 1); assert.equal(pending.size, 1);
  enabled = false; controls.cancel(); up({ ...pointer, type: 'pointerup' });
  assert.equal(pending.size, 0); assert.equal(commits, 0);
});

test('segmented controls visit enabled buttons, focus before a redraw and consume only travel keys', () => {
  const actions = [];
  const buttons = [0, 1, 2].map(n => ({ focus: () => actions.push('focus ' + n), click: () => actions.push('click ' + n) }));
  const press = (key, target) => core.groupKey({ key, target, currentTarget: { querySelectorAll: selector => {
    assert.equal(selector, 'button:not(:disabled)'); return buttons;
  } }, preventDefault: () => actions.push('handled'), stopPropagation() {} });
  press('Enter', buttons[1]); press('ArrowRight', {}); assert.deepEqual(actions, []);
  press('ArrowRight', buttons[2]); press('End', buttons[0]);
  assert.deepEqual(actions, ['handled', 'focus 0', 'click 0', 'handled', 'focus 2', 'click 2']);
});

test('compact label priority keeps selection ahead of closer props and filters unselected scenery', () => {
  const items = ['prop', 'prop', 'character', 'environment', 'environment', 'vehicle'].map((kind, i) => ({
    kind, id: String(i), selected: i === 4, size: -i,
  }));
  assert.deepEqual(Array.from(core.pickLabels(items, 4)), ['4', '2', '5', '0']);
  assert.deepEqual(Array.from(core.pickLabels(items, 8)), ['4', '2', '5', '0', '1']);
});
