import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as takes from '../shared/takes.mjs';
import * as cameraSource from '../shared/camera-source.mjs';

// Execute the actual Cut controller with DOM/media/timers simulated in-process.
// No browser, renderer, provider, network, capture or encoding is started.
const compile = file => ts.transpileModule(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const sequenceCode = compile('director-sequence.ts');
const core = {}, preferenceApi = {};
runInNewContext(compile('director-design-core.ts'), { exports: core, structuredClone });
runInNewContext(compile('director-preferences.ts'), { exports: preferenceApi });
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const generation = id => ({ presets: [], definitions: [{ id, title: id }], jobs: [{ id: 'job', shotId: 'engine', status: 'running' }] });

function fixture({ generated = false, deniedStorage = false } = {}) {
  let project = {
    id: 'project', title: 'Synthetic', revision: 1, scene: { entities: [] },
    shots: [{ id: 'shot', title: 'One', duration: 4, references: [], render: null }],
    assets: [{ id: 'blockout', shotId: 'shot', kind: 'camera-render', mime: 'video/mp4', createdAt: '1', duration: 4, source: {} }],
  };
  if (generated) project.assets.push({ id: 'generated', shotId: 'shot', kind: 'workflow-result', mime: 'video/mp4', createdAt: '2', duration: 4, source: { sourceAssetId: 'blockout', workflow: 'Synthetic' } });
  const requests = [], writes = [], nodes = [], rafs = new Map(), intervals = new Map(), timeouts = new Map();
  let next = 0, thumbnails = 0, paints = 0;
  const document = { activeElement: null, querySelector: () => null };
  const walk = root => [root, ...root.children.filter(n => typeof n === 'object').flatMap(walk)];
  class Node {
    constructor(tag) {
      this.tag = tag; this.children = []; this.parentNode = null; this.hidden = false; this.attrs = {}; this.style = {};
      this.className = ''; this.value = ''; this.src = ''; this.currentTime = 0; this.playbackRate = 1; this.duration = 4; this.paused = true;
      this.listeners = new Map();
      this.classList = { add: name => { this.className += ` ${name}`; }, remove: name => { this.className = this.className.split(' ').filter(x => x !== name).join(' '); } };
      nodes.push(this);
    }
    get isConnected() { return this === document.body || !!this.parentNode?.isConnected; }
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'class') this.className = v; }
    removeAttribute(k) { delete this.attrs[k]; if (k === 'src') this.src = ''; }
    append(...children) {
      for (const child of children) {
        if (child == null || child === false) continue;
        if (typeof child === 'object') {
          if (child.parentNode) child.parentNode.children.splice(child.parentNode.children.indexOf(child), 1);
          child.parentNode = this;
        }
        this.children.push(child);
      }
    }
    replaceChildren(...children) { for (const child of this.children) if (typeof child === 'object') child.parentNode = null; this.children = []; this.append(...children); }
    querySelector(selector) { return walk(this).find(node => selector.startsWith('.') && selector.slice(1).split('.').every(c => node.className.split(' ').includes(c))) || null; }
    addEventListener(name, fn) { const list = this.listeners.get(name) || []; list.push(fn); this.listeners.set(name, list); }
    dispatch(name) { for (const fn of this.listeners.get(name) || []) fn(); }
    play() { this.paused = false; this.dispatch('play'); return Promise.resolve(); }
    pause() { if (!this.paused) { this.paused = true; this.dispatch('pause'); } }
    load() {}
    scrollIntoView() {}
    getBoundingClientRect() { return { top: 0 }; }
    getContext() { return { drawImage: () => { paints++; } }; }
  }
  class Canvas extends Node { constructor() { super('canvas'); } }
  class Image extends Node { constructor() { super('img'); } }
  const make = tag => tag === 'canvas' ? new Canvas() : tag === 'img' ? new Image() : new Node(tag);
  document.body = make('body'); document.createElement = make; document.createElementNS = (_, tag) => make(tag);
  const h = (tag, attrs = {}, ...children) => { const node = make(tag); for (const [key, value] of Object.entries(attrs)) key === 'class' ? node.className = value : node[key] = value; node.append(...children); return node; };
  const store = new Map();
  const preferences = preferenceApi.preferenceStore(() => {
    if (deniedStorage) throw Error('Storage denied');
    return { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
  });
  const exports = {};
  runInNewContext(sequenceCode, {
    exports, document, HTMLCanvasElement: Canvas, HTMLImageElement: Image, structuredClone, queueMicrotask,
    requestAnimationFrame: fn => { rafs.set(++next, fn); return next; }, cancelAnimationFrame: id => rafs.delete(id),
    clearInterval: id => intervals.delete(id), window: { setTimeout: (fn, delay) => { timeouts.set(++next, { fn, delay }); return next; }, clearTimeout: id => timeouts.delete(id), setInterval: fn => { intervals.set(++next, fn); return next; } },
    performance: { now: () => 0 }, matchMedia: () => ({ matches: false }),
    require: name => {
      if (name === './director-common') return { h, api: path => { assert.equal(path, 'generation', 'the fixture never submits paid work'); const req = deferred(); requests.push(req); return req.promise; }, toast() {}, announce() {}, refocus() {} };
      if (name === './director-preferences') return { preferences };
      if (name === './director-design-core') return core;
      if (name === '../shared/takes.mjs') return takes;
      if (name === '../shared/camera-source.mjs') return cameraSource;
      if (name === '../shared/director.mjs') return { shotCast: () => [], objectLooks: () => [], shotObjects: () => [], starterBlockout: () => null, clipCurrent: () => true, videoStale: () => false };
      if (name === '../shared/prompt.mjs') return { autoPromptSegments: () => [], KIND_COLORS: {} };
      if (name === './director-videogen') return { videoChoices: gen => gen.definitions, referenceCapacity: () => 0, modelLabel: d => d.title, plannedReferences: () => [] };
      return {};
    },
  });
  const sequence = exports.createSequence({
    project: () => project, apply: p => { project = p; }, assetUrl: a => `/${a.id}.mp4`,
    thumbnail: () => { thumbnails++; return make('canvas'); },
    runEntry: async entry => { writes.push(entry); for (const op of entry.redo) if (op.op === 'set_edit') project.edit = { clips: op.clips }; sequence.refresh(); },
  });
  document.body.append(sequence.el);
  return {
    sequence, requests, intervals, timeouts, rafs, nodes, writes, document, preferences,
    project: () => project, setProject: p => { project = p; },
    all: () => walk(document.body), model: () => walk(sequence.el).find(n => n.tag === 'select' && n['aria-label'] === 'Video model'),
    flushFrames() { const pending = [...rafs.values()]; rafs.clear(); for (const fn of pending) fn(100); },
    thumbnails: () => thumbnails, paints: () => paints,
  };
}

async function open(f, data = generation('current')) { const pending = f.sequence.show(true); f.requests.at(-1).resolve(data); await pending; }

test('a load finishing after close cannot mutate controls or install a polling interval', async () => {
  const f = fixture(), pending = f.sequence.show(true);
  await f.sequence.show(false);
  f.requests[0].resolve(generation('stale')); await pending;
  assert.equal(f.model().children.length, 0);
  assert.equal(f.intervals.size, 0);
  f.flushFrames(); assert.equal(f.thumbnails(), 0, 'hidden thumbnail callbacks do no scene work');
});

test('close/reopen keeps only the latest load and one interval, regardless of completion order', async () => {
  for (const oldFirst of [false, true]) {
    const f = fixture(), old = f.sequence.show(true);
    await f.sequence.show(false);
    const current = f.sequence.show(true);
    if (oldFirst) { f.requests[0].resolve(generation('old')); await old; assert.equal(f.intervals.size, 0); }
    f.requests[1].resolve(generation('current')); await current;
    if (!oldFirst) { f.requests[0].resolve(generation('old')); await old; }
    assert.deepEqual(f.model().children.map(n => n.value), ['current']);
    assert.equal(f.intervals.size, 1);
  }
});

test('slow polling coalesces requests and an old poll cannot redraw the next opening', async () => {
  const f = fixture(); await open(f);
  const poll = [...f.intervals.values()][0]; poll(); poll();
  assert.equal(f.requests.length, 2);
  await f.sequence.show(false); const next = f.sequence.show(true);
  f.requests[2].resolve(generation('next')); await next;
  const row = f.sequence.parts.board.children[0];
  f.requests[1].resolve(generation('old poll')); await settle();
  assert.equal(f.sequence.parts.board.children[0], row);
  assert.deepEqual(f.model().children.map(n => n.value), ['next']);
  assert.equal(f.intervals.size, 1);
  const count = f.requests.length; poll();
  assert.equal(f.requests.length, count, 'a queued callback from the old interval cannot start work');
});

test('a response for the previous project cannot rebuild model controls', async () => {
  const f = fixture(), pending = f.sequence.show(true);
  f.setProject({ ...f.project(), id: 'other-project' });
  f.requests[0].resolve(generation('old project')); await pending;
  assert.equal(f.model().children.length, 0);
});

test('board refresh preserves an active trim draft, commits it, then resumes updates after blur', async () => {
  const f = fixture(); await open(f);
  const input = f.all().find(n => n['aria-label'] === 'In point of shot 1');
  f.document.activeElement = input; input.value = '1.25';
  const row = f.sequence.parts.board.children[0];
  f.sequence.refresh();
  assert.equal(f.sequence.parts.board.children[0], row);
  assert.equal(input.value, '1.25'); assert.ok(input.isConnected);
  await input.onchange(); await settle();
  assert.equal(f.writes[0].redo[0].clips[0].in, 1.25);
  f.document.activeElement = f.document.body; input.onblur(); await settle();
  assert.notEqual(f.sequence.parts.board.children[0], row);
  assert.equal(f.all().find(n => n['aria-label'] === 'In point of shot 1').value, '1.25');
});

test('a trim input moved to the mobile sheet still owns its draft during refresh', async () => {
  const f = fixture(); await open(f);
  const input = f.all().find(n => n['aria-label'] === 'Out point of shot 1');
  f.document.body.append(input); f.document.activeElement = input; input.value = '2.75';
  const row = f.sequence.parts.board.children[0]; f.sequence.refresh();
  assert.equal(f.sequence.parts.board.children[0], row); assert.equal(input.value, '2.75');
});

test('replaced thumbnail callbacks skip scene work; generated decodes are shared and canceled on close', async () => {
  const f = fixture({ generated: true }); await open(f);
  f.sequence.refresh(); f.sequence.refresh(); f.flushFrames();
  assert.equal(f.thumbnails(), 1, 'only the latest connected row renders a fallback');
  const decoders = () => f.nodes.filter(n => n.tag === 'video' && !n.isConnected);
  assert.equal(decoders().length, 1);
  f.sequence.refresh(); f.flushFrames(); assert.equal(decoders().length, 1, 'one decode per version');
  const decoder = decoders()[0], oldSeek = decoder.onseeked;
  await f.sequence.show(false); await settle();
  assert.equal(decoder.src, ''); assert.equal(decoder.onseeked, null);
  const paints = f.paints(); oldSeek(); assert.equal(f.paints(), paints, 'late seek cannot paint hidden media');
  await open(f); f.flushFrames(); assert.equal(decoders().length, 2, 'a canceled decode can restart after reopen');
});

test('closing Compare or Overlay cancels animation frames and pauses all players', async () => {
  for (const mode of ['compare', 'overlay']) {
    const f = fixture({ generated: true }); await open(f); f.flushFrames();
    f.sequence.open('shot', mode); f.flushFrames();
    if (mode === 'overlay') {
      const master = f.nodes.find(n => n.tag === 'video');
      master.pause();
      assert.equal(f.rafs.size, 0, 'a paused overlay has no idle loop');
      master.currentTime = 2; master.dispatch('seeked');
      assert.equal(f.rafs.size, 0);
      await master.play(); f.flushFrames();
      assert.equal(f.rafs.size, 1);
      master.pause(); assert.equal(f.rafs.size, 0);
      await master.play();
    }
    assert.ok(f.rafs.size > 0, `${mode} animation is active`);
    await f.sequence.show(false);
    assert.equal(f.rafs.size, 0, `${mode} has no animation loop while closed`);
    assert.ok(f.nodes.filter(n => n.tag === 'video' && n.isConnected).every(n => n.paused));
    const player = f.nodes.find(n => n.tag === 'video'); await player.play();
    assert.ok(player.paused, 'a late play event cannot restart the hidden viewer');
  }
});

test('refreshing Compare keeps its sweep running; switching to Generated cancels it', async () => {
  const f = fixture({ generated: true }); await open(f); f.flushFrames();
  f.sequence.open('shot', 'compare'); f.flushFrames();
  const sweep = [...f.rafs.keys()][0]; assert.ok(sweep);
  f.sequence.refresh(); assert.ok(f.rafs.has(sweep));
  f.sequence.open('shot', 'generated'); assert.equal(f.rafs.has(sweep), false);
});

test('close/reopen preserves the chosen take and its cut trims when a newer result exists', async () => {
  const f = fixture({ generated: true }), p = f.project();
  p.shots[0].winner = 'generated';
  p.edit = { clips: [{ id: 'clip', shotId: 'shot', assetId: 'generated', in: 0.5, out: 3.25 }] };
  p.assets.push({ ...p.assets[1], id: 'newer-result', createdAt: '3' });
  await open(f);
  const player = f.nodes.find(n => n.tag === 'video'); assert.equal(player.src, '/generated.mp4');
  await f.sequence.show(false); await open(f);
  assert.equal(player.src, '/generated.mp4');
  assert.equal(p.shots[0].winner, 'generated');
  assert.deepEqual(p.edit.clips[0], { id: 'clip', shotId: 'shot', assetId: 'generated', in: 0.5, out: 3.25 });
});

test('denied optional storage keeps Cut usable and remembers reference preference for the session', async () => {
  const f = fixture({ deniedStorage: true }); await open(f);
  const refs = f.all().find(n => n.tag === 'input' && n.type === 'checkbox' && n.checked === true);
  assert.ok(refs); refs.checked = false; refs.onchange();
  assert.equal(f.preferences.getItem('previs.seq.refs'), '0');
});

test('opening a shot from elsewhere brings the preview back to the top of a scrolled Cut', async () => {
  const f = fixture({ generated: true }); await open(f);
  const main = f.sequence.el.querySelector('.sq-main');
  main.scrollTop = 360;
  f.sequence.open('shot', 'compare'); f.flushFrames();
  assert.equal(main.scrollTop, 0);
});

test('opening a modal stops Cut media and its comparison sweep without detaching the active preview', async () => {
  const f = fixture({ generated: true }); await open(f); f.flushFrames();
  f.sequence.open('shot', 'compare'); f.flushFrames();
  const master = f.sequence.el.querySelector('.sq-screen').children.find(n => n.tag === 'video');
  await master.play(); assert.equal(master.paused, false);
  const url = master.src;
  f.sequence.suspend();
  assert.ok(f.all().filter(n => n.tag === 'video').every(n => n.paused));
  assert.equal(master.src, url);
  assert.equal(f.rafs.size, 0);
});

test('interrupting the introductory wipe reveals every band without resetting a manually positioned seam', async () => {
  const f = fixture({ generated: true }); await open(f); f.flushFrames();
  f.sequence.open('shot', 'compare'); f.flushFrames();
  const seam = f.sequence.el.querySelector('.sq-seam');
  assert.ok(parseFloat(seam.style.left) > 50);
  f.sequence.suspend();
  assert.equal(seam.style.left, '50%');
  seam.onkeydown({ key: 'ArrowLeft', preventDefault() {} });
  f.sequence.suspend(); f.sequence.refresh();
  assert.equal(f.sequence.el.querySelector('.sq-seam').style.left, '45%');
});

test('narrowing the viewer keeps grips reachable, including a still and four generated versions', () => {
  for (const width of [294, 320, 390, 675, 1024]) {
    for (const requested of [[2, 4, 6, 8, 10], [32, 34, 36, 38, 40], [90, 92, 94, 96, 98]]) {
      const gap = core.seamGap(requested.length, width);
      const fitted = core.fitStops(requested, gap);
      for (const [index, x] of fitted.entries()) {
        for (const position of [0, x, 100]) {
          const stops = [0, ...core.moveStop(fitted, index, position, gap), 100];
          for (let i = 1; i < stops.length; i++) assert.ok((stops[i] - stops[i - 1]) * width / 100 >= 44);
        }
      }
    }
  }
  assert.deepEqual([...core.fitStops([30, 70], core.seamGap(2, 320))], [30, 70]);
});

test('layered previews use one visible transport, seek within the shorter clip and replay from the start', async () => {
  const f = fixture({ generated: true }); await open(f); f.flushFrames();
  const find = name => f.sequence.el.querySelector(name);
  const [master, other] = find('.sq-screen').children.filter(n => n.tag === 'video');
  const bar = find('.sq-transport'), play = find('.sq-playclip'), seek = find('.sq-seekclip');
  assert.ok(master.controls && bar.hidden);
  f.sequence.open('shot', 'compare'); f.sequence.suspend();
  assert.ok(!master.controls && !bar.hidden);
  other.duration = 3; other.dispatch('loadedmetadata');
  seek.value = '500'; seek.oninput(); master.dispatch('seeked');
  assert.equal(master.currentTime, 1.5); assert.equal(other.currentTime, 1.5);
  play.onclick(); assert.equal(play.attrs['aria-label'], 'Pause clip');
  master.currentTime = other.currentTime = 3; other.dispatch('ended');
  assert.equal(play.attrs['aria-label'], 'Play clip');
  play.onclick(); assert.equal(master.currentTime, 0); assert.equal(other.currentTime, 0);
  assert.ok(!master.paused && !other.paused);
  play.onclick(); assert.ok(master.paused && other.paused);
  f.sequence.open('shot', 'overlay'); assert.ok(!master.controls && !bar.hidden);
  f.sequence.open('shot', 'generated'); assert.ok(master.controls && bar.hidden);
});

test('play and trim follow saved export order without dropping repeated clips, versions or exclusions', async () => {
  const f = fixture({ generated: true }), p = f.project();
  p.shots.push({ ...p.shots[0], id: 'two', title: 'Two' });
  p.assets.push({ ...p.assets[0], id: 'b', shotId: 'two' });
  const order = [
    { id: 'first', shotId: 'two', assetId: 'b', in: 0.5, out: 1.25 },
    { id: 'middle', shotId: 'shot', assetId: 'generated', in: 1, out: 2 },
    { id: 'last', shotId: 'two', assetId: 'b', in: 3, out: 3.75 },
  ];
  p.edit = { clips: structuredClone(order) };
  await open(f);
  const t = f.sequence.timeline();
  assert.equal(t.total, 2.5);
  assert.deepEqual(Array.from(t.list, x => x.a.id), ['b', 'generated', 'b']);
  assert.match(f.sequence.parts.totals.textContent, /^3 of 3 clips · 2.50s/);
  assert.equal(f.all().find(n => n['aria-label'] === 'In point of shot 2').disabled, true);
  const play = f.sequence.el.querySelector('.sq-playcut'), master = f.sequence.el.querySelector('.sq-screen').children[0];
  play.onclick();
  for (const part of order) {
    assert.equal(master.src, `/${part.assetId}.mp4`);
    assert.equal(master.currentTime, part.in);
    master.dispatch('playing');
    assert.equal(f.timeouts.size, 1);
    const watch = Array.from(f.timeouts.values())[0];
    assert.equal(watch.delay, (part.out - part.in) * 1000);
    master.currentTime = part.out; watch.fn();
  }
  assert.equal(master.paused, true);
  assert.match(play.textContent, /Play cut/);
  const trim = f.all().find(n => n['aria-label'] === 'In point of shot 1');
  trim.value = '1.5'; trim.onchange(); await settle();
  order[1].in = 1.5;
  assert.deepEqual(p.edit.clips, order);
  assert.equal(f.sequence.timeline().total, 2);
  const move = f.all().find(n => n['aria-label'] === 'Move later' && !n.disabled);
  move.onclick({ stopPropagation() {} }); await settle();
  assert.deepEqual(Array.from(f.writes[1].redo, op => op.op), ['reorder_shots'], 'moving a storyboard row cannot reorder a custom cut');
});

test('an invalid trim, the last included clip and a missing take cannot silently reset the cut', async () => {
  const f = fixture({ generated: true }), p = f.project();
  p.edit = { clips: [{ id: 'only', shotId: 'shot', assetId: 'blockout', in: 1, out: 3 }] };
  await open(f);
  const trim = f.all().find(n => n['aria-label'] === 'Out point of shot 1');
  for (const bad of ['', '-1', '0', 'NaN', '1.02', '5']) {
    trim.value = bad; trim.onchange(); await settle();
    assert.equal(trim.value, '3.00');
  }
  assert.ok(f.all().some(n => n.tag === 'button' && n.disabled && n.children.includes('Last clip')));
  assert.equal(f.writes.length, 0);
  p.edit.clips[0].assetId = 'missing-take'; f.sequence.refresh();
  assert.equal(f.sequence.timeline().missing, 1);
  assert.equal(f.sequence.el.querySelector('.sq-playcut').disabled, true);
  p.edit.clips[0].assetId = 'blockout'; p.edit.clips[0].out = 1.01; f.sequence.refresh();
  assert.equal(f.sequence.timeline().invalid, 1);
  assert.match(f.sequence.parts.totals.textContent, /invalid trim/);
});

test('an unfinished cut can preview playable clips without exporting or dropping missing media', async () => {
  const f = fixture({ generated: true }), p = f.project();
  p.shots.push({ ...p.shots[0], id: 'missing', title: 'Unfinished', render: undefined });
  p.edit = { clips: [{ id: 'a', shotId: 'missing' }, { id: 'b', shotId: 'shot', assetId: 'generated' }] };
  await open(f);
  const play = f.sequence.el.querySelector('.sq-playcut');
  const exportFilm = f.all().find(n => n.tag === 'button' && n.children.includes('Export film'));
  assert.match(play.textContent, /Play available/);
  assert.equal(play.disabled, false);
  assert.equal(exportFilm.disabled, true);
  play.onclick();
  assert.equal(f.sequence.el.querySelector('.sq-screen').children[0].src, '/generated.mp4');
  play.onclick();
  assert.match(play.textContent, /Play available/);
  assert.equal(exportFilm.disabled, true);
  assert.equal(p.edit.clips.length, 2);
  assert.equal(f.writes.length, 0);
});

test('pausing, suspending or hiding a trimmed cut cancels its boundary watcher', async () => {
  const f = fixture({ generated: true }), p = f.project();
  p.edit = { clips: [{ id: 'clip', shotId: 'shot', assetId: 'blockout', in: 1, out: 3 }] };
  await open(f); f.flushFrames();
  const video = f.sequence.el.querySelector('.sq-screen').children[0];
  f.sequence.el.querySelector('.sq-playcut').onclick();
  video.dispatch('playing'); assert.equal(f.timeouts.size, 1);
  video.pause(); assert.equal(f.timeouts.size, 0);
  await video.play(); video.dispatch('playing'); assert.equal(f.timeouts.size, 1);
  f.sequence.suspend(); assert.equal(f.timeouts.size, 0); assert.ok(video.paused);
  f.sequence.el.querySelector('.sq-playcut').onclick();
  video.dispatch('playing'); await f.sequence.show(false);
  assert.equal(f.timeouts.size, 0); assert.ok(video.paused);
});
