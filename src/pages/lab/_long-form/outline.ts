// The long-form lab's outline (docs/plans/47 · step 1). Client-side.
//
// An outline is DERIVED from the document on every change, never stored: the
// headings already are the structure, and a second copy of it would be a
// second thing to keep in step with the words. Nothing here writes to the
// editor except the caret move a jump asks for.

import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';

/**
 * What the outline shows.
 *
 * ⚠ `leads` EXISTS BECAUSE OF THE MANIFESTO, and is the bench's first finding.
 * That piece has no H2 at all: six sections are H3, and inside each one the
 * real structure is a run of paragraphs that OPEN WITH A BOLD CLAIM — sixty of
 * them. An outline of headings alone is six rows for a 16k-character piece; the
 * claims are what Michael actually navigates by. So a paragraph whose first run
 * is bold is offered as a level, under the heading it sits in.
 */
export type Levels = 'top' | 'headings' | 'leads';

export interface Entry {
  kind: 'heading' | 'lead';
  /** Visual nesting, 0-based, RELATIVE to the shallowest heading present. */
  depth: number;
  text: string;
  /** The document position just before this block. */
  pos: number;
}

/**
 * The outline of a document.
 *
 * ⚠ DEPTH IS RELATIVE, NOT `level - 2`. The obvious rule — "H2 is a section" —
 * shows the manifesto as six rows indented one step for no reason, because it
 * starts at H3. The shallowest heading actually used is the top, whatever its
 * number; the toolbar's H2/H3 are typography, not a schema.
 */
export function outlineOf(doc: PMNode, levels: Levels): Entry[] {
  let top = 7;
  doc.forEach((node) => {
    if (node.type.name === 'heading') top = Math.min(top, node.attrs.level as number);
  });

  const out: Entry[] = [];
  let underDepth = -1; // depth of the heading we are currently inside
  doc.forEach((node, offset) => {
    if (node.type.name === 'heading') {
      const level = node.attrs.level as number;
      const depth = level - top;
      underDepth = depth;
      if (levels === 'top' && level !== top) return;
      const text = node.textContent.trim();
      if (text) out.push({ kind: 'heading', depth, text, pos: offset });
      return;
    }
    if (levels !== 'leads' || node.type.name !== 'paragraph') return;
    const lead = boldLead(node);
    if (lead) out.push({ kind: 'lead', depth: underDepth + 1, text: lead, pos: offset });
  });
  return out;
}

/** The bold run a paragraph opens with, or null. */
function boldLead(p: PMNode): string | null {
  let text = '';
  for (let i = 0; i < p.childCount; i++) {
    const child = p.child(i);
    if (!child.isText || !child.marks.some((m) => m.type.name === 'bold')) break;
    text += child.text ?? '';
  }
  text = text.trim();
  return text.length >= 3 ? text : null;
}

/** Which entry the position `at` sits in: the last one that starts at or before it. */
export function entryAt(entries: Entry[], at: number): number {
  let found = -1;
  for (let i = 0; i < entries.length; i++) {
    if (entries[i].pos <= at) found = i;
    else break;
  }
  return found;
}

/**
 * Which entry is at the reading line of a scroller: the last one whose top has
 * passed a line a fifth of the way down the visible area.
 *
 * ⚠ A FIFTH, NOT THE TOP EDGE. With the very top as the line, a heading you have
 * just jumped to is "current" only while it is pinned there, and the highlight
 * flips to the previous section the moment you scroll it down a pixel. A
 * line inside the reading area is where the eye actually is.
 */
export function entryAtScroll(editor: Editor, entries: Entry[], scroller: HTMLElement): number {
  const line = scroller.getBoundingClientRect().top + scroller.clientHeight * 0.2;
  let found = -1;
  for (let i = 0; i < entries.length; i++) {
    const el = editor.view.nodeDOM(entries[i].pos);
    if (!(el instanceof HTMLElement)) continue;
    if (el.getBoundingClientRect().top <= line) found = i;
    else break;
  }
  return found;
}

/**
 * Jump: the block glides to the top of the scroller, THEN the caret lands at
 * its start, so you can type there immediately.
 *
 * ⚠ THE ORDER IS THE WHOLE FIX, and the first build had it backwards. It placed
 * the caret first and scrolled second, and the heading ended up as the LAST
 * line on screen. Two things in the shipped editor reveal the caret at the
 * nearest edge — ProseMirror's own `scrollIntoView`, and `keepCaretClear`
 * (scripts/caret-reveal.ts), which on every focus and selection change scrolls
 * a caret outside its margin back inside, instantly, a frame later. A caret
 * placed at the far end of a smooth scroll is outside that margin for the whole
 * glide, so the helper snapped the page to it and the glide never arrived.
 *
 * Gliding first is what makes the two cooperate rather than fight: clicking
 * the outline has already taken focus out of the editor, and `keepCaretClear`
 * is deliberately silent while the editor is unfocused. By the time the caret
 * is placed, it is already where the helper wants it — provided the landing
 * line clears the helper's margin, which is why the page's `scroll-margin-top`
 * is 3.5rem and not a tidier 1.5rem (the margin is 1.5 caret-heights; an H3
 * caret is ~30px, so ~45px).
 *
 * ⚠ THIS IS A FINDING FOR THE SHIPPED FEATURE, not a lab quirk: any outline
 * mounted on the real writing sheet meets the same helper.
 */
export function jumpTo(editor: Editor, entry: Entry, scroller: HTMLElement): Promise<void> {
  const place = () => {
    editor
      .chain()
      .focus(entry.pos + 1, { scrollIntoView: false })
      .run();
  };
  const el = editor.view.nodeDOM(entry.pos);
  if (!(el instanceof HTMLElement)) {
    place();
    return Promise.resolve();
  }
  // Where the scroller will actually come to rest — clamped, because a section
  // near the end of the piece cannot be brought to the top.
  const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
  const want = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - margin;
  const max = scroller.scrollHeight - scroller.clientHeight;
  const target = Math.min(max, Math.max(0, scroller.scrollTop + want));
  const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Nothing to glide (already there, or the scroll is instant): no `scrollend`
  // is coming, so place now rather than wait on a timer.
  if (!smooth || Math.abs(target - scroller.scrollTop) < 2) {
    scroller.scrollTop = target;
    place();
    return Promise.resolve();
  }
  scroller.scrollTo({ top: target, behavior: 'smooth' });
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      place();
      resolve();
    };
    scroller.addEventListener('scrollend', finish, { once: true });
    setTimeout(finish, 1500); // a glide interrupted by the wheel may never end cleanly
  });
}

/**
 * Draw the outline into `list` as buttons. Rebuilt whole on every change —
 * sixty-odd rows is nothing, and diffing would be a second way to be wrong.
 */
export function renderOutline(list: HTMLElement, entries: Entry[], filter = ''): void {
  const needle = filter.trim().toLowerCase();
  const frag = document.createDocumentFragment();
  entries.forEach((e, i) => {
    if (needle && !e.text.toLowerCase().includes(needle)) return;
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'lf-item';
    b.dataset.i = String(i);
    b.dataset.kind = e.kind;
    b.style.setProperty('--depth', String(e.depth));
    // The text is in its own span because THAT is what gets clamped: clamping
    // the padded button let the top of a third line show through the padding.
    const t = document.createElement('span');
    t.className = 'lf-item-text';
    t.textContent = e.text;
    b.append(t);
    b.title = e.text;
    li.append(b);
    frag.append(li);
  });
  list.replaceChildren(frag);
}

/** Mark entry `i` current in `list`, and keep it in view inside the list only. */
export function markCurrent(list: HTMLElement, i: number): void {
  list.querySelectorAll<HTMLElement>('.lf-item[aria-current]').forEach((b) => b.removeAttribute('aria-current'));
  const b = list.querySelector<HTMLElement>(`.lf-item[data-i="${i}"]`);
  if (!b) return;
  b.setAttribute('aria-current', 'location');
  // ⚠ NOT `scrollIntoView`, which scrolls EVERY scrollable ancestor — the rail
  // sits inside the document's own scroller, so that call would yank the essay
  // to wherever the highlight is, every time the highlight moved.
  // The scrollbox is `position: relative` (the page's CSS), which makes it the
  // button's offsetParent — so `offsetTop` is already measured from its top.
  const box = list.closest<HTMLElement>('[data-lf-scrollbox]') ?? list;
  const top = b.offsetTop;
  if (top < box.scrollTop) box.scrollTop = top - 8;
  else if (top + b.offsetHeight > box.scrollTop + box.clientHeight)
    box.scrollTop = top + b.offsetHeight - box.clientHeight + 8;
}
