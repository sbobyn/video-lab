// The local Shoot → Cut path never needs workflow discovery, a provider, or a quote.
import type { Shot } from '../shared/director.mjs';
import { h, announce } from './director-common';
import { blockoutFrameCount, type CaptureOptions } from './director-capture';

type BlockoutHost = {
  shot: () => Shot;
  clip: (s: Shot) => string | undefined;
  still: (s: Shot) => string;
  capture: (s: Shot, o: Omit<CaptureOptions, 'prompt'>) => Promise<unknown>;
  review: (s: Shot) => void;
};

export function openBlockout(host: BlockoutHost) {
  if (document.getElementById('blockout-dialog')) return;
  const s = host.shot(), n = blockoutFrameCount(s.duration);
  const hd = h('input', { type: 'radio', name: 'clip-size', checked: !document.body.classList.contains('m-compact') });
  const sd = h('input', { type: 'radio', name: 'clip-size', checked: !hd.checked });
  const media = h('div', { class: 'render-media' });
  const message = h('p', { class: 'note' });
  const meter = h('progress', { max: n, value: 0, hidden: true, 'aria-label': 'Blockout frames' });
  const status = h('p', { class: 'status-line', role: 'status' });
  const cancel = h('button', { class: 'btn', type: 'button', hidden: true }, 'Stop capture');
  const make = h('button', { class: 'btn', type: 'button' });
  const review = h('button', { class: 'btn cta', type: 'button' }, 'Review in Cut');
  const close = h('button', { class: 'btn ghost icon', type: 'button', 'aria-label': 'Close' }, '✕');
  const dialog = h('dialog', { id: 'blockout-dialog', class: 'blockout-dialog', 'aria-labelledby': 'blockout-title' },
    h('div', { class: 'dialog-head' }, h('h2', { id: 'blockout-title' }, 'Camera blockout'), close),
    h('div', { class: 'blockout-body' },
      h('div', { class: 'blockout-summary' }, h('strong', { title: s.title }, s.title), h('span', { class: 'muted' }, `${n} frames · 24 fps · ${+(n / 24).toFixed(2)} s`)),
      media, message,
      h('fieldset', { class: 'blockout-size' }, h('legend', {}, 'Capture size'), h('label', {}, hd, '1280 × 720'), h('label', {}, sd, '640 × 360')),
      meter, status),
    h('div', { class: 'blockout-actions' }, h('span', { class: 'note' }, 'Local capture · No AI charges'), cancel, make, review));
  let controller: AbortController | undefined;
  let previewId: string | undefined;
  const stopMedia = () => { const v = media.querySelector('video'); if (v) { v.pause(); v.removeAttribute('src'); v.load(); } };
  const refresh = () => {
    const current = host.shot(), url = current?.id === s.id && host.clip(current);
    previewId = url ? current.render?.assetId : undefined;
    stopMedia();
    if (url && current.render) {
      const r = current.render;
      media.replaceChildren(h('video', { src: url, 'aria-label': 'Saved camera blockout', controls: true, muted: true, playsinline: true, preload: 'metadata' }));
      message.textContent = `Saved ${r.width} × ${r.height}${r.origin === 'blender' ? ' Blender' : ''} clip. Review it in Cut or record a new version from the viewport.`;
    } else {
      try { media.replaceChildren(h('img', { alt: 'Current shot camera', src: host.still(s) })); }
      catch { media.replaceChildren(h('p', { class: 'note' }, 'Camera preview unavailable.')); }
      message.textContent = current.render?.origin === 'blender' ? 'The Blender clip is out of date. Re-import it to keep the Blender look, or record the viewport as a new version.' :
        current.render ? 'The shot changed. Record the current camera move to update the blockout.' : 'Record the shot through its camera. You can play, trim and export this silent clip in Cut.';
    }
    review.hidden = !url;
    make.classList.toggle('cta', !url);
    make.textContent = current.render?.origin === 'blender' ? 'Use viewport instead' : current.render ? 'Remake blockout' : 'Make blockout';
  };
  const stop = () => {
    if (!controller || cancel.disabled) return;
    controller.abort(); cancel.disabled = true; status.textContent = 'Stopping capture…';
  };
  cancel.onclick = stop;
  dialog.oncancel = e => { if (controller) { e.preventDefault(); stop(); } };
  close.onclick = () => dialog.close();
  dialog.onclose = () => { stopMedia(); dialog.remove(); };
  review.onclick = () => {
    const current = host.shot();
    if (current.id !== s.id || current.render?.assetId !== previewId || !host.clip(current)) {
      status.textContent = 'The shot changed. Reopen the blockout to review the latest clip.'; return;
    }
    dialog.close(); host.review(current);
  };
  make.onclick = async () => {
    if (controller) return;
    if (host.shot().id !== s.id) { status.textContent = 'The selected shot changed. Reopen the blockout.'; return; }
    controller = new AbortController();
    hd.disabled = sd.disabled = close.disabled = true;
    make.hidden = review.hidden = true;
    cancel.hidden = meter.hidden = cancel.disabled = false; meter.value = 0;
    cancel.focus(); status.textContent = 'Preparing camera…';
    const frame = h('img', { alt: 'Captured frame' });
    stopMedia(); media.replaceChildren(frame);
    try {
      await host.capture(s, { width: hd.checked ? 1280 : 640, height: hd.checked ? 720 : 360, signal: controller.signal,
        onFrame: (url, i) => {
          if (i % 4 === 0) frame.src = url;
          meter.value = i + 1;
          if (i % 12 === 0 && !controller?.signal.aborted) status.textContent = `Recording frame ${i + 1} of ${n}…`;
        },
        onEncoding: () => { cancel.disabled = true; },
        onStatus: text => { status.textContent = text; },
      });
      status.textContent = 'Blockout saved.'; announce('Blockout saved. Review it in Cut.');
    } catch (e) {
      status.textContent = controller.signal.aborted ? 'Capture stopped. No new clip was saved.' : (e as Error).message;
    } finally {
      controller = undefined;
      hd.disabled = sd.disabled = close.disabled = make.hidden = false;
      cancel.hidden = meter.hidden = true;
      refresh();
      (review.hidden ? make : review).focus();
    }
  };
  refresh();
  document.body.append(dialog); dialog.showModal();
}
