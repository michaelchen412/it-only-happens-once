// The writing sheet's outline (docs/plans/47 · phase A). Client-side.
//
// A long piece gets a column beside the text: its headings as a tree, a find
// field that lists every match in its sentence, rows that drag to move a
// section, and Focus, which folds every other section to its heading. All of
// it was settled on the lab's bench (`/admin/lab/long-form`) with Michael
// using it on the manifesto; this is that bench's WHOLE-PIECE view, mounted on
// the real sheet. The chapter view is phase B and is not here.
//
// The pieces it is built from:
//   · `editor-outline.ts` — the outline of a ProseMirror document, where you
//     are in it, the jump, find;
//   · `editor-moving.ts`  — where a section may move, and what Focus folds;
//   · `outline-tree.ts`   — the tree's DOM and the glide, shared with the
//     reader's contents.
// This file is the gestures and the state that ties them to one sheet.
//
// ⚠ IT NEVER SAVES ANYTHING ITSELF. A move is an edit like any other — one
// transaction on the editor — so `writing-sheet.ts` hears it through TipTap's
// `update` and autosaves it exactly as it would a keystroke. Nothing else here
// touches the document: the tree, find and Focus only read it and paint over
// it. The find field lives inside `#ws-form`, which treats every `input` as an
// edit, so `writing-sheet.ts` excludes the rail by id (`#ws-outline`).
//
// ⚠ WIRED BY THREE HOOKS, NOT WOVEN IN. `writing-sheet.ts` is deliberately
// not split (its header says why), so features arrive as modules it calls —
// as `writing-proofread.ts` does: mount, `reset()` when a piece is loaded,
// `opened()` once the sheet is on screen.

import type { Editor } from '@tiptap/core';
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
import type { PageScope } from './page';

export interface WritingOutline {
  /** A piece was just loaded into the editor: forget everything about the last one. */
  reset(): void;
  /** The sheet is on screen: measure where you are, which needs layout. */
  opened(): void;
}

interface Deps {
  page: PageScope;
  sheet: HTMLDialogElement;
  editor: Editor;
  /** `#ws-scroll` — the document's own scroller, which the rail is sticky in. */
  scroller: HTMLElement;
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

export function wireWritingOutline({ page, sheet, editor, scroller }: Deps): WritingOutline {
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

  /**
   * Is the outline in front of you? Only on a wide enough window (the rail is
   * `display: none` below 64rem — the phone keeps the sheet it has), and only
   * on the Document tab. A key that belongs to the outline — ⌘F above all —
   * must not be taken while there is no outline to give it to.
   */
  const railShown = () => !docPanel.hidden && railEl.offsetParent !== null;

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
    entries = outlineOf(editor.state.doc);
    renderOutline(tree, entries);
    addGrips();
    /*
      ⚠ NO HEADINGS, NO COLUMN — NOT EVEN A HINT. The lab's first build said
      "No headings yet. Add one with H2 or H3…" in the margin, and the control
      essay showed why that is wrong: 58 of 59 published essays have no
      headings, so the hint would sit beside nearly every piece you open, a
      standing suggestion to add structure to writing that does not want any.
      The column arrives with the first heading, and the sheet widens to make
      room for it rather than taking it from the text (writing-outline.css).
    */
    sheet.dataset.outline = entries.length ? 'some' : 'none';
    nameIt();
    allBtn.hidden = !entries.some((e) => e.kids);
    railEl.toggleAttribute('data-flat', allBtn.hidden);
    if (!jumping) current = whereReading();
    if (finding()) runFind(false);
    applyFocus();
    paint();
  }
  function paint(animate = false) {
    applyTree(tree, entries, isOpen, current, animate);
    const parents = entries.flatMap((e, i) => (e.kids ? [i] : []));
    allBtn.textContent = parents.length && parents.every(isOpen) ? 'Collapse all' : 'Expand all';
  }
  const whereReading = () => entryAtScroll(editor, entries, scroller);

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
    the piece and the outline follows.
  */
  function nameIt() {
    startBtn.textContent = titleField.value.trim() || 'Untitled';
  }
  titleField.addEventListener('input', nameIt);
  startBtn.addEventListener('click', () => {
    hand.clear();
    if (inFocus) focusOn(focusAt(outlineOf(editor.state.doc), 0, focusLevel));
    void moving(async () => {
      if (await glide(scroller, 0)) editor.chain().focus('start', { scrollIntoView: false }).run();
    });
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
    const e = entries[i];
    if (!e) return;
    hand.clear(); // a jump ends every peek
    current = i;
    // In focus, the row you click is the section in focus — at its own level,
    // so clicking a top-level section widens to it and an H4 narrows to it.
    if (inFocus) {
      focusLevel = e.depth;
      focusOn({ pos: e.pos, depth: e.depth });
    }
    await moving(() => jumpTo(editor, e, scroller));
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
  const sectionOfMatch = (m: Match) => entryAt(entries, m.from);

  function runFind(fresh: boolean) {
    if (!finding()) {
      matches = [];
      hit = -1;
      railEl.dataset.mode = 'outline';
      hitsBox.hidden = true;
      clearMatches();
      return;
    }
    matches = findAll(editor.state.doc, find.value);
    if (fresh) hit = -1;
    else hit = Math.min(hit, matches.length - 1);
    railEl.dataset.mode = 'find';
    hitsBox.hidden = false;
    hitsCount.textContent = renderHits(hitsBox, matches, entries, sectionOfMatch);
    markHit();
  }
  function markHit() {
    paintMatches(editor.view, matches, hit);
    hitsBox.querySelectorAll('.lf-hit[data-active]').forEach((b) => b.removeAttribute('data-active'));
    const row = hitsBox.querySelector<HTMLElement>(`.lf-hit[data-n="${hit}"]`);
    if (row) {
      row.setAttribute('data-active', '');
      keepInBox(row);
    }
    if (hit >= 0) hitsCount.textContent = `${(hit + 1).toLocaleString()} of ${matches.length.toLocaleString()}`;
  }
  async function goHit(n: number, select: boolean) {
    const m = matches[n];
    if (!m) return;
    hand.clear();
    // A match folded out of sight: its section comes into focus first, or
    // there is nothing on screen to scroll to.
    if (inFocus && !inRange(m.from)) focusOn(focusAt(outlineOf(editor.state.doc), m.from, focusLevel));
    hit = n;
    markHit();
    await moving(() => jumpToMatch(editor, m, scroller, select));
  }
  function step(dir: 1 | -1) {
    if (!matches.length) return;
    const from = matchFrom(matches, posAtReadingLine(editor, scroller));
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
  const never = () => false;
  const slotsOf = (k: number) => slotsFor(entries, k, docSize(), never, false);

  function addGrips() {
    tree.querySelectorAll<HTMLElement>('.lf-row').forEach((row) => {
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
    const [a, b] = sectionSpan(entries, k, docSize());
    const was = editor.view.nodeDOM(a);
    const y0 = was instanceof HTMLElement ? was.getBoundingClientRect().top : 0;
    const focusInside = inFocus && inFocus.pos >= a && inFocus.pos < b ? inFocus.pos - a : -1;
    const at = moveSection(editor, a, b, slot.pos);
    // The focus travels with the section it was in; and a section moved out
    // of the focus brings the focus with it — the page follows what you
    // moved, and in focus, only what is in focus can be followed.
    if (inFocus && focusInside >= 0) inFocus = { ...inFocus, pos: at + focusInside };
    else if (inFocus && !inRange(at)) inFocus = focusAt(outlineOf(editor.state.doc), at, focusLevel);
    flush();
    announce(`Moved “${e.text}”`);
    if (from === 'text') return holdAt(at, y0);
    const el = editor.view.nodeDOM(at);
    if (!(el instanceof HTMLElement)) return;
    const i = entries.findIndex((x) => x.pos === at);
    if (i < 0) return;
    current = i;
    void moving(async () => {
      if (await glide(scroller, targetFor(el, scroller))) flash(el);
    });
    tree.querySelector<HTMLElement>(`.lf-item[data-i="${i}"]`)?.focus({ preventScroll: true });
  }

  /*
    ⌘Z FROM THE OUTLINE. After a drag or Alt+↑/↓ on a row, focus is on the
    row — and ⌘Z there reached nothing, so the move you had just made could
    not be taken back from where you made it. The editor's own history has the
    move as one step (`moveSection`), so this only has to hand the key to it.
    Inside the rail only: everywhere else in the sheet ⌘Z already belongs to
    something (the text, the title field, the find field).
  */
  railEl.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    const undo = key === 'z' && !e.shiftKey;
    const redo = (key === 'z' && e.shiftKey) || (key === 'y' && !e.shiftKey && !mac);
    if ((!undo && !redo) || (e.target as Element).closest('input')) return;
    e.preventDefault();
    if (undo) editor.commands.undo();
    else editor.commands.redo();
  });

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
    const [a, b] = sectionSpan(entries, k, docSize());
    const s = stepSlot(slotsOf(k), a, b, up);
    if (s) moveRow(k, s, from);
    else announce(up ? 'Already first' : 'Already last');
  }
  const altArrow = (e: KeyboardEvent) =>
    e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown');
  tree.addEventListener('keydown', (e) => {
    if (!altArrow(e)) return;
    const k = Number((e.target as Element).closest<HTMLElement>('.lf-item')?.dataset.i ?? -1);
    if (!entries[k]) return;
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
        const k = entries.findIndex((x) => x.pos === at);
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
      const m = blockMove(doc, first, last, up, false);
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
    const out = [k];
    for (let j = k + 1; j < entries.length && entries[j].depth > entries[k].depth; j++) out.push(j);
    return out;
  }
  /** Where slot `s` is drawn: atop the row it goes in front of, or under the last row showing. */
  function slotY(s: Slot): number | null {
    if (s.before >= 0) {
      const r = rowEl(s.before);
      return r && !r.hidden ? r.getBoundingClientRect().top : null;
    }
    const rows = tree.querySelectorAll<HTMLElement>('.lf-row:not([hidden])');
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
    if (!entries[k] || !e.dataTransfer) return e.preventDefault();
    flush();
    dragK = k;
    dragSlots = slotsOf(k);
    e.dataTransfer.effectAllowed = 'move';
    // Firefox will not begin a drag with an empty DataTransfer
    // (list-reorder.ts). ⚠ A TYPE OF OUR OWN, NOT text/plain: dropped on the
    // text by mistake, a text payload would be typed into the piece.
    e.dataTransfer.setData('application/x-lf-section', String(k));
    for (const j of carried(k)) rowEl(j)?.classList.add('is-dragging');
    dropLine.style.setProperty('--depth', String(entries[k].depth));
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
    return inFocus ? focusRange(outlineOf(editor.state.doc), inFocus, docSize()) : null;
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
    const own = outlineOf(editor.state.doc);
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
    // Where you are looking — the reading line — at the top level.
    focusLevel = 0;
    focusOn(focusAt(outlineOf(editor.state.doc), posAtReadingLine(editor, scroller), focusLevel));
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
    const f = focusAt(outlineOf(editor.state.doc), editor.state.selection.head, focusLevel);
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
    reset() {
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
      // Synchronously, before the sheet opens: `data-outline` decides how wide
      // it opens, and a piece with headings should arrive wide rather than
      // widen in front of you.
      cancelAnimationFrame(frame);
      refresh();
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
