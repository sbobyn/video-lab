import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
const exports = {};
runInNewContext(ts.transpileModule(readFileSync(new URL('../src/director-layout-core.ts', import.meta.url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, { exports });
const { panelSizes, shotStripSize, savedSize, pointerDrag, frameTasks } = exports;
const plain = value => JSON.parse(JSON.stringify(value));

test('effective panel widths, bounds and stage space agree across standard desktop widths', () => {
  const desired = { rail: 440, side: 620 };
  for (const width of [880, 1024, 1100, 1280, 1440, 1920]) {
    const sizes = panelSizes(width, width, desired, { rail: false, side: false });
    assert.ok(width - sizes.rail.value - sizes.side.value >= 320, `${width}: stage budget`);
    for (const key of ['rail', 'side']) {
      assert.ok(sizes[key].value <= sizes[key].max);
      assert.ok(sizes[key].value >= sizes[key].min);
    }
    assert.equal(sizes.rail.max, Math.min(440, Math.floor(width * (width <= 1100 ? .21 : .22))));
    assert.equal(sizes.side.max, Math.min(620, Math.floor(width * (width <= 1100 ? .34 : .36))));
  }
  const narrow = panelSizes(880, 880, desired, { rail: false, side: false });
  assert.equal(narrow.rail.value, 184);
  const wide = panelSizes(1920, 1920, desired, { rail: false, side: false });
  assert.equal(wide.rail.value, 422, 'shrinking did not destroy the desired width');
  assert.deepEqual(desired, { rail: 440, side: 620 }, 'geometry never persists a temporary clamp');
});

test('collapsed panels and small embedded workspaces have valid geometry', () => {
  const collapsed = panelSizes(1024, 1024, { rail: null, side: null }, { rail: true, side: false });
  assert.deepEqual(plain(collapsed.rail), { min: 0, max: 0, value: 0 });
  for (const width of [0, 200, 600]) {
    const s = panelSizes(width, 1280, { rail: 400, side: 600 }, { rail: false, side: false });
    assert.ok(s.rail.value + s.side.value <= Math.max(0, width - Math.min(320, width)));
    for (const v of Object.values(s)) assert.ok(v.min >= 0 && v.max >= v.min);
  }
});

test('saved shot-strip heights preserve scene space after window shrink and recover on enlargement', () => {
  const desired = 700;
  assert.deepEqual(plain(shotStripSize(500, desired, 768)), { min: 90, max: 340, value: 340 });
  assert.equal(shotStripSize(1000, desired, 1200).value, 700);
  for (const height of [0, 120, 180, 250]) {
    const s = shotStripSize(height, desired, 400);
    assert.ok(s.min >= 0 && s.min <= s.max && s.value >= s.min && s.value <= s.max);
    assert.ok(height - s.value >= Math.min(160, height));
  }
  assert.equal(savedSize('NaN'), null); assert.equal(savedSize('-40'), null); assert.equal(savedSize(null), null);
  assert.equal(savedSize('300'), 300);
});

class Handle {
  listeners = new Map(); capture = new Set();
  addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(fn); }
  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
  setPointerCapture(id) { this.capture.add(id); }
  hasPointerCapture(id) { return this.capture.has(id); }
  releasePointerCapture(id) { this.capture.delete(id); this.fire('lostpointercapture', id); }
  fire(type, pointerId, extra = {}) { for (const fn of [...(this.listeners.get(type) || [])]) fn({ type, pointerId, ...extra }); }
  count() { return [...this.listeners.values()].reduce((n, set) => n + set.size, 0); }
}

test('up, cancellation and lost capture clean a drag exactly once, including reentrant capture release', () => {
  for (const terminal of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    const h = new Handle(), positions = []; let finishes = 0;
    pointerDrag(h, { pointerId: 1 }, e => positions.push(e.clientX), () => finishes++);
    h.fire('pointermove', 2, { clientX: 99 }); h.fire('pointerup', 2);
    h.fire('pointermove', 1, { clientX: 12 }); h.fire(terminal, 1); h.fire('pointerup', 1);
    assert.deepEqual(positions, [12]); assert.equal(finishes, 1); assert.equal(h.count(), 0); assert.equal(h.capture.size, 0);
    pointerDrag(h, { pointerId: 3 }, () => {}, () => finishes++); h.fire('pointerup', 3);
    assert.equal(finishes, 2); assert.equal(h.count(), 0, 'a subsequent drag has no old listeners');
  }
});

test('superseded and detached thumbnail tasks never call the renderer', () => {
  const queued = [], rendered = [], frames = frameTasks(fn => queued.push(fn));
  const old = frames.begin(); old(() => true, () => rendered.push('old'));
  const current = frames.begin(); current(() => false, () => rendered.push('detached')); current(() => true, () => rendered.push('current'));
  queued.forEach(fn => fn()); assert.deepEqual(rendered, ['current']);
});

test('filmstrip yields after each live preview, including when visibility arrives out of order', () => {
  const queue = [], drawn = [], frames = frameTasks(fn => queue.push(fn));
  const old = frames.begin(), draw = (schedule, id) => schedule(() => true, () => drawn.push(id));
  draw(old, 'first'); draw(old, 'second'); draw(old, 'third');
  assert.equal(queue.length, 1);
  queue.shift()(); assert.deepEqual(drawn, ['first']);
  queue.shift()(); assert.deepEqual(drawn, ['first', 'second']);
  const next = frames.begin();
  draw(old, 'late'); draw(next, 'new');
  queue.shift()(); assert.deepEqual(drawn, ['first', 'second', 'new']);
  assert.equal(queue.length, 0, 'no idle wakeups');
});
