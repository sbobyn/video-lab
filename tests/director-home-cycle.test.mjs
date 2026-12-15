import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
const code = ts.transpileModule(readFileSync(new URL('../src/director-home-cycle.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const api = {}; runInNewContext(code, { exports: api });
test('the showcase stops scheduling while held/hidden and resumes once with a full period', () => {
  const tasks = new Map(); let id = 0, advances = 0;
  const cycle = api.homeCycle({ period: 4000, advance: () => advances++, schedule: (fn, ms) => { tasks.set(++id, { fn, ms }); return id; }, cancel: id => tasks.delete(id) });
  const fire = () => { const [id, task] = tasks.entries().next().value; tasks.delete(id); task.fn(); };
  cycle.restart(); assert.equal(tasks.size, 1); fire(); assert.equal(advances, 1); assert.equal(tasks.size, 1);
  cycle.pause(true); assert.equal(tasks.size, 0);
  cycle.hidden(true); cycle.pause(false); assert.equal(tasks.size, 0, 'leaving a hover does not resume a hidden page');
  cycle.hidden(false); assert.equal(tasks.size, 1); assert.equal([...tasks.values()][0].ms, 4000);
  cycle.restart(); cycle.restart(); assert.equal(tasks.size, 1, 'manual selection never stacks timers');
  cycle.dispose(); cycle.restart(); cycle.hidden(false); assert.equal(tasks.size, 0);
});
