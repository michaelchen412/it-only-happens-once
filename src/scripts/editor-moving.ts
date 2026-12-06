// Shaping a long piece in the writing outline (docs/plans/47 · step 3): the
// rules, as pure functions over a ProseMirror document. Client-side; the
// gestures that call them are in `writing-outline.ts` (and the lab's bench).
//
//   MOVE A SECTION — drag a row in the outline, or Alt+↑/↓ on a row or on a
//        heading in the text; ⌘Z puts it back. Alt+↑/↓ in a PARAGRAPH moves
//        the paragraph (`blockMove`): one key, "move what the caret is in" —
//        and a heading's block is its whole section.
//   FOCUS ON ONE SECTION — every other section folds to its heading.
//
// ── WHAT A "SECTION" IS ───────────────────────────────────────────────────────
//
// A heading and everything under it, down to the next heading at its level or
// above — its sub-sections included. Moving "2.3" moves 2.3.1 and 2.3.2 with
// it; that is what the outline's tree already says it is, and a move that left
// a section's children behind would quietly hand them to whatever section
// came before.
//
// ── WHERE A SECTION MAY GO ────────────────────────────────────────────────────
//
// ⚠ ONLY IN FRONT OF A HEADING AT ITS OWN LEVEL OR ABOVE, or at the very end.
// A section dropped in front of a DEEPER heading would land inside somebody
// else's section and adopt that section's remaining sub-sections as its own —
// the drop would silently rewrite the outline below it. Every slot offered
// here leaves every other section's contents exactly as they were.
//
// Levels never change on a move. An H3 dragged in front of a chapter's H2
// becomes the LAST section of the chapter before it, still an H3 — promoting
// or demoting is the toolbar's job, and a drop that did it too would be two
// edits in one gesture.
//
// ── WHY IT IS ONE TRANSACTION ─────────────────────────────────────────────────
//
// Cut and paste would be two history steps, and ⌘Z after a move would leave
// the section deleted AND pasted-nowhere for one keystroke. A delete and an
// insert in one transaction is one step: ⌘Z is the whole move, back.

import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import type { Entry } from './outline-tree';

/** Where the moved section would go: in front of outline row `before`, or (-1) at the end. */
export interface Slot {
  pos: number;
  before: number;
}

/**
 * Entry `i`'s section, as [from, to) in ITS OWN document: from its heading to
 * the next heading at its depth or shallower, or the end. Only entries of the
 * same `part` count — in the chapter view the list holds every chapter's
 * rows, and positions in different chapters are positions in different
 * documents.
 */
export function sectionOf(entries: Entry[], i: number, size: number): [number, number] {
  const e = entries[i];
  for (let k = i + 1; k < entries.length; k++) {
    const x = entries[k];
    if (x.part !== e.part) break;
    if (x.depth <= e.depth) return [e.pos, x.pos];
  }
  return [e.pos, size];
}

/**
 * Every place entry `i`'s section may be moved to (the rule is in the header),
 * in document order. `size` is the size of the document the entry lives in;
 * `skip(k)` names rows that are not headings at all (the chapter view's
 * "Opening").
 *
 * ⚠ IN THE CHAPTER VIEW, NEVER IN FRONT OF THE CHAPTER'S OWN HEADING. The
 * chapter in the editor IS its heading and what follows; a section put in
 * front of it would sit above the chapter's title, belong to the chapter
 * before, and jump there on the next page turn. The end of the chapter is the
 * slot that means "after its last section". Chapters themselves move as
 * chapters (`chapterSlots`).
 */
export function slotsFor(
  entries: Entry[],
  i: number,
  size: number,
  skip: (k: number) => boolean,
  chapterView: boolean,
): Slot[] {
  const e = entries[i];
  const [from, to] = sectionOf(entries, i, size);
  const out: Slot[] = [];
  entries.forEach((x, k) => {
    if (x.part !== e.part || skip(k) || x.depth > e.depth) return;
    if (chapterView && x.depth === 0) return;
    // Its own heading, anything inside it, and the heading right after it are
    // all "where it already is".
    if (x.pos >= from && x.pos <= to) return;
    out.push({ pos: x.pos, before: k });
  });
  if (to !== size) out.push({ pos: size, before: -1 });
  return out;
}

/**
 * Alt+↑ / Alt+↓: the nearest slot above the section's start, or below its end.
 *
 * Down is "past the next section at this level", because the slot right at
 * `to` — in front of that next section — is where the section already is.
 * At the edge of a chapter the step crosses into the next: the first H3 of
 * chapter 3, moved up, becomes the last H3 of chapter 2 — and, moved up again,
 * passes the one before it. The same rule every time, so holding Alt and
 * tapping walks a section anywhere.
 */
export function stepSlot(slots: Slot[], from: number, to: number, up: boolean): Slot | null {
  if (up) {
    const above = slots.filter((s) => s.pos < from);
    return above[above.length - 1] ?? null;
  }
  return slots.find((s) => s.pos > to) ?? null;
}

/**
 * Move [from, to) to `target`, as ONE undoable step (see the header). Returns
 * where the section starts now.
 *
 * The caret travels with the section when it was inside it — moving the
 * section you are writing in leaves you writing in it.
 */
export function moveSection(editor: Editor, from: number, to: number, target: number): number {
  const { state } = editor;
  const content = state.doc.slice(from, to).content;
  const at = target > from ? target - (to - from) : target;
  const tr = state.tr.delete(from, to).insert(at, content);
  const sel = state.selection;
  if (sel.from >= from && sel.to <= to) {
    if (sel instanceof TextSelection)
      tr.setSelection(TextSelection.create(tr.doc, sel.anchor - from + at, sel.head - from + at));
    else if (sel instanceof NodeSelection) tr.setSelection(NodeSelection.create(tr.doc, sel.from - from + at));
  }
  editor.view.dispatch(tr);
  return at;
}

/**
 * Alt+↑ / Alt+↓ with the caret in body text: the top-level blocks from
 * `first` to `last` (a paragraph, a list, a quote — or every block a selection
 * touches) trade places with the block before or after them. Returns the
 * range and where it goes, or null at an edge.
 *
 * ⚠ IT CROSSES HEADINGS. A paragraph moved up past its section's heading
 * becomes the last paragraph of the section before — the same rule a section
 * follows at a chapter's edge, so holding Alt and tapping walks a paragraph
 * anywhere in the piece. The headings themselves stay put; only a heading
 * moves its section.
 *
 * `pinned`: the first block is fixed — in the chapter view it is the
 * chapter's own heading, and nothing may go above it (it would sit over the
 * chapter's title, and belong to the chapter before).
 */
export function blockMove(
  doc: PMNode,
  first: number,
  last: number,
  up: boolean,
  pinned: boolean,
): { from: number; to: number; target: number } | null {
  if (up ? first === 0 || (pinned && first === 1) : last >= doc.childCount - 1) return null;
  let from = 0;
  for (let i = 0; i < first; i++) from += doc.child(i).nodeSize;
  let to = from;
  for (let i = first; i <= last; i++) to += doc.child(i).nodeSize;
  const target = up ? from - doc.child(first - 1).nodeSize : to + doc.child(last + 1).nodeSize;
  return { from, to, target };
}

/** `list` with the item at `from` moved in front of the item now at `before` (or to the end). */
export function reorder<T>(list: T[], from: number, before: number): T[] {
  const out = list.slice();
  const [item] = out.splice(from, 1);
  out.splice(before > from ? before - 1 : before, 0, item);
  return out;
}

// ── Focus ────────────────────────────────────────────────────────────────────

/**
 * What is in focus: the section whose heading starts at `pos`, at `depth` —
 * or, with `depth` -1, the opening (whatever comes before the first heading).
 * A position rather than an outline key, because a key is the heading's TEXT
 * and the first thing you do in a focused section may be to retitle it.
 */
export interface Focus {
  pos: number;
  depth: number;
}

/**
 * The focused range [from, to) in the editor's document, or null when the
 * heading it was anchored to is gone (deleted, or carried off by an undo) —
 * the caller then re-finds it from the caret.
 *
 * `own` is the outline of the document IN THE EDITOR only.
 */
export function focusRange(own: Entry[], f: Focus, size: number): [number, number] | null {
  if (f.depth < 0) return [0, own[0]?.pos ?? size];
  const i = own.findIndex((e) => e.pos === f.pos);
  return i < 0 ? null : sectionOf(own, i, size);
}

/**
 * The section to focus once the caret is at `at`: the one it is in, at
 * `level` or shallower — so wandering from one H3 into the next keeps an H3 in
 * focus, and stepping onto a chapter's heading (or into its introduction,
 * which belongs to no section below it) gives the chapter. Before the first
 * heading, the opening.
 *
 * `level` is the depth Focus WORKS at, which is not always the depth of what
 * is in focus right now: in a chapter's introduction the chapter is in focus,
 * and the first step into one of its sections narrows back to the section.
 */
export function focusAt(own: Entry[], at: number, level: number): Focus {
  let k = -1;
  for (let i = 0; i < own.length && own[i].pos <= at; i++) k = i;
  if (k < 0) return { pos: 0, depth: -1 };
  while (own[k].parent >= 0 && own[k].depth > Math.max(level, 0)) k = own[k].parent;
  return { pos: own[k].pos, depth: own[k].depth };
}

/**
 * The stylesheet that folds everything outside [from, to) to its headings.
 *
 * ⚠ A GENERATED STYLESHEET, NOT CLASSES ON THE BLOCKS. The blocks are
 * ProseMirror's DOM; an attribute set on one from outside is a mutation its
 * observer reads as an edit and redraws away, and a decoration means a plugin
 * in `mountRichEditor`, which every editor in the building shares — the same
 * reason find paints with the Highlight API. Counting children instead touches nothing: outside the focus
 * there are only ever two runs (before it and after it), so it is two
 * `:nth-child` ranges, rewritten on every change.
 *
 * `of :not(.ProseMirror-widget)` keeps the count honest when ProseMirror puts
 * a widget among the blocks (the gap cursor beside a divider or an image).
 */
export function focusCss(doc: PMNode, from: number, to: number, scope: string): string {
  let before = 0; // blocks entirely before the focus
  let n = 0;
  let after = 0; // 1-based index of the first block after it
  doc.forEach((_node, offset) => {
    n++;
    if (offset < from) before = n;
    else if (offset >= to && !after) after = n;
  });
  const real = ':not(.ProseMirror-widget)';
  const runs = [
    before > 0 ? `:nth-child(-n+${before} of ${real})` : '',
    after > 0 ? `:nth-child(n+${after} of ${real})` : '',
  ].filter(Boolean);
  if (!runs.length) return '';
  const H = 'h1, h2, h3, h4, h5, h6';
  const at = (tail: string) => runs.map((r) => `${scope} > ${r}${tail}`).join(',\n');
  return `${at(`:not(${H})`)} { display: none; }\n${at(`:is(${H})`)} { opacity: 0.5; }`;
}
