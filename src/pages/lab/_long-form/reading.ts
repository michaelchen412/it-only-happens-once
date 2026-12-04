// The reading bench's outline (docs/plans/47 · step 2). Client-side.
//
// ONE CONTROLLER, TWO SURFACES: the permalink, where the PAGE scrolls under the
// site bar, and the reader sheet, where `.reader-scroll` scrolls under the
// sheet's own sticky top. Everything that differs between them is in `Surface`;
// everything that is the same — the tree, the accordion, where you are, the
// jump — is the editor's, reused from `outline.ts`, because Michael settled it
// there first and a reader should not meet a second set of rules:
//
//   · headings only, as a tree, depth relative to the shallowest level used;
//   · open = the path to where you are; a click opens one level and folds the
//     branch you left; a triangle is a peek until the next jump;
//   · the highlight follows where you are READING (the scroll);
//   · a jump takes the same quarter-second however far it goes.
//
// ⚠ NOTHING HERE TOUCHES THE URL HASH WHILE JUMPING. In the sheet, the hash IS
// the sheet (`#read=<slug>`, Reader.astro): an in-page `#section` link would
// close it. Jumps scroll. The only hash this file reads is a section link a
// reader ARRIVED with, on the permalink.

import { applyTree, flash, glide, pathOf, renderOutline, type Entry } from './outline';
import type { OutlineRow } from './book';

export interface Surface {
  /** What scrolls: `document.scrollingElement` on the page, `.reader-scroll` in the sheet. */
  scroller: HTMLElement;
  /** Where its `scroll` events arrive: `window` for the page. */
  events: EventTarget;
  /** The viewport y below which the text is visible — under every sticky bar. */
  viewTop(): number;
  viewBottom(): number;
}

export class ReadingOutline {
  entries: Entry[];
  /** The rendered heading for each entry, or null when it is in another chapter. */
  els: (HTMLElement | null)[];
  current = -1;
  private rows: OutlineRow[];
  private hand = new Map<string, boolean>();
  private jumping = 0;
  private frame = 0;

  constructor(
    private surface: Surface,
    reading: HTMLElement,
    rows: OutlineRow[],
    /** The chapter on screen, or -1 when the whole piece is. */
    private ch: number,
    /** Every list this outline is drawn into: the rail and the phone's sheet. */
    private lists: HTMLElement[],
    /** Asked to show a heading in another chapter (`els[i]` is null). */
    private elsewhere: (row: OutlineRow) => void,
    /**
     * A chapter per page: the page's title, which IS the chapter's heading
     * there — the chapter's text arrives without it (`BookPart.body`), so its
     * outline row points here instead of at a heading in `.reading`.
     */
    lead: HTMLElement | null = null,
  ) {
    this.rows = rows.map((r) => ({ ...r }));
    const top = Math.min(7, ...rows.map((r) => r.level));
    this.entries = [];
    rows.forEach((r, i) => {
      const depth = r.level - top;
      let parent = this.entries.length - 1;
      while (parent >= 0 && this.entries[parent].depth >= depth) parent = this.entries[parent].parent;
      if (parent >= 0) this.entries[parent].kids = true;
      this.entries.push({ depth, text: r.text, pos: i, parent, kids: false, key: r.slug, part: r.ch });
    });
    /*
      Pair each row with its rendered heading. ⚠ DIRECT CHILDREN OF `.reading`
      ONLY: those are the lexer's top-level heading tokens, one for one, in
      order. A heading inside a blockquote is neither a token at that level nor
      a section of the piece.
    */
    const dom = [...reading.querySelectorAll<HTMLElement>(':scope > :is(h1, h2, h3, h4, h5, h6)')];
    let k = 0;
    this.els = rows.map((r) => {
      if (ch < 0) return dom[k++] ?? null;
      if (r.ch !== ch) return null;
      if (lead && r.level === top) return lead;
      return dom[k++] ?? null;
    });
    if (k !== dom.length) console.warn(`[long-form lab] ${dom.length} headings rendered, ${k} in the outline`);

    // ⚠ THE LISTS CAN OUTLIVE THIS OUTLINE: the sheet's rail and panel stay
    // in the dialog while the outline is rebuilt for every piece it opens, so
    // the listener is removed in `destroy` or each open would add another.
    const flat = !this.entries.some((e) => e.kids);
    const end = rows.findIndex((r) => r.end);
    for (const list of lists) {
      renderOutline(list, this.entries);
      list.toggleAttribute('data-flat', flat);
      // The notes: a row of their own, set apart from the sections (book.ts).
      if (end >= 0) list.querySelector(`.lf-row[data-i="${end}"]`)?.classList.add('lfr-row-end');
      list.addEventListener('click', this.onClick);
    }
    this.current = this.whereReading();
    this.paint(false);
    surface.events.addEventListener('scroll', this.onScroll, { passive: true });
  }

  /** A jump is moving the page right now. */
  get busy(): boolean {
    return this.jumping > 0;
  }

  destroy(): void {
    for (const list of this.lists) list.removeEventListener('click', this.onClick);
    this.surface.events.removeEventListener('scroll', this.onScroll);
    cancelAnimationFrame(this.frame);
  }

  /** Same rule as the editor: the last heading above a line a fifth of the way down. */
  whereReading(): number {
    const top = this.surface.viewTop();
    const line = top + (this.surface.viewBottom() - top) * 0.2;
    let found = -1;
    this.els.forEach((el, i) => {
      if (el && el.getBoundingClientRect().top <= line) found = i;
    });
    if (found < 0 && this.ch >= 0) return this.els.findIndex((el) => el); // above the chapter heading is still the chapter
    return found;
  }

  isOpen = (i: number): boolean => {
    const e = this.entries[i];
    if (!e) return false;
    const peek = this.hand.get(e.key);
    if (peek !== undefined) return peek;
    return this.current >= 0 && pathOf(this.entries, this.current).includes(i);
  };

  /** Redraw the tree around where you are — also after a closed list is shown, so its box can scroll to the mark. */
  paint(animate = true): void {
    for (const list of this.lists) applyTree(list, this.entries, this.isOpen, this.current, animate);
  }

  private onScroll = () => {
    if (this.jumping) return;
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      if (this.jumping) return;
      const was = this.current;
      this.current = this.whereReading();
      if (this.current !== was) this.paint(true);
    });
  };

  private onClick = (e: Event) => {
    const t = e.target as Element;
    const twist = t.closest<HTMLElement>('[data-twist]');
    if (twist) {
      const i = Number(twist.dataset.twist);
      this.hand.set(this.entries[i].key, !this.isOpen(i));
      this.paint(true);
      return;
    }
    const b = t.closest<HTMLElement>('.lf-item');
    if (b) void this.go(Number(b.dataset.i));
  };

  /** Jump to entry `i`; a heading in another chapter is handed to `elsewhere`. */
  async go(i: number, instant = false): Promise<void> {
    const el = this.els[i];
    this.hand.clear();
    if (!el) {
      this.elsewhere(this.rows[i]);
      return;
    }
    const mine = ++this.jumping;
    this.current = i;
    this.paint(true);
    const sc = this.surface.scroller;
    const want = sc.scrollTop + el.getBoundingClientRect().top - this.surface.viewTop() - 16;
    const target = Math.max(0, Math.min(sc.scrollHeight - sc.clientHeight, want));
    if (instant) {
      const before = sc.style.scrollBehavior;
      sc.style.scrollBehavior = 'auto';
      sc.scrollTop = target;
      sc.style.scrollBehavior = before;
    } else await glide(sc, target);
    if (mine !== this.jumping) return; // overtaken by a newer jump
    this.jumping = 0;
    // Focus follows the eye — for a keyboard or screen-reader reader the jump
    // is otherwise invisible. `preventScroll`, or focusing would move the page.
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
    if (!instant) flash(el);
    this.current = this.whereReading();
    this.paint(true);
  }

  /** Jump to the heading a section link names; true if this outline has it here. */
  goToSlug(slug: string, instant = true): boolean {
    const i = this.entries.findIndex((e) => e.key === slug);
    if (i < 0) return false;
    if (!this.els[i]) {
      this.elsewhere(this.rows[i]);
      return true;
    }
    void this.go(i, instant);
    return true;
  }
}
