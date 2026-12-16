// Story fields are re-created during live refresh. A browser does not emit change for
// a value restored programmatically, so a focused draft needs its own blur/save boundary.
import { h } from './director-common';
import type { Shot } from '../shared/director.mjs';

type Field = 'title' | 'description';
type Draft = { base: string; text: string; error?: string; saving?: string; flush?: boolean };

export function storyEditor(save: (id: string, field: Field, value: string, previous: string) => Promise<boolean>, page?: Window) {
  const drafts = new Map<string, Draft>();
  // Only attach the browser's leave warning while a draft exists, including an
  // in-flight save. A failed save or a conflict can outlive its shot's controls.
  function warn(event: BeforeUnloadEvent) {
    event.preventDefault();
    event.returnValue = true;
  }
  function setDraft(key: string, draft?: Draft) {
    const wasDirty = drafts.size > 0;
    if (draft) drafts.set(key, draft); else drafts.delete(key);
    if (!wasDirty && drafts.size) page?.addEventListener('beforeunload', warn);
    if (wasDirty && !drafts.size) page?.removeEventListener('beforeunload', warn);
  }
  function bind(s: Shot, field: Field, input: HTMLInputElement | HTMLTextAreaElement) {
    const key = `${s.id}/${field}`;
    const saved = s[field], status = h('div', { class: 'story-status', role: 'status', hidden: true });
    const prior = drafts.get(key);
    if (prior && prior.saving === undefined && prior.text === saved) setDraft(key);
    else if (prior) input.value = prior.text;
    input.dataset.shotText = field;

    function draw() {
      const d = drafts.get(key);
      status.hidden = !d || (!d.error && (d.base === saved || d.saving === saved));
      if (status.hidden || !d) { status.replaceChildren(); return; }
      const changed = d.base !== saved;
      status.replaceChildren(
        h('strong', {}, changed ? 'This field changed elsewhere. Your draft is still here.' : d.error!),
        changed ? h('details', {}, h('summary', {}, 'See saved text'), h('p', {}, saved || '(empty)')) : '',
        h('div', { class: 'story-actions' },
          h('button', { class: 'btn sm', type: 'button', onclick: () => {
            d.base = saved; d.error = undefined; void commit();
          } }, changed ? 'Save my draft' : 'Retry save'),
          h('button', { class: 'btn sm ghost', type: 'button', onclick: () => {
            setDraft(key); input.value = saved; input.dispatchEvent(new Event('input')); input.focus();
          } }, 'Use saved text')));
    }
    function record() {
      const d = drafts.get(key);
      if (d?.saving !== undefined) { d.text = input.value; return; }
      if (input.value === saved) setDraft(key);
      else if (d) { d.text = input.value; d.error = undefined; }
      else setDraft(key, { base: saved, text: input.value });
      draw();
    }
    async function commit() {
      if (!input.isConnected) return;
      const d = drafts.get(key);
      if (!d || d.error) return;
      if (d.saving !== undefined) { if (d.text !== d.saving) d.flush = true; return; }
      if (d.base !== saved) { draw(); return; }
      if (field === 'title' && !d.text.trim()) {
        d.error = 'Give the shot a title before saving.'; draw(); return;
      }
      const submitted = d.text;
      d.saving = submitted;
      const ok = await save(s.id, field, submitted, d.base).catch(() => false);
      if (drafts.get(key) !== d) return;
      d.saving = undefined;
      if (!ok) d.error = 'Save failed. This draft is only in this tab.';
      else if (d.text === submitted) setDraft(key);
      else d.base = submitted;
      const flush = d.flush; d.flush = false;
      // A successful edit re-renders the pane before the promise resolves.
      const current = fields.get(key);
      current?.draw();
      if (ok && flush) void current?.commit();
    }
    input.oninput = record;
    // Moving a focused field across a breakpoint can fire change and blur on the old parent.
    // Native input tracks the draft. Commit title on Enter, or either field after a real blur.
    if (field === 'title') input.onkeydown = (event: KeyboardEvent) => {
      if (event.key === 'Enter' && !event.isComposing) input.blur();
    };
    input.onblur = () => queueMicrotask(() => {
      if (document.activeElement !== input) void commit();
    });
    fields.set(key, { draw, commit });
    draw();
    return status;
  }
  // Only retain callbacks for the current pane. Draft text is scoped to the editor, never browser storage.
  const fields = new Map<string, { draw(): void; commit(): Promise<void> }>();
  return { bind, hasDrafts: () => drafts.size > 0, rebuild() { fields.clear(); } };
}
