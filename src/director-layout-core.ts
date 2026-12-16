// Workspace sizing and pointer lifetimes, independent of the scene renderer.
export type Panel = 'rail' | 'side';
export const PANEL_SIZE = { rail: { min: 168, max: 440, default: 264 }, side: { min: 260, max: 620, default: 400 } };
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
export const savedSize = (value: string | null): number | null => { const n = Number(value); return Number.isFinite(n) && n > 0 ? n : null; };

/** Same percentage caps as the body grid, while reserving 320px for the stage when space permits. */
export function panelSizes(width: number, viewportWidth: number, desired: Record<Panel, number | null>, collapsed: Record<Panel, boolean>) {
  const small = viewportWidth <= 1100, room = Math.max(0, width - Math.min(320, width));
  const max = { rail: Math.min(PANEL_SIZE.rail.max, Math.floor(viewportWidth * (small ? .21 : .22))), side: Math.min(PANEL_SIZE.side.max, Math.floor(viewportWidth * (small ? .34 : .36))) };
  const size = { rail: 0, side: 0 };
  for (const key of ['rail', 'side'] as Panel[]) {
    if (!collapsed[key]) size[key] = clamp(desired[key] ?? PANEL_SIZE[key].default, Math.min(PANEL_SIZE[key].min, max[key]), max[key]);
  }
  // Only relevant to exceptionally small embedded workspaces: avoid negative stage width.
  if (size.rail + size.side > room) {
    const scale = room / Math.max(1, size.rail + size.side);
    size.rail = Math.floor(size.rail * scale); size.side = Math.floor(size.side * scale);
  }
  const limits = (key: Panel) => {
    if (collapsed[key]) return { min: 0, max: 0, value: 0 };
    const other = key === 'rail' ? 'side' : 'rail';
    const high = Math.max(0, Math.min(max[key], room - size[other]));
    return { min: Math.min(PANEL_SIZE[key].min, high), max: high, value: size[key] };
  };
  return { rail: limits('rail'), side: limits('side') };
}

/** Leave the scene tree usable even when a tall-window preference is restored into a short rail. */
export function shotStripSize(height: number, desired: number | null, viewportHeight: number) {
  const max = Math.max(0, height - Math.min(160, height)), min = Math.min(90, max);
  return { min, max, value: Math.round(clamp(desired ?? Math.min(264, viewportHeight * .42), min, max)) };
}

/** One pointer owns a drag; every terminal event removes listeners before callbacks/capture release. */
export function pointerDrag(handle: HTMLElement, start: PointerEvent, move: (event: PointerEvent) => void, finish: () => void) {
  let active = true;
  const onMove = (event: PointerEvent) => { if (active && event.pointerId === start.pointerId) move(event); };
  const end = (event: PointerEvent) => {
    if (!active || event.pointerId !== start.pointerId) return;
    active = false;
    handle.removeEventListener('pointermove', onMove);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) handle.removeEventListener(type, end);
    if (handle.hasPointerCapture(start.pointerId)) handle.releasePointerCapture(start.pointerId);
    finish();
  };
  handle.addEventListener('pointermove', onMove);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) handle.addEventListener(type, end);
  handle.setPointerCapture(start.pointerId);
}

/** One uncached preview can cost a frame. Drain at most one live task per frame,
 * abandoning an obsolete strip even if its visibility callback arrives late. */
export function frameTasks(schedule: (callback: () => void) => unknown) {
  let generation = 0, pending = false;
  const queue: { connected: () => boolean; run: () => void }[] = [];
  function wake() {
    if (pending || !queue.length) return;
    pending = true;
    schedule(() => {
      pending = false;
      while (queue.length) {
        const next = queue.shift()!;
        if (!next.connected()) continue;
        try { next.run(); } finally { wake(); }
        break;
      }
    });
  }
  return { begin() {
    const current = ++generation;
    queue.length = 0;
    return (connected: () => boolean, run: () => void) => {
      if (current !== generation) return;
      queue.push({ connected, run }); wake();
    };
  } };
}
