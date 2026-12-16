import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const code = ts.transpileModule(readFileSync(new URL('../src/director-capture.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const core = {};
runInNewContext(code, { exports: core, require: () => ({}) });

function fixture(change) {
  const shot = { id: 'shot', title: 'Camera', duration: 0.25, camera: { target: null }, render: { assetId: 'keep' } };
  let project = { id: 'project', revision: 2, shots: [shot], scene: { entities: [] } };
  const calls = [], controller = new AbortController();
  let applied = 0, selected = shot.id;
  const deps = {
    project: () => project, selectedShotId: () => selected, entity: () => null, signature: (p, s) => String(s.duration),
    apply: p => { project = p; applied++; },
    scene: {
      ready: async () => { if (change === 'loading') shot.duration = 2; },
      pose: () => ({ p: [0, 0, 0], mm: 35 }), quaternionAt: () => [0, 0, 0, 1],
      capture: () => 'data:image/png;base64,AA==',
    },
    api: async (path, body) => {
      calls.push([path, body]);
      if (path === 'project') return { project: { revision: 1 } };
      if (path === 'browser-shot') return { project: { revision: 2, shots: [{ id: 'source', browser: { director: { shotId: shot.id } } }] } };
      if (path === 'video/browser/start') return { stage: { id: 'our-stage' } };
      if (path === 'video/browser/frame') {
        if (change === 'stop' && body.index === 5) controller.abort();
        if (change === 'error') throw Error('frame rejected');
        if (change === 'switch') selected = 'other';
        if (change === 'camera') project = { ...project, shots: [{ ...shot, duration: 1 }] };
        if (change === 'in-place') shot.duration = 1;
        return {};
      }
      if (path === 'video/browser/abort') return {};
      if (path === 'video/browser/finish') {
        if (change === 'encoding') shot.duration = 1;
        return { asset: { id: 'new' } };
      }
      if (path === 'director/render') return { project: { ...project, shots: [{ ...shot, render: { assetId: body.assetId } }] } };
      throw Error('Unexpected request ' + path);
    },
  };
  const run = onEncoding => core.captureShotVideo(deps, shot, { width: 640, height: 360, onEncoding, signal: controller.signal, prompt: '' });
  return { run, calls, controller, saved: () => project.shots[0].render.assetId, applied: () => applied };
}

test('a local clip publishes once, only after all frames and encoding, without workflow calls', async () => {
  const f = fixture();
  let atEncoding;
  const result = await f.run(() => { atEncoding = f.calls.at(-1); });
  assert.equal(atEncoding[0], 'video/browser/frame'); assert.equal(atEncoding[1].index, 5);
  assert.equal(result.asset.id, 'new'); assert.equal(f.saved(), 'new'); assert.equal(f.applied(), 1);
  assert.deepEqual(f.calls.slice(-2).map(c => c[0]), ['video/browser/finish', 'director/render']);
  assert.deepEqual(f.calls.filter(c => c[0].endsWith('/frame')).map(c => c[1].index), [0, 1, 2, 3, 4, 5]);
  assert.equal(f.calls[2][1].frameCount, core.blockoutFrameCount(0.25));
  assert.equal(core.blockoutFrameCount(8), 120);
});

test('changes during model loading, frame recording and encoding never replace the current blockout', async () => {
  for (const condition of ['loading', 'in-place', 'encoding']) {
    const f = fixture(condition);
    await assert.rejects(f.run(), /shot changed/i);
    assert.equal(f.saved(), 'keep'); assert.equal(f.applied(), 0);
    assert.equal(f.calls.some(([name]) => name === 'director/render'), false);
    if (condition === 'loading') assert.equal(f.calls.length, 0);
    assert.equal(f.calls.filter(([name]) => name === 'video/browser/abort').length, condition === 'in-place' ? 1 : 0);
    assert.equal(f.calls.filter(([name]) => name === 'video/browser/finish').length, condition === 'encoding' ? 1 : 0);
  }
});

test('stopping on the last frame, a camera change or a failed frame aborts only the staging area and keeps the old clip', async () => {
  for (const [condition, reason] of [['stop', /abort/i], ['camera', /shot changed/], ['switch', /selected shot changed/], ['error', /frame rejected/]]) {
    const f = fixture(condition);
    await assert.rejects(f.run(), reason);
    assert.equal(f.applied(), 0); assert.equal(f.saved(), 'keep');
    assert.equal(f.calls.some(([name]) => /finish|director\/render/.test(name)), false);
    assert.deepEqual(f.calls.filter(([name]) => name.endsWith('/abort')).map(c => c[1].stageId), ['our-stage']);
  }
  const f = fixture(); f.controller.abort();
  await assert.rejects(f.run(), /abort/i);
  assert.equal(f.calls.length, 0);
});
