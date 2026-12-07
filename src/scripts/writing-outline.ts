// The writing sheet's outline (docs/plans/47 · phase A). Client-side.
//
// A long piece gets a column beside the text: its headings as a tree, a find
// field that lists every match in its sentence, rows that drag to move a
// section, and Focus, which folds every other section to its heading. All of
// it was settled on the lab's bench (`/admin/lab/long-form`) with Michael
// using it on the manifesto and a generated book; this is that bench, mounted
// on the real sheet — the whole piece, or ONE CHAPTER AT A TIME, which is also
// how readers get it (the piece's `reader_format`; one setting, not two).
//
// The pieces it is built from:
//   · `editor-outline.ts` — the outline of a ProseMirror document, where you
//     are in it, the jump, find;
//   · `editor-moving.ts`  — where a section may move, and what Focus folds;
//   · `outline-tree.ts`   — the tree's DOM and the glide, shared with the
//     reader's contents;
//   · `editor-chapters.ts` — the cut into chapters, and why the editor holds
//     one chapter's state at a time.
// This file is the gestures and the state that ties them to one sheet.
//
// ⚠ IT NEVER SAVES ANYTHING ITSELF. A move is an edit like any other — one
// transaction on the editor — so `writing-sheet.ts` hears it through TipTap's
// `update` and autosaves it exactly as it would a keystroke. The one edit with
// no transaction is a CHAPTER moving among chapters (the text in the editor
// does not change), which is told through `onEdit`. Every save is of the WHOLE
// piece: in the chapter view `body()` joins the chapters back together, and
// the sheet saves that. Nothing else here touches the document: the tree,
// find and Focus only read it and paint over it. The find field lives inside `#ws-form`, which treats every `input` as an
// edit, so `writing-sheet.ts` excludes the rail by id (`#ws-outline`).
//
// ⚠ WIRED BY HOOKS, NOT WOVEN IN. `writing-sheet.ts` is deliberately not
// split (its header says why), so features arrive as modules it calls — as
// `writing-proofread.ts` does: mount, `reset(format)` when a piece is loaded,
// `opened()` once the sheet is on screen, `replaced()` when a version's words
// go back in, and `body()` / `wholeText()` / `page()` wherever the sheet must
// see the whole piece rather than the chapter in the editor.

import { setText } from './quiet-dom';
import type { Editor } from '@tiptap/core';
import { undoDepth } from '@tiptap/pm/history';
import { TextSelection } from '@tiptap/pm/state';
import { MIN_SEARCH } from '../lib/search-highlight';
import {
  clearMatches,
  entryAt,
  entryAtScroll,
  findAll,
  jumpTo,
  jumpToMatch,
  matchFrom,
  outlineOf,
  paintMatches,
  posAtReadingLine,
  renderHits,
  type Match,
} from './editor-outline';
import {
  blockMove,
  focusAt,
  focusCss,
  focusRange,
  moveSection,
  reorder,
  sectionOf as sectionSpan,
  slotsFor,
  stepSlot,
  type Focus,
  type Slot,
} from './editor-moving';
import {
  applyTree,
  flash,
  glide,
  keepInBox,
  pathOf,
  renderOutline,
  stopGlide,
  targetFor,
  type Entry,
} from './outline-tree';
import { freshState, join, reshaped, split, textOf, topLevel, type Part } from './editor-chapters';
import { serializeFragment } from './editor-markdown';
import type { PageScope } from './page';
import { chipName, missingFacts, type LibraryWork } from '../lib/work-types';
import { citationsIn } from './editor-apparatus';

/** How readers get a piece — and the view the sheet holds it in. The `reader_format` column. */
export type ReaderFormat = 'whole' | 'chapters';

export interface WritingOutline {
  /**
   * A piece was just loaded into the editor, whole: forget everything about
   * the last one, and hold this one the way its readers get it.
   */
  reset(format: ReaderFormat): void;
  /** The sheet is on screen: measure where you are, which needs layout. */
  opened(): void;
  /**
   * The editor was just given the WHOLE piece again (a version's words put
   * back). In the chapter view it is cut anew, staying on the chapter you
   * were in if it still exists.
   */
  replaced(): void;
  /** The whole piece as Markdown while a chapter is in the editor; null when the editor holds it all. */
  body(): string | null;
  /** The whole piece's text while a chapter is in the editor (for its length); null otherwise. */
  wholeText(): string | null;
  /**
   * What is in the editor, as something that can be compared: the chapter's
   * own record, or null for the whole piece. An answer that took a while (the
   * proofreader) checks this has not changed before it marks anything.
   */
  page(): unknown;
  /** Whether the piece could be held a chapter at a time — two top-level headings or more. */
  canChapter(): boolean;
  /**
   * Every citation in the piece, in reading order — each chip, and each one
   * written inside a note (at the note's place) — in every chapter, not only
   * the one in the editor. `part` is the chapter, or -1 when the editor holds
   * the whole piece. What the citing sheet and the Sources count (ADR 0048).
   */
  citations(): { key: string; pos: number; part: number }[];
  /** The chapter in the editor, or -1 when it holds the whole piece. */
  here(): number;
  /** The works changed (a save in the citing sheet): say what Sources says now. */
  drawSources(): void;
}

interface Deps {
  page: PageScope;
  sheet: HTMLDialogElement;
  editor: Editor;
  /** `#ws-scroll` — the document's own scroller, which the rail is sticky in. */
  scroller: HTMLElement;
  /** The piece changed with no transaction to say so: a chapter moved, or a move was undone. */
  onEdit: () => void;
  /**
   * The author switched view, which is how readers get the piece: write it.
   * False if it could not be written — the view goes back, so the sheet never
   * shows one format while readers get the other.
   */
  onFormat: (format: ReaderFormat) => Promise<boolean>;
  /** Another chapter is in the editor: anything marked on the last one is stale. */
  onTurn: () => void;
  /**
   * The rail's Sources (ADR 0048): the Library by key, as the chips read it,
   * and the way to a work's facts — the citing sheet, facts only.
   */
  sources: { works: Map<string, LibraryWork>; openFacts: (key: string) => void };
}

const BLOCK_NAMES: Record<string, string> = {
  paragraph: 'the paragraph',
  bulletList: 'the list',
  orderedList: 'the list',
  blockquote: 'the quote',
  image: 'the image',
  codeBlock: 'the code',
  horizontalRule: 'the divider',
};

export function wireWritingOutline({
  page,
  sheet,
  editor,
  scroller,
  onEdit,
  onFormat,
  onTurn,
  sources,
}: Deps): WritingOutline {
  const $ = <T extends Element>(sel: string) => sheet.querySelector<T>(sel)!;
  const railEl = $<HTMLElement>('#ws-outline');
  const tree = $<HTMLOListElement>('[data-lf-tree]');
  const railBody = $<HTMLElement>('[data-lf-scrollbox]');
  const hitsBox = $<HTMLElement>('[data-lf-hits]');
  const find = $<HTMLInputElement>('[data-lf-find]');
  const allBtn = $<HTMLButtonElement>('[data-lf-all]');
  const hitsCount = $<HTMLElement>('[data-lf-hits-count]');
  const say = $<HTMLElement>('[data-lf-say]');
  const focusBtn = $<HTMLButtonElement>('[data-lf-focus]');
  const dropLine = $<HTMLElement>('[data-lf-drop]');
  const docPanel = $<HTMLElement>('#ws-panel-doc');
  const startBtn = $<HTMLButtonElement>('[data-lf-start]');
  const titleField = $<HTMLInputElement>('#ws-panel-doc input[name="title"]');
  const viewBox = $<HTMLElement>('[data-lf-view]');
  const turn = $<HTMLElement>('[data-lf-turn]');

  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  $<HTMLElement>('[data-lf-kbd]').textContent = mac ? '⌘F' : 'Ctrl F';

  let entries: Entry[] = [];
  let current = -1;
  let jumping = false;
  let swallowCancel = false;
  let matches: Match[] = [];
  let hit = -1; // the match you are on, or -1 before the first Enter/click

  /*
    Branches you opened or closed with a triangle — a PEEK. Kept until your
    next jump, then dropped (see `isOpen`). Expand all is not a peek: it stays
    until Collapse all.
  */
  const hand = new Map<string, boolean>();
  let expandAll = false;

  /** The section in focus, or null (see "Focus" below). */
  let inFocus: Focus | null = null;
  /** The depth Focus works at (`focusAt`): 0 the top level, 1 the one under it… */
  let focusLevel = 0;

  /*
    The chapter view (`editor-chapters.ts` has the design). `parts` is the
    piece cut at its top-level headings; `active` is the one in the editor;
    `cutTop` is the heading level the cut was made at. In the whole view,
    `parts` is empty and the editor holds everything.
  */
  let view: 'whole' | 'chapter' = 'whole';
  let parts: Part[] = [];
  let active = 0;
  let cutTop = 7;
  /** The chapter moves ⌘Z can still take back (see `undoChapterMove`). */
  const chapterMoves: { was: Part[]; part: Part; depth: number }[] = [];

  /**
   * Is the outline in front of you? Only on a wide enough window (the rail is
   * `display: none` below 64rem — the phone keeps the sheet it has), and only
   * on the Document tab. A key that belongs to the outline — ⌘F above all —
   * must not be taken while there is no outline to give it to.
   */
  const railShown = () => !docPanel.hidden && railEl.offsetParent !== null;

  // ── Sources: the works the piece cites (ADR 0048) ──────────────────────
  const srcBox = $<HTMLElement>('[data-lf-sources]');
  const srcList = $<HTMLUListElement>('[data-lf-sources-list]');
  const srcN = $<HTMLElement>('[data-lf-sources-n]');
  let srcDrawn = '';
  /** What the tree's rows were last drawn from (`refresh`). */
  let treeDrawn = '';

  /** Every citation, in reading order, across the chapters too. */
  function allCitations(): { key: string; pos: number; part: number }[] {
    if (view !== 'chapter') return citationsIn(editor.state.doc).map((c) => ({ ...c, part: -1 }));
    return parts.flatMap((p, k) =>
      citationsIn(k === active ? editor.state.doc : p.doc).map((c) => ({ ...c, part: k })),
    );
  }

  /**
   * Draw the Sources — each work once, by its own key (a key a merge left
   * counts as its work), with how often it is cited and what its facts still
   * lack. Redrawn only when what it says has changed: this runs on every
   * keystroke's refresh. Returns how many works are cited.
   */
  function drawSources(): number {
    const counts = new Map<string, number>();
    for (const c of allCitations()) {
      const key = sources.works.get(c.key)?.key ?? c.key;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const rows = [...counts].map(([key, n]) => ({ key, n, w: sources.works.get(key) }));
    const sig = JSON.stringify(rows.map((r) => [r.key, r.n, r.w ? missingFacts(r.w) : 0, r.w?.item.title]));
    if (sig === srcDrawn) return rows.length;
    srcDrawn = sig;
    srcBox.hidden = !rows.length;
    srcN.textContent = rows.length ? String(rows.length) : '';
    srcList.replaceChildren(
      ...rows.map(({ key, n, w }) => {
        const li = document.createElement('li');
        li.className = `lf-src${w ? '' : ' lf-src--missing'}`;
        const go = document.createElement('button');
        go.type = 'button';
        go.className = 'lf-src-go';
        go.dataset.srcGo = key;
        go.title = 'Go to its next citation';
        const title = document.createElement('span');
        title.className = 'lf-src-title';
        title.textContent = w ? w.item.title || key : `@${key}?`;
        const by = document.createElement('span');
        by.className = 'lf-src-by';
        by.textContent = [
          w ? chipName(w.item) : 'No work has this key',
          n === 1 ? 'cited once' : `cited ${n} times`,
        ].join(' · ');
        go.append(title, by);
        li.append(go);
        if (w) {
          const lacks = missingFacts(w);
          const facts = document.createElement('button');
          facts.type = 'button';
          facts.className = 'lf-src-facts';
          facts.dataset.srcFacts = key;
          facts.toggleAttribute('data-lacking', lacks.length > 0);
          facts.textContent = lacks.length ? `${lacks.length} missing` : 'Facts';
          facts.title = lacks.length ? `Missing: ${lacks.join(', ')} — fill them in` : 'Its facts';
          li.append(facts);
        }
        return li;
      }),
    );
    return rows.length;
  }
  srcList.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const facts = t.closest<HTMLElement>('[data-src-facts]');
    if (facts) return sources.openFacts(facts.dataset.srcFacts!);
    const go = t.closest<HTMLElement>('[data-src-go]');
    if (go) goToCitation(go.dataset.srcGo!);
  });

  /** The next citation of `key` after the caret, wrapping — into another chapter if that is where it is. */
  function goToCitation(key: string) {
    const of = () => allCitations().filter((c) => (sources.works.get(c.key)?.key ?? c.key) === key);
    const part = view === 'chapter' ? active : -1;
    const from = editor.state.selection.from;
    let next = of().find((c) => c.part > part || (c.part === part && c.pos > from)) ?? of()[0];
    if (!next) return;
    if (next.part !== part && !turnTo(next.part)) {
      // The book was cut again on the way: find it in the new arrangement.
      next = of().find((c) => c.part === active) ?? next;
    }
    if (view === 'chapter' && next.part !== active) return;
    if (inFocus && !inRange(next.pos)) focusOn(focusAt(ownOutline(), next.pos, focusLevel));
    editor.chain().setNodeSelection(next.pos).run();
    editor.view.focus();
    (editor.view.nodeDOM(next.pos) as HTMLElement | null)?.scrollIntoView({ block: 'center' });
  }

  // ── Derive, draw, mark ──────────────────────────────────────────────────
  let frame = 0;
  function schedule() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(refresh);
  }
  /** Run a refresh that typing has queued NOW — a move must act on the outline as it is, not a frame ago. */
  function flush() {
    if (!frame) return;
    cancelAnimationFrame(frame);
    refresh();
  }
  function refresh() {
    frame = 0;
    entries = outlineAll();
    /*
      ⚠ REBUILT ONLY WHEN THE ROWS WOULD SAY SOMETHING ELSE. This runs on every
      keystroke, and a rebuild inserts every row — in the admin, each insertion
      costs a restyle of the whole document (`quiet-dom.ts` has the
      measurement). What a row shows is its text, depth, branch and chapter,
      and whether it can be moved; typing in a paragraph changes none of them.
    */
    const sig = JSON.stringify([entries.map((e, k) => [e.text, e.depth, e.kids, e.part, canMove(k)])]);
    if (sig !== treeDrawn) {
      treeDrawn = sig;
      renderOutline(tree, entries);
      addGrips();
    }
    const cited = drawSources();
    /*
      ⚠ NO HEADINGS, NO COLUMN — NOT EVEN A HINT. The lab's first build said
      "No headings yet. Add one with H2 or H3…" in the margin, and the control
      essay showed why that is wrong: 58 of 59 published essays have no
      headings, so the hint would sit beside nearly every piece you open, a
      standing suggestion to add structure to writing that does not want any.
      The column arrives with the first heading, and the sheet widens to make
      room for it rather than taking it from the text (writing-outline.css).
    */
    // …or with the first citation: Sources is the rail's too, and most
    // pieces that cite have no headings.
    sheet.dataset.outline = entries.length || cited ? 'some' : 'none';
    nameIt();
    allBtn.hidden = !entries.some((e) => e.kids);
    railEl.toggleAttribute('data-flat', allBtn.hidden);
    // The switch only where there is a choice: two chapters or more — or in
    // the chapter view already, which must always be able to leave.
    viewBox.hidden = view === 'whole' && tops() < 2;
    renderTurn();
    if (!jumping) current = whereReading();
    if (finding()) runFind(false);
    applyFocus();
    paint();
  }
  function paint(animate = false) {
    applyTree(tree, entries, isOpen, current, animate);
    const parents = entries.flatMap((e, i) => (e.kids ? [i] : []));
    setText(allBtn, parents.length && parents.every(isOpen) ? 'Collapse all' : 'Expand all');
  }

  /** Top-level headings in the piece: its chapters. */
  const tops = () => entries.filter((e) => e.depth === 0).length;

  /*
    The outline in either view. In the chapter view it is still the WHOLE
    piece's outline — that is how you move between chapters — so every
    chapter not in the editor contributes its headings from its stashed
    document, tagged with the chapter it lives in.
  */
  function outlineAll(): Entry[] {
    if (view === 'whole') return outlineOf(editor.state.doc);
    const out: Entry[] = [];
    /*
      ⚠ THE OPENING HAS NO ROW OF ITS OWN. It had one, "Opening", directly
      under the title row — two rows doing the same thing, one of them in a
      word the author never wrote (Michael took the rec to drop it,
      2026-12-05). The title row is the way to the opening: it turns to the
      first page. Any heading inside the opening sits at the top of the tree,
      as text before the first heading does in the whole view.
    */
    parts.forEach((p, k) => {
      const own = outlineOf(k === active ? editor.state.doc : p.doc, cutTop, k);
      const shift = out.length;
      for (const e of own) out.push({ ...e, parent: e.parent >= 0 ? e.parent + shift : -1 });
    });
    return out;
  }
  /** The outline rows of the chapter in the editor: [from, to). */
  function activeRange(): [number, number] {
    if (view === 'whole') return [0, entries.length];
    const a = entries.findIndex((e) => e.part === active);
    if (a < 0) return [0, 0];
    let b = a;
    while (b < entries.length && entries[b].part === active) b++;
    return [a, b];
  }
  /**
   * Where you are reading. ⚠ IN THE CHAPTER VIEW, ONLY THE CHAPTER IN THE
   * EDITOR IS MEASURED: the other chapters' rows carry positions in THEIR
   * documents, and asking the editor's view for the node at one of those would
   * return whatever unrelated block happens to sit there.
   */
  function whereReading(): number {
    const [a, b] = activeRange();
    const r = entryAtScroll(editor, entries.slice(a, b), scroller);
    if (r >= 0) return a + r;
    // Above a chapter's heading is still that chapter. The opening has no row,
    // so above ITS first heading is nowhere — as before the first heading in
    // the whole view — not that heading's section.
    return view === 'chapter' && b > a && !parts[active]?.opening ? a : -1;
  }
  /** Which outline row a document position in chapter `part` (-1: the whole piece) belongs to. */
  function entryIn(part: number, pos: number): number {
    const slice = entries.filter((e) => e.part === part);
    const r = entryAt(slice, pos);
    return r < 0 ? -1 : entries.indexOf(slice[r]);
  }
  /** The chapter in the editor, or -1 when it holds the whole piece — `Entry.part`'s terms. */
  const here = () => (view === 'chapter' ? active : -1);
  /** The outline of the document IN THE EDITOR — positions the editor can use. */
  const ownOutline = () => outlineOf(editor.state.doc, view === 'chapter' ? cutTop : 7);

  /*
    ⚠ ON EVERY TRANSACTION THAT CHANGES THE DOCUMENT, NOT ON `update`. The
    sheet loads a piece with `setContent(…, { emitUpdate: false })` — so that
    loading is not mistaken for an edit and autosaved — and so does restoring
    a version. Neither emits `update`; both are a transaction.
  */
  editor.on('transaction', ({ transaction }) => {
    if (transaction.docChanged) schedule();
  });

  // ── The tree ─────────────────────────────────────────────────────────────
  /*
    ⚠ AN ACCORDION THAT FOLLOWS YOU — ONE RULE FOR CLICKS AND SCROLLING.
    Michael, 2026-12-04: *"clicking a heading in the outline … should open up
    one level of its children. Clicking a higher level should collapse that
    old one and open the children of the new one clicked."*

    So what is open is exactly THE PATH TO WHERE YOU ARE: every heading above
    the current one, and the current one itself — which is what shows its
    children, one level and no deeper. Scroll from one section into the next
    and the same thing happens without a click.

    Three decisions the rule needed that the sentence didn't say:
      • Clicking the section you are ALREADY in jumps to its top and leaves it
        open. It does not toggle — a click that sometimes opens and sometimes
        closes is one you have to look at before making. The triangle is the
        toggle.
      • A triangle is a PEEK: open a branch to look without going there, and
        it stays open while you read on — until your next jump, which means
        you have moved on, and the tree goes back to the path.
      • Expand all is a choice, not a peek: it survives jumps until you
        Collapse all.
  */
  function isOpen(i: number): boolean {
    const e = entries[i];
    if (!e) return false;
    const peek = hand.get(e.key);
    if (peek !== undefined) return peek;
    if (expandAll) return true;
    return current >= 0 && pathOf(entries, current).includes(i);
  }
  tree.addEventListener('click', (ev) => {
    const t = ev.target as Element;
    const twist = t.closest<HTMLElement>('[data-twist]');
    if (twist) {
      const i = Number(twist.dataset.twist);
      hand.set(entries[i].key, !isOpen(i));
      paint(true);
      return;
    }
    const b = t.closest<HTMLElement>('.lf-item');
    if (b) void go(Number(b.dataset.i));
  });
  allBtn.addEventListener('click', () => {
    expandAll = allBtn.textContent === 'Expand all';
    hand.clear();
    // Collapse all folds EVERYTHING, your own branch too — as a peek, so the
    // next jump brings the path back.
    if (!expandAll) entries.forEach((e) => e.kids && hand.set(e.key, false));
    paint(true);
  });

  // ── The beginning ──────────────────────────────────────────────────────
  /*
    The title at the head of the tree goes back to the beginning: the page to
    the top, then the caret to the start of the text — the order a row's jump
    uses, for the same reason (`jumpTo`). In Focus, what is in focus becomes
    whatever opens the piece. Its words are the title field's, live: retitle
    the piece and the outline follows. In the chapter view the beginning is
    the first page: it turns there, as the reader's does.
  */
  const workName = () => titleField.value.trim() || 'Untitled';
  function nameIt() {
    setText(startBtn, workName());
  }
  titleField.addEventListener('input', () => {
    nameIt();
    renderTurn(); // the opening's page-turn is named by the work
  });
  startBtn.addEventListener('click', () => {
    hand.clear();
    if (view === 'chapter' && active !== 0) return openChapter(0);
    if (inFocus) focusOn(focusAt(ownOutline(), 0, focusLevel));
    void moving(async () => {
      if (await glide(scroller, 0)) editor.chain().focus('start', { scrollIntoView: false }).run();
    });
  });

  // ── One chapter at a time ──────────────────────────────────────────────
  const topIn = (el: Node | null) =>
    el instanceof HTMLElement
      ? el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
      : 0;
  /**
   * A chapter's name on the page-turn at its foot. The opening is named by the
   * WORK, as the reader's Previous names it — "Opening" is a word the author
   * never wrote (plan 47's loose-ends review).
   */
  const titleOf = (p: Part | undefined) =>
    !p ? '' : p.opening ? workName() : p.doc.firstChild?.textContent.trim() || 'Untitled';

  function load(k: number) {
    active = k;
    const p = parts[k];
    editor.view.updateState(p.state ?? freshState(editor, p.doc));
    // A focus is a position in the chapter you left; in the new one, the
    // chapter itself is in focus (or its opening) until you step elsewhere.
    if (inFocus) inFocus = focusAt(ownOutline(), 0, focusLevel);
    scroller.scrollTop = 0;
    if (finding()) runFind(false); // the matches painted belong to the page you left
    onTurn();
    refresh();
  }
  /**
   * Put the editor's chapter back into the piece. False when it stopped being
   * exactly one chapter (see `turnTo`) — the caller must re-cut first.
   */
  function stash(): boolean {
    parts[active].doc = editor.state.doc;
    parts[active].state = editor.state;
    return topLevel(parts.map((p) => p.doc)) === cutTop && !reshaped(editor.state.doc, parts[active].opening, cutTop);
  }
  /**
   * Put chapter `k` in the editor. Returns false when the piece had to be cut
   * again first — the outline the caller was acting on is then stale.
   *
   * ⚠ THE CHAPTER YOU LEAVE MAY NO LONGER BE ONE CHAPTER. Type a new top-level
   * heading in the middle of it and it is two; delete its heading and it
   * belongs to the one before; change the top level and every cut moves. Then
   * the whole piece is joined and cut again, and the chapter you asked for is
   * found by its first block (the same node object survives a join and a
   * cut). That re-cut drops every chapter's undo history, which is the honest
   * price of the structure changing under it — and rare.
   */
  function turnTo(k: number): boolean {
    if (stash()) {
      load(k);
      return true;
    }
    const top = topLevel(parts.map((p) => p.doc));
    const anchor = parts[k]?.doc.firstChild;
    parts = split(join(parts), top);
    cutTop = top;
    chapterMoves.length = 0; // they name chapters that no longer exist as such
    load(
      Math.max(
        0,
        parts.findIndex((p) => p.doc.firstChild === anchor),
      ),
    );
    return false;
  }
  /** Turn the page: the chapter from its top, caret at its start. */
  function openChapter(k: number) {
    hand.clear();
    turnTo(k);
    editor.chain().focus(1, { scrollIntoView: false }).run();
    current = whereReading();
    paint(true);
  }
  /** Cut the whole piece in the editor into chapters, and put chapter `k` in it. */
  function cut(k: (parts: Part[]) => number) {
    chapterMoves.length = 0;
    const doc = editor.state.doc;
    cutTop = topLevel([doc]);
    parts = split(doc, cutTop);
    view = 'chapter';
    load(k(parts));
  }
  /*
    ⚠ SWITCHING VIEW KEEPS YOUR PLACE. The sentence at the top of the screen
    before the switch is at the top after it, in both directions — measured as
    "how far into the chapter you had scrolled", which is the same number in
    both views because the chapter is laid out identically in each.
  */
  function enterChapters() {
    unfocus();
    const at = posAtReadingLine(editor, scroller);
    let kStart = 0;
    let into = 0;
    cut((ps) => {
      let k = 0;
      let start = 0;
      ps.forEach((p, j) => {
        if (at >= start) {
          k = j;
          kStart = start;
        }
        start += p.doc.content.size;
      });
      into = scroller.scrollTop - topIn(editor.view.nodeDOM(kStart));
      return k;
    });
    scroller.scrollTop = topIn(editor.view.nodeDOM(0)) + into;
    current = whereReading();
    paint();
  }
  function enterWhole() {
    unfocus();
    chapterMoves.length = 0;
    parts[active].doc = editor.state.doc;
    const into = scroller.scrollTop - topIn(editor.view.nodeDOM(0));
    const start = parts.slice(0, active).reduce((sum, p) => sum + p.doc.content.size, 0);
    const whole = join(parts);
    view = 'whole';
    parts = [];
    /*
      ⚠ A FRESH HISTORY, NOT THE CHAPTER'S. The whole piece is a new document
      to the editor, and a chapter's undo steps carry positions in the
      chapter. What ⌘Z could reach in the chapter view, it cannot here — the
      same as opening the piece afresh.
    */
    editor.view.updateState(freshState(editor, whole));
    onTurn();
    refresh();
    scroller.scrollTop = topIn(editor.view.nodeDOM(start)) + into;
    current = whereReading();
    paint();
  }
  /*
    ⚠ ONE SETTING, PER PIECE: HOW YOU WRITE IT IS HOW READERS GET IT.
    Michael, 2026-12-05: *"I think it should be one and the same, so as to not
    confuse the implementation and also because I dont see any practical case
    where if I select one way for the reader, I wouldnt want to work on it in
    the same way."* So Whole piece here means readers get one page, and One
    chapter at a time means they get a chapter per page. It is written the
    moment you switch, like the music link — not with the words, so a
    published piece changes format without a Save changes.

    ⚠ IF IT CANNOT BE WRITTEN, THE VIEW GOES BACK. The switch is the setting:
    a sheet showing chapters while readers still get one page would make it a
    view switch that sometimes also publishes, which is the confusion the one
    setting exists to prevent.
  */
  function pressed() {
    viewBox
      .querySelectorAll<HTMLButtonElement>('[data-view]')
      .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
  }
  let switching = false;
  viewBox.addEventListener('click', async (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('[data-view]');
    if (!b || b.dataset.view === view || switching) return;
    const to = b.dataset.view === 'chapter' ? 'chapter' : 'whole';
    switching = true;
    if (to === 'chapter') enterChapters();
    else enterWhole();
    pressed();
    const ok = await onFormat(to === 'chapter' ? 'chapters' : 'whole');
    if (!ok && view === to) {
      if (to === 'chapter') enterWhole();
      else enterChapters();
      pressed();
    }
    switching = false;
  });
  function renderTurn() {
    turn.hidden = view !== 'chapter';
    if (turn.hidden) return;
    const [prev, next] = turn.querySelectorAll<HTMLButtonElement>('[data-lf-turn-to]');
    prev.hidden = active === 0;
    next.hidden = active >= parts.length - 1;
    setText(prev.querySelector('[data-lf-turn-title]')!, titleOf(parts[active - 1]));
    setText(next.querySelector('[data-lf-turn-title]')!, titleOf(parts[active + 1]));
  }
  turn.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('[data-lf-turn-to]');
    if (b) openChapter(active + (b.dataset.lfTurnTo === 'next' ? 1 : -1));
  });

  // ── Which section are you in: where you are READING, not the caret ───────
  // Michael's verdict on the lab's first round: the highlight follows the
  // scroll. The caret can be pages behind what you are looking at.
  let scrollFrame = 0;
  scroller.addEventListener(
    'scroll',
    () => {
      if (jumping || docPanel.hidden) return;
      cancelAnimationFrame(scrollFrame);
      scrollFrame = requestAnimationFrame(() => {
        if (jumping) return; // a jump began between the event and this frame
        const was = current;
        current = whereReading();
        if (current !== was) paint(true);
      });
    },
    { passive: true },
  );

  // ── Jump ─────────────────────────────────────────────────────────────────
  /*
    ⚠ THE HIGHLIGHT IS PINNED WHILE THE PAGE MOVES. Otherwise it races through
    every section between here and there, which reads as the outline not
    knowing where you asked to go. Released when the jump ends.
  */
  async function go(i: number) {
    let e = entries[i];
    if (!e) return;
    hand.clear(); // a jump ends every peek
    if (view === 'chapter' && e.part !== active) {
      // Another chapter: turn to it. Its heading IS the top of the page, so a
      // click on the chapter itself ends there; a section inside it is jumped
      // to once the chapter is in the editor — unless the piece had to be
      // re-cut on the way, when the row clicked may no longer exist.
      const first = entries.findIndex((x) => x.part === e.part);
      const key = e.key;
      const clean = turnTo(e.part);
      i = entries.findIndex((x) => x.key === key);
      if (i === first || !clean || i < 0) {
        editor.chain().focus(1, { scrollIntoView: false }).run();
        current = whereReading();
        paint(true);
        return;
      }
      e = entries[i];
    }
    current = i;
    const target = e;
    // In focus, the row you click is the section in focus — at its own level,
    // so clicking a top-level section widens to it and an H4 narrows to it.
    if (inFocus) {
      focusLevel = e.depth;
      focusOn({ pos: e.pos, depth: e.depth });
    }
    await moving(() => jumpTo(editor, target, scroller));
  }
  /*
    ⚠ ONLY THE NEWEST JUMP RELEASES THE PIN. Click one section, then another
    before the first glide ends: the first jump is superseded, and letting it
    finish anyway unpinned the highlight and measured "where you are" while the
    second jump was mid-flight — half a screen short, so the section before it
    was marked current and opened in the outline. A jump that has been
    overtaken has nothing left to say.
  */
  let jumpToken = 0;
  async function moving(run: () => Promise<void>) {
    const mine = ++jumpToken;
    jumping = true;
    paint(true);
    await run();
    if (mine !== jumpToken) return;
    jumping = false;
    current = whereReading();
    paint(true);
  }

  // ── Find ─────────────────────────────────────────────────────────────────
  /*
    Typing filters nothing and moves nothing: it lists every match with its
    sentence, and paints them on the page you are looking at. Moving is yours
    to ask for —
      Enter / ↓        the next match after where you are reading, then on;
      Shift+Enter / ↑  back;
      click a result   go there AND select it in the editor, to act on it;
      Escape           back to writing: the match you were on is selected, or,
                       if you never moved, the caret goes where you are
                       reading — never back to wherever it was left, which in
                       a long piece can be forty pages away.
    This is find as every editor has it, which is the point: it should need
    no learning.
  */
  const finding = () => find.value.trim().length >= MIN_SEARCH;
  const sectionOfMatch = (m: Match) => entryIn(m.part, m.from);

  function runFind(fresh: boolean) {
    if (!finding()) {
      matches = [];
      hit = -1;
      railEl.dataset.mode = 'outline';
      hitsBox.hidden = true;
      clearMatches();
      return;
    }
    // The whole piece, always — in the chapter view, every chapter's stashed
    // document as well as the one in the editor.
    matches =
      view === 'whole'
        ? findAll(editor.state.doc, find.value)
        : parts.flatMap((p, k) => findAll(k === active ? editor.state.doc : p.doc, find.value, k));
    if (fresh) hit = -1;
    else hit = Math.min(hit, matches.length - 1);
    railEl.dataset.mode = 'find';
    hitsBox.hidden = false;
    hitsCount.textContent = renderHits(hitsBox, matches, entries, sectionOfMatch);
    markHit();
  }
  function markHit() {
    // Only the chapter in the editor can be painted; the rest are listed.
    const shown = view === 'whole' ? matches : matches.filter((m) => m.part === active);
    paintMatches(editor.view, shown, hit >= 0 ? shown.indexOf(matches[hit]) : -1);
    hitsBox.querySelectorAll('.lf-hit[data-active]').forEach((b) => b.removeAttribute('data-active'));
    const row = hitsBox.querySelector<HTMLElement>(`.lf-hit[data-n="${hit}"]`);
    if (row) {
      row.setAttribute('data-active', '');
      keepInBox(row);
    }
    if (hit >= 0) hitsCount.textContent = `${(hit + 1).toLocaleString()} of ${matches.length.toLocaleString()}`;
  }
  async function goHit(n: number, select: boolean) {
    let m = matches[n];
    if (!m) return;
    hand.clear();
    if (m.part !== here()) {
      // In another chapter: turn to it first. `load` runs the search again
      // over the new arrangement; unless the piece had to be re-cut, the match
      // is at the same place in the list.
      if (!turnTo(m.part)) return;
      m = matches[n];
      if (!m) return;
    }
    // A match folded out of sight: its section comes into focus first, or
    // there is nothing on screen to scroll to.
    if (inFocus && !inRange(m.from)) focusOn(focusAt(ownOutline(), m.from, focusLevel));
    hit = n;
    markHit();
    const target = m;
    await moving(() => jumpToMatch(editor, target, scroller, select));
  }
  function step(dir: 1 | -1) {
    if (!matches.length) return;
    const from = matchFrom(matches, posAtReadingLine(editor, scroller), here());
    const n = hit < 0 ? (dir === 1 ? from : from - 1) : hit + dir;
    void goHit((n + matches.length) % matches.length, false);
  }
  function backToWriting() {
    const m = matches[hit];
    if (m) editor.chain().setTextSelection({ from: m.from, to: m.to }).focus(null, { scrollIntoView: false }).run();
    else editor.chain().focus(posAtReadingLine(editor, scroller), { scrollIntoView: false }).run();
    find.value = '';
    runFind(true);
    paint();
  }
  function clearFind() {
    find.value = '';
    runFind(true);
  }

  let findFrame = 0;
  find.addEventListener('input', () => {
    cancelAnimationFrame(findFrame);
    findFrame = requestAnimationFrame(() => {
      findFrame = 0;
      runFind(true);
    });
  });
  find.addEventListener('keydown', (e) => {
    /*
      ⚠ A KEY THAT MOVES FIRST FLUSHES THE SEARCH TYPING HAS QUEUED. Typing
      runs the search on the next frame; an Enter inside that frame — paste a
      phrase and hit Enter — walked the PREVIOUS term's matches, or none.
    */
    if (findFrame && ['Enter', 'ArrowDown', 'ArrowUp', 'Escape'].includes(e.key)) {
      cancelAnimationFrame(findFrame);
      findFrame = 0;
      runFind(true);
    }
    // Enter is also taken from the form: `#ws-form` would treat it as an
    // implicit submit (it refuses those, but the keystroke is find's).
    if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      step(e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey) ? -1 : 1);
    } else if (e.key === 'Escape') {
      /*
        ⚠ ESCAPE GOES BACK TO WRITING AND DOES NOT CLOSE THE SHEET. Escape on
        a modal dialog is a close request, and `wireSheetDismiss` turns the
        `cancel` it fires into "close the sheet". Preventing this keydown is
        what stops the request in Chromium (measured 2026-12-05: no `cancel`
        at all); `swallowCancel` is the second half, for an engine that sends
        `cancel` anyway — the listener below spends it. It is cleared on the
        next task, because a flag left standing would eat the NEXT close
        request, the one meant to close the sheet. (`type="text"`, not
        `search`: a search field clears itself on Escape and fires no
        `cancel` at all, so the two halves would never meet.)
      */
      e.preventDefault();
      backToWriting();
      swallowCancel = true;
      setTimeout(() => (swallowCancel = false));
    }
  });
  /*
    In the CAPTURE phase on the sheet itself, so it runs before
    `wireSheetDismiss`'s own `cancel` listener and can stop it: an event at
    its target runs capturing listeners first.
  */
  sheet.addEventListener(
    'cancel',
    (e) => {
      if (!swallowCancel) return;
      swallowCancel = false;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    { capture: true },
  );
  /*
    × clears and STAYS in the field — you cleared it to type something else.
    It does not move the page or the caret; Escape is the way back to writing.
  */
  $<HTMLButtonElement>('[data-lf-clear]').addEventListener('click', () => {
    clearFind();
    find.focus();
  });
  hitsBox.addEventListener('click', (ev) => {
    const b = (ev.target as Element).closest<HTMLElement>('.lf-hit');
    if (b) void goHit(Number(b.dataset.n), true);
  });
  /*
    ⌘F / Ctrl+F finds IN THE PIECE while the outline is showing, starting from
    the words you have selected. ⚠ IT TAKES OVER THE BROWSER'S FIND, which is a
    real cost — and the reason it is only the FIRST press: with the field
    already focused, the keystroke goes through to the browser. In a writing
    tool "find" means the piece, not the page; it is what every editor does.
    A piece with no headings has no rail, and ⌘F there is the browser's.
  */
  sheet.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'f') return;
    if (!railShown() || document.activeElement === find) return;
    e.preventDefault();
    const { from, to } = editor.state.selection;
    const picked = editor.state.doc.textBetween(from, to, ' ').trim();
    if (picked && picked.length <= 80 && !picked.includes('\n')) {
      find.value = picked;
      runFind(true);
    }
    find.focus();
    find.select();
  });

  // ── Moving a section ─────────────────────────────────────────────────────
  const docSize = () => editor.state.doc.content.size;
  /** A chapter's own row in the chapter view: it moves among chapters, as a chapter. */
  const isChapterRow = (k: number) => view === 'chapter' && entries[k]?.depth === 0;
  /**
   * Which rows can be picked up.
   *
   * ⚠ IN THE CHAPTER VIEW: CHAPTERS, AND THE SECTIONS OF THE CHAPTER IN FRONT
   * OF YOU — never a section of a chapter you can't see, nor a section across
   * into another chapter. Those live in stashed documents with undo histories
   * of their own, so such a move would be an edit in two histories at once,
   * and ⌘Z could only ever take back half of it: the section gone from one
   * chapter and still in the other. Whole piece moves anything anywhere, as
   * one step — it is the view for rearranging a book across chapters.
   */
  function canMove(k: number): boolean {
    const e = entries[k];
    if (!e) return false;
    return view === 'whole' || e.part === active || isChapterRow(k);
  }
  /**
   * Where chapter row `k` may go: in front of another chapter, or last. Never
   * in front of the opening — whatever comes before the first chapter is the
   * piece's first page by definition, not a chapter that can trade places.
   * `pos` is a place in `parts`.
   */
  function chapterSlots(k: number): Slot[] {
    const from = entries[k].part;
    const out: Slot[] = [];
    entries.forEach((x, j) => {
      if (isChapterRow(j) && x.part !== from && x.part !== from + 1) out.push({ pos: x.part, before: j });
    });
    if (from !== parts.length - 1) out.push({ pos: parts.length, before: -1 });
    return out;
  }
  const slotsOf = (k: number) =>
    isChapterRow(k) ? chapterSlots(k) : slotsFor(entries, k, docSize(), view === 'chapter');
  /** Row `k`'s extent in the terms its slots use: a run of chapters, or of the document. */
  const spanOf = (k: number): [number, number] =>
    isChapterRow(k) ? [entries[k].part, entries[k].part + 1] : sectionSpan(entries, k, docSize());

  function addGrips() {
    tree.querySelectorAll<HTMLElement>('.lf-row').forEach((row) => {
      if (!canMove(Number(row.dataset.i))) return;
      row.draggable = true;
      const g = document.createElement('span');
      g.className = 'lf-grip';
      g.title = 'Drag to move it, with everything under it (or Alt+↑/↓)';
      row.append(g);
    });
  }

  /*
    A line in the rail, where the word "Outline" sits, then gone. ⚠ NOT
    `#ws-status-text`: that is autosave's channel, and a move IS an edit — the
    "Saving…" it sets off would overwrite "Moved …" a second later. The same
    reason the proofread chip has an element of its own. `aria-live`, so the
    move is heard as well as seen.
  */
  let said = 0;
  function announce(msg: string) {
    say.textContent = msg;
    clearTimeout(said);
    said = window.setTimeout(() => (say.textContent = ''), 4000);
  }

  /**
   * Move row `k` to `slot`. Where the gesture came from decides what the page
   * does about it:
   *   text — Alt+↑/↓ with the caret in the heading. The heading stays where it
   *          is on screen and the piece rearranges around it: you are holding
   *          it, and your eyes are on it — so no wash either, which on every
   *          tap of a walk would only flicker (`holdAt`).
   *   rail — a drag, or Alt+↑/↓ on a row. The page glides to where the
   *          section landed and washes it, because you were looking at the
   *          outline, not at the text; focus stays on the row, so Alt+↑/↓ can
   *          keep walking it.
   */
  function moveRow(k: number, slot: Slot, from: 'text' | 'rail') {
    const e = entries[k];
    if (isChapterRow(k)) return moveChapter(e.part, slot.pos, from);
    const [a, b] = sectionSpan(entries, k, docSize());
    const was = editor.view.nodeDOM(a);
    const y0 = was instanceof HTMLElement ? was.getBoundingClientRect().top : 0;
    const focusInside = inFocus && inFocus.pos >= a && inFocus.pos < b ? inFocus.pos - a : -1;
    const at = moveSection(editor, a, b, slot.pos);
    // The focus travels with the section it was in; and a section moved out
    // of the focus brings the focus with it — the page follows what you
    // moved, and in focus, only what is in focus can be followed.
    if (inFocus && focusInside >= 0) inFocus = { ...inFocus, pos: at + focusInside };
    else if (inFocus && !inRange(at)) inFocus = focusAt(ownOutline(), at, focusLevel);
    flush();
    announce(`Moved “${e.text}”`);
    if (from === 'text') return holdAt(at, y0);
    const el = editor.view.nodeDOM(at);
    if (!(el instanceof HTMLElement)) return;
    const i = entries.findIndex((x) => x.part === e.part && x.pos === at);
    if (i < 0) return;
    current = i;
    void moving(async () => {
      if (await glide(scroller, targetFor(el, scroller))) flash(el);
    });
    tree.querySelector<HTMLElement>(`.lf-item[data-i="${i}"]`)?.focus({ preventScroll: true });
  }

  /**
   * A chapter moves as a chapter: the piece's order changes, and every chapter
   * keeps its own document and its own undo history. The text in the editor
   * does not change at all — what you see move is the outline and the
   * Previous / Next at the foot — so there is no transaction for the sheet to
   * hear, and it is told (`onEdit`).
   */
  function moveChapter(k: number, before: number, from: 'text' | 'rail') {
    if (!stash()) {
      // The chapter in the editor has just become two (or none): the piece is
      // re-cut, and the row you moved may not be the chapter it was.
      turnTo(active);
      announce('The chapters changed as you moved — try again');
      return;
    }
    const keep = parts[active];
    const moved = parts[k];
    chapterMoves.push({ was: parts, part: keep, depth: undoDepth(editor.state) });
    parts = reorder(parts, k, before);
    active = parts.indexOf(keep);
    refresh();
    onEdit();
    announce(`Moved “${titleOf(moved)}”`);
    if (from === 'text') return;
    const i = entries.findIndex((x, j) => isChapterRow(j) && x.part === parts.indexOf(moved));
    tree.querySelector<HTMLElement>(`.lf-item[data-i="${i}"]`)?.focus({ preventScroll: true });
  }

  /*
    ⌘Z FOR A CHAPTER MOVE. No chapter's history holds it, so the piece keeps
    its own short list: the order before each move, the chapter that was in
    the editor, and how deep that chapter's undo history was at the time. ⌘Z
    takes the move back only when that history is at that depth again — so
    undo still runs strictly backwards: type after moving a chapter, and ⌘Z
    takes the typing first, then the move. Turn to another chapter and ⌘Z
    there is that chapter's; come back, and the move is next again.
  */
  function undoChapterMove(): boolean {
    const u = chapterMoves[chapterMoves.length - 1];
    if (view !== 'chapter' || !u || parts[active] !== u.part || undoDepth(editor.state) !== u.depth) return false;
    chapterMoves.pop();
    stash();
    parts = u.was;
    active = parts.indexOf(u.part);
    refresh();
    onEdit();
    announce('Move undone');
    return true;
  }
  /*
    ⌘Z FROM THE OUTLINE, AND FOR A CHAPTER MOVE FROM ANYWHERE. After a drag or
    Alt+↑/↓ on a row, focus is on the row — and ⌘Z there reached nothing, so
    the move you had just made could not be taken back from where you made it.
    A section move is one step in the editor's own history (`moveSection`), so
    on the rail this only has to hand the key to it; a chapter move is in no
    history (`undoChapterMove`), so it is taken first, in the capture phase,
    before the editor's keymap can spend the key on a history that does not
    hold it. Fields keep their own ⌘Z (the title, the find field).
  */
  sheet.addEventListener(
    'keydown',
    (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      const undo = key === 'z' && !e.shiftKey;
      const redo = (key === 'z' && e.shiftKey) || (key === 'y' && !e.shiftKey && !mac);
      const t = e.target as Element;
      if ((!undo && !redo) || t.closest('input, textarea, select')) return;
      if (undo && undoChapterMove()) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (!railEl.contains(t)) return;
      e.preventDefault();
      if (undo) editor.commands.undo();
      else editor.commands.redo();
    },
    true,
  );
  // The toolbar's own Undo button, too.
  sheet.addEventListener(
    'click',
    (e) => {
      if ((e.target as Element).closest('[data-cmd="undo"]') && undoChapterMove()) e.stopPropagation();
    },
    true,
  );

  /** Put the block now at `at` back where it was on screen (`y0`): you are holding it. */
  function holdAt(at: number, y0: number) {
    const el = editor.view.nodeDOM(at);
    if (!(el instanceof HTMLElement)) return;
    stopGlide(scroller); // a jump still landing would undo this
    scroller.scrollTop += el.getBoundingClientRect().top - y0;
  }

  /*
    ALT+↑/↓ — THE HOUSE'S REORDER KEYS (scripts/list-reorder.ts), on a row in
    the outline or in the text. In the text it MOVES WHAT THE CARET IS IN: in
    a heading, the heading's whole section; in a paragraph, the paragraph (a
    list or a quote as one block; a selection, every block it touches).
    Michael, 2026-12-05, taking the recommendation: the manifesto is a run of
    bold-claim paragraphs, reordering them is the edit it invites, and they
    have no row in the outline to drag. It crosses headings — see `blockMove`.

    ⚠ ON A MAC THIS TAKES ⌥↑/⌥↓, which in a paragraph is a real caret move (to
    the paragraph's start or end). Michael writes on Windows, where Alt+↑/↓ in
    a text field does nothing, so the keys are free there; if the sheet is
    ever written in on a Mac, ⌥⇧↑ is the candidate.
  */
  function stepRow(k: number, up: boolean, from: 'text' | 'rail') {
    const [a, b] = spanOf(k);
    const s = stepSlot(slotsOf(k), a, b, up);
    if (s) moveRow(k, s, from);
    else announce(up ? 'Already first' : 'Already last');
  }
  const altArrow = (e: KeyboardEvent) =>
    e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown');
  tree.addEventListener('keydown', (e) => {
    if (!altArrow(e)) return;
    const k = Number((e.target as Element).closest<HTMLElement>('.lf-item')?.dataset.i ?? -1);
    if (!canMove(k)) return;
    e.preventDefault();
    flush();
    stepRow(k, e.key === 'ArrowUp', 'rail');
  });
  $<HTMLElement>('#ws-editor').addEventListener(
    'keydown',
    (e) => {
      // ⌘A / Ctrl+A in focus selects the section, not the whole piece — a
      // select-all that reached into text folded out of sight would let the
      // next keystroke replace pages you cannot see.
      if (inFocus && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a') {
        const r = range();
        if (!r) return;
        e.preventDefault();
        e.stopPropagation();
        const { doc } = editor.state;
        editor.view.dispatch(editor.state.tr.setSelection(TextSelection.between(doc.resolve(r[0]), doc.resolve(r[1]))));
        return;
      }
      if (!altArrow(e)) return;
      const up = e.key === 'ArrowUp';
      const { doc, selection } = editor.state;
      const first = selection.$from.index(0);
      let last = selection.$to.index(0);
      // A selection ending at the very start of a block does not touch it.
      if (last > first && selection.$to.parentOffset === 0) last--;
      const blocks = Array.from({ length: last - first + 1 }, (_, i) => doc.child(first + i));
      if (blocks[0].type.name === 'heading' && blocks.length === 1) {
        // A heading: its section.
        flush();
        const at = selection.$from.before(1);
        const k = entries.findIndex((x) => x.part === here() && x.pos === at);
        if (k < 0) return; // an empty heading is not in the outline
        e.preventDefault();
        e.stopPropagation();
        return stepRow(k, up, 'text');
      }
      // A selection reaching into a heading would carry a heading without its
      // section — that is two different moves, so it is neither.
      if (blocks.some((b) => b.type.name === 'heading')) return;
      e.preventDefault();
      e.stopPropagation();
      // In a chapter, never above its own heading: that would carry the block
      // into the chapter before.
      const m = blockMove(doc, first, last, up, view === 'chapter' && !parts[active]?.opening);
      if (!m) return announce(up ? 'Already first' : 'Already last');
      const was = editor.view.nodeDOM(m.from);
      const y0 = was instanceof HTMLElement ? was.getBoundingClientRect().top : 0;
      const at = moveSection(editor, m.from, m.to, m.target);
      flush();
      holdAt(at, y0);
      const name = blocks.length > 1 ? `${blocks.length} blocks` : (BLOCK_NAMES[blocks[0].type.name] ?? 'the block');
      announce(`Moved ${name} ${up ? 'up' : 'down'}`);
    },
    true,
  );

  // ── Dragging a row ──
  let dragK = -1;
  let dragSlots: Slot[] = [];
  let dropAt: Slot | null = null;
  let peekRow = -1;
  let peekTimer = 0;
  const rowEl = (k: number) => tree.querySelector<HTMLElement>(`.lf-row[data-i="${k}"]`);
  /** The rows a dragged row carries: itself and everything under it. */
  function carried(k: number): number[] {
    if (isChapterRow(k)) return entries.flatMap((x, j) => (x.part === entries[k].part ? [j] : []));
    const out = [k];
    for (let j = k + 1; j < entries.length; j++) {
      if (entries[j].part !== entries[k].part || entries[j].depth <= entries[k].depth) break;
      out.push(j);
    }
    return out;
  }
  /** Where slot `s` is drawn: atop the row it goes in front of, or under the last row it may follow. */
  function slotY(s: Slot): number | null {
    if (s.before >= 0) {
      const r = rowEl(s.before);
      return r && !r.hidden ? r.getBoundingClientRect().top : null;
    }
    const part = entries[dragK].part;
    const rows = [...tree.querySelectorAll<HTMLElement>('.lf-row:not([hidden])')].filter(
      (r) => view === 'whole' || isChapterRow(dragK) || entries[Number(r.dataset.i)]?.part === part,
    );
    return rows.length ? rows[rows.length - 1].getBoundingClientRect().bottom : null;
  }
  function endDrag() {
    dragK = -1;
    dropAt = null;
    peekRow = -1;
    clearTimeout(peekTimer);
    dropLine.hidden = true;
    tree.querySelectorAll('.is-dragging').forEach((r) => r.classList.remove('is-dragging'));
  }
  tree.addEventListener('dragstart', (e) => {
    const k = Number((e.target as Element).closest<HTMLElement>('.lf-row')?.dataset.i ?? -1);
    if (!canMove(k) || !e.dataTransfer) return e.preventDefault();
    flush();
    dragK = k;
    dragSlots = slotsOf(k);
    e.dataTransfer.effectAllowed = 'move';
    // Firefox will not begin a drag with an empty DataTransfer
    // (list-reorder.ts). ⚠ A TYPE OF OUR OWN, NOT text/plain: dropped on the
    // text by mistake, a text payload would be typed into the piece.
    e.dataTransfer.setData('application/x-lf-section', String(k));
    for (const j of carried(k)) rowEl(j)?.classList.add('is-dragging');
    dropLine.style.setProperty('--depth', String(isChapterRow(k) ? 0 : entries[k].depth));
  });
  railBody.addEventListener('dragover', (e) => {
    if (dragK < 0) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    /*
      THE NEAREST SLOT TO THE POINTER, wherever the pointer is — not "above or
      below the row under it" (list-reorder's rule, for a flat list). In a tree
      most gaps between rows are not places this section may go, and a line
      that vanished over them, or showed where the drop would be refused,
      would be a line you could not trust. Indented to the level the section
      keeps.
    */
    let best: Slot | null = null;
    let bestD = Infinity;
    let bestY = 0;
    for (const s of dragSlots) {
      const y = slotY(s);
      if (y === null || Math.abs(e.clientY - y) >= bestD) continue;
      best = s;
      bestD = Math.abs(e.clientY - y);
      bestY = y;
    }
    dropAt = best;
    dropLine.hidden = !best;
    if (best) dropLine.style.top = `${bestY - railBody.getBoundingClientRect().top + railBody.scrollTop}px`;
    // Hold over a folded branch and it opens: the way into a section's
    // sub-sections in the middle of a drag.
    const k = Number((e.target as Element).closest<HTMLElement>('.lf-row')?.dataset.i ?? -1);
    if (k === peekRow) return;
    peekRow = k;
    clearTimeout(peekTimer);
    if (k >= 0 && entries[k].kids && !isOpen(k))
      peekTimer = window.setTimeout(() => {
        hand.set(entries[k].key, true);
        paint(true);
      }, 600);
  });
  railBody.addEventListener('drop', (e) => {
    if (dragK < 0) return;
    e.preventDefault();
    const k = dragK;
    const s = dropAt;
    endDrag();
    if (s) moveRow(k, s, 'rail');
  });
  tree.addEventListener('dragend', endDrag);
  // Dropped anywhere but the outline, a row does nothing — above all not on
  // the text, where the editor would take it as something to insert.
  scroller.addEventListener(
    'drop',
    (e) => {
      if (dragK >= 0 && !(e.target as Element).closest('[data-lf-scrollbox]')) {
        e.preventDefault();
        e.stopPropagation();
        endDrag();
      }
    },
    true,
  );

  // ── Focus on one section ─────────────────────────────────────────────────
  /*
    ⚠ IT FOLLOWS YOU, LIKE THE OUTLINE. Focus is "the section you are in", not
    "the section you picked": step onto another heading — arrow keys, a click
    on a folded heading, find, undo — and that section is the one in focus, at
    the level Focus works at (`focusLevel`, `focusAt`). A click on a row in the
    outline focuses exactly that row and sets the level to its own: that is
    how you widen from a section to the one above it, or narrow to an H4.

    IT STARTS AT THE TOP LEVEL (Michael, 2026-12-05, taking the
    recommendation): a section of the manifesto, a chapter of a book. The
    lab's first build started at the innermost section, which on the book was
    usually an H4 a few paragraphs long — you would widen it every time.
    Narrowing is one click on a row.

    What folds is the body of every other section; their headings stay, so the
    piece reads as its outline around the one part opened out. It is a way of
    LOOKING — nothing in the document changes, and the next piece you open
    starts unfocused.
  */
  const focusStyle = document.createElement('style');
  sheet.append(focusStyle);
  page.cleanup(() => focusStyle.remove());
  function range(): [number, number] | null {
    return inFocus ? focusRange(ownOutline(), inFocus, docSize()) : null;
  }
  function inRange(pos: number): boolean {
    const r = range();
    return !r || (pos >= r[0] && pos < r[1]);
  }
  /**
   * Keep the block at `pos` where it is on screen across a change that adds or
   * removes everything around it. Folding and unfolding would otherwise throw
   * you pages from where you were reading.
   */
  function keepPlace(pos: number, change: () => void) {
    const el = editor.view.nodeDOM(pos);
    const y0 = el instanceof HTMLElement ? el.getBoundingClientRect().top : null;
    change();
    if (y0 !== null && el instanceof HTMLElement && el.isConnected)
      scroller.scrollTop += el.getBoundingClientRect().top - y0;
  }
  function applyFocus() {
    focusBtn.setAttribute('aria-pressed', String(!!inFocus));
    if (!inFocus) {
      focusStyle.textContent = '';
      return;
    }
    const own = ownOutline();
    let r = focusRange(own, inFocus, docSize());
    if (!r) {
      // The heading it was kept by is gone — deleted, or carried off by an
      // undo. The caret says where you are now.
      inFocus = focusAt(own, editor.state.selection.head, focusLevel);
      r = focusRange(own, inFocus, docSize())!;
    }
    const css = focusCss(editor.state.doc, r[0], r[1], '#wsheet #ws-editor .tiptap-doc');
    if (css !== focusStyle.textContent) keepPlace(inFocus.pos, () => (focusStyle.textContent = css));
  }
  function focusOn(f: Focus) {
    inFocus = f;
    applyFocus();
  }
  function unfocus() {
    if (!inFocus) return;
    const at = inFocus.pos;
    inFocus = null;
    keepPlace(at, () => applyFocus());
  }
  focusBtn.addEventListener('click', () => {
    if (inFocus) return unfocus();
    // Where you are looking — the reading line — at the top level of what the
    // editor holds: the whole piece → a chapter (or a section of the
    // manifesto); one chapter → a section inside it, because focusing the
    // chapter in front of you would fold nothing.
    focusLevel = view === 'chapter' ? 1 : 0;
    focusOn(focusAt(ownOutline(), posAtReadingLine(editor, scroller), focusLevel));
  });
  // ⚠ ON EVERY EDIT, NOT A FRAME LATER. The fold is counted in blocks, so a
  // new paragraph shifts the count by one — and for the frame a refresh
  // waits, the last block of the section, the one with the caret in it, would
  // be folded away under your typing.
  editor.on('transaction', ({ transaction }) => {
    if (!inFocus || !transaction.docChanged) return;
    inFocus = { ...inFocus, pos: transaction.mapping.map(inFocus.pos, 1) };
    applyFocus();
  });
  // Every caret move, not only one that leaves the focus: from a section's
  // introduction (the section in focus) into one of its sub-sections keeps
  // the level, though the caret never left the section.
  editor.on('selectionUpdate', () => {
    if (!inFocus || !editor.isFocused) return;
    const f = focusAt(ownOutline(), editor.state.selection.head, focusLevel);
    if (f.pos !== inFocus.pos || f.depth !== inFocus.depth) focusOn(f);
  });

  // ── The rail's height ────────────────────────────────────────────────────
  /*
    The rail's height is the scroller's visible height, measured: a sticky
    column taller than its viewport would scroll its own bottom out of reach,
    and the chrome above it (command row, toolbar) has no fixed height to
    subtract in CSS. The scroller's scrollbar is measured with it, because the
    text column is pinned to the sheet's right edge by a width that must leave
    the scrollbar out — see `--lf-sb` in writing-outline.css.
  */
  const ro = new ResizeObserver(() => {
    sheet.style.setProperty('--lf-h', `${scroller.clientHeight}px`);
    sheet.style.setProperty('--lf-sb', `${scroller.offsetWidth - scroller.clientWidth}px`);
  });
  ro.observe(scroller);
  page.cleanup(() => {
    ro.disconnect();
    clearMatches();
  });

  return {
    reset(format) {
      hand.clear();
      expandAll = false;
      // A focus is a position in the piece you left; drop it without
      // `keepPlace`, which would measure the new piece against the old one.
      inFocus = null;
      focusLevel = 0;
      clearTimeout(said);
      say.textContent = '';
      endDrag();
      clearFind();
      cancelAnimationFrame(frame);
      view = 'whole';
      parts = [];
      chapterMoves.length = 0;
      /*
        ⚠ A PIECE READ A CHAPTER AT A TIME OPENS ON ITS FIRST PAGE, whatever
        its headings are now. Even with fewer than two chapters it is held in
        the chapter view (one page, the whole piece on it), so the switch shows
        what readers get rather than falling back to Whole while the piece's
        setting still says chapters.
      */
      if (format === 'chapters') cut(() => 0);
      // Synchronously, before the sheet opens: `data-outline` decides how wide
      // it opens, and a piece with headings should arrive wide rather than
      // widen in front of you.
      else refresh();
      pressed();
    },
    replaced() {
      if (view !== 'chapter') return;
      const k = active;
      unfocus();
      clearFind();
      cut((ps) => Math.min(k, ps.length - 1));
    },
    body() {
      if (view !== 'chapter') return null;
      parts[active].doc = editor.state.doc;
      return serializeFragment(editor, join(parts));
    },
    wholeText() {
      if (view !== 'chapter') return null;
      return parts.map((p, k) => textOf(k === active ? editor.state.doc : p.doc)).join('\n\n');
    },
    page() {
      return view === 'chapter' ? parts[active] : null;
    },
    canChapter() {
      return view === 'chapter' ? parts.length > 1 : tops() >= 2;
    },
    citations: allCitations,
    here: () => (view === 'chapter' ? active : -1),
    drawSources() {
      srcDrawn = '';
      schedule();
    },
    opened() {
      /*
        ⚠ WHERE YOU ARE IS MEASURED AGAIN ONCE THE SHEET IS OPEN. `reset` runs
        while the dialog is still closed — no layout, every heading's box at 0,
        so every heading is "above the reading line" and the LAST one was
        current: the lab's book loaded with chapter 12 opened in the outline.
      */
      requestAnimationFrame(() => {
        current = whereReading();
        paint();
      });
    },
  };
}
