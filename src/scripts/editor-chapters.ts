// A long piece held a chapter at a time in the writing sheet (docs/plans/47 ·
// phase B; settled on the lab's bench). Client-side. The SERVER's answer to
// "what are this piece's chapters" is `lib/book.ts`, over Markdown; this is
// the same cut over a ProseMirror document — both cut at the shallowest
// heading level used, so the editor's chapter 3 is the reader's.
//
// ── THE DECISION THIS SERVES ──────────────────────────────────────────────────
//
// A book is ONE piece. Michael, 2026-12-04: *"I would never publish chapter by
// chapter of a work. only full work."* Publishing a chapter on its own was the
// one thing that separate chapter records would have bought, so the book stays
// one fragment, one body, one version history, one Publish — and a chapter
// is a VIEW of it: the stretch from one top-level heading to the next.
//
// ── HOW THE VIEW IS HELD ──────────────────────────────────────────────────────
//
// The editor holds ONE CHAPTER'S STATE at a time, and every other chapter is
// kept as a document of its own. Switching chapter stashes the editor's state
// — document, selection AND undo history — and puts the next one in.
//
// ⚠ NOT "the whole book in the editor with the other chapters hidden", which
// was the other way to build it and loses on one thing you would hit on the
// first day: undo. One editor holding the whole book has one history, so ⌘Z
// in chapter 7 can undo a sentence you typed in chapter 3 an hour ago — in a
// chapter you cannot see, with nothing on screen to say it happened. Here,
// each chapter remembers its own history, and ⌘Z only ever reaches what is in
// front of you. It also means the editor is a chapter long, never a book long.
//
// Nothing here writes anywhere: the pieces are joined back into one document
// in memory, and the sheet serializes THAT for every save — a book is saved
// whole, always, whichever chapter is in the editor.

import { EditorState } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Editor } from '@tiptap/core';

export interface Part {
  /** The writing before the first top-level heading — an epigraph, a preface. */
  opening: boolean;
  doc: PMNode;
  /** The editor's state when you left this chapter — undo history included. */
  state: EditorState | null;
}

/** The shallowest heading level used across `docs`, or 7 if none. */
export function topLevel(docs: PMNode[]): number {
  let top = 7;
  for (const d of docs)
    d.forEach((n) => {
      if (n.type.name === 'heading') top = Math.min(top, n.attrs.level as number);
    });
  return top;
}

const isTop = (n: PMNode, top: number) => n.type.name === 'heading' && n.attrs.level === top;

/**
 * Cut a document at its top-level headings. A chapter runs from one to the
 * next; anything before the first is the opening. `top` is passed in rather
 * than measured here, because "top level" belongs to the whole book: a lone
 * chapter whose heading was demoted from H2 to H3 is no longer a chapter,
 * even though, measured on its own, H3 would be its shallowest heading.
 */
export function split(doc: PMNode, top = topLevel([doc])): Part[] {
  const groups: { opening: boolean; nodes: PMNode[] }[] = [];
  doc.forEach((n) => {
    if (isTop(n, top) || !groups.length) groups.push({ opening: !isTop(n, top), nodes: [] });
    groups[groups.length - 1].nodes.push(n);
  });
  if (!groups.length) groups.push({ opening: true, nodes: [] });
  return groups.map((g) => ({
    opening: g.opening,
    // An empty opening still needs one paragraph to put a caret in.
    doc: doc.type.create(null, g.nodes.length ? g.nodes : doc.type.schema.nodes.paragraph.create()),
    state: null,
  }));
}

/** The whole piece again, from its chapters. Same node objects, so nothing is copied or reparsed. */
export function join(parts: Part[]): PMNode {
  const nodes: PMNode[] = [];
  parts.forEach((p) => p.doc.forEach((n) => nodes.push(n)));
  return parts[0].doc.type.create(null, nodes);
}

/** A fresh editor state for `doc`, with the editor's own plugins — and an empty history. */
export function freshState(editor: Editor, doc: PMNode): EditorState {
  return EditorState.create({ schema: editor.schema, doc, plugins: editor.state.plugins });
}

/**
 * Has the chapter in the editor stopped being exactly one chapter? You typed a
 * new top-level heading in the middle of it, deleted its heading, or changed
 * its level — so the cut has moved and the book must be cut again.
 */
export function reshaped(current: PMNode, wasOpening: boolean, top: number): boolean {
  const again = split(current, top);
  return again.length !== 1 || again[0].opening !== wasOpening;
}

/** Words in a document, counted the way `countWords` counts the editor's text. */
export function textOf(doc: PMNode): string {
  return doc.textBetween(0, doc.content.size, '\n\n', ' ');
}
