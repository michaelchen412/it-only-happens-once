// The long-form lab's outline (docs/plans/47 · step 1). Client-side.
//
// An outline is DERIVED from the document on every change, never stored: the
// headings already are the structure, and a second copy of it would be a
// second thing to keep in step with the words. Nothing here writes to the
// editor except the caret move a jump asks for.
//
// ── MICHAEL'S VERDICTS ON THE FIRST ROUND (2026-12-04) ─────────────────────────
//
// • HEADINGS ONLY. The first round offered "headings + bold leads" because the
//   manifesto's sections are runs of paragraphs opening with a bold claim. In
//   use: *"each paragraph is way too much to have in the sidebar outline… the
//   outline is so cluttered."* Leads are gone; a reader who wants a sentence
//   SEARCHES for it (below) rather than scanning sixty of them.
// • EXPANDABLE. *"there should be an option to expand each one"* — so the
//   outline is a tree, collapsed to the top level, with the branch you are
//   reading opened for you.
// • FIND, WITH EXCERPTS. *"similar to how, if we search text in the fragment
//   editor or fragment browser… it shows us excerpts or the matches in the
//   text themselves. We can click to those particular parts."*
// • FAST JUMPS. *"it actually takes a long time to scroll between the
//   sections… it's gradually scrolling all the way, and it's not speeding up,
//   depending on how far away I am."* See `glide`.

import { isEndMatter } from './end-matter';
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { highlight, MIN_SEARCH, type Seg } from '../../../lib/search-highlight';

export interface Entry {
  /** Visual nesting, 0-based, RELATIVE to the shallowest heading present. */
  depth: number;
  text: string;
  /** The document position just before this heading. */
  pos: number;
  /** Index of the enclosing entry, or -1 at the top level. */
  parent: number;
  /** Has entries nested under it — i.e. can be expanded. */
  kids: boolean;
  /**
   * In the chapter view, which chapter this heading lives in; `pos` is then a
   * position in THAT chapter's document, not the editor's. -1 when the whole
   * piece is in the editor.
   */
  part: number;
  /**
   * Survives a rebuild, so a branch you opened stays open while you type.
   * ⚠ TEXT + OCCURRENCE, NOT POSITION: every keystroke above a heading moves
   * its position, and a key that moved with it would collapse the tree under
   * you mid-sentence. The occurrence count is there because headings repeat —
   * the book has twenty-odd "First, the evidence".
   */
  key: string;
}

/**
 * The outline of a document: its headings, as a tree.
 *
 * ⚠ DEPTH IS RELATIVE, NOT `level - 2`. The obvious rule — "H2 is a section" —
 * shows the manifesto as six rows indented one step for no reason, because it
 * starts at H3. The shallowest heading actually used is the top, whatever its
 * number; the toolbar's H2/H3 are typography, not a schema.
 */
export function outlineOf(doc: PMNode, top = 7, part = -1): Entry[] {
  if (top === 7)
    doc.forEach((node) => {
      if (node.type.name === 'heading') top = Math.min(top, node.attrs.level as number);
    });

  const out: Entry[] = [];
  const seen = new Map<string, number>();
  doc.forEach((node, offset) => {
    if (node.type.name !== 'heading') return;
    const text = node.textContent.trim();
    if (!text) return;
    const depth = (node.attrs.level as number) - top;
    // The parent is the nearest earlier entry that is shallower — walked up
    // the parent chain, so an H4 straight after an H2 still finds the H2.
    let parent = out.length - 1;
    while (parent >= 0 && out[parent].depth >= depth) parent = out[parent].parent;
    if (parent >= 0) out[parent].kids = true;
    const base = `${part}|${depth}|${text}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.push({ depth, text, pos: offset, parent, kids: false, key: `${base}|${n}`, part });
  });
  return out;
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

/** `i` and every entry above it, innermost first. */
export function pathOf(entries: Entry[], i: number): number[] {
  const out: number[] = [];
  for (let c = i; c >= 0; c = entries[c].parent) out.push(c);
  return out;
}

/** Where a scroller's reading line is: a fifth of the way down its visible area. */
function readingLine(scroller: HTMLElement): number {
  return scroller.getBoundingClientRect().top + scroller.clientHeight * 0.2;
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
  const line = readingLine(scroller);
  let found = -1;
  for (let i = 0; i < entries.length; i++) {
    const el = editor.view.nodeDOM(entries[i].pos);
    if (!(el instanceof HTMLElement)) continue;
    if (el.getBoundingClientRect().top <= line) found = i;
    else break;
  }
  return found;
}

/** The document position under the reading line — "where you are looking". */
export function posAtReadingLine(editor: Editor, scroller: HTMLElement): number {
  const box = editor.view.dom.getBoundingClientRect();
  const hit = editor.view.posAtCoords({ left: box.left + 8, top: readingLine(scroller) });
  return hit?.pos ?? 0;
}

// ── Moving ───────────────────────────────────────────────────────────────────

let glideId = 0;
const authored = new WeakMap<HTMLElement, string>();

/**
 * Scroll `scroller` to `target`, in under 300ms however far it is.
 * Resolves `true` if it arrived, `false` if the reader took the wheel.
 *
 * ⚠ WHY NOT `scrollTo({ behavior: 'smooth' })`, which the first round used.
 * Chrome's smooth scroll takes LONGER the further it goes. Across the 60k-word
 * book (~400,000px), a jump from chapter 1 to chapter 9 was seconds of
 * watching filler slide past — Michael: *"I have to wait a few seconds because
 * it's gradually scrolling all the way."* The browser gives no knob for that.
 *
 * So the jump is built from two parts, and the split is the design:
 *   1. FAR (more than a screen away): TELEPORT to just over half a screen short
 *      of the target, on the side you came from. Nothing between here and
 *      there is worth watching — it is a blur at any speed that is not slow.
 *   2. NEAR: glide the last stretch with an ease-out, 140–280ms by distance.
 *      That stretch is what keeps the motion legible: the page still visibly
 *      travels UP or DOWN into place, so you keep your sense of direction
 *      through the piece, which an instant cut throws away.
 * A short jump is all part 2; a long one costs the same as a short one.
 *
 * A wheel, touch or click on the scroller during the glide stops it where it
 * is — the reader's hand always wins over the animation.
 */
export function glide(scroller: HTMLElement, target: number): Promise<boolean> {
  const id = ++glideId;
  const from = scroller.scrollTop;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  /*
    ⚠ `scroll-behavior` OFF FOR THE DURATION. On the reading side the scroller
    is often the PAGE, and app.css gives `html` `scroll-behavior: smooth` — so
    every `scrollTop =` below would start a browser smooth-scroll of its own,
    the teleport would glide, and the per-frame steps would fight each other.
    Restored when the glide ends, however it ends.
  */
  // The ORIGINAL value is kept once per scroller, and only the newest glide
  // puts it back: a glide overtaken mid-flight must not restore `smooth`
  // under the one that replaced it.
  if (!authored.has(scroller)) authored.set(scroller, scroller.style.scrollBehavior);
  scroller.style.scrollBehavior = 'auto';
  const restore = () => {
    if (id !== glideId) return;
    scroller.style.scrollBehavior = authored.get(scroller) ?? '';
    authored.delete(scroller);
  };
  if (reduce || Math.abs(target - from) < 2) {
    scroller.scrollTop = target;
    restore();
    return Promise.resolve(true);
  }
  const screen = scroller.clientHeight;
  let start = from;
  if (Math.abs(target - from) > screen) {
    start = target - Math.sign(target - from) * screen * 0.6;
    scroller.scrollTop = start;
  }
  const span = target - start;
  const ms = 140 + 140 * Math.min(1, Math.abs(span) / screen);

  return new Promise((resolve) => {
    let taken = false;
    const take = () => (taken = true);
    const evs = ['wheel', 'touchstart', 'pointerdown'] as const;
    evs.forEach((ev) => scroller.addEventListener(ev, take, { passive: true }));
    const end = (arrived: boolean) => {
      evs.forEach((ev) => scroller.removeEventListener(ev, take));
      restore();
      resolve(arrived);
    };
    const t0 = performance.now();
    const step = (now: number) => {
      // A newer jump supersedes this one; the reader's hand ends it.
      if (id !== glideId || taken) return end(false);
      const t = Math.min(1, (now - t0) / ms);
      scroller.scrollTop = start + span * (1 - (1 - t) ** 3);
      if (t < 1) requestAnimationFrame(step);
      else end(true);
    };
    requestAnimationFrame(step);
  });
}

/**
 * End any glide in flight, where it is. For a change that places the page
 * itself: a glide sets `scrollTop` absolutely on every frame, so one still
 * running would put the page back where IT was going (found moving a section
 * with Alt+↑ a moment after a jump: the heading ended 134px off).
 */
export function stopGlide(scroller: HTMLElement): void {
  glideId++;
  // The stopped glide no longer restores `scroll-behavior` (only the newest
  // does), so this is the newest now.
  if (!authored.has(scroller)) return;
  scroller.style.scrollBehavior = authored.get(scroller) ?? '';
  authored.delete(scroller);
}

/** Where to put a scroller so the block at `el` lands at its scroll margin. */
export function targetFor(el: HTMLElement, scroller: HTMLElement): number {
  const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
  const want = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - margin;
  return clamp(scroller, scroller.scrollTop + want);
}

// Clamped, because a section near the end of the piece cannot be brought to the top.
function clamp(scroller: HTMLElement, top: number): number {
  return Math.min(scroller.scrollHeight - scroller.clientHeight, Math.max(0, top));
}

/**
 * Jump to a heading: it arrives at the top of the scroller, THEN the caret
 * lands at its start, so you can type there immediately.
 *
 * ⚠ THE ORDER IS THE WHOLE FIX, and the first build had it backwards. It placed
 * the caret first and scrolled second, and the heading ended up as the LAST
 * line on screen. Two things in the shipped editor reveal the caret at the
 * nearest edge — ProseMirror's own `scrollIntoView`, and `keepCaretClear`
 * (scripts/caret-reveal.ts), which on every focus and selection change scrolls
 * a caret outside its margin back inside, instantly, a frame later. A caret
 * placed at the far end of a scroll is outside that margin for the whole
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
 * If the reader takes the wheel mid-glide, the caret is NOT placed: they are
 * somewhere else now, and a caret dropped off-screen would make the helper
 * yank them back to it on the next keystroke.
 *
 * ⚠ THIS IS A FINDING FOR THE SHIPPED FEATURE, not a lab quirk: any outline
 * mounted on the real writing sheet meets the same helper.
 */
export async function jumpTo(editor: Editor, entry: Entry, scroller: HTMLElement): Promise<void> {
  const el = editor.view.nodeDOM(entry.pos);
  if (!(el instanceof HTMLElement)) return;
  if (!(await glide(scroller, targetFor(el, scroller)))) return;
  editor
    .chain()
    .focus(entry.pos + 1, { scrollIntoView: false })
    .run();
  flash(el);
}

/**
 * A brief wash behind a heading that has just arrived.
 *
 * ⚠ IT EXISTS BECAUSE OF THE TELEPORT. A smooth scroll the whole way tells you
 * where you landed by showing you the journey; a jump that skips most of the
 * journey has to say it at the end instead. An overlay rather than a class on
 * the heading, because the heading is ProseMirror's node and a class added to
 * it from outside is ProseMirror's to remove.
 */
export function flash(el: HTMLElement): void {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const host = el.closest<HTMLElement>('[data-lf-flashhost]');
  if (!host) return;
  const a = el.getBoundingClientRect();
  const h = host.getBoundingClientRect();
  const f = document.createElement('div');
  f.className = 'lf-flash';
  f.setAttribute('aria-hidden', 'true');
  Object.assign(f.style, {
    top: `${a.top - h.top - 6}px`,
    left: `${a.left - h.left - 14}px`,
    width: `${a.width + 28}px`,
    height: `${a.height + 12}px`,
  });
  host.append(f);
  f.addEventListener('animationend', () => f.remove(), { once: true });
}

// ── Finding ──────────────────────────────────────────────────────────────────

export interface Match {
  from: number;
  to: number;
  /** As `Entry.part`: the chapter the match is in, or -1 for the whole piece. */
  part: number;
  /** The whole text of the paragraph or heading it is in, for the excerpt. */
  text: string;
  /** Where the match sits within `text`. */
  s: number;
  e: number;
}

/**
 * Every occurrence of `term` in the document.
 *
 * ⚠ THE SAME RULE AS EVERY OTHER SEARCH IN THE BUILDING: literal and
 * case-insensitive, by `indexOf` on lower-cased text — the substring match the
 * fragment manager's `ilike` does, so a term finds here exactly what it finds
 * there. `MIN_SEARCH` is shared for the same reason. Matches never span two
 * paragraphs.
 *
 * One `textBetween` per paragraph with a one-character stand-in for each
 * inline leaf (a line break), so offset `i` in the text is position
 * `pos + 1 + i` in the document with no table in between. The whole book, 60k
 * words, searches in single-digit milliseconds.
 */
export function findAll(doc: PMNode, term: string, part = -1): Match[] {
  const needle = term.trim().toLowerCase();
  if (needle.length < MIN_SEARCH) return [];
  const out: Match[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const text = node.textBetween(0, node.content.size, undefined, ' ');
    const hay = text.toLowerCase();
    for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + needle.length)) {
      out.push({ from: pos + 1 + i, to: pos + 1 + i + needle.length, part, text, s: i, e: i + needle.length });
    }
    return false;
  });
  return out;
}

/** The first match at or after `at` (in chapter `part`), wrapping to the first of all. */
export function matchFrom(matches: Match[], at: number, part = -1): number {
  // Matches are in reading order — chapter by chapter, then by position.
  const i = matches.findIndex((m) => m.part > part || (m.part === part && m.from >= at));
  return i === -1 ? 0 : i;
}

/** A window of context around one match, edges snapped to whole words. */
function windowOf(m: Match, ctx = 44): { segs: (Seg & { stop: boolean })[]; lead: boolean; trail: boolean } {
  let a = Math.max(0, m.s - ctx);
  let b = Math.min(m.text.length, m.e + ctx);
  for (let k = 0; k < 12 && a > 0 && !/\s/.test(m.text[a - 1]); k++) a--;
  for (let k = 0; k < 12 && b < m.text.length && !/\s/.test(m.text[b]); k++) b++;
  // `highlight` marks every occurrence in the window; the one that starts
  // where THIS match starts is the stop.
  let at = a;
  const segs = highlight(m.text.slice(a, b), m.text.slice(m.s, m.e)).map((s) => {
    const stop = s.hit && at === m.s;
    at += s.text.length;
    return { ...s, stop };
  });
  return { segs, lead: a > 0, trail: b < m.text.length };
}

/**
 * Show the bar's own results in place of the outline; returns the count line.
 *
 * Grouped under the section each match is in, in document order — the house
 * rule (components/admin/SearchResults.astro: "grouped, not ranked"). A group
 * sits under its chapter as well as its section, because headings repeat: the
 * book has a "First, the evidence" in most chapters, and a section without
 * its chapter is not an address.
 *
 * ⚠ ONE ROW PER MATCH, NOT PER PARAGRAPH. The fragment manager merges nearby
 * matches into one window because a row there is a PIECE. Here a row is a
 * STOP — Enter walks them one at a time, the way find does in any editor —
 * and a row that stood for three stops would make the walk skip.
 *
 * Bounded at `cap` rows: a two-letter term in a 60k-word book matches
 * thousands of times, and the list stops being a list long before that.
 * Every match still gets walked and highlighted; only the rows are capped.
 *
 * Built with text nodes and real <mark>s, never an HTML string — the same
 * boundary SearchResults keeps.
 */
export function renderHits(
  box: HTMLElement,
  matches: Match[],
  entries: Entry[],
  sectionOf: (m: Match) => number,
  cap = 150,
): string {
  const frag = document.createDocumentFragment();
  const perSection = new Map<number, number>();
  for (const m of matches) perSection.set(sectionOf(m), (perSection.get(sectionOf(m)) ?? 0) + 1);
  const sections = perSection.size;

  let group: HTMLOListElement | null = null;
  let last = -2;
  let lastTop = -2;
  matches.slice(0, cap).forEach((m, n) => {
    const sec = sectionOf(m);
    if (sec !== last || !group) {
      last = sec;
      const li = document.createElement('li');
      li.className = 'lf-hit-group';
      /*
        ⚠ THE RESULTS ARE A SMALL OUTLINE, NOT A LIST WITH CAPTIONS. Round two
        labelled each group "Chapter › Section" in the same small grey as the
        sentences under it, and Michael: *"can the headings be more distinctive
        than the results? right now they blend in too much."* So each level
        reads as what it is — the chapter as the outline's own top row does,
        once per chapter rather than on every group; the section beneath it;
        the sentences indented under both on a rule. The count rides on the
        deepest heading, so you can see where the matches cluster.
      */
      const path = sec >= 0 ? pathOf(entries, sec).reverse() : [];
      const top = path[0] ?? -1;
      const heads: HTMLElement[] = [];
      if (top !== lastTop) {
        lastTop = top;
        li.classList.add('lf-hit-group--chapter');
        const h = document.createElement('p');
        h.className = 'lf-hit-chapter';
        h.textContent = top >= 0 ? entries[top].text : 'Before the first heading';
        heads.push(h);
      }
      if (path.length > 1) {
        const h = document.createElement('p');
        h.className = 'lf-hit-section';
        h.textContent = path
          .slice(1)
          .map((i) => entries[i].text)
          .join(' › ');
        heads.push(h);
      }
      const n = document.createElement('span');
      n.className = 'lf-hit-n';
      n.textContent = String(perSection.get(sec) ?? 0);
      heads[heads.length - 1]?.append(n);
      group = document.createElement('ol');
      li.append(...heads, group);
      frag.append(li);
    }
    const w = windowOf(m);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'lf-hit';
    b.dataset.n = String(n);
    const t = document.createElement('span');
    t.className = 'lf-hit-text';
    if (w.lead) t.append('…');
    for (const s of w.segs) {
      if (!s.hit) t.append(s.text);
      else {
        // Only THIS stop is marked strongly; another occurrence that happens
        // to fall inside the window is marked quietly.
        const mk = document.createElement('mark');
        if (!s.stop) mk.className = 'lf-mark-other';
        mk.textContent = s.text;
        t.append(mk);
      }
    }
    if (w.trail) t.append('…');
    b.append(t);
    const row = document.createElement('li');
    row.append(b);
    group.append(row);
  });
  if (matches.length > cap) {
    const more = document.createElement('p');
    more.className = 'lf-hits-more';
    more.textContent = `The first ${cap} are listed. Enter still walks all ${matches.length.toLocaleString()} — or keep typing to narrow it.`;
    frag.append(more);
  }
  box.replaceChildren(frag);
  return matches.length
    ? `${matches.length.toLocaleString()} ${matches.length === 1 ? 'match' : 'matches'} in ${sections} ${
        sections === 1 ? 'section' : 'sections'
      }`
    : 'No matches';
}

/**
 * Mark every match in the editor itself, and the current one more strongly.
 *
 * ⚠ THE CSS CUSTOM HIGHLIGHT API, NOT DECORATIONS. A ProseMirror decoration
 * means a plugin, and a plugin means changing what `mountRichEditor` builds —
 * the shipped editor — for a bench. A Highlight paints over the DOM text the
 * editor has already drawn, touches neither its document nor its DOM, and so
 * cannot be the reason anything is (or isn't) written. Ranges are rebuilt on
 * every change, because an edit can replace the text nodes they point into.
 */
export function paintMatches(view: EditorView, matches: Match[], current: number, max = 3000): void {
  if (!('highlights' in CSS)) return;
  const all = new Highlight();
  const cur = new Highlight();
  const add = (m: Match | undefined, h: Highlight) => {
    if (!m) return;
    try {
      const a = view.domAtPos(m.from);
      const b = view.domAtPos(m.to);
      const r = document.createRange();
      r.setStart(a.node, a.offset);
      r.setEnd(b.node, b.offset);
      h.add(r);
    } catch {
      // A position the view has not drawn yet; the next refresh will.
    }
  };
  for (let n = 0; n < Math.min(matches.length, max); n++) if (n !== current) add(matches[n], all);
  add(matches[current], cur);
  CSS.highlights.set('lf-match', all);
  CSS.highlights.set('lf-current', cur);
}

export function clearMatches(): void {
  if (!('highlights' in CSS)) return;
  CSS.highlights.delete('lf-match');
  CSS.highlights.delete('lf-current');
}

/**
 * Bring a match into view: a third of the way down the page, not the top, so
 * the sentence before it is on screen too — a match is read in context, where
 * a heading is read as a start.
 *
 * `select` puts the editor's own selection on it and focuses the editor (a
 * click on a result: you went there to do something). Without it, focus stays
 * in the search field and only the highlight says where you are (Enter:
 * you are still walking the matches).
 */
export async function jumpToMatch(editor: Editor, m: Match, scroller: HTMLElement, select: boolean): Promise<void> {
  const at = editor.view.coordsAtPos(m.from);
  const top = scroller.getBoundingClientRect().top;
  const target = clamp(scroller, scroller.scrollTop + (at.top - top) - scroller.clientHeight * 0.3);
  if (!(await glide(scroller, target)) || !select) return;
  editor.chain().setTextSelection({ from: m.from, to: m.to }).focus(null, { scrollIntoView: false }).run();
}

// ── Drawing the outline ──────────────────────────────────────────────────────

/**
 * Draw the outline into `list` as rows: a disclosure triangle (when the entry
 * has anything under it) and the heading itself, which jumps. Rebuilt whole on
 * every change — a book's two hundred headings is nothing, and diffing would
 * be a second way to be wrong. Which rows SHOW is `applyTree`'s job.
 */
export function renderOutline(list: HTMLElement, entries: Entry[]): void {
  const frag = document.createDocumentFragment();
  entries.forEach((e, i) => {
    const li = document.createElement('li');
    li.className = 'lf-row';
    li.dataset.i = String(i);
    li.style.setProperty('--depth', String(e.depth));
    if (e.kids) {
      const t = document.createElement('button');
      t.type = 'button';
      t.className = 'lf-twist';
      t.dataset.twist = String(i);
      t.setAttribute('aria-label', `Sections of ${e.text}`);
      li.append(t);
    } else {
      const gap = document.createElement('span');
      gap.className = 'lf-twist-gap';
      li.append(gap);
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'lf-item';
    b.dataset.i = String(i);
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
  // The notes: a row of their own, after a rule — the back of the book, not
  // one more section of it. The writing bench and the reader alike.
  const last = entries.findLastIndex((e) => e.depth === 0);
  if (last > 0 && isEndMatter(entries[last].text)) frag.children[last]?.classList.add('lf-row-end');
  list.replaceChildren(frag);
}

/**
 * Show the rows whose every ancestor is open, and mark where you are.
 *
 * `open(i)` decides. When the current row is hidden — you closed its branch
 * by hand — the nearest row you CAN see carries the mark instead, so the
 * outline never loses you.
 */
export function applyTree(
  list: HTMLElement,
  entries: Entry[],
  open: (i: number) => boolean,
  current: number,
  animate = false,
): void {
  const shown: boolean[] = [];
  const rows = [...list.querySelectorAll<HTMLElement>('.lf-row')];
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const before = animate && !reduce ? rows.map((r) => (r.hidden ? null : r.getBoundingClientRect().top)) : null;
  entries.forEach((e, i) => {
    shown[i] = e.parent < 0 || (shown[e.parent] && open(e.parent));
    const row = rows[i];
    if (!row) return;
    row.hidden = !shown[i];
    row.querySelector('.lf-twist')?.setAttribute('aria-expanded', String(open(i)));
  });
  let mark = current;
  while (mark >= 0 && !shown[mark]) mark = entries[mark].parent;
  markCurrent(list, mark);
  if (before) slide(rows, before);
}

/**
 * FLIP: every row that stayed slides from where it was to where it is now;
 * a row that has just appeared fades in once the rows around it have mostly
 * moved out of its way.
 *
 * ⚠ THIS IS WHAT MAKES THE ACCORDION BEARABLE. Clicking chapter 7 while
 * chapter 1 is open folds chapter 1, and chapter 7 — the row you just clicked
 * — moves up out from under your pointer. Round two tried keeping every
 * branch open while the pointer was in the outline, and Michael wanted the
 * old chapter to fold on the click (*"clicking a higher level should collapse
 * that old one and open the children of the new one"*). The move can't be
 * avoided — the rail is usually scrolled to its top, so there is no scroll
 * left to compensate with — but it can be WATCHED: a row that glides 180ms to
 * its new place is a row the eye follows; a row that teleports is a row you
 * lose. Measured AFTER `markCurrent`, because keeping the current row in view
 * can scroll the box, and that is part of the move too.
 */
function slide(rows: HTMLElement[], before: (number | null)[]): void {
  rows.forEach((r, i) => {
    if (r.hidden) return;
    const was = before[i];
    if (was === null) {
      r.animate([{ opacity: 0 }, { opacity: 0, offset: 0.45 }, { opacity: 1 }], { duration: 300, easing: 'ease-out' });
      return;
    }
    const dy = was - r.getBoundingClientRect().top;
    if (Math.abs(dy) > 0.5)
      r.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], {
        duration: 180,
        easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)',
      });
  });
}

/** Mark entry `i` current in `list`, and keep it in view inside the list only. */
export function markCurrent(list: HTMLElement, i: number): void {
  list.querySelectorAll<HTMLElement>('.lf-item[aria-current]').forEach((b) => b.removeAttribute('aria-current'));
  const b = list.querySelector<HTMLElement>(`.lf-item[data-i="${i}"]`);
  if (!b) return;
  b.setAttribute('aria-current', 'location');
  keepInBox(b);
}

/**
 * Scroll the outline's own box — and only it — so `el` is visible.
 *
 * ⚠ NOT `scrollIntoView`, which scrolls EVERY scrollable ancestor — the rail
 * sits inside the document's own scroller, so that call would yank the essay
 * to wherever the highlight is, every time the highlight moved.
 */
export function keepInBox(el: HTMLElement): void {
  const box = el.closest<HTMLElement>('[data-lf-scrollbox]');
  if (!box) return;
  const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
  if (top < box.scrollTop) box.scrollTop = top - 8;
  else if (top + el.offsetHeight > box.scrollTop + box.clientHeight)
    box.scrollTop = top + el.offsetHeight - box.clientHeight + 8;
}
