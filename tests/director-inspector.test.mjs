import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { Selection } from '../shared/editor-controls.mjs';

// Run the actual UI callbacks with a simulated scene; no browser or backend is contacted.
const source = await readFile(new URL('../src/director.ts', import.meta.url), 'utf8');
const compile = text => ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

test('additive and marquee selections expose the contextual object controls', () => {
  const selection = new Selection(), frames = [], pivots = [];
  let opened = 0, view = 'set';
  const start = source.indexOf('  onClickSelect(id, mode) {');
  const end = source.indexOf('  onContextMenu(', start);
  assert.ok(start > 0 && end > start);
  const entities = new Map(['car', 'tree', 'lamp'].map(id => [id, { id }]));
  const scene = { view: () => view, pivotOn: id => pivots.push(id), frame: ids => frames.push([...ids]), focusOn: e => frames.push([e.id]) };
  const context = { selection, entity: id => entities.get(id) || null, scene, openObject: () => opened++ };
  runInNewContext(compile(`globalThis.callbacks = {${source.slice(start, end)}};`), context);
  context.callbacks.onClickSelect('car', 'replace');
  context.callbacks.onClickSelect('tree', 'add');
  context.callbacks.onClickSelect('tree', 'toggle');
  context.callbacks.onMarquee(['tree', 'lamp']);
  assert.deepEqual(selection.ids, ['car', 'tree', 'lamp']);
  assert.equal(opened, 4, 'every non-empty selection opens the object controls');
  assert.deepEqual(pivots, ['car'], 'only a replacing click moves the orbit pivot');
  assert.deepEqual(frames, [], 'selection never reframes the camera');
  view = 'shot';
  context.callbacks.onClickSelect('lamp', 'replace');
  assert.deepEqual(selection.ids, ['lamp']);
  assert.deepEqual(pivots, ['car'], 'the shot camera view keeps its pivot');
  assert.deepEqual(frames, []);
  context.callbacks.onClickSelect(null, 'replace');
  assert.deepEqual(selection.ids, []);
  assert.equal(opened, 5, 'clearing the selection opens nothing');
});

test('object description editing records the original value for undo', async () => {
  const start = source.indexOf('  notes.onchange =', source.indexOf('function renderObjectPane()'));
  const end = source.indexOf('\n  const styleText', start);
  assert.ok(start > 0 && end > start);
  const original = 'Original appearance. '.repeat(24), notes = { value: 'New appearance' }, entries = [];
  let refreshed = 0;
  runInNewContext(compile(source.slice(start, end)), {
    notes, e: { id: 'car', notes: original },
    runEntry: async entry => { entries.push(JSON.parse(JSON.stringify(entry))); },
    rerender: () => refreshed++,
  });
  notes.onchange();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(entries.length, 1);
  assert.deepEqual(entries[0].redo, [{ op: 'update_entity', id: 'car', patch: { notes: 'New appearance' } }]);
  assert.deepEqual(entries[0].undo, [{ op: 'update_entity', id: 'car', patch: { notes: original } }]);
  assert.equal(refreshed, 1);
});

const storyCode = ts.transpileModule(await readFile(new URL('../src/director-story.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
function story(save = async () => true) {
  const document = { activeElement: null }, exports = {}, writes = [];
  function h(tag, attrs, ...children) {
    return { tag, ...attrs, children, replaceChildren(...nodes) { this.children = nodes; } };
  }
  runInNewContext(storyCode, { exports, document, Event, queueMicrotask, require: () => ({ h }) });
  const listeners = new Map();
  const fields = exports.storyEditor(async (...args) => { writes.push(args); return save(...args); }, {
    addEventListener: (name, cb) => listeners.set(name, cb),
    removeEventListener: (name, cb) => { if (listeners.get(name) === cb) listeners.delete(name); },
  });
  let prior;
  function field(text, key = 'description', id = 'shot') {
    if (prior) prior.isConnected = false;
    fields.rebuild();
    const input = prior = { dataset: {}, isConnected: true, value: text, dispatchEvent() { this.oninput(); },
      focus() { document.activeElement = input; }, blur() { document.activeElement = null; input.onblur(); } };
    const status = fields.bind({ id, [key]: text }, key, input);
    const click = label => status.children.at(-1).children.find(b => b.children[0] === label).onclick();
    return { input, status, click, type(text) { input.focus(); input.value = text; input.oninput(); } };
  }
  function warned() {
    const event = { preventDefault() { this.prevented = true; } };
    listeners.get('beforeunload')?.(event);
    return !!event.prevented && event.returnValue;
  }
  return { field, writes, warned, listeners };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('leaving warns only while Story has unsaved text, including inactive shots and pending saves', async () => {
  let release;
  const f = story(() => new Promise(resolve => { release = resolve; }));
  const first = f.field('Opening', 'title');
  assert.equal(f.listeners.size, 0);
  first.type('Different'); assert.equal(f.warned(), true);
  first.type('Opening'); assert.equal(f.listeners.size, 0);
  first.type('Different'); first.input.blur(); await flush();
  assert.equal(f.warned(), true);
  f.field('Other', 'title', 'two').type('Unsent');
  release(true); await flush();
  assert.equal(f.warned(), true, 'saving one shot should not clear another draft');
  const other = f.field('Revised', 'title', 'two');
  other.click('Use saved text');
  assert.equal(f.listeners.size, 0);
  other.type(''); other.input.blur(); await flush();
  assert.equal(f.warned(), true);
  other.click('Use saved text');
  assert.equal(f.listeners.size, 0);
});

test('resizing and rebuilding while typing keeps a draft and commits it once on a real blur', async () => {
  const f = story(), before = f.field('Night');
  before.type('Morning'); before.input.blur(); before.input.focus(); await flush();
  assert.equal(f.writes.length, 0, 'responsive reparent, focus restored');
  before.input.blur();
  const fresh = f.field('Night'); fresh.input.focus(); await flush();
  assert.equal(fresh.input.value, 'Morning'); assert.equal(f.writes.length, 0);
  fresh.input.blur(); await flush();
  assert.deepEqual(f.writes, [['shot', 'description', 'Morning', 'Night']]);
  const after = f.field('Morning'); after.input.focus(); after.input.blur(); await flush();
  assert.equal(f.writes.length, 1);
});

test('a competing description stays saved until the artist explicitly chooses a version', async () => {
  for (const keep of [true, false]) {
    const f = story();
    f.field('Before').type('Draft');
    const changed = f.field('External change');
    assert.equal(changed.input.value, 'Draft'); assert.equal(changed.status.hidden, false);
    changed.input.focus(); changed.input.blur(); await flush(); assert.equal(f.writes.length, 0);
    if (keep) {
      changed.click('Save my draft'); await flush();
      assert.deepEqual(f.writes, [['shot', 'description', 'Draft', 'External change']]);
    } else {
      changed.click('Use saved text'); await flush();
      assert.equal(changed.input.value, 'External change'); assert.equal(changed.status.hidden, true); assert.equal(f.writes.length, 0);
    }
  }
});

test('a failed save survives returning to the shot and needs an explicit retry', async () => {
  const f = story(async () => { throw Error('offline'); }), form = f.field('Intro', 'title');
  form.type('Door opens'); form.input.onkeydown({ key: 'Enter', isComposing: true }); await flush(); assert.equal(f.writes.length, 0);
  form.input.onkeydown({ key: 'Enter' }); await flush();
  assert.equal(form.status.hidden, false);
  assert.equal(f.field('Other', 'title', 'another').input.value, 'Other');
  const again = f.field('Intro', 'title'); assert.equal(again.input.value, 'Door opens');
  again.input.focus(); again.input.blur(); await flush();
  assert.equal(f.writes.length, 1);
  again.click('Retry save'); await flush();
  assert.equal(f.writes.length, 2);
});

test('typing again before the first save completes keeps and flushes the newer text', async () => {
  let release;
  const f = story(async () => f.writes.length === 1 ? new Promise(r => { release = r; }) : true);
  const first = f.field('A');
  first.type('B'); first.input.blur(); await flush();
  first.type('C'); first.input.blur(); await flush();
  assert.equal(f.writes.length, 1);
  const updated = f.field('B'); release(true); await flush();
  assert.equal(updated.input.value, 'C');
  assert.deepEqual(f.writes, [['shot', 'description', 'B', 'A'], ['shot', 'description', 'C', 'B']]);
});
