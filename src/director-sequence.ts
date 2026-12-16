// Cut view: every shot in order, with its blockout and generated video side by side.
// Reorder shots, make missing blockouts, quote and generate videos in one approved batch,
// choose the version each shot uses in the cut, trim, play the whole cut and export the film.
import './director-sequence.css';
import { groupKey } from './director-mobile-core';
import type { DirectorProject, Shot, Asset, EditClip } from '../shared/director.mjs';
import { progressSlot } from './director-progress'; // [live-progress]
import { api, h, toast, announce, refocus } from './director-common';
import { shotCast, objectLooks, shotObjects, starterBlockout, videoStale, clipCurrent } from '../shared/director.mjs';
import { explainStale, staleText, videoKey, videoVerdict } from '../shared/regen.mjs';
import type { StaleVerdict } from '../shared/regen.mjs';
import { autoPromptSegments, KIND_COLORS } from '../shared/prompt.mjs';
import { overlayCast, promptExcerpt, layoutChips, leaderFrom, compareBands, bandStops, sweepStops, seamGap, fitStops, moveStop } from './director-design-core';
import type { Box, BandSource } from './director-design-core';
import { prepareShotVideo, videoChoices, referenceCapacity, plannedReferences, clipSeconds, modelLabel } from './director-videogen';
import type { Def, EngineRef } from './director-videogen';
import { CAMERA_SOURCE_LABELS, CAMERA_SOURCE_GLYPHS, cameraSourceOf } from '../shared/camera-source.mjs';
import type { CameraSource } from '../shared/camera-source.mjs';
import { automaticCutEligible, cutAsset, cutClip, winnerOf, winnerOps } from '../shared/takes.mjs';
import { preferences } from './director-preferences';

export type SequenceCtx = {
  project(): DirectorProject;
  apply(p: DirectorProject): void;
  runEntry(e: { label: string; redo: unknown[]; undo: unknown[] }): Promise<void>;
  signature(p: DirectorProject, s: Shot): string;
  assetUrl(a: Asset): string;
  thumbnail(s: Shot, w: number, h: number): HTMLCanvasElement;
  /** Screen boxes (0–1) of the objects the shot camera sees at time t, from the live scene. */
  boxes?(s: Shot, t: number): Box[];
  prompt(s: Shot): string;
  capture(s: Shot, o: { onStatus?: (t: string) => void; onFrame?: (url: string, i: number, n: number) => void }): Promise<unknown>;
  openShot(id: string): void;
  /** Unused: the Cut board is the only editor. Kept so the workspace can drop it in its own change. */
  openEditor?(): void;
  /** The export button's state, for the workspace top bar's Export film. */
  onExportState?(s: { ok: boolean; busy: boolean; reason: string }): void;
  /** Open the Take lab for a shot (src/director-takes.ts): compare its takes and pick the winner. */
  openTakes?(shotId: string, kind?: 'video' | 'still'): void;
  /** [mobile] compact row template; the parts are today's controls, re-arranged by the mobile layer. */
  rowTemplate?(parts: RowParts): HTMLElement;
};
export type RowParts = { s: Shot; i: number; count: number; on: boolean; inCut: boolean; thumb: HTMLCanvasElement; pick: HTMLInputElement; version: HTMLSelectElement; trimIn: HTMLInputElement; trimOut: HTMLInputElement; include: HTMLButtonElement; moveUp: HTMLButtonElement; moveDown: HTMLButtonElement; open: HTMLButtonElement; bState: string[]; gState: string[]; progress?: HTMLElement | null; takes?: HTMLButtonElement | null; select(): void; reorder(from: number, to: number): Promise<void> };

type Job = { id: string; shotId: string; status: string; message?: string; definition?: { title?: string; task?: string } };
type Prepared = Awaited<ReturnType<typeof prepareShotVideo>>;
type Quoted = {
  shot: Shot; est: number | null; ok: boolean; issue?: string; refs?: EngineRef[]; cameraSource?: CameraSource; verdict?: StaleVerdict;
  prepared?: { request: Prepared['request']; fingerprint: string; free: boolean; def: Def; seconds: number; key: string; sourceId: string };
};

const DONE = ['completed', 'failed', 'uncertain', 'closed', 'invalidated', 'error', 'recovery-required'];
const no = (p: DirectorProject, id: string) => String(p.shots.findIndex(s => s.id === id) + 1).padStart(2, '0');
const sec = (v: number | null | undefined) => (v == null ? '—' : `${Number(v).toFixed(2)}s`);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** A result is compared only with the immutable camera render recorded in its receipt. */
export function comparisonSource(assets: Asset[], result: Asset | null): Asset | null {
  const id = result?.source?.sourceAssetId;
  return id ? assets.find(a => a.id === id && a.kind === 'camera-render') || null : null;
}

export function comparisonFacts(source: Asset, result: Asset): string {
  const describe = (label: string, a: Asset) => `${label} · ${a.width ?? '?'}×${a.height ?? '?'} · ${a.fps ?? '?'} fps · ${a.frameCount ?? '?'} frames · ${a.duration == null ? '?' : a.duration.toFixed(2)} s`;
  const changed = (a: number | null | undefined, b: number | null | undefined) => a != null && b != null && Math.abs(a - b) > 0.000002;
  const timing = changed(source.frameCount, result.frameCount) || changed(source.fps, result.fps) || changed(source.duration, result.duration);
  const framing = changed(source.width, result.width) || changed(source.height, result.height);
  return [describe('Blockout', source), describe('Generated', result),
    timing ? 'Timing differs. Compare stops at the shorter clip; switch to Generated to see any extra frames. Originals are unchanged.' : '',
    framing ? 'Resolution differs. Each original keeps its own framing.' : ''].filter(Boolean).join('\n');
}

export function createSequence(ctx: SequenceCtx) {
  let gen: { presets: Def[]; definitions: Def[]; jobs: Job[]; paidExecutionEnabled?: boolean } = { presets: [], definitions: [], jobs: [] };
  let selected = '', view: 'generated' | 'blockout' | 'compare' | 'overlay' = 'generated', busy = false, picked = new Set<string>();
  let quoted: Quoted[] = [];
  let openEpoch = 0;
  const P = () => ctx.project();

  // ---------- Data ----------
  const videos = (s: Shot) => (P().assets || []).filter(a => a.shotId === s.id && a.mime?.startsWith('video/')).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const renders = (s: Shot) => videos(s).filter(a => a.kind === 'camera-render');
  const results = (s: Shot) => videos(s).filter(a => a.kind === 'workflow-result');
  // Where a version's camera came from; versions made before it was recorded take it from their preset's inputs.
  const cameraOf = (a: Asset): CameraSource | null => {
    const known = (a.source as any)?.cameraSource as CameraSource | undefined; if (known) return known;
    const job: any = gen.jobs.find(j => j.id === a.source?.jobId); if (job) return job.cameraSource || cameraSourceOf(job.definition, job.binding?.assetBindings);
    const w = String(a.source?.workflow || ''), d = w && [...gen.presets, ...gen.definitions].find(x => w === x.title || w.startsWith(x.title + ' · '));
    return d ? cameraSourceOf(d) : null;
  };
  const camGlyph = (a: Asset | null | undefined) => {
    const cam = a && a.kind === 'workflow-result' ? cameraOf(a) : a ? 'blockout' as const : null;
    return cam ? h('span', { class: `sq-camglyph c-${cam}`, role: 'img', title: a!.kind === 'workflow-result' ? CAMERA_SOURCE_LABELS[cam] : 'The blockout itself', 'aria-label': CAMERA_SOURCE_LABELS[cam] }, CAMERA_SOURCE_GLYPHS[cam]) : null;
  };
  // Only what a blockout's frames show counts (shared/regen.mjs); a clip that recorded neither manifest nor signature is kept.
  const fresh = (s: Shot) => !!s.render && clipCurrent(P(), s, s.render) !== false;
  const why = (s: Shot, type: 'blockout' | 'video', assetId?: string) => staleText(explainStale(P(), { type, shotId: s.id, ...(assetId ? { assetId } : {}) }));
  const blockout = (s: Shot) => renders(s)[0] || null;
  const engineShots = (s: Shot) => new Set([s.render?.previsShotId, ...renders(s).map(a => a.source.engineShotId)].filter(Boolean) as string[]);
  const activeJob = (s: Shot) => { const ids = engineShots(s); return gen.jobs.filter(j => ids.has(j.shotId) && !DONE.includes(j.status) && j.status !== 'quoted').at(-1) || null; };
  // The cut follows shot order; each shot keeps its chosen version and trims.
  const clipFor = (s: Shot) => cutClip(P(), s);
  // A version chosen on the clip, else the shot's winning take, else the newest (shared/takes.mjs, as film export does).
  const media = (s: Shot, c = clipFor(s)) => cutAsset(P(), s, c);
  const winner = (s: Shot) => { const w = winnerOf(P(), s); return w ? results(s).find(a => a.id === w.assetId) || null : null; };
  const customOrder = () => { const c = P().edit?.clips; if (!c?.length) return false; const order = P().shots.map(s => s.id).filter(id => c.some(x => x.shotId === id)); return c.length !== order.length || c.some((x, i) => x.shotId !== order[i]); };
  // editClips in server/previs/director.mjs exports every saved clip in order, including repeats.
  // The per-shot board must never collapse those to one clip per shot on a trim or an inclusion change.
  function timeline() {
    const p = P(), shots = new Map(p.shots.map(s => [s.id, s]));
    const clips = p.edit?.clips?.length ? p.edit.clips : p.shots.map(s => cutClip(p, s)!);
    const list: { s: Shot; c: EditClip; a: Asset }[] = [];
    let total = 0, missing = 0, invalid = 0;
    for (const c of clips) {
      const s = shots.get(c.shotId), a = s && media(s, c);
      if (!s || !a?.duration) { missing++; continue; }
      const end = c.out && c.out > 0 ? Math.min(c.out, a.duration) : a.duration;
      const start = Math.max(c.in || 0, 0);
      if (end - start < 1 / 24) { invalid++; continue; }
      list.push({ s, c: { ...c, in: start, out: end }, a }); total += end - start;
    }
    return { list, total, missing, invalid, count: clips.length };
  }
  async function writeCut(s: Shot, change: ((clip: EditClip) => void) | 'toggle', label: string) {
    const p = P(), before = structuredClone(p.edit?.clips || []);
    const clips = before.length ? structuredClone(before) : p.shots.map(x => cutClip(p, x)!);
    const own = clips.filter(c => c.shotId === s.id);
    if (own.length > 1) { toast('This shot appears more than once. Its individual trims and versions are preserved.'); return; }
    if (change === 'toggle') {
      if (own.length) {
        if (clips.length === 1) { toast('Keep at least one clip in the cut. Include another shot first.'); return; }
        clips.splice(clips.indexOf(own[0]), 1);
      } else {
        const next = customOrder() ? -1 : clips.findIndex(c => p.shots.findIndex(x => x.id === c.shotId) > p.shots.indexOf(s));
        clips.splice(next < 0 ? clips.length : next, 0, { id: crypto.randomUUID(), shotId: s.id, assetId: null, in: 0, out: null });
      }
    } else {
      if (!own.length) return;
      change(own[0]);
    }
    await ctx.runEntry({ label, redo: [{ op: 'set_edit', clips }], undo: [{ op: 'set_edit', clips: before }] });
  }

  // ---------- Layout ----------
  const modelSel = h('select', { class: 'field', 'aria-label': 'Video model' });
  const renderAllBtn = h('button', { class: 'btn', type: 'button', title: 'Make the blockout of every shot that has none, or whose scene changed' }, 'Make missing blockouts');
  const allReady = h('span', { class: 'sq-allready muted', role: 'status', hidden: true }, '✓ All blockouts ready');
  const quoteBtn = h('button', { class: 'btn camera', type: 'button' }, 'Quote selected');
  // Rough cost on the button: rate × seconds (start-still models round to the clip lengths they accept).
  const estShots = () => { const d = choice().find(x => x.id === modelSel.value); const rate = d?.pricing?.ratePerSecond; if (!rate) return ''; return ` · ≈ $${P().shots.filter(s => picked.has(s.id)).reduce((t, s) => t + rate * clipSeconds(d, s), 0).toFixed(2)}`; };
  const useRefs = h('input', { type: 'checkbox', checked: preferences.getItem('previs.seq.refs') !== '0' });
  useRefs.onchange = () => { preferences.setItem('previs.seq.refs', useRefs.checked ? '1' : '0'); drawBoard(); };
  const refUrl = (file: string) => `/director-refs/${P().id}/${file}`;
  /** Thumbnails of the cast images going into a shot, numbered as the prompt names them. */
  function refStrip(list: { file: string; name: string; label: string; role: string }[]) {
    return h('span', { class: 'sq-refs' }, ...list.map((r, i) => h('span', { class: 'sq-ref', title: `${i + 1} · ${r.label}${r.role === 'environment' || r.role === 'style' || r.role === 'frame' ? ` (${r.role})` : ''} — ${r.name}` }, h('img', { src: refUrl(r.file), alt: '', loading: 'lazy' }), h('i', {}, String(i + 1)))));
  }
  const pickAll = h('input', { type: 'checkbox', 'aria-label': 'Select every shot' });
  const batch = h('div', { class: 'sq-batch', hidden: true, role: 'region', 'aria-label': 'Quote', tabindex: -1 });
  const board = h('div', { class: 'sq-board', role: 'list', 'aria-label': 'Shots in order' });
  const banner = h('div', { class: 'sq-banner', hidden: true });
  // Muted: the exported film carries no sound yet, so the preview does not promise any.
  const video = h('video', { playsinline: true, controls: true, muted: true, preload: 'metadata', 'aria-label': 'Cut preview (muted: the exported film has no sound)' });
  // Compare: bands across one frame — blockout, start still, then each generated version — split by draggable seams.
  // `over` is the newest generated version (the first video band); `extra` holds older takes and other models.
  const over = h('video', { class: 'sq-over', playsinline: true, muted: true, preload: 'auto', hidden: true, 'aria-hidden': 'true' });
  const stillLayer = h('img', { class: 'sq-over sq-still', alt: '', hidden: true, 'aria-hidden': 'true', draggable: false });
  const extra = [0, 1, 2].map(() => h('video', { class: 'sq-over', playsinline: true, muted: true, preload: 'auto', hidden: true, 'aria-hidden': 'true' }));
  // First-use hint, gone after a seam is moved once.
  const seamHint = h('span', { class: 'sq-seam-hint', hidden: preferences.getItem('previs.seq.seamHint') === '0' }, 'Drag a seam · ← → keys');
  const seamUsed = () => { if (seamHint.hidden) return; seamHint.hidden = true; preferences.setItem('previs.seq.seamHint', '0'); };
  const seamLayer = h('div', { class: 'sq-seams', hidden: true }, seamHint);
  let bands: { src: BandSource; el: HTMLVideoElement | HTMLImageElement }[] = [], stops: number[] = [], seams: HTMLElement[] = [], tags: HTMLElement[] = [];
  let sweepRaf = 0, bandKey = '', seamWidth = 0;
  const gap = () => seamGap(seams.length, seamWidth);
  const paintStops = () => {
    bands.forEach((b, k) => { if (k) b.el.style.clipPath = `inset(0 0 0 ${stops[k - 1]}%)`; });
    seams.forEach((sm, i) => {
      const x = stops[i]!, lo = (stops[i - 1] ?? 0) + gap(), hi = (stops[i + 1] ?? 100) - gap();
      sm.style.left = `${x}%`;
      sm.style.opacity = x > hi + 0.01 || x < lo - 0.01 ? '0' : '';
      sm.setAttribute('aria-valuemin', String(Math.round(Math.min(lo, x))));
      sm.setAttribute('aria-valuemax', String(Math.round(Math.max(hi, x))));
      sm.setAttribute('aria-valuenow', String(Math.round(x)));
    });
    tags.forEach((t, k) => { const l = k ? stops[k - 1]! : 0, r = k < stops.length ? stops[k]! : 100; t.style.left = `${(l + r) / 2}%`; t.style.maxWidth = `${r - l}%`; t.hidden = r - l < 7; });
  };
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(([entry]) => {
    const width = entry?.contentRect.width;
    if (!width || width === seamWidth) return;
    seamWidth = width;
    if (!sweepRaf && bands.length) { stops = fitStops(stops, gap()); paintStops(); }
  }).observe(seamLayer);
  const stopSweep = () => {
    if (!sweepRaf) return;
    cancelAnimationFrame(sweepRaf); sweepRaf = 0;
    // A modal can interrupt the wipe before the result has entered the frame.
    if (bands.length) { stops = bandStops(bands.length); paintStops(); }
  };
  // Once per shot and session: the seams slide in from the right, then wait for the user.
  const swept = new Set<string>();
  function sweepOnce(key: string) {
    if (swept.has(key) || document.hidden || document.querySelector('dialog[open]') || matchMedia('(prefers-reduced-motion: reduce)').matches) { stops = bandStops(bands.length); paintStops(); return; }
    stops = sweepStops(bands.length, 0); paintStops();
    swept.add(key); const t0 = performance.now(), ms = 1800;
    const step = (now: number) => { sweepRaf = 0; if (el.hidden || !bands.length) return; stops = sweepStops(bands.length, Math.min(1, (now - t0) / ms)); paintStops(); if (now - t0 < ms) sweepRaf = requestAnimationFrame(step); };
    sweepRaf = requestAnimationFrame(step);
  }
  function seamEl(i: number) {
    const left = () => bands[i]?.src.label || '', right = () => bands[i + 1]?.src.label || '';
    const sm = h('div', { class: 'sq-seam', role: 'slider', tabindex: 0, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': `Seam ${i + 1}: ${left()} left, ${right()} right` }, h('span', { class: 'sq-seam-grip' }));
    sm.onfocus = stopSweep;
    sm.onpointerdown = ev => {
      ev.preventDefault(); stopSweep(); sm.setPointerCapture(ev.pointerId); seamUsed();
      const box = seamLayer.getBoundingClientRect();
      const move = (e: PointerEvent) => { stops = moveStop(stops, i, ((e.clientX - box.left) / box.width) * 100, gap()); paintStops(); };
      const end = () => { sm.onpointermove = sm.onpointerup = sm.onpointercancel = sm.onlostpointercapture = null; };
      move(ev); sm.onpointermove = move; sm.onpointerup = sm.onpointercancel = sm.onlostpointercapture = end;
    };
    sm.onkeydown = ev => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(ev.key)) return;
      ev.preventDefault(); stopSweep(); seamUsed();
      const step = (ev.key === 'ArrowLeft' ? -5 : 5) * (ev.shiftKey ? 4 : 1);
      stops = moveStop(stops, i, ev.key === 'Home' ? 0 : ev.key === 'End' ? 100 : stops[i]! + step, gap());
      paintStops();
    };
    return sm;
  }
  /** Lay out the compare bands for a shot: one layer per band, n − 1 seams, a label per band. */
  function setBands(list: { src: BandSource; url: string }[], key: string) {
    const vids = [over, ...extra]; let vi = 0;
    bands = list.map((b, k) => {
      if (k === 0) return { src: b.src, el: video };
      const el = b.src.kind === 'image' ? stillLayer : vids[vi++]!;
      if (el instanceof HTMLImageElement) { if (!el.src.endsWith(b.url)) el.src = b.url; } else if (!el.src.endsWith(b.url)) el.src = b.url;
      el.hidden = false; el.classList.remove('dissolve'); el.style.opacity = '';
      return { src: b.src, el };
    });
    for (const v of vids.slice(vi)) { v.hidden = true; v.pause(); }
    if (!list.some(b => b.src.kind === 'image')) stillLayer.hidden = true;
    seams = list.slice(1).map((_, i) => seamEl(i));
    tags = list.map(b => h('span', { class: `sq-band-tag r-${b.src.role}`, title: b.src.label }, b.src.label));
    seamLayer.replaceChildren(...tags, ...seams, seamHint); seamLayer.hidden = false;
    // A redraw of the same bands keeps the seams where they are (and lets a running sweep finish).
    if (key === bandKey && stops.length === list.length - 1) paintStops(); else { stopSweep(); bandKey = key; sweepOnce(key); }
    follow(); if (!video.paused) for (const v of followers()) void v.play().catch(() => {});
  }
  const followers = () => [over, ...extra].filter(v => !v.hidden);
  // Keep the overlays in step with the main player (which owns the controls).
  const follow = () => { for (const o of followers()) if (Math.abs(o.currentTime - video.currentTime) > 0.06) o.currentTime = Math.min(video.currentTime, o.duration > 0 ? o.duration : video.currentTime); };
  video.addEventListener('play', () => { if (el.hidden) { video.pause(); return; } if (!over.hidden) { follow(); if (over.duration > 0 && video.currentTime >= over.duration) { video.pause(); return; } for (const o of followers()) void o.play().catch(() => {}); } });
  video.addEventListener('pause', () => { for (const o of [over, ...extra]) o.pause(); });
  video.addEventListener('seeked', () => {
    if (!video.paused) { follow(); return; }
    // A single keyboard step can be smaller than the moving playback drift budget.
    for (const o of followers()) if (Math.abs(o.currentTime - video.currentTime) > 0.0005) o.currentTime = Math.min(video.currentTime, o.duration || video.currentTime);
  });
  video.addEventListener('timeupdate', follow);
  video.addEventListener('ratechange', () => { for (const o of followers()) o.playbackRate = video.playbackRate; });
  video.addEventListener('ended', () => { if (!over.hidden) { over.pause(); if (over.duration > 0) over.currentTime = Math.min(video.currentTime, over.duration); } });
  over.addEventListener('ended', () => { if (!over.hidden) { video.pause(); video.currentTime = Math.min(video.currentTime, over.duration); } });
  const compareOff = (keepSweep = false) => {
    if (!keepSweep) stopSweep();
    for (const o of [over, ...extra]) { o.hidden = true; o.pause(); o.style.clipPath = ''; o.classList.remove('dissolve'); }
    stillLayer.hidden = true; seamLayer.hidden = true; bands = []; comparison.hidden = true; overlayOff();
  };

  // ---------- Overlay: the blockout's boxes, leader lines to cast chips, the generated frame dissolving in under them ----------
  const SVG = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(SVG, 'svg'); svg.setAttribute('viewBox', '0 0 1600 900'); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('class', 'sq-ov-svg');
  const ovLayer = h('div', { class: 'sq-ov', hidden: true, 'aria-label': 'Overlay: the objects the shot camera sees, with their cast images and prompt words' });
  ovLayer.append(svg);
  let ov: { s: Shot; items: { id: string; color: string; side: 'l' | 'r'; y: number; g: SVGGElement; rect: SVGRectElement; line: SVGLineElement; dot: SVGCircleElement }[]; cache: Map<number, Box[]>; frame: number; raf: number; tick(): void } | null = null;
  const CHIP_H = 0.17, CHIP_W = 0.2, CHIP_PAD = 0.014;
  const boxesFor = (s: Shot, t: number) => { try { return ctx.boxes?.(s, Math.max(0, Math.min(s.duration, t))) || []; } catch { return []; } };
  function overlayOff() { if (ov) cancelAnimationFrame(ov.raf); ov = null; ovLayer.hidden = true; ovLayer.replaceChildren(svg); svg.replaceChildren(); }
  // Seek and redraw while paused, follow animation frames only during playback.
  const syncOverlay = () => {
    if (!ov) return;
    cancelAnimationFrame(ov.raf); ov.tick();
  };
  for (const event of ['play', 'pause', 'seeked', 'loadedmetadata', 'ended']) video.addEventListener(event, syncOverlay);
  function overlayOn(s: Shot) {
    overlayOff();
    const p = P(), byId = new Map(p.scene.entities.map(e => [e.id, e]));
    const segs = autoPromptSegments(p, s, 'video'), words = (id: string) => segs.find(x => (x as { ids?: string[] }).ids?.includes(id));
    const cast = overlayCast(shotObjects(p, s).map(c => ({ id: c.entity.id, kind: c.entity.kind, lead: c.lead, coverage: c.coverage, hero: words(c.entity.id) ? 2 : objectLooks(p, c.entity.id).length ? 1 : 0 })));
    const ids = new Set(cast.map(c => c.id));
    // Chips are placed once, from where each object sits through the shot; boxes and lines follow every frame.
    const seen = new Map<string, Box>();
    for (const u of [0.5, 0.25, 0.75, 0, 1]) for (const b of boxesFor(s, s.duration * u)) if (ids.has(b.id) && !seen.has(b.id)) seen.set(b.id, b);
    const slots = layoutChips(cast.map(c => seen.get(c.id)).filter(Boolean) as Box[], CHIP_H, 0.04, 0.08);
    const items = slots.map(slot => {
      const e = byId.get(slot.id)!, color = (KIND_COLORS as Record<string, string>)[e.kind] || '#3B5BA9';
      const g = document.createElementNS(SVG, 'g'), rect = document.createElementNS(SVG, 'rect'), line = document.createElementNS(SVG, 'line'), dot = document.createElementNS(SVG, 'circle');
      dot.setAttribute('r', '6'); g.setAttribute('style', `--c:${color}`); g.append(rect, line, dot); svg.append(g);
      const look = objectLooks(p, e.id)[0], seg = words(e.id);
      const chip = h('div', { class: `sq-chip ${slot.side}`, style: `--c:${color};top:${slot.y * 100}%;height:${CHIP_H * 100}%;width:${CHIP_W * 100}%;${slot.side === 'l' ? 'left' : 'right'}:${CHIP_PAD * 100}%` },
        look ? h('img', { src: refUrl(look.file), alt: '', loading: 'lazy' }) : h('span', { class: 'sq-chip-swatch' }),
        h('span', { class: 'sq-chip-t' }, h('b', {}, e.name), h('span', {}, seg ? `“${promptExcerpt(seg.text)}”` : e.kind)));
      chip.onpointerenter = () => g.classList.add('hot'); chip.onpointerleave = () => g.classList.remove('hot');
      ovLayer.append(chip);
      return { id: e.id, color, side: slot.side, y: slot.y, g, rect, line, dot };
    });
    ovLayer.hidden = false;
    const tick = () => {
      if (!ov || el.hidden) return;
      const f = Math.round(Math.min(video.currentTime || 0, s.duration) * 24);
      if (f !== ov.frame) {
        ov.frame = f;
        let list = ov.cache.get(f); if (!list) { list = boxesFor(s, f / 24); ov.cache.set(f, list); }
        const at = new Map(list.map(b => [b.id, b]));
        for (const it of ov.items) {
          const b = at.get(it.id); it.g.style.display = b ? '' : 'none'; if (!b) continue;
          it.rect.setAttribute('x', String(b.x0 * 1600)); it.rect.setAttribute('y', String(b.y0 * 900)); it.rect.setAttribute('width', String((b.x1 - b.x0) * 1600)); it.rect.setAttribute('height', String((b.y1 - b.y0) * 900));
          const [fx, fy] = leaderFrom(b, it.side), cx = it.side === 'l' ? CHIP_PAD + CHIP_W : 1 - CHIP_PAD - CHIP_W;
          it.line.setAttribute('x1', String(fx * 1600)); it.line.setAttribute('y1', String(fy * 900)); it.dot.setAttribute('cx', String(fx * 1600)); it.dot.setAttribute('cy', String(fy * 900)); it.line.setAttribute('x2', String(cx * 1600)); it.line.setAttribute('y2', String((it.y + CHIP_H / 2) * 900));
        }
      }
      ov.raf = !video.paused && !video.ended ? requestAnimationFrame(tick) : 0;
    };
    ov = { s, items, cache: new Map(), frame: -1, raf: 0, tick };
    tick();
  }
  const empty = h('div', { class: 'sq-empty' });
  const abSeg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Version' });
  const caption = h('div', { class: 'sq-caption' });
  const takesBtn = h('button', { class: 'btn sm', type: 'button', title: 'Compare this shot’s takes side by side and pick the winner', onclick: () => { if (selected) ctx.openTakes?.(selected); } }, 'Compare takes');
  const setCaption = (t: string) => { caption.textContent = t; caption.title = t; };
  const comparisonSummary = h('summary');
  const comparisonInfo = h('div', { class: 'sq-comparison-info' });
  const comparisonPosition = h('div', { class: 'sq-comparison-position mono' });
  const comparison = h('details', { class: 'sq-comparison', hidden: true }, comparisonSummary, comparisonInfo, comparisonPosition);
  const position = (label: string, v: HTMLVideoElement) => `${label} ${v.currentTime.toFixed(3)} s${v.duration > 0 && v.currentTime >= v.duration - 0.0005 ? ' · ended' : ''}`;
  const syncPosition = () => { if (comparison.open && !comparison.hidden) comparisonPosition.textContent = `${position('Blockout', video)} / ${position('Generated', over)}`; };
  comparison.ontoggle = syncPosition;
  for (const v of [video, over]) for (const name of ['timeupdate', 'seeked', 'pause', 'ended', 'loadedmetadata']) v.addEventListener(name, syncPosition);
  // Layered media can cover the native controls. Share the same transport with compact layouts.
  const playClip = h('button', { class: 'sq-playclip', type: 'button', 'aria-label': 'Play clip' }, '▶');
  const seekClip = h('input', { class: 'sq-seekclip', type: 'range', min: 0, max: 1000, value: 0, 'aria-label': 'Position in the clip' });
  const clipTime = h('span', { class: 'sq-cliptime mono' });
  const transport = h('div', { class: 'sq-transport', hidden: true }, playClip, seekClip, clipTime);
  const clipEnd = () => Math.min(video.duration || 0, ...followers().map(v => v.duration || Infinity));
  function syncClip() {
    if (transport.hidden) return;
    const duration = clipEnd(), now = Math.min(video.currentTime, duration);
    playClip.textContent = video.paused ? '▶' : '❚❚';
    playClip.setAttribute('aria-label', video.paused ? 'Play clip' : 'Pause clip');
    seekClip.disabled = !duration;
    seekClip.value = String(duration ? Math.round(now / duration * 1000) : 0);
    seekClip.setAttribute('aria-valuetext', `${now.toFixed(2)} of ${duration.toFixed(2)} seconds`);
    clipTime.textContent = `${now.toFixed(2)} / ${duration.toFixed(2)}`;
  }
  function syncControls() {
    transport.hidden = video.hidden || (!ctx.rowTemplate && over.hidden && ovLayer.hidden);
    video.controls = transport.hidden;
    syncClip();
  }
  playClip.onclick = () => {
    if (!video.paused) { video.pause(); return; }
    const end = clipEnd();
    if (end && video.currentTime >= end - 0.0005) { video.currentTime = 0; follow(); }
    void video.play().catch(e => { if (e.name !== 'AbortError' && !el.hidden) toast('Could not play this clip.'); });
  };
  seekClip.oninput = () => { if (clipEnd()) video.currentTime = Number(seekClip.value) / 1000 * clipEnd(); };
  for (const name of ['timeupdate', 'play', 'pause', 'seeked', 'ended', 'emptied', 'loadedmetadata']) video.addEventListener(name, syncClip);
  for (const v of [over, ...extra]) v.addEventListener('loadedmetadata', syncClip);
  for (const v of extra) v.addEventListener('ended', () => {
    if (!v.hidden) { video.pause(); video.currentTime = Math.min(video.currentTime, v.duration); }
  });
  const playSeqBtn = h('button', { class: 'btn sq-playcut', type: 'button' }, '▶ Play cut');
  const exportBtn = h('button', { class: 'btn camera', type: 'button' }, 'Export film');
  const exportStatus = h('div', { class: 'status-line', role: 'status' });
  const exportsList = h('div', { class: 'sq-exports' });
  const totals = h('span', { class: 'muted mono' });
  // The viewer sits on top at the full content width; the shot rows follow below it.
  const el = h('section', { class: 'sequence', hidden: true, 'aria-label': 'Cut' },
    h('div', { class: 'sq-main' },
      h('aside', { class: 'sq-viewer' },
        h('div', { class: 'sq-screen' }, video, stillLayer, over, ...extra, ovLayer, seamLayer, empty, transport),
        h('div', { class: 'sq-ctl' },
          h('div', { class: 'sq-vbar' }, abSeg, takesBtn, caption), comparison,
          h('div', { class: 'sq-vbar sq-playbar' }, playSeqBtn, totals),
          h('div', { class: 'sq-export' }, h('div', { class: 'sq-vbar' }, exportBtn, h('span', { class: 'note' }, '1280×720 · 24 fps · H.264 · silent · in cut order')), exportStatus, exportsList))),
      h('div', { class: 'sq-toolbar' },
        h('label', { class: 'sq-pickall' }, pickAll, 'All'),
        h('label', { class: 'sq-model' }, 'Video model', modelSel),
        h('label', { class: 'sq-pickall', title: 'Send the image of every cast member the shot camera sees (plus environment, style and key frame) with the request' }, useRefs, 'Send cast images'), quoteBtn, h('span', { style: 'flex:1' }), allReady, renderAllBtn),
      banner, batch, board));

  // ---------- Board ----------
  let dragFrom = -1;
  let boardRevision = 0, boardPending = false;
  const trimInputs = new WeakSet<HTMLInputElement>();
  function row(s: Shot, i: number) {
    const p = P(), c = clipFor(s), inCut = !!c, a = media(s, c), job = activeJob(s), b = blockout(s), res = results(s);
    const thumb = h('canvas', { width: 160, height: 90, title: a?.kind === 'workflow-result' ? `The version in the cut: ${(a.source.workflow || 'generated').split(' ·')[0]}` : 'The blockout' });
    // The thumbnail shows the version the cut plays: a generated frame when there is one, else the blockout.
    const cached = a?.kind === 'workflow-result' ? frames.get(a.id) : undefined;
    if (cached instanceof HTMLCanvasElement) thumb.getContext('2d')?.drawImage(cached, 0, 0);
    else {
      const revision = boardRevision, epoch = openEpoch, projectId = p.id;
      const current = () => epoch === openEpoch && revision === boardRevision && P().id === projectId && thumb.isConnected;
      requestAnimationFrame(() => {
        if (!current()) return;
        try { thumb.getContext('2d')!.drawImage(ctx.thumbnail(s, 160, 90), 0, 0); } catch {}
        if (a?.kind === 'workflow-result') void frameOf(a).then(f => { if (f && current()) thumb.getContext('2d')?.drawImage(f, 0, 0); });
      });
    }
    const pick = h('input', { type: 'checkbox', disabled: busy, checked: picked.has(s.id), 'aria-label': `Select shot ${i + 1} for generation` });
    pick.onchange = () => { pick.checked ? picked.add(s.id) : picked.delete(s.id); syncPickAll(); };
    // A starter's bundled clip is not this shot's own blockout (generating makes that first), but it is not missing either.
    const bundled = !s.render && starterBlockout(p, s);
    const bState = !s.render ? (bundled ? ['none', bundled.fresh === false ? 'Starter blockout · older' : 'Starter blockout'] : ['missing', 'No blockout']) : fresh(s) ? ['ok', 'Blockout ready'] : ['stale', 'Blockout changed', why(s, 'blockout')];
    const older = a?.kind === 'workflow-result' && videoStale(p, s, a);
    const gState = job ? ['run', `Generating · ${job.status}`] : res.length ? (older ? ['stale', `${res.length} generated · older`, why(s, 'video', a!.id)] : ['ok', `${res.length} generated`]) : ['none', 'Not generated'];
    // Choosing a generated take makes it the shot's winner (the Take lab's choice too); a blockout is a cut-only choice.
    const repeated = (p.edit?.clips || []).filter(x => x.shotId === s.id).length > 1;
    const last = inCut && (p.edit?.clips?.length || p.shots.length) === 1;
    const win = winner(s), playing = c?.assetId || win?.id || '';
    const version = h('select', { class: 'field', 'aria-label': `Version of shot ${i + 1} in the cut`, title: 'The take the cut plays. Choosing a generated take makes it the shot’s winner (★); Newest follows the latest one.', disabled: !inCut || repeated },
      h('option', { value: '', selected: !playing }, 'Newest'),
      ...res.map((x, k) => {
        // No camera glyph in the text (the badge beside the picker shows it, labelled); the full description is the label and tooltip.
        const cam = cameraOf(x), model = (x.source.workflow || '').split(' ·')[0], said = [`Take ${res.length - k}`, model, win?.id === x.id ? 'winner' : '', cam ? CAMERA_SOURCE_LABELS[cam] : ''].filter(Boolean).join(' · ');
        return h('option', { value: x.id, selected: playing === x.id, title: said, 'aria-label': said }, `${win?.id === x.id ? '★ ' : ''}Take ${res.length - k} · ${model}`);
      }),
      ...renders(s).map(x => h('option', { value: x.id, selected: c?.assetId === x.id }, `Blockout v${x.version ?? 1}`)));
    version.onchange = () => {
      const v = version.value;
      if (renders(s).some(x => x.id === v)) { void writeCut(s, k => { k.assetId = v; k.in = 0; k.out = null; }, 'Choose version'); return; }
      const { redo, undo } = winnerOps(P(), s, v || null);
      void ctx.runEntry({ label: v ? 'Choose winning take' : 'Follow the newest take', redo, undo });
    };
    const dur = a?.duration || 0;
    const trim = (which: 'in' | 'out') => {
      const input = h('input', { class: 'field mono', type: 'number', min: 0, max: dur, step: 1 / 24, value: which === 'in' ? (c?.in || 0).toFixed(2) : (c?.out ?? dur).toFixed(2), disabled: !inCut || !a || repeated, 'aria-label': `${which === 'in' ? 'In' : 'Out'} point of shot ${i + 1}` });
      trimInputs.add(input);
      input.onblur = () => queueMicrotask(() => { if (boardPending) drawBoard(); });
      input.onchange = () => {
        const v = Number(input.value), start = which === 'in' ? v : c?.in ?? 0, end = which === 'out' ? v : c?.out || dur;
        if (!input.value.trim() || !Number.isFinite(v) || v < 0 || v > dur + 0.005 || Math.min(dur, end) - start < 1 / 24) {
          input.value = (which === 'in' ? c?.in ?? 0 : c?.out || dur).toFixed(2);
          toast('Trim must stay inside the clip and leave at least one frame. Previous trim kept.', true); return;
        }
        void writeCut(s, k => { if (which === 'in') k.in = v; else k.out = v >= dur - 0.005 ? null : v; }, 'Trim');
      };
      return input;
    };
    const include = h('button', { class: 'btn sm' + (inCut ? ' on' : ''), type: 'button', 'aria-pressed': String(inCut), disabled: last || repeated,
      title: repeated ? 'Multiple clips use this shot. Their versions and trims are preserved.' : last ? 'Include another shot before removing the last clip.' : inCut ? 'Leave this shot out of the cut' : 'Include this shot' },
      repeated ? 'Multiple clips' : last ? 'Last clip' : inCut ? 'In cut' : 'Excluded');
    include.onclick = () => void writeCut(s, 'toggle', inCut ? 'Leave shot out of cut' : 'Include shot in cut');
    const move = (d: -1 | 1) => h('button', { class: 'btn ghost sm icon', type: 'button', disabled: i + d < 0 || i + d >= p.shots.length, 'aria-label': d < 0 ? 'Move earlier' : 'Move later', onclick: (ev: Event) => { ev.stopPropagation(); void reorder(i, i + d); } }, d < 0 ? '↑' : '↓');
    const trimIn = trim('in'), trimOut = trim('out'), moveUp = move(-1), moveDown = move(1), open = h('button', { class: 'btn ghost sm', type: 'button', title: 'Open this shot in the scene', onclick: (ev: Event) => { ev.stopPropagation(); ctx.openShot(s.id); } }, 'Open');
    // [live-progress] A new version's progress, separate from the version selected for the cut.
    const progress = job ? progressSlot(p.id, 'generation', job.id, `Shot ${i + 1} new version`, 'cut') : null;
    if (ctx.rowTemplate) {
      // [mobile] The shot sheet's way into the Take lab: same opener and same rule as the viewer's Compare takes.
      const takes = ctx.openTakes && (res.length || s.references.some(r => r.role === 'frame')) ? h('button', { class: 'btn sm', type: 'button', title: 'Compare this shot’s takes side by side and pick the winner', onclick: (ev: Event) => { ev.stopPropagation(); ctx.openTakes?.(s.id); } }, 'Compare takes') : null;
      return ctx.rowTemplate({ s, i, count: p.shots.length, on: s.id === selected, inCut, thumb, pick, version, trimIn, trimOut, include, moveUp, moveDown, open, bState, gState, progress, takes, select: () => select(s.id), reorder });
    }
    const el = h('div', { class: 'sq-row' + (s.id === selected ? ' on' : '') + (inCut ? '' : ' out'), role: 'listitem', draggable: true, tabindex: 0, 'aria-label': `Shot ${i + 1} ${s.title}` },
      h('span', { class: 'sq-grip', title: 'Drag to reorder', 'aria-hidden': 'true' }, '⋮⋮'), pick,
      h('span', { class: 'sq-num mono' }, String(i + 1).padStart(2, '0')),
      thumb,
      h('div', { class: 'sq-title' }, h('strong', { title: s.title }, s.title), h('span', { class: 'muted', title: a ? `The cut uses the ${a.kind === 'workflow-result' ? 'generated video' : 'blockout'}` : '' }, `${s.duration}s${a ? ` · cut uses ${a.kind === 'workflow-result' ? 'generated' : 'blockout'}` : ''}`), castLine(s)),
      h('div', { class: 'sq-cell' }, h('span', { class: `sq-st ${bState[0]}`, ...(bState[2] ? { title: bState[2] } : {}) }, bState[1]),
        h('div', { class: 'sq-acts' },
          b ? h('button', { class: 'btn sm', type: 'button', 'aria-label': `Play the blockout of shot ${i + 1}`, title: 'Play the blockout', onclick: (ev: Event) => { ev.stopPropagation(); select(s.id, 'blockout'); } }, '▶') : null,
          h('button', { class: 'btn sm', type: 'button', disabled: busy, 'aria-label': `${s.render ? 'Remake' : 'Make'} blockout · shot ${i + 1}`, onclick: (ev: Event) => { ev.stopPropagation(); void renderShots([s]); } }, s.render ? 'Remake blockout' : 'Make blockout'))),
      h('div', { class: 'sq-cell' }, h('span', { class: `sq-st ${gState[0]}`, ...(gState[2] ? { title: gState[2] } : {}) }, gState[1]), progress,
        h('div', { class: 'sq-acts' },
          res.length ? h('button', { class: 'btn sm', type: 'button', 'aria-label': `Play the generated video of shot ${i + 1}`, title: 'Play the generated video', onclick: (ev: Event) => { ev.stopPropagation(); select(s.id, 'generated'); } }, '▶') : null,
          h('button', { class: 'btn sm', type: 'button', disabled: busy || !!job || !modelSel.value, title: 'Review this shot’s model, inputs and cost before generating', 'aria-label': `Quote shot ${i + 1}`, onclick: (ev: Event) => { ev.stopPropagation(); picked = new Set([s.id]); void quote(); } }, 'Quote'))),
      h('div', { class: 'sq-cell sq-cut' }, h('div', { class: 'sq-ver' }, version, camGlyph(a)), h('div', { class: 'sq-trim' }, trimIn, h('span', { class: 'muted' }, '→'), trimOut)),
      h('div', { class: 'sq-side' }, include, h('div', { class: 'sq-move' }, moveUp, moveDown), open));
    el.onclick = ev => { if ((ev.target as HTMLElement).closest('input,select,button')) return; select(s.id); };
    el.onkeydown = ev => { if (ev.target !== el) return; if (ev.key === 'Enter') select(s.id); if (ev.altKey && (ev.key === 'ArrowUp' || ev.key === 'ArrowDown')) { ev.preventDefault(); void reorder(i, i + (ev.key === 'ArrowUp' ? -1 : 1)); } };
    el.ondragstart = ev => { dragFrom = i; ev.dataTransfer?.setData('text/plain', String(i)); el.classList.add('dragging'); };
    el.ondragend = () => { dragFrom = -1; el.classList.remove('dragging'); };
    el.ondragover = ev => { ev.preventDefault(); el.classList.add('drop'); };
    el.ondragleave = () => el.classList.remove('drop');
    el.ondrop = ev => { ev.preventDefault(); el.classList.remove('drop'); if (dragFrom >= 0 && dragFrom !== i) void reorder(dragFrom, i); dragFrom = -1; };
    return el;
  }
  /** A generated version's mid-clip frame at 160×90 (cover), decoded once per version. */
  const frames = new Map<string, HTMLCanvasElement | Promise<HTMLCanvasElement | null>>();
  const frameJobs = new Set<() => void>();
  function frameOf(a: Asset): Promise<HTMLCanvasElement | null> {
    const hit = frames.get(a.id); if (hit) return Promise.resolve(hit);
    const job = new Promise<HTMLCanvasElement | null>(resolve => {
      const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.playsInline = true;
      const epoch = openEpoch, projectId = P().id;
      let settled = false;
      const cancel = () => done(null);
      const done = (c: HTMLCanvasElement | null) => { if (settled) return; settled = true; frameJobs.delete(cancel); v.onloadedmetadata = v.onseeked = v.onerror = null; v.removeAttribute('src'); v.load(); if (c) frames.set(a.id, c); else frames.delete(a.id); resolve(c); };
      frameJobs.add(cancel);
      const current = () => !el.hidden && epoch === openEpoch && P().id === projectId;
      v.onloadedmetadata = () => { if (!current()) { done(null); return; } v.currentTime = Math.max(0, (v.duration || a.duration || 0) / 2); };
      v.onseeked = () => {
        if (!current()) { done(null); return; }
        const c = document.createElement('canvas'); c.width = 160; c.height = 90;
        const k = Math.max(160 / (v.videoWidth || 160), 90 / (v.videoHeight || 90)), w = (v.videoWidth || 160) * k, hh = (v.videoHeight || 90) * k;
        try { c.getContext('2d')!.drawImage(v, (160 - w) / 2, (90 - hh) / 2, w, hh); done(c); } catch { done(null); }
      };
      v.onerror = () => done(null);
      v.src = ctx.assetUrl(a);
    });
    frames.set(a.id, job);
    return job;
  }
  // Who is in the shot, and which cast images will be sent with the video request.
  function castLine(s: Shot) {
    const cast = shotCast(P(), s).filter(c => c.entity.kind !== 'environment');
    const refs = useRefs.checked && modelSel.value ? plannedReferences(P(), s, gen, modelSel.value) : [];
    // Only flag objects big enough in frame to matter.
    const missing = cast.filter(c => (c.lead || c.coverage >= 0.15) && !objectLooks(P(), c.entity.id).length).map(c => c.entity.name);
    return h('span', { class: 'sq-cast' },
      refs.length ? refStrip(refs.map(r => ({ file: r.ref.file, name: r.ref.name, label: r.label, role: r.role }))) : null,
      h('span', { class: 'muted', title: cast.map(c => `${c.entity.name} · ${Math.round(c.coverage * 100)}% of frame`).join('\n') }, cast.length ? `In shot: ${cast.slice(0, 4).map(c => c.entity.name).join(', ')}${cast.length > 4 ? ` +${cast.length - 4}` : ''}` : 'No objects in frame'),
      missing.length ? h('span', { class: 'sq-nolook', title: `${missing.join(', ')} ${missing.length === 1 ? 'has' : 'have'} no cast image yet — open Cast images in the Library to make one` }, `${missing.length} without a cast image`) : null);
  }
  async function reorder(from: number, to: number) {
    const p = P(); if (to < 0 || to >= p.shots.length) return;
    const before = p.shots.map(s => s.id), ids = [...before]; const [m] = ids.splice(from, 1); ids.splice(to, 0, m);
    const cutBefore = structuredClone(p.edit?.clips || []);
    // Only a cut following storyboard order moves with it. Preserve an explicit timeline.
    const cut = p.edit?.clips?.length && !customOrder() ? ids.flatMap(id => p.edit!.clips.filter(c => c.shotId === id)) : null;
    await ctx.runEntry({ label: 'Reorder shots', redo: [{ op: 'reorder_shots', ids }, ...(cut ? [{ op: 'set_edit', clips: cut }] : [])], undo: [{ op: 'reorder_shots', ids: before }, ...(cut ? [{ op: 'set_edit', clips: cutBefore }] : [])] });
  }
  const syncPickAll = () => { const n = P().shots.length; pickAll.checked = picked.size === n; pickAll.indeterminate = picked.size > 0 && picked.size < n; quoteBtn.textContent = picked.size ? `Quote ${picked.size} shot${picked.size === 1 ? '' : 's'}${estShots()}` : 'Quote selected'; quoteBtn.disabled = busy || !picked.size || !modelSel.value; quoteBtn.title = picked.size ? 'Estimate the cost of the ticked shots. Nothing is sent until you approve.' : 'Tick shots on the board (or All) to quote them'; };
  pickAll.onchange = () => { picked = pickAll.checked ? new Set(P().shots.map(s => s.id)) : new Set(); draw(); };

  // ---------- Viewer ----------
  let seq: { list: { s: Shot; a: Asset; c: EditClip }[]; i: number } | null = null;
  // An explicit preview may be newer than the take pinned in the cut. Never change that choice.
  let previewBlockout: string | undefined;
  let pinned: Asset | null = null; // an export being watched
  function select(id: string, v?: typeof view) { previewBlockout = undefined; selected = id; pinned = null; if (v) view = v; stopSeq(); draw(); revealViewer(); }
  /** Picking a shot further down the board brings the viewer back into view. */
  function revealViewer() {
    const main = el.querySelector<HTMLElement>('.sq-main'), screen = el.querySelector<HTMLElement>('.sq-screen');
    if (!main || !screen) return;
    if (screen.getBoundingClientRect().top < main.getBoundingClientRect().top - 8) main.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  function watchExport(a: Asset) { compareOff(); stopSeq(); selected = ''; pinned = a; abSeg.replaceChildren(); abSeg.hidden = true; takesBtn.hidden = true; setCaption(`Export v${a.version ?? 1} · ${a.source.clips?.length ?? 0} clip${a.source.clips?.length === 1 ? '' : 's'} · ${sec(a.duration)}`); show(a); revealViewer(); void video.play().catch(() => {}); drawBoard(); }
  let shownId = '';
  // Returns true when a different video was loaded (so callers only restart playback then).
  function show(a: Asset | null, from = 0, msg = '', force = true) {
    if (!a) { shownId = ''; video.removeAttribute('src'); video.load(); video.hidden = true; empty.hidden = false; empty.textContent = msg; syncControls(); return false; }
    video.hidden = false; empty.hidden = true;
    const changed = shownId !== a.id; shownId = a.id;
    const url = ctx.assetUrl(a); if (!video.src.endsWith(url)) video.src = url;
    if (changed || force) video.currentTime = from;
    syncControls();
    return changed || force;
  }
  function drawViewer(autoplay = true) {
    const p = P(), s = p.shots.find(x => x.id === selected);
    if (seq || pinned) return;
    abSeg.hidden = !s;
    takesBtn.hidden = !s || !ctx.openTakes || (!results(s).length && !s.references.some(r => r.role === 'frame'));
    if (!s) { compareOff(); abSeg.replaceChildren(); setCaption(''); show(null, 0, 'Pick a shot to watch it, or play the whole cut.'); return; }
    // Playback follows the shared cut resolver — masked edits never win via implicit newest.
    const cutMedia = media(s);
    const generated = (cutMedia?.kind === 'workflow-result' ? cutMedia : null) || winner(s) || results(s).find(automaticCutEligible) || null;
    const b = blockout(s);
    if (view !== 'blockout' && !generated && b) view = 'blockout';
    if (view === 'blockout' && !b && generated) view = 'generated';
    if (view === 'overlay' && !b) view = generated ? 'generated' : 'blockout';
    const TITLES = { blockout: 'The blockout this shot was made from', generated: 'The version in the cut', compare: 'Blockout, start still and every generated version, split by draggable seams', overlay: 'Boxes around what the shot camera sees, linked to each cast image and its words in the prompt; the generated frame fades in under them' };
    const returnFocus = Array.from(abSeg.children).some(node => node === document.activeElement);
    const versions = (['blockout', 'generated', 'compare', 'overlay'] as const).map(k => h('button', { type: 'button', role: 'radio', 'aria-checked': String(view === k), tabindex: view === k ? 0 : -1, class: view === k ? 'on' : '', title: TITLES[k], disabled: k === 'blockout' || k === 'overlay' ? !b : !generated, onclick: () => { previewBlockout = undefined; view = k; drawViewer(); } }, k === 'blockout' ? 'Blockout' : k === 'compare' ? 'Compare' : k === 'overlay' ? 'Overlay' : 'Generated'));
    abSeg.replaceChildren(...versions);
    abSeg.onkeydown = groupKey;
    if (returnFocus) versions.find(b => !b.disabled && b.tabIndex === 0)?.focus({ preventScroll: true });
    const c = clipFor(s), chosen = c?.assetId ? videos(s).find(x => x.id === c.assetId) : null;
    const genPick = chosen?.kind === 'workflow-result' ? chosen : generated;
    const explicit = previewBlockout && view === 'blockout' ? renders(s).find(x => x.id === previewBlockout) : null;
    const bPick = explicit || (view === 'compare' || view === 'overlay' ? comparisonSource(renders(s), genPick || null) || (view === 'overlay' ? b : null) : chosen?.kind === 'camera-render' ? chosen : b);
    const a = view === 'generated' ? genPick : bPick;
    compareOff(view === 'compare' && !!genPick && !!bPick);
    if (view === 'compare' && genPick && bPick) {
      // Versions made from this blockout (others would not line up), the newest per model first.
      const same = results(s).filter(x => x.id === genPick.id || x.source.sourceAssetId === bPick.id);
      const ordered = [genPick, ...same.filter(x => x.id !== genPick.id)];
      const start = [...(s.references || [])].reverse().find(r => r.role === 'frame' && (r.note === 'key frame start' || !r.note)) || null;
      const list = compareBands(bPick, start, ordered.map(x => ({ id: x.id, createdAt: x.id === genPick.id ? '9999' : x.createdAt, source: x.source })));
      const sources = new Map([bPick, ...ordered].map(a => [a.id, a]));
      setBands(list.map(src => ({ src, url: src.role === 'still' ? refUrl(start!.file) : ctx.assetUrl(sources.get(src.id)!) })), `${s.id}:${list.map(x => x.id).join()}`);
      comparison.hidden = false;
      const timings = list.filter(x => x.kind === 'video').map(x => sources.get(x.id)?.duration).filter((d): d is number => !!d);
      comparisonSummary.textContent = new Set(timings).size > 1
        ? `Compare stops at ${Math.min(...timings).toFixed(2)} s · Clip details` : 'Clip details';
      const task = gen.jobs.find(j => j.id === genPick.source.jobId)?.definition?.task;
      comparisonInfo.textContent = bands.map(b => b.src.label).join(' · ') + '\n' + comparisonFacts(bPick, genPick) + (task === 'first-frame' ? '\nThis model animates between your start and end stills; it did not see the camera move.' : '');
      syncPosition();
    } else if (view === 'overlay' && bPick) {
      if (genPick) { const url = ctx.assetUrl(genPick); if (!over.src.endsWith(url)) over.src = url; over.hidden = false; over.classList.add('dissolve'); follow(); if (!video.paused) void over.play().catch(() => {}); }
      overlayOn(s);
    }
    const model = (x: Asset) => (x.source.workflow || 'generated').split(' ·')[0];
    setCaption(`Shot ${no(p, s.id)} · ${s.title}${view === 'compare' && genPick ? ` · ${bands.length ? bands.map(x => x.src.label).join(' · ') : model(genPick)}${bPick ? '' : ' · original source unavailable'}` : view === 'overlay' && bPick ? ` · overlay on blockout v${bPick.version ?? 1}${genPick ? ` → ${model(genPick)}` : ''}` : a ? ` · ${a.kind === 'workflow-result' ? model(a) : `blockout v${a.version ?? 1}`} · ${sec(a.duration)}` : ''}`);
    if (show(a || null, 0, view === 'compare' ? 'The blockout this video was made from is no longer available. A newer blockout is not swapped in.' : view === 'generated' ? 'No generated video yet.' : 'No blockout yet. Use Make blockout on the board.', false) && a && autoplay) void video.play().catch(() => {});
  }
  // timeupdate may arrive several frames late and animation frames can be throttled.
  // Schedule one boundary from the media clock. Re-check after stalls, seeks and speed changes.
  let trimTimer = 0;
  const cancelTrim = () => { if (trimTimer) window.clearTimeout(trimTimer); trimTimer = 0; };
  function syncTrim() {
    cancelTrim();
    if (!seq || video.paused || el.hidden || video.seeking || video.playbackRate <= 0) return;
    const x = seq.list[seq.i];
    if (!x || x.c.out == null || x.c.out >= (x.a.duration ?? Infinity)) return;
    const left = x.c.out - video.currentTime;
    if (left <= 0.005) { playAt(seq.i + 1); return; }
    trimTimer = window.setTimeout(syncTrim, Math.max(10, 1000 * left / video.playbackRate));
  }
  for (const name of ['playing', 'seeked', 'ratechange']) video.addEventListener(name, syncTrim);
  for (const name of ['pause', 'seeking', 'waiting']) video.addEventListener(name, cancelTrim);
  function stopSeq() { if (!seq) return; cancelTrim(); seq = null; video.pause(); drawExports(); }
  function playAt(i: number) {
    if (!seq) return;
    cancelTrim();
    seq.i = i; const x = seq.list[i];
    if (!x) { stopSeq(); drawViewer(false); return; }
    if (selected !== x.s.id) {
      const index = (id: string) => P().shots.findIndex(s => s.id === id);
      board.children[index(selected)]?.classList.remove('on');
      selected = x.s.id;
      board.children[index(selected)]?.classList.add('on');
    }
    setCaption(`Cut · ${i + 1} / ${seq.list.length} · Shot ${no(P(), x.s.id)} ${x.s.title}`);
    compareOff(); abSeg.replaceChildren(); show(x.a, x.c.in || 0); void video.play().catch(() => {});
  }
  playSeqBtn.onclick = () => {
    if (seq) { stopSeq(); drawViewer(false); return; }
    const { list, missing, invalid } = timeline();
    if (!list.length) { toast(exportBtn.title || 'No playable clips yet', true); return; }
    if (missing || invalid) toast('Playing available clips only. Resolve missing media and trims before exporting.');
    pinned = null; abSeg.hidden = true; takesBtn.hidden = true; seq = { list, i: 0 };
    playSeqBtn.textContent = '❚❚ Stop'; playSeqBtn.title = 'Stop playback'; playAt(0); revealViewer();
  };
  video.ontimeupdate = () => { if (seq && !trimTimer && !video.ended) syncTrim(); };
  video.onended = () => { if (seq && video.ended) playAt(seq.i + 1); };
  function drawExports() {
    const p = P(), { list, total, missing, invalid, count } = timeline();
    const grey = list.filter(x => x.a.kind !== 'workflow-result').length;
    const reason = invalid ? `Check the trim on ${invalid} clip${invalid === 1 ? '' : 's'}. Leave at least one frame.`
      : missing ? `Make a blockout for every shot in the cut first (${missing} missing)` : list.length ? '' : 'Nothing in the cut yet';
    totals.textContent = `${list.length} of ${count} clip${count === 1 ? '' : 's'} · ${total.toFixed(2)}s${missing ? ` · ${missing} missing` : ''}${invalid ? ` · ${invalid} invalid trim` : ''}${grey ? ` · ${grey} blockout${grey === 1 ? '' : 's'}` : ''}`;
    playSeqBtn.disabled = !seq && !list.length;
    if (!seq) {
      const partial = list.length > 0 && !!reason;
      playSeqBtn.textContent = partial ? '▶ Play available' : '▶ Play cut';
      playSeqBtn.title = partial ? 'Skip missing media and invalid trims for preview only' : reason || 'Play the cut in export order';
    }
    exportBtn.disabled = busy || !!reason;
    exportBtn.title = reason || (grey ? `The film includes ${grey} blockout${grey === 1 ? '' : 's'} and has no sound.` : 'The film has no sound.');
    ctx.onExportState?.({ ok: !reason, busy, reason });
    const edits = (p.assets || []).filter(a => a.kind === 'edit').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    exportsList.replaceChildren(...(edits.length ? [h('span', { class: 'eyebrow' }, 'Exports')] : []), ...edits.slice(0, 4).map(a => h('div', { class: 'sq-exp' },
      h('button', { class: 'btn ghost sm', type: 'button', 'aria-label': `Play export v${a.version ?? 1}`, onclick: () => watchExport(a) }, '▶'),
      h('span', {}, `v${a.version ?? 1} · ${a.source.clips?.length ?? 0} clip${a.source.clips?.length === 1 ? '' : 's'} · ${sec(a.duration)}`),
      h('span', { class: 'muted' }, new Date(a.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })),
      h('a', { class: 'btn sm', href: ctx.assetUrl(a), download: `${p.title}-v${a.version ?? 1}.mp4` }, 'Download'))));
  }
  exportBtn.onclick = async () => {
    busy = true; draw(); exportStatus.className = 'status-line'; exportStatus.textContent = 'Exporting with FFmpeg…';
    try {
      const r = await api('director/edit-export', { projectId: P().id });
      ctx.apply(r.project);
      exportStatus.textContent = `Exported v${r.asset.version}: ${sec(r.asset.duration)} · ${r.asset.frameCount} frames · ${r.asset.width}×${r.asset.height}.`;
      watchExport(r.asset);
    } catch (e) { exportStatus.className = 'status-line err'; exportStatus.textContent = (e as Error).message; }
    finally { busy = false; draw(); }
  };

  // ---------- Blockout renders ----------
  async function renderShots(list: Shot[]) {
    if (!list.length) { toast('Every blockout is up to date'); return; }
    busy = true; draw();
    const bar = h('i'), status = h('span');
    batch.hidden = false; batch.replaceChildren(h('div', { class: 'sq-batch-head' }, h('strong', {}, `Making ${list.length} blockout${list.length === 1 ? '' : 's'}`), status), h('div', { class: 'progress' }, bar));
    try {
      for (const [k, s] of list.entries()) {
        const label = `Shot ${no(P(), s.id)} ${s.title}`;
        await ctx.capture(s, { onStatus: t => { status.textContent = `${label} · ${t}`; }, onFrame: (_u, i, n) => { status.textContent = `${label} · frame ${i + 1}/${n}`; bar.style.width = `${((k + (i + 1) / n) / list.length) * 100}%`; } });
      }
      batch.hidden = true; toast(`Made ${list.length} blockout${list.length === 1 ? '' : 's'}`);
    } catch (e) { batch.replaceChildren(h('p', { class: 'status-line err' }, (e as Error).message)); }
    finally { busy = false; draw(); }
  }
  renderAllBtn.onclick = () => void renderShots(P().shots.filter(s => !fresh(s)));

  // ---------- Batch generation: quote → one approval → submit one at a time ----------
  const choice = () => videoChoices(gen);
  let genPending: { epoch: number; projectId: string; promise: Promise<void> } | null = null;
  function loadGen(): Promise<void> {
    const epoch = openEpoch, projectId = P().id;
    if (el.hidden) return Promise.resolve();
    if (genPending?.epoch === epoch && genPending.projectId === projectId) return genPending.promise;
    const pending = { epoch, projectId, promise: Promise.resolve() };
    pending.promise = (async () => {
      try {
        const next = await api('generation');
        if (el.hidden || epoch !== openEpoch || P().id !== projectId) return;
        gen = next;
        const keep = modelSel.value;
        modelSel.onchange = () => syncPickAll();
        modelSel.replaceChildren(...choice().map(d => h('option', { value: d.id }, `${modelLabel(d)}${referenceCapacity(gen, d.id) ? ` · up to ${referenceCapacity(gen, d.id)} images` : ''}`)));
        if (keep && choice().some(d => d.id === keep)) modelSel.value = keep;
      } catch { /* optional generation status */ }
      finally { if (genPending === pending) genPending = null; }
    })();
    genPending = pending;
    return pending.promise;
  }
  // Keep the exact binding for approval. The server revalidates its fingerprint before dispatch.
  // Like the server batch plan: a shot without a current End still animates its start still alone, and the quote table shows
  // that shot's camera as "from still (approximate)" before anything is approved.
  const bindAndQuote = (s: Shot) => prepareShotVideo({ project: P(), shot: s, st: gen, definitionId: modelSel.value, useReferences: useRefs.checked, startOnly: true });
  async function quote() {
    const p = P(), shots = p.shots.filter(s => picked.has(s.id));
    if (busy || !shots.length || el.hidden) return;
    const revision = p.revision, epoch = openEpoch, references = useRefs.checked;
    const current = () => !el.hidden && openEpoch === epoch && p.id === P().id;
    busy = true; draw();
    batch.hidden = false; batch.replaceChildren(h('p', { class: 'status-line' }, 'Preparing each shot…'));
    try {
      const id = modelSel.value, def = choice().find(d => d.id === id);
      if (!def) throw Error('Select a video model before quoting.');
      quoted = [];
      // Only what changed (shared/regen.mjs videoVerdict, as the batch decides): each row says whether a take already matches.
      const verdictOf = (s: Shot) => videoVerdict(p, s, { def, definitions: [...gen.presets, ...gen.definitions] });
      for (const s of shots) {
        if (!current()) return;
        if (!s.render || !fresh(s)) { quoted.push({ shot: s, est: null, ok: false, issue: s.render ? 'Blockout changed — make it again first' : 'Make the blockout first' }); continue; }
        if (activeJob(s)) { quoted.push({ shot: s, est: null, ok: false, issue: 'Already generating' }); continue; }
        try {
          const { job, request, est, refs, cameraSource, def: actual, seconds } = await bindAndQuote(s);
          const free = job.quote?.status === 'known' && job.quote.amount === 0;
          const price = job.quote?.estimate ?? est;
          const cost = free ? 0 : Number.isFinite(price) && price > 0 ? price : null;
          const issue = !job.validation?.compatible ? (job.validation?.issues || []).map((x: any) => x.message).slice(0, 2).join('; ') || 'Not compatible'
            : !request.requestId || !request.workflowBindingId || !job.fingerprint || job.id !== request.requestId ? 'Incomplete quote. Prepare again.'
            : cost == null && shots.length > 1 ? 'No estimate. Quote this shot separately.' : undefined;
          const key = videoKey(p, s, { def: actual, cameraSource }).key;
          quoted.push({ shot: s, est: cost, refs, cameraSource, verdict: verdictOf(s), ok: !issue, issue,
            prepared: { request, fingerprint: job.fingerprint, free, def: actual, seconds, key, sourceId: s.render.assetId } });
        } catch (e) {
          let msg = (e as Error).message; const lim = def.constraints?.sourceVideo?.duration;
          if (/duration/.test(msg) && lim) msg = `Needs a ${lim.min}–${Math.floor(lim.max)} s shot (this is ${s.duration} s)`;
          quoted.push({ shot: s, est: null, ok: false, issue: msg });
        }
      }
      if (!current()) return;
      if (P().revision !== revision || modelSel.value !== id || useRefs.checked !== references) throw Error('Inputs changed during preparation. Quote again. Nothing submitted.');
      drawQuote(def, id);
    } catch (e) { if (current()) batch.replaceChildren(h('p', { class: 'status-line err' }, (e as Error).message)); }
    finally {
      busy = false; draw();
      if (current()) {
        batch.scrollIntoView({ block: 'start' });
        refocus(batch);
      }
      else { quoted = []; batch.hidden = true; }
    }
  }
  quoteBtn.onclick = () => void quote();
  function drawQuote(def: Def, id: string) {
    const ready = quoted.filter(q => q.ok), total = ready.reduce((t, q) => t + (q.est ?? 0), 0), unknownCost = ready.some(q => q.est == null);
    const approve = h('input', { type: 'checkbox' }), unknown = h('input', { type: 'checkbox' });
    const snapshot = quoted, { id: projectId, revision } = P(), references = useRefs.checked;
    const free = ready.every(q => q.prepared?.free);
    const blocked = !free && !gen.paidExecutionEnabled;
    let dispatched = false;
    const max = h('input', { class: 'field mono', type: 'number', min: 0, step: 0.01, value: (Math.ceil(total * 1.5 * 100) / 100 || 1).toFixed(2), style: 'width:84px', 'aria-label': 'Maximum USD for the batch' });
    const go = h('button', { class: 'btn camera', type: 'button', disabled: true }, `Approve & generate ${ready.length}`);
    const explanation = h('span', { class: 'err', role: 'status' });
    const sync = () => {
      const amount = Number(max.value);
      const invalid = !Number.isFinite(amount) || amount <= 0 || !Number.isSafeInteger(Math.round(amount * 1e6)) || max.validity?.valid === false;
      explanation.textContent = invalid ? 'Enter a positive USD amount in cents.' : amount + 1e-9 < total ? 'Allowance is below the estimate.' : '';
      go.disabled = dispatched || busy || blocked || !ready.length || !approve.checked ||
        (!free && (!unknown.checked || !!explanation.textContent));
    };
    approve.onchange = unknown.onchange = max.oninput = sync;
    go.onclick = () => {
      sync(); if (go.disabled) return;
      if (quoted !== snapshot || batch.hidden || el.hidden) return;
      if (P().id !== projectId || P().revision !== revision || modelSel.value !== id || useRefs.checked !== references ||
        picked.size !== snapshot.length || !snapshot.every(q => picked.has(q.shot.id)) || (!free && !gen.paidExecutionEnabled)) {
        quoted = [];
        batch.replaceChildren(h('p', { class: 'status-line err' }, 'Selection, settings or project changed. Quote again. Nothing submitted.'));
        return;
      }
      dispatched = true; go.disabled = true;
      return runBatch(def, id, ready, free ? 0 : Number(max.value));
    };
    announce(ready.length ? `Quote ready for ${ready.length} shot${ready.length === 1 ? '' : 's'}, ${free ? 'no charge' : unknownCost ? 'cost unknown' : `about $${total.toFixed(2)}`}. Nothing submitted.${blocked ? ' Paid generation is off.' : ''}` : 'Nothing to generate: every ticked shot was skipped.');
    batch.replaceChildren(
      h('div', { class: 'sq-batch-head' }, h('strong', {}, `${def.title}`), h('span', { class: 'muted' }, 'Quote — nothing has been sent'), h('span', { style: 'flex:1' }), h('button', { class: 'btn ghost sm icon', type: 'button', 'aria-label': 'Close quote', onclick: () => { batch.hidden = true; quoted = []; } }, '✕')),
      h('table', { class: 'sq-quote' }, h('tbody', {}, ...quoted.map(q => h('tr', { class: q.ok ? '' : 'skip' },
        h('td', { class: 'mono' }, no(P(), q.shot.id)), h('td', {}, q.shot.title, q.prepared ? h('small', { class: 'sq-route' },
          q.prepared.request.backend.kind === 'cloud' ? 'Comfy Cloud' : 'Local ComfyUI', ' · ', q.prepared.def.title) : null),
        h('td', { class: 'mono' }, `${Number(q.prepared?.seconds ?? q.shot.render?.duration ?? q.shot.duration).toFixed(2)}s`),
        h('td', {}, refStrip(q.refs || [])),
        h('td', { class: 'sq-cam' + (q.cameraSource && q.cameraSource !== 'blockout' ? ' approx' : ''), title: 'Where this video’s camera motion comes from' }, q.cameraSource ? CAMERA_SOURCE_LABELS[q.cameraSource] : ''),
        h('td', { class: 'mono' }, q.ok ? (q.prepared?.free ? 'Free' : q.est != null ? `≈ $${q.est.toFixed(3)}` : 'Unknown cost') : ''), h('td', { class: q.ok ? 'ok' : 'muted' }, q.ok ? 'Ready' : `Skipped · ${q.issue}`),
        h('td', { class: 'sq-why muted', title: q.verdict ? staleText(q.verdict) : '' }, !q.verdict ? '' : q.verdict.state === 'missing' ? 'New' : q.verdict.state === 'stale' ? `Changed: ${q.verdict.reasons.slice(0, 2).map(r => r.text).join('; ')}${q.verdict.reasons.length > 2 ? '…' : ''}` : q.verdict.state === 'pinned' ? 'Pinned take: remade only because you ticked it' : 'Up to date: a take already matches'))))),
      ...(quoted.some(q => q.verdict) ? [h('p', { class: 'note', style: 'margin:0' }, `${quoted.filter(q => q.verdict && (q.verdict.state === 'stale' || q.verdict.state === 'missing')).length} of ${quoted.length} need regenerating. `, quoted.some(q => q.ok && q.verdict && (q.verdict.state === 'fresh' || q.verdict.state === 'pinned')) ? h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { picked = new Set(quoted.filter(q => q.verdict && (q.verdict.state === 'stale' || q.verdict.state === 'missing')).map(q => q.shot.id)); batch.hidden = true; draw(); if (picked.size) void quote(); } }, 'Quote only what changed') : '')] : []),
      ready.length ? h('div', { class: 'sq-approve' },
        h('strong', {}, free ? 'Local · no charge' : unknownCost ? 'Cost unknown' : `Estimated total ≈ $${total.toFixed(2)}`),
        blocked ? h('p', { class: 'note' }, 'Paid generation is off in Setup. No requests will run.') :
        h('label', {}, approve, free ? 'I approve these local requests.' : 'I approve these requests with a total allowance of ',
          free ? null : max, free ? '' : ' USD'),
        free || blocked ? null : h('label', {}, unknown, 'I accept unknown charges. The provider may bill more than this allowance.'),
        free || blocked ? null : explanation, blocked ? null : go,
        h('p', { class: 'note', style: 'margin:0' }, 'Only ready shots run, one at a time. The first failed or uncertain job stops the batch. Nothing retries automatically.')) : h('p', { class: 'note' }, 'Nothing to generate.'));
  }
  async function runBatch(def: Def, id: string, list: Quoted[], cap: number) {
    const projectId = P().id, references = useRefs.checked;
    busy = true; draw();
    let completed = 0, remaining = Math.round(cap * 1e6);
    let expected = list.reduce((sum, q) => sum + Math.round((q.est ?? 0) * 1e6), 0);
    const log = h('div', { class: 'sq-log', role: 'log', 'aria-label': 'Video generation progress' });
    const heading = h('strong', {}, `Generating 1 of ${list.length} · ${def.title.split(' ·')[0]}`);
    batch.replaceChildren(h('div', { class: 'sq-batch-head' }, heading), log);
    const line = (t: string, cls = '') => { const l = h('div', { class: cls }, t); log.append(l); return l; };
    try {
      for (const q of list) {
        const label = `Shot ${no(P(), q.shot.id)} ${q.shot.title}`, plan = q.prepared;
        const s = P().shots.find(x => x.id === q.shot.id);
        if (!plan || P().id !== projectId || !s?.render || s.render.assetId !== plan.sourceId || !fresh(s) ||
          modelSel.value !== id || useRefs.checked !== references || !picked.has(s.id) ||
          videoKey(P(), s, { def: plan.def, cameraSource: q.cameraSource }).key !== plan.key) {
          line(`${label}: inputs changed. Quote again.`, 'err'); break;
        }
        // Allocate the approved total once, in USD micros. A sole unpriced request owns the whole allowance.
        const { request, fingerprint, free } = plan;
        const micros = Math.round((q.est ?? 0) * 1e6);
        const share = free ? 0 : q.est == null || micros === expected ? remaining : Math.floor(remaining * micros / expected);
        if (!free && (!gen.paidExecutionEnabled || !Number.isSafeInteger(share) || share <= 0 || share > remaining ||
          (q.est == null ? list.length !== 1 : share / 1e6 + 1e-9 < q.est))) {
          line(`${label}: check the paid setting and allowance. Nothing sent for this shot.`, 'err'); break;
        }
        const allowance = { currency: 'USD', maxAmount: share / 1e6, allowUnknownCharges: !free };
        heading.textContent = `Generating ${completed + 1} of ${list.length} · ${def.title.split(' ·')[0]}`;
        const l = line(`${label}: sending once…`);
        const sub = (await api('generation/submit', { ...request, approval: { approved: true, fingerprint, allowance } })).job;
        remaining -= share;
        expected -= micros;
        // The jobs panel is display-only. A refresh failure must not lose the authoritative request ID.
        try { await loadGen(); draw(); } catch { /* tracking continues */ }
        l.textContent = `${label}: ${sub.status}…`;
        let t = sub; const t0 = Date.now();
        while (!DONE.includes(t.status)) {
          await sleep(6000);
          t = (await api('generation/track', { jobId: sub.id })).job;
          l.textContent = `${label}: ${t.status} · ${Math.round((Date.now() - t0) / 1000)}s`;
          if (!DONE.includes(t.status) && Date.now() - t0 > 20 * 60000) throw Error('No final status after 20 minutes. Check Jobs.');
        }
        l.className = t.status === 'completed' ? 'ok' : 'err';
        const state = t.status === 'recovery-required' ? 'Accepted, result collection needs attention in Jobs'
          : t.status === 'uncertain' ? 'Submission unknown. Check Jobs before sending anything else' : t.status;
        l.textContent = `${label}: ${state}${t.message ? ` · ${t.message}` : ''}`;
        if (t.status !== 'completed') break;
        completed++;
        const update = await api(`director/project?id=${projectId}`);
        if (P().id === projectId && update.project?.id === projectId && update.project.revision >= P().revision) ctx.apply(update.project);
      }
    } catch (e) { line(`${(e as Error).message} · Check Jobs for the outcome.`, 'err'); }
    finally {
      const all = completed === list.length;
      const summary = `${all ? 'Finished' : 'Stopped'} · ${completed} of ${list.length} completed`;
      heading.textContent = summary; announce(summary);
      if (!all) line('No automatic retry. Check Jobs before quoting again.', 'err');
      quoted = []; await loadGen(); busy = false; draw();
    }
  }

  // ---------- Draw ----------
  function drawBoard() {
    if (el.hidden) return;
    // The mobile sheet moves these same inputs outside the board; focus still owns the draft.
    if (document.activeElement && trimInputs.has(document.activeElement as HTMLInputElement)) { boardPending = true; return; }
    boardPending = false; boardRevision++;
    board.replaceChildren(...P().shots.map(row));
  }
  function draw() {
    if (el.hidden) return;
    const p = P();
    picked = new Set([...picked].filter(id => p.shots.some(s => s.id === id)));
    banner.hidden = !customOrder();
    banner.textContent = 'Playback and export follow the saved cut order. The board shows shot order. Repeated shots keep their individual versions and trims.';
    const stale = p.shots.filter(s => !fresh(s)).length;
    allReady.hidden = !!stale || !p.shots.length; renderAllBtn.hidden = !stale;
    renderAllBtn.disabled = pickAll.disabled = useRefs.disabled = modelSel.disabled = busy;
    // Shots that only have a starter's clip still need their own blockout before a quote, but nothing is missing.
    const absent = p.shots.filter(s => !s.render && !starterBlockout(p, s)).length;
    renderAllBtn.textContent = `Make ${stale}${absent === stale ? ' missing' : ''} blockout${stale === 1 ? '' : 's'}`;
    drawBoard(); syncPickAll(); drawExports();
    if (!seq) drawViewer();
  }
  let timer = 0;
  return {
    timeline, el, parts: { viewer: el.querySelector<HTMLElement>('.sq-viewer')!, board, batch, totals, toolbar: el.querySelector<HTMLElement>('.sq-toolbar')! }, // [mobile]
    mobile(o: Pick<SequenceCtx, 'rowTemplate'>) { Object.assign(ctx, o); if (!el.hidden) { draw(); syncControls(); } }, // [mobile]
    async show(on: boolean) {
      const epoch = ++openEpoch;
      el.hidden = !on;
      clearInterval(timer); timer = 0;
      for (const cancel of frameJobs) cancel();
      if (!on) {
        if (!busy && quoted.length) { quoted = []; batch.hidden = true; }
        previewBlockout = undefined; stopSeq(); video.pause(); compareOff(); return;
      }
      if (!selected) selected = P().shots[0]?.id || '';
      draw(); await loadGen();
      if (el.hidden || epoch !== openEpoch) return;
      draw();
      // Keep job status fresh while the view is open.
      timer = window.setInterval(() => { if (epoch === openEpoch && !el.hidden && !busy && !genPending && gen.jobs.some(j => !DONE.includes(j.status) && j.status !== 'quoted')) void loadGen().then(() => { if (epoch === openEpoch) draw(); }); }, 8000);
    },
    refresh() { if (!el.hidden && !busy) { if (!seq) draw(); else { drawBoard(); drawExports(); } } },
    /** A modal now owns playback. Do not restart a preview behind it or resume it on dismissal. */
    suspend() {
      if (el.hidden) return;
      const wasSequence = !!seq;
      stopSeq(); video.pause();
      for (const v of followers()) v.pause();
      if (wasSequence) drawViewer(false);
      stopSweep(); syncOverlay();
    },
    /** Export the film (the Cut view's Export film), from the workspace top bar. */
    exportFilm() { if (!exportBtn.disabled) exportBtn.click(); else toast(exportBtn.title || 'Nothing to export yet'); },
    /** Select a shot and show it in the viewer (e.g. 'compare'). Call after switching to the Cut step. */
    open(shotId: string, v: typeof view = 'generated', blockoutId?: string) {
      if (!P().shots.some(s => s.id === shotId)) return;
      previewBlockout = blockoutId;
      pinned = null; selected = shotId; view = v; stopSeq(); draw();
      // Compare and Review target the viewer. Scrolling to the selected row instead
      // can move part (or all) of the media out of sight on a short screen.
      const main = el.querySelector<HTMLElement>('.sq-main');
      if (main) main.scrollTop = 0;
    },
  };
}
