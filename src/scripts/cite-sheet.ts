// The citing sheet's behaviour (`CiteSheet.astro`; ADR 0048, plan 47 · C3).
//
// Its two halves: the CITATION (which work — "From what", the quote sheet's
// combo — and where in it), and the WORK (its facts, in the shared editor,
// `work-facts.ts`). Between them, how it will read, from the house style on
// the server (`citations.preview`). Lifted from the long-form lab's citing
// sheet (step 5, round three), where every rule here was found in the browser.
//
// ⚠ CITE SAVES THE WORK FIRST (decision 5), THEN WRITES THE CITATION. A new
// work, or one whose facts changed here, is written to the Library through
// `works.save` — the one write path for a work (ADR 0034) — and only once it
// is saved does the chip go in, under the key the Library gave it. A save that
// fails says so in the sheet and inserts nothing: a chip whose key no work has
// is exactly what publishing refuses.
import { actions } from 'astro:actions';
import type { Editor } from '@tiptap/core';
import { callAction, formatActionError } from './action-error';
import { openDialog } from './dialog-close';
import { closeToEditor } from './rich-editor';
import { confirmDiscard, dirtyTracker, wireSheetDismiss } from './sheet-dismiss';
import { factsEditor } from './work-facts';
import './entity-combo';
import { andList, cleanFacts, creatorsLine, storedFacts, typeOf, type LibraryWork } from '../lib/work-types';
import type { CiteLibrary, CiteWork } from '../lib/cite-works';

type Combo = HTMLElement & {
  setValue(id?: string | null, name?: string | null): void;
  clear(): void;
  getId(): string;
  getName(): string;
  setOptions(list: { id: string; name: string; detail?: string }[]): void;
};

/**
 * The Library as the writing sheet holds it — kept current as the sheet saves.
 * `byKey` is what the chips read: every work under its own key AND under each
 * key a merge left it (`work_aliases`), so `[@old-key]` shows its work.
 */
export interface CiteStore {
  byKey: Map<string, LibraryWork>;
  /** A work's row, by its own key. */
  row(key: string): { id: string; authorId: string | null } | undefined;
  /** Each work once, by title. */
  list(): LibraryWork[];
  put(w: CiteWork): void;
  /** The Library could not be read when the page was made. */
  readonly failed: boolean;
}

export function citeStore(lib: CiteLibrary & { failed: boolean }): CiteStore {
  const byKey = new Map<string, LibraryWork>();
  const rows = new Map<string, { id: string; authorId: string | null }>();
  const put = (w: CiteWork) => {
    byKey.set(w.work.key, w.work);
    rows.set(w.work.key, { id: w.id, authorId: w.authorId });
    // A kept key follows its work's new facts too.
    for (const [alias, key] of lib.aliases) if (key === w.work.key) byKey.set(alias, w.work);
  };
  lib.works.forEach(put);
  return {
    byKey,
    row: (key) => rows.get(key),
    list: () =>
      [...rows.keys()]
        .map((k) => byKey.get(k)!)
        .sort((a, b) =>
          (a.item.title ?? a.key).localeCompare(b.item.title ?? b.key, undefined, { sensitivity: 'base' }),
        ),
    put,
    failed: lib.failed,
  };
}

export interface CiteSheetHost {
  store: CiteStore;
  /** How many times the piece cites each work (by its own key), in reading order of first citation. */
  counts(): Map<string, number>;
  /** Is `key` cited before the place this citation goes? Then it reads as a short note. */
  citedBefore(key: string, ed: Editor, pos: number | null): boolean;
  /** A work was saved: redraw what shows it (the chips, the rail's Sources). */
  onSaved(): void;
}

export interface CiteSheet {
  /** Cite at the caret of `ed` (pos null), or change the chip at `pos`. */
  open(ed: Editor, pos: number | null): void;
  /** A work's facts alone — from the rail's Sources — the caret on its first gap. */
  openFacts(key: string, ed: Editor): void;
}

export function wireCiteSheet(host: CiteSheetHost): CiteSheet | null {
  const found = document.getElementById('cite-sheet') as HTMLDialogElement | null;
  if (!found) return null;
  const dlg: HTMLDialogElement = found;
  const at = <T extends Element>(sel: string) => dlg.querySelector<T>(sel)!;
  const heading = at<HTMLElement>('#cite-sheet-h');
  const err = at<HTMLElement>('#cite-sheet-error');
  const citationPart = at<HTMLElement>('[data-cs-citation]');
  const combo = at<Combo>('#cite-sheet-work');
  const loc = at<HTMLInputElement>('[data-cs-loc]');
  const readsK = at<HTMLElement>('[data-cs-reads-k]');
  const reads = at<HTMLElement>('[data-cs-reads]');
  const entry = at<HTMLElement>('[data-cs-entry]');
  const missing = at<HTMLElement>('[data-cs-missing]');
  const workPart = at<HTMLElement>('[data-cs-work]');
  const apply = at<HTMLButtonElement>('[data-cs-apply]');
  const remove = at<HTMLButtonElement>('[data-cs-remove]');
  const { store } = host;

  /** Which editor the sheet answers to, and the chip it changes (pos null: a new one). Null: facts only. */
  let citeFor: { ed: Editor; pos: number | null } | null = null;
  /** The editor to give the caret back to. */
  let home: Editor | null = null;
  /** The work in the lower half: its own key, or null for a new one. Undefined: none picked. */
  let current: { key: string | null } | undefined;
  let busy = false;

  const say = (m: string) => {
    err.textContent = m;
    err.hidden = !m;
  };

  // ── How it reads: the house style, on the server, after a pause in typing ──
  let timer = 0;
  let seq = 0;
  function drawPreview() {
    clearTimeout(timer);
    const mine = ++seq;
    if (!current) {
      readsK.textContent = 'Reads as';
      reads.textContent = 'Pick a work — or type a new one and add it.';
      entry.textContent = missing.textContent = '';
      return;
    }
    const m = fe.missing();
    missing.textContent = m.length ? `A full citation still needs ${andList(m)}.` : '';
    loc.placeholder = typeOf(fe.work('k').item).where.placeholder;
    const key = current.key;
    timer = window.setTimeout(async () => {
      const facts = cleanFacts(storedFacts(fe.work(key ?? 'new')));
      if (!facts.ok) return;
      const { data: p, error } = await callAction(
        actions.citations.preview({ title: fe.title(), facts: facts.facts, where: loc.value }),
      );
      if (mine !== seq || !current) return;
      if (error || !p) {
        reads.textContent = 'The preview could not be made.';
        entry.textContent = '';
        return;
      }
      const again = !!key && !!citeFor && host.citedBefore(key, citeFor.ed, citeFor.pos);
      readsK.textContent = again ? 'Reads as, again' : 'Reads as';
      // The style's HTML (`<i>` for titles), made by citeproc from the facts
      // with their text escaped.
      reads.innerHTML = again ? p.again : p.first;
      entry.innerHTML = p.entry;
    }, 150);
  }

  const fe = factsEditor(at<HTMLElement>('[data-work-facts]'), { onChange: drawPreview, onEnter: () => void commit() });

  function loadWork(w: LibraryWork | null, newTitle?: string) {
    if (!w && newTitle == null) {
      current = undefined;
      workPart.hidden = true;
    } else {
      current = { key: w?.key ?? null };
      fe.load(w, newTitle);
      workPart.hidden = false;
    }
    drawPreview();
  }

  /** "From what": the works this piece cites first, in the order it first cites them. */
  function workOptions() {
    const counts = host.counts();
    const opt = (w: LibraryWork) => {
      const n = counts.get(w.key);
      const detail = [
        creatorsLine(w.item) || 'no one named',
        w.typed ? typeOf(w.item).label : 'kind not set',
        n ? (n === 1 ? 'cited once here' : `cited ${n}× here`) : '',
      ];
      return { id: w.key, name: w.item.title || w.key, detail: detail.filter(Boolean).join(' · ') };
    };
    const all = store.list();
    const cited = [...counts.keys()].flatMap((k) => all.filter((w) => w.key === k));
    return [...cited, ...all.filter((w) => !counts.has(w.key))].map(opt);
  }

  combo.addEventListener('combo:change', () => {
    const key = combo.getId();
    const name = combo.getName().trim();
    const w = key ? (store.byKey.get(key) ?? null) : null;
    if (w) loadWork(w);
    else if (name) loadWork(null, name);
    else loadWork(null);
    // Picked by Enter or a click: on to the next question — "where in it" for
    // a work that exists, "what it is" for a new one.
    if (document.activeElement === combo.querySelector('input') && name) (w ? loc : fe.kind).focus();
  });
  loc.addEventListener('input', drawPreview);
  loc.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      void commit();
    }
  });

  /** Save the work if it is new or changed; its key, or null when the save failed (said in the sheet). */
  async function saveWork(): Promise<string | null> {
    const key = current!.key;
    if (key && !fe.changed()) return key;
    const facts = cleanFacts(storedFacts(fe.work(key ?? 'new')));
    if (!facts.ok) {
      say(facts.error);
      return null;
    }
    const row = key ? store.row(key) : undefined;
    // The filing link: kept as it is for a work the Library has; for a new
    // one, the first maker picked from the Library's people (decision 4).
    const authorId = row ? row.authorId : fe.filedUnder();
    const fd = new FormData();
    if (row) fd.set('id', row.id);
    fd.set('title', fe.title());
    if (authorId) fd.set('author_id', authorId);
    fd.set('facts', JSON.stringify(facts.facts));
    const { data, error } = await callAction(actions.works.save(fd));
    if (error || !data) {
      say(`The work wasn’t saved — ${formatActionError(error)}`);
      return null;
    }
    const w = fe.work(data.key);
    store.put({ id: data.id, authorId, work: { ...w, item: { ...w.item, id: data.key, title: fe.title() } } });
    host.onSaved();
    return data.key;
  }

  /** Cite (or Save, from Sources): the work first, then the citation. */
  async function commit() {
    if (busy) return;
    if (!current) {
      combo.querySelector<HTMLInputElement>('input')?.focus();
      return;
    }
    if (!fe.check()) return;
    say('');
    busy = true;
    apply.disabled = true;
    try {
      const key = await saveWork();
      if (!key) return;
      dirt.reset();
      const ed = citeFor?.ed ?? home!;
      if (citeFor) {
        const attrs = { key, locator: loc.value.trim() };
        if (citeFor.pos == null) ed.chain().insertContent({ type: 'citation', attrs }).run();
        else ed.chain().setNodeSelection(citeFor.pos).updateAttributes('citation', attrs).run();
      }
      closeToEditor(dlg, ed);
    } finally {
      busy = false;
      apply.disabled = false;
    }
  }
  apply.addEventListener('click', () => void commit());
  remove.addEventListener('click', () => {
    if (!citeFor || citeFor.pos == null) return;
    const { ed, pos } = citeFor;
    ed.chain().setNodeSelection(pos).deleteSelection().run();
    dirt.reset();
    closeToEditor(dlg, ed);
  });

  // ── The three ways out (ADR 0032): a typed work is something to lose ──
  const dirt = dirtyTracker(dlg);
  const leave = async () => {
    if (busy) return;
    if ((dirt.get() || (current && fe.changed())) && !(await confirmDiscard('This citation'))) return;
    dirt.reset();
    closeToEditor(dlg, citeFor?.ed ?? home!);
  };
  wireSheetDismiss(dlg, () => void leave());
  at('[data-cs-cancel]').addEventListener('click', () => void leave());

  function show(focus: () => HTMLElement | null | undefined) {
    say(store.failed ? 'The Library could not be read just now — reload before citing.' : '');
    dirt.reset();
    openDialog(dlg);
    focus()?.focus();
  }

  return {
    open(ed, pos) {
      citeFor = { ed, pos };
      home = ed;
      const node = pos == null ? null : ed.state.doc.nodeAt(pos);
      const attrs = (node?.type.name === 'citation' ? node.attrs : null) as { key: string; locator: string } | null;
      citationPart.hidden = false;
      heading.textContent = attrs ? 'Change the citation' : 'Cite a work';
      apply.textContent = attrs ? 'Update' : 'Cite';
      remove.hidden = !attrs;
      combo.setOptions(workOptions());
      const w = attrs ? (store.byKey.get(attrs.key) ?? null) : null;
      if (w) combo.setValue(w.key, w.item.title || w.key);
      else combo.clear();
      loc.value = attrs?.locator ?? '';
      loadWork(w);
      show(() => (w ? loc : combo.querySelector<HTMLInputElement>('input')));
    },
    openFacts(key, ed) {
      const w = store.byKey.get(key);
      if (!w) return;
      citeFor = null;
      home = ed;
      citationPart.hidden = true;
      heading.textContent = `The facts of “${(w.item.title || w.key).split(/:\s/)[0]}”`;
      apply.textContent = 'Save';
      remove.hidden = true;
      loc.value = '';
      loadWork(w);
      show(() => fe.firstGap());
    },
  };
}
