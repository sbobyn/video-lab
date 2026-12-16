import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { cameraMotionWarning, CAMERA_SOURCE_LABELS } from '../shared/camera-source.mjs';
const source = await readFile(new URL('../src/director.ts', import.meta.url), 'utf8');
const compile = s => ts.transpileModule(s, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const h = (tag, attrs = {}, ...children) => ({ tag, checked: false, ...attrs, children: children.filter(c => c != null && c !== false), className: attrs.class || '', style: {}, replaceChildren(...c) { this.children = c; }, append(...c) { this.children.push(...c); }, scrollIntoView() {} });
const walk = n => n && typeof n === 'object' ? [n, ...(n.children || []).flatMap(walk)] : [];
const text = n => typeof n === 'string' ? n : n.textContent ?? (n.children || []).map(text).join(' ');

test('single-shot preparation creates a review card and never clicks submission', async () => {
  const a = source.indexOf('  quoteBtn.onclick = async () => {', source.indexOf('async function renderGenerate'));
  const b = source.indexOf('\n  const drawJobs', a);
  const quoteBtn = {}, controls = [{ value: 'h3' }, { value: 'cloud' }, { checked: true }, { checked: true }, { checked: false }];
  let prepared = 0, reviewed = 0, options = null, plan = null;
  const ctx = { announce() {}, announceQuote() {}, refocus() {}, quoteBtn, wf: controls[0], backendSel: controls[1], useRefs: controls[2], timing: controls[3], startOnly: controls[4], project: { revision: 7 }, s: {}, st: {}, choices: [], h,
    out: h('div'), head: { active: () => true, revision: () => 1, setQuoting() {} }, getPrompt: () => 'Preserve Video 1',
    prepareShotVideo: async o => { prepared++; options = o; return { def: {}, job: { validation: { compatible: true } }, request: {}, est: 0.8, seconds: 4 }; },
    genQuote: (job, def, request, s, p) => { reviewed++; plan = p; return { querySelector() { throw Error('Must not auto-click submission'); } }; },
  };
  runInNewContext(compile(source.slice(a, b)), ctx);
  await quoteBtn.onclick();
  assert.equal(prepared, 1); assert.equal(reviewed, 1);
  assert.equal(options.startOnly, false, 'animating the start still alone is only ever the artist’s explicit choice');
  assert.deepEqual([plan.est, plan.seconds], [0.8, 4], 'the card gets the prepared estimate for the seconds the model makes');
  assert.ok(controls.every(c => c.disabled === false));
});

test('a slow local quote cannot double-prepare, revive an edited request or move focus out of a closed dialog', async () => {
  const a = source.indexOf('  quoteBtn.onclick = async () => {', source.indexOf('async function renderGenerate'));
  const b = source.indexOf('\n  const drawJobs', a);
  for (const exit of ['edit and undo', 'close', 'project change']) {
    let resolve, active = true, draft = 0, cards = 0, focus = 0;
    const busy = [], routes = [], quoteBtn = {}, out = h('div'), project = { revision: 4 };
    const ctx = {
      quoteBtn, project, out, s: {}, st: {}, choices: [], h, wf: { value: 'selected' }, backendSel: { value: 'local' },
      useRefs: { checked: false }, timing: { checked: true }, startOnly: { checked: false },
      getPrompt: () => 'Original', head: { active: () => active, revision: () => draft, setQuoting: b => busy.push(b) },
      announce() {}, refocus() { focus++; }, genQuote() { cards++; },
      prepareShotVideo: o => { routes.push([o.definitionId, o.backend, o.useReferences, o.acceptTimingChange]); return new Promise(r => { resolve = r; }); },
    };
    runInNewContext(compile(source.slice(a, b)), ctx);
    const preparing = quoteBtn.onclick();
    await quoteBtn.onclick();
    assert.deepEqual(routes, [['selected', 'local', false, true]]);
    if (exit === 'close') active = false;
    else if (exit === 'project change') project.revision++;
    else draft += 2;
    resolve({ job: { validation: { compatible: true } } });
    await preparing;
    assert.deepEqual(busy, [true, false]); assert.equal(cards, 0);
    assert.equal(focus, active ? 1 : 0);
    if (active) assert.match(text(out), /fresh quote/);
  }
});

test('paid submission requires explicit review, allowance and unknown-charge acknowledgment; it dispatches once', async () => {
  const a = source.indexOf('function genQuote('), b = source.indexOf('// ---------- Live sync', a);
  const sent = [], timers = [];
  const ctx = { announce() {}, announceQuote() {}, refocus() {}, h, cameraMotionWarning, CAMERA_SOURCE_LABELS, planFacts: () => null, api: async (path, body) => { sent.push({ path, body }); return { job: { id: 'job', status: 'queued' } }; }, setTimeout: fn => timers.push(fn) };
  runInNewContext(compile(source.slice(a, b)), ctx);
  const job = { id: 'job', fingerprint: 'exact-fingerprint', quote: { status: 'unknown' }, validation: { compatible: true }, sources: { sourceVideo: { id: 'source', frameCount: 96, duration: 4 } } };
  const makeCard = (paid = true, quote = job.quote) => ctx.genQuote({ ...job, quote }, { title: 'H3' }, { backend: { kind: 'cloud' } }, {}, undefined, paid);
  const off = makeCard(false);
  assert.match(text(off), /Paid generation is off/);
  assert.ok(!walk(off).find(n => n.class?.includes('gen-send')));
  const card = makeCard();
  const nodes = walk(card), go = nodes.find(n => n.class?.includes('gen-send'));
  const [approve, unknown] = nodes.filter(n => n.tag === 'input' && n.type === 'checkbox');
  const allowance = nodes.find(n => n.type === 'number');
  assert.equal(go.hidden, undefined);
  assert.equal(go.disabled, true);
  await go.onclick(); assert.equal(sent.length, 0);
  approve.checked = true; approve.onchange(); await go.onclick(); assert.equal(sent.length, 0);
  unknown.checked = true; unknown.onchange();
  for (const invalid of ['bad', '', '-1', '0', 'Infinity']) {
    allowance.value = invalid; allowance.oninput(); await go.onclick(); assert.equal(sent.length, 0);
  }
  allowance.value = '3'; allowance.oninput(); await go.onclick(); await go.onclick();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].path, 'generation/submit');
  assert.equal(sent[0].body.approval.fingerprint, 'exact-fingerprint');
  assert.equal(sent[0].body.approval.allowance.maxAmount, 3);
  assert.equal(timers.length, 1);
  assert.match(text(card), /provider may bill more than this allowance/);
  const local = walk(makeCard(false, { status: 'known', amount: 0 }));
  assert.ok(!local.find(n => n.type === 'number'));
  const ack = local.find(n => n.type === 'checkbox');
  ack.checked = true; ack.onchange();
  await local.find(n => n.class?.includes('gen-send')).onclick();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].body.approval.allowance.maxAmount, 0);
  assert.equal(sent[1].body.approval.allowance.allowUnknownCharges, false);
});

test('the shot bar keeps the local clip primary with paid work off, even for a local model', () => {
  const start = source.indexOf('const preferBlockout ='), end = source.indexOf('function renderSteps()', start);
  assert.ok(start > 0 && end > start);
  const button = () => ({ classList: { toggle(name, on) { this[name] = on; } } });
  const shot = { title: 'Test', duration: 3, render: { assetId: 'old' } };
  let stale = false, local = true, key = false;
  const ctx = {
    h, DEMO: false, project: { shots: [shot] }, shot: () => shot,
    genCache: { paidExecutionEnabled: false }, noCloudKey: () => !key, isLocalModel: () => local,
    shotModel: () => ({ id: local ? 'wan-local' : 'cloud' }), clipSeconds: () => 3,
    blockoutOld: () => stale, blockoutCurrent: () => !!shot.render && !stale, blockoutWhy: () => 'Changed',
    starterBlockout: () => null, renderSteps() {}, textIfChanged: (node, label) => { node.textContent = label; },
    actHint: h('div'), captureBtn: button(), renderBtn: button(),
  };
  runInNewContext(compile(source.slice(start, end)), ctx);
  const actions = () => {
    ctx.renderActionBar();
    return [ctx.captureBtn.textContent, ctx.captureBtn.classList.cta, ctx.renderBtn.classList.cta];
  };
  assert.deepEqual(actions(), ['View blockout…', true, false]);
  local = false; ctx.genCache.paidExecutionEnabled = true;
  assert.deepEqual(actions(), ['View blockout…', true, false], 'no Cloud credential');
  key = true;
  assert.deepEqual(actions(), ['View blockout…', false, true]);
  stale = true;
  assert.deepEqual(actions(), ['Remake blockout…', true, false]);
  stale = false; shot.render = undefined;
  assert.deepEqual(actions(), ['Make blockout…', true, false]);
  ctx.DEMO = true;
  assert.deepEqual(actions(), ['Make blockout…', false, false]);
});

// Exercise the actual preparation, review, submit and polling closures with no network or provider.
const cut = await readFile(new URL('../src/director-sequence.ts', import.meta.url), 'utf8');
const batchCode = compile(cut.slice(cut.indexOf('const DONE ='), cut.indexOf('const no =')) +
  cut.slice(cut.indexOf('  async function quote() {'), cut.indexOf('  // ---------- Draw ----------')));
function cutFixture({ prices = [0.2, 0.3], paid = true, states = [], afterFirst, duringQuote, free = false } = {}) {
  const p = { id: 'movie', revision: 1, shots: prices.map((price, i) => ({
    id: String(i + 1), title: `Shot ${i+1}`, render: { assetId: `clip${i}` }, duration: 3, key: `key${i}`, price,
  })) };
  const sent = [], prepared = [], tracked = [], def = { title: 'End frame', id: 'keys' };
  const ctx = {
    h, announce() {}, refocus() {}, P: () => p, picked: new Set(p.shots.map(s => s.id)), busy: false, draw() {},
    batch: h('div'), el: {}, modelSel: { value: def.id }, choice: () => [def], fresh: () => true, activeJob: () => null,
    quoteBtn: {}, useRefs: { checked: true }, openEpoch: 0, quoted: [], gen: { paidExecutionEnabled: paid, definitions: [], presets: [] },
    videoVerdict: () => ({ state: 'missing' }), videoKey: (_p, s) => ({ key: s.key }), refStrip: () => '', staleText: () => '',
    CAMERA_SOURCE_LABELS, no: (_p, id) => id, loadGen: async () => {}, ctx: { apply() {} }, sleep: async () => {},
    bindAndQuote: async s => {
      const id = `r${s.id}`;
      prepared.push(id);
      if (duringQuote) duringQuote(ctx, p);
      return { request: { requestId: id, workflowBindingId: `binding-${id}`, revision: 7, backend: { kind: free ? 'local' : 'cloud' } },
        job: { id, fingerprint: `fp-${id}`, validation: { compatible: true }, quote: free ? { status: 'known', amount: 0 } : { status: 'unknown' } },
        est: s.price, def: { title: 'Start only' }, cameraSource: 'still', refs: [], seconds: 5 };
    },
    api: async (route, body) => {
      if (route === 'generation/track') { tracked.push(body.jobId); return { job: { id: body.jobId, status: states.shift() || 'completed' } }; }
      if (route === 'director/project?id=movie') return { project: p };
      assert.equal(route, 'generation/submit');
      sent.push(body);
      if (sent.length === 1 && afterFirst) afterFirst(ctx, p);
      return { job: { id: body.requestId, status: states.shift() || 'completed' } };
    },
  };
  runInNewContext(batchCode, ctx);
  async function review() {
    await ctx.quote();
    const nodes = walk(ctx.batch);
    const [approve, unknown] = nodes.filter(n => n.type === 'checkbox');
    const cap = nodes.find(n => n.type === 'number'), go = nodes.find(n => n.class === 'btn camera');
    assert.equal(sent.length, 0, 'quoting never submits');
    if (go) {
      assert.equal(go.disabled, true);
      approve.checked = true; approve.onchange();
      if (unknown) { assert.equal(go.disabled, true); unknown.checked = true; unknown.onchange(); }
    }
    return { go, cap, unknown };
  }
  return { ctx, p, review, sent, tracked, prepared, message: () => text(ctx.batch) };
}

test('Cut submits only the reviewed bindings once, divides the allowance and keeps the quoted route and model', async () => {
  const f = cutFixture({ states: ['queued', 'completed'] }), { go, cap } = await f.review();
  assert.match(f.message(), /Comfy Cloud.*Start only.*5.00s/);
  for (const invalid of ['0', '0.49', '', 'NaN', 'Infinity', '-1']) {
    cap.value = invalid; cap.oninput(); await go.onclick(); assert.equal(f.sent.length, 0);
  }
  cap.value = '0.60'; cap.oninput();
  await Promise.all([go.onclick(), go.onclick()]); await go.onclick();
  assert.deepEqual(f.prepared, ['r1', 'r2']);
  assert.deepEqual(f.sent.map(b => [b.requestId, b.workflowBindingId, b.backend.kind, b.revision, b.approval.fingerprint, b.approval.allowance.maxAmount]), [
    ['r1', 'binding-r1', 'cloud', 7, 'fp-r1', 0.24], ['r2', 'binding-r2', 'cloud', 7, 'fp-r2', 0.36],
  ]);
  assert.deepEqual(f.tracked, ['r1']);
  assert.match(f.message(), /Finished · 2 of 2/);
});

test('Cut rejects a stale quote, changed selection, invalidated source or disabled paid switch', async () => {
  for (const change of [
    f => f.p.revision++, f => f.ctx.modelSel.value = 'other', f => f.ctx.useRefs.checked = false, f => f.ctx.picked.delete('2'),
    f => f.ctx.gen.paidExecutionEnabled = false, f => f.p.shots[0].render.assetId = 'another-clip', f => f.p.shots[0].key = 'edited',
  ]) {
    const f = cutFixture(), { go } = await f.review();
    change(f); await go.onclick(); await go.onclick(); assert.equal(f.sent.length, 0);
  }
  const f = cutFixture({ duringQuote: (_ctx, p) => p.revision++ });
  assert.ok(!(await f.review()).go); assert.match(f.message(), /changed during preparation/);
  const off = cutFixture({ paid: false });
  assert.ok(!(await off.review()).go); assert.match(off.message(), /Paid generation is off/);
  const hidden = cutFixture({ duringQuote: c => c.el.hidden = true });
  assert.ok(!(await hidden.review()).go); assert.ok(hidden.ctx.batch.hidden);
});

test('Cut distinguishes accepted jobs needing collection from uncertain sends, and stops after edits or failure', async () => {
  for (const [states, expected] of [[['recovery-required'], /Accepted, result collection/], [['queued', 'uncertain'], /Submission unknown/], [['failed'], /failed/]]) {
    const f = cutFixture({ states });
    await (await f.review()).go.onclick();
    assert.equal(f.sent.length, 1);
    assert.match(f.message(), expected); assert.match(f.message(), /Stopped · 0 of 2/); assert.doesNotMatch(f.message(), /Finished/);
  }
  const f = cutFixture({ afterFirst: (_ctx, p) => p.shots[1].key = 'changed' });
  await (await f.review()).go.onclick();
  assert.equal(f.sent.length, 1); assert.match(f.message(), /Stopped · 1 of 2/);
});

test('Cut grants exactly zero to local free jobs and never repeats an unknown allowance', async () => {
  const f = cutFixture({ paid: false, free: true });
  const { go, cap, unknown } = await f.review();
  assert.equal(cap, undefined); assert.equal(unknown, undefined);
  await go.onclick();
  assert.deepEqual(f.sent.map(b => [b.approval.allowance.maxAmount, b.approval.allowance.allowUnknownCharges]), [[0, false], [0, false]]);
  const unpriced = cutFixture({ prices: [null, null] });
  assert.ok(!(await unpriced.review()).go); assert.match(unpriced.message(), /Quote this shot separately/);
  const single = cutFixture({ prices: [null] }), card = await single.review();
  assert.match(single.message(), /Cost unknown/);
  card.cap.value = '0.08'; card.cap.oninput(); await card.go.onclick();
  assert.equal(single.sent[0].approval.allowance.maxAmount, 0.08);
});
