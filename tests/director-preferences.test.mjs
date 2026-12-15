import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const api = {};
runInNewContext(ts.transpileModule(readFileSync(new URL('../src/director-preferences.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports: api });
test('denied preference access keeps this session usable without project writes', () => {
  const store = api.preferenceStore(() => { throw Error('storage denied'); });
  assert.equal(store.getItem('layout'), null); store.setItem('layout', 'compact'); assert.equal(store.getItem('layout'), 'compact');
  store.removeItem('layout'); assert.equal(store.getItem('layout'), null);
});
test('optional JSON preferences reject malformed values and validate shapes', () => {
  for (const v of ['{', '{}', 'null', '1']) assert.equal(api.stringList(v).length, 0);
  assert.deepEqual(Array.from(api.stringList('["a",4,null,"b"]')), ['a','b']);
  for (const v of ['{', '[]', 'null', 'true']) assert.equal(Object.keys(api.booleanRecord(v)).length, 0);
  assert.deepEqual({ ...api.booleanRecord('{"camera":true,"bad":"no"}') }, { camera: true });
});
test('readable storage with refused writes cannot override current session choices', () => {
  const store = api.preferenceStore(() => ({ getItem: () => 'old', setItem() { throw Error('quota'); }, removeItem() { throw Error('read only'); } }));
  assert.equal(store.getItem('layout'), 'old');
  store.setItem('layout', 'compact'); assert.equal(store.getItem('layout'), 'compact');
  store.removeItem('layout'); assert.equal(store.getItem('layout'), null);
});
