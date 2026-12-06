// The Library's "Cited as" sheet (`WorkFactsSheet.astro`; ADR 0048): a work's
// citation facts, edited beside the sentence they make.
//
// ⚠ ITS SAVE IS THE ROW'S SAVE, PRESSED FOR YOU. The sheet writes the title and
// facts into the row (the title box, the hidden `facts` field), marks it
// edited, closes, and presses the row's own Save — so there is one way a work
// is written from this page, through `library.ts`'s guard against discarding
// other rows' edits, and a failure (a dead network) leaves the new facts IN
// THE ROW, where Save can be pressed again, rather than in a sheet that has
// gone. The facts are checked here first (`cleanFacts`, the action's own
// gate), so what the server would refuse is said in the sheet, with the draft
// still open.
import { actions } from 'astro:actions';
import { callAction } from './action-error';
import { closeWithExit, openDialog } from './dialog-close';
import { confirmDiscard, wireSheetDismiss } from './sheet-dismiss';
import { onPage } from './page';
import { factsEditor } from './work-facts';
import { andList, cleanFacts, storedFacts, type LibraryWork } from '../lib/work-types';

onPage(() => {
  const found = document.getElementById('work-facts-sheet') as HTMLDialogElement | null;
  const data = document.getElementById('lib-works');
  if (!found || !data) return;
  // Re-bound so the closures below see a dialog rather than a maybe-null.
  const dialog: HTMLDialogElement = found;
  const works = JSON.parse(data.textContent || '{}') as Record<string, LibraryWork>;
  const at = <T extends Element>(sel: string) => dialog.querySelector<T>(sel)!;
  const heading = at<HTMLElement>('#work-facts-title');
  const err = at<HTMLElement>('#work-facts-error');
  const first = at<HTMLElement>('[data-wfs-first]');
  const again = at<HTMLElement>('[data-wfs-again]');
  const entry = at<HTMLElement>('[data-wfs-entry]');
  const missing = at<HTMLElement>('[data-wfs-missing]');
  const keyEl = at<HTMLElement>('[data-wfs-key]');
  const save = at<HTMLButtonElement>('[data-wfs-save]');

  let row: HTMLElement | null = null;
  let key = '';

  const say = (m: string) => {
    err.textContent = m;
    err.hidden = !m;
  };

  // ── The preview: the house style, on the server, after a pause in typing ──
  let timer = 0;
  let seq = 0;
  function drawPreview() {
    const m = fe.missing();
    missing.textContent = m.length ? `A full citation still needs ${andList(m)}.` : '';
    clearTimeout(timer);
    const mine = ++seq;
    timer = window.setTimeout(async () => {
      const facts = cleanFacts(storedFacts(fe.work(key)));
      if (!facts.ok) return;
      const { data: p, error } = await callAction(
        actions.citations.preview({ title: fe.title(), facts: facts.facts, where: '' }),
      );
      if (mine !== seq) return;
      if (error || !p) {
        first.textContent = 'The preview could not be made.';
        again.textContent = entry.textContent = '';
        return;
      }
      // The style's HTML (`<i>` for titles), made by citeproc from the facts
      // with their text escaped.
      first.innerHTML = p.first;
      again.innerHTML = p.again;
      entry.innerHTML = p.entry;
    }, 150);
  }

  const fe = factsEditor(at<HTMLElement>('[data-work-facts]'), { onChange: drawPreview, onEnter: commit });

  function commit() {
    if (!row || !fe.check()) return;
    const facts = cleanFacts(storedFacts(fe.work(key)));
    if (!facts.ok) return say(facts.error);
    const r = row;
    r.querySelector<HTMLInputElement>('[data-field="title"]')!.value = fe.title();
    r.querySelector<HTMLInputElement>('[data-field="facts"]')!.value = JSON.stringify(facts.facts);
    r.setAttribute('data-dirty', '');
    row = null;
    void closeWithExit(dialog).then(() => r.querySelector<HTMLButtonElement>('.lib-save')?.click());
  }
  save.addEventListener('click', commit);

  // The three ways out (ADR 0032): a changed fact is something to lose.
  const leave = async () => {
    if (row && fe.changed() && !(await confirmDiscard('These facts'))) return;
    const back = row?.querySelector<HTMLElement>('[data-lib-facts]');
    row = null;
    await closeWithExit(dialog);
    back?.focus();
  };
  wireSheetDismiss(dialog, () => void leave());
  at('[data-wfs-cancel]').addEventListener('click', () => void leave());

  document.querySelectorAll<HTMLElement>('[data-lib-facts]').forEach((btn) =>
    btn.addEventListener('click', () => {
      row = btn.closest<HTMLElement>('.lib-row');
      const w = row && works[row.dataset.id!];
      if (!row || !w) return;
      key = w.key;
      // The row's title as it stands — it may have been edited and not saved.
      const title = row.querySelector<HTMLInputElement>('[data-field="title"]')?.value.trim() || w.item.title || '';
      heading.textContent = `How “${title.split(/:\s/)[0]}” is cited`;
      keyEl.textContent = `[@${w.key}]`;
      say('');
      first.textContent = again.textContent = entry.textContent = '';
      fe.load({ ...w, item: { ...w.item, title } });
      drawPreview();
      openDialog(dialog);
      fe.firstGap()?.focus();
    }),
  );
});
