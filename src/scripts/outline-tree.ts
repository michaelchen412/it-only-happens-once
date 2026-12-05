// An outline, drawn: the tree of a piece's headings, the jump that takes you
// to one, and the wash it lands on (docs/plans/47). Client-side, and free of
// the editor — the writing outline (`pages/lab/_long-form/outline.ts`, built
// over a ProseMirror document) and the reader's contents
// (`scripts/reading-outline.ts`, built over rendered headings) both draw with
// it, because Michael settled the outline once, in the editor, and a reader
// should meet the same one:
//
//   · headings only, as a tree, depth relative to the shallowest level used;
//   · open = the path to where you are; a click opens one level and folds the
//     branch you left (the accordion); a triangle is a peek;
//   · a jump takes the same quarter-second however far it goes (`glide`).
//
// Styles: `styles/outline.css`. Every class is `lf-` (long-form) prefixed.

import { isEndMatter } from '../lib/end-matter';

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

/** `i` and every entry above it, innermost first. */
export function pathOf(entries: Entry[], i: number): number[] {
  const out: number[] = [];
  for (let c = i; c >= 0; c = entries[c].parent) out.push(c);
  return out;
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
export function clamp(scroller: HTMLElement, top: number): number {
  return Math.min(scroller.scrollHeight - scroller.clientHeight, Math.max(0, top));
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
