// Find, for a reader of a book read a chapter per page (docs/plans/47 · step 2,
// shipped in phase B). Client-side.
//
// THE PROBLEM IT ANSWERS: a chapter per page means the browser's own find only
// sees the chapter on screen — a reader looking for the passage about "the
// boring fix" cannot search the book. Michael, 2026-12-05, of putting the
// writing bench's find in the reader's contents: *"yeah lets try it in the
// reader."* So it is the same find — the same rule (literal, case-insensitive,
// `MIN_SEARCH`), the same results drawn by the same `renderHits` (grouped under
// chapter and section, excerpts with the stop marked), the same highlights on
// the text — reaching across chapters by turning the page.
//
// ⚠ ONLY A CHAPTER PER PAGE. On one long page the browser's find already sees
// everything, and a second find field would be a second answer to a solved
// question.
//
// ⚠ THE INDEX IS EVERY PAGE'S OWN RENDERING, so the blocks searched are the
// blocks shown, and a match's place in page k's index is its place on page
// k. Shipped, it is fetched ON FIRST USE (`/blog/<work>/pages.json`, rendered
// by the one function PostArticle uses — `readingHtml`): a book's whole text
// is not something every chapter page, or the feed's template, should carry
// for a field most readers never touch (plan 47 D2). The lab hands over its
// templates instead. Either way it is `FindHost.index`'s to say.

import { MIN_SEARCH } from '../lib/search-highlight';
import type { OutlineRow } from '../lib/book';
import { renderHits, type Match } from './editor-outline';
import { glide, keepInBox } from './outline-tree';
import type { ReadingOutline, Surface } from './reading-outline';

/** A match, and where it is on its chapter's page. */
export interface ReaderMatch extends Match {
  /** Which searchable block of the chapter (`blocksOf`). */
  b: number;
  /** The outline row of the section it is in, or -1 before the first heading. */
  sec: number;
}

interface Block {
  text: string;
  sec: number;
}

/**
 * The searchable blocks of a rendered `.reading`, in reading order:
 * paragraphs, headings, quotes, figures — and a list's ITEMS rather than the
 * list, so a match never runs from one item into the next.
 */
export function blocksOf(reading: Element): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const el of reading.children) {
    if (el.matches('ul, ol')) out.push(...el.querySelectorAll<HTMLElement>(':scope > li'));
    else out.push(el as HTMLElement);
  }
  return out;
}

/**
 * The text nodes a reader reads — not the `#` a heading's link adds, and not a
 * note's mark (ADR 0048): its numeral is no word of the line, and its popover
 * is hidden, so a match there would light nothing anyone can see. The note's
 * words are found where they are shown, in the Notes list.
 */
function textNodes(el: Element): Text[] {
  const out: Text[] = [];
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) =>
      n.parentElement?.closest('.lfr-anchor, .lfn, .lfn-num') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  for (let n = walk.nextNode(); n; n = walk.nextNode()) out.push(n as Text);
  return out;
}

const textOf = (el: Element) =>
  textNodes(el)
    .map((t) => t.data)
    .join('');

/** A DOM range over characters [s, e) of a block's text. */
function rangeIn(el: Element, s: number, e: number): Range | null {
  const r = document.createRange();
  let at = 0;
  let started = false;
  for (const t of textNodes(el)) {
    const end = at + t.data.length;
    if (!started && s < end) {
      r.setStart(t, s - at);
      started = true;
    }
    if (started && e <= end) {
      r.setEnd(t, e - at);
      return r;
    }
    at = end;
  }
  return null;
}

/**
 * A chapter's blocks with the section each is in. The chapter's OWN heading
 * is the page's title (it left the text — `BookPart.body`), so the blocks
 * before the first heading in the text belong to it; each heading in the text
 * is the chapter's next outline row, in order — the same pairing
 * `ReadingOutline` makes.
 */
function sectioned(reading: Element, rows: OutlineRow[], top: number, ch: number): Block[] {
  const mine = rows.map((r, i) => ({ r, i })).filter((x) => x.r.ch === ch);
  const head = mine.find((x) => x.r.level === top);
  const inText = mine.filter((x) => x !== head).map((x) => x.i);
  let sec = head?.i ?? -1;
  let k = 0;
  return blocksOf(reading).map((el) => {
    if (/^H[1-6]$/.test(el.tagName) && el.parentElement === reading) sec = inText[k++] ?? sec;
    return { text: textOf(el), sec };
  });
}

/** One find field, its count line and its results — the rail has one, the phone's sheet another. */
export interface FindUI {
  /** The rail or the sheet: carries `[data-finding]` while there are results. */
  root: HTMLElement;
  field: HTMLInputElement;
  clear: HTMLButtonElement;
  count: HTMLElement;
  hits: HTMLElement;
}

export interface FindHost {
  rows: OutlineRow[];
  top: number;
  /**
   * Every page's text as rendered — each page's `.reading`, in order. Asked
   * once, on the first search (or the first focus of the field, so the
   * answer is usually in by the time a word is typed); a failure is asked
   * again on the next search.
   */
  index: () => Promise<Element[]>;
  /** The chapter on screen. */
  ch: () => number;
  /** The outline on screen — its entries name the results' groups. */
  outline: () => ReadingOutline | null;
  surface: Surface;
  /** Show match `qi` of chapter `ch` for `term`: another page, or another hop in the sheet. */
  turn: (ch: number, term: string, qi: number) => void;
}

export class ReaderFind {
  matches: ReaderMatch[] = [];
  hit = -1;
  /** The last Escape cleared a term, so it must not also close the phone's sheet. */
  swallowedEscape = false;
  private term = '';
  /** The term as searched: trimmed, lower-cased. */
  private needle = '';
  private index: Block[][] | null = null;
  private loading: Promise<void> | null = null;
  private frame = 0;
  /**
   * The fields outlive a finder: the reading sheet's contents are made once
   * and serve every book it opens, each with a finder of its own. Everything
   * this adds to them comes off with it (`destroy`).
   */
  private ac = new AbortController();

  constructor(
    private uis: FindUI[],
    private host: FindHost,
  ) {
    for (const ui of uis) {
      const signal = this.ac.signal;
      ui.field.addEventListener('focus', () => void this.load(), { signal });
      ui.field.addEventListener(
        'input',
        () => {
          this.term = ui.field.value;
          for (const o of this.uis) if (o !== ui) o.field.value = ui.field.value;
          cancelAnimationFrame(this.frame);
          this.frame = requestAnimationFrame(() => this.run());
        },
        { signal },
      );
      ui.field.addEventListener(
        'keydown',
        (e) => {
          // Escape with a term clears it — and only it; the page (or the
          // phone's sheet, through `swallowedEscape`) stays as it is.
          if (e.key === 'Escape' && ui.field.value) {
            e.preventDefault();
            this.set('');
            this.swallowedEscape = true;
            setTimeout(() => (this.swallowedEscape = false));
            return;
          }
          if (e.key === 'Enter') {
            e.preventDefault();
            cancelAnimationFrame(this.frame);
            if (this.needle !== this.term.trim().toLowerCase()) this.run(); // typed and pressed Enter in one frame
            this.step(e.shiftKey ? -1 : 1);
          }
        },
        { signal },
      );
      ui.clear.addEventListener(
        'click',
        () => {
          this.set('');
          ui.field.focus();
        },
        { signal },
      );
      ui.hits.addEventListener(
        'click',
        (e) => {
          const b = (e.target as Element).closest<HTMLElement>('.lf-hit');
          if (b) this.go(Number(b.dataset.n));
        },
        { signal },
      );
    }
  }

  /** Every page's blocks, asked for once — and again after a failure. */
  private load(): Promise<void> {
    if (this.index) return Promise.resolve();
    this.loading ??= this.host
      .index()
      .then((pages) => {
        this.index = pages.map((reading, k) => sectioned(reading, this.host.rows, this.host.top, k));
      })
      .catch(() => {
        /* said by `run`, which finds no index; the next search asks again */
      })
      .finally(() => {
        this.loading = null;
      });
    return this.loading;
  }

  /** The current chapter's blocks AS DRAWN — what a match's range is made in. */
  private live(): HTMLElement[] {
    const reading = this.host.outline()?.reading;
    return reading ? blocksOf(reading) : [];
  }

  /** Put `term` in every field and search for it. */
  set(term: string): void {
    this.term = term;
    for (const ui of this.uis) ui.field.value = term;
    this.run();
  }

  get finding(): boolean {
    return this.needle.length >= MIN_SEARCH;
  }

  /**
   * Search the book for the term in the field, and draw the results. The
   * first search waits for the index; it says so meanwhile, and says so if
   * the book could not be fetched rather than reporting "no matches" for a
   * search that never ran.
   */
  run(): void {
    this.needle = this.term.trim().toLowerCase();
    this.matches = [];
    this.hit = -1;
    if (this.finding && !this.index) {
      for (const ui of this.uis) {
        ui.root.toggleAttribute('data-finding', true);
        ui.hits.hidden = true;
        ui.count.textContent = 'Searching the book…';
      }
      const asked = this.needle;
      void this.load().then(() => {
        if (this.needle !== asked) return; // typed on; that search will run itself
        if (this.index) return this.run();
        for (const ui of this.uis) ui.count.textContent = 'Could not search this book just now. Try again.';
      });
      return;
    }
    if (this.finding && this.index) {
      let n = 0;
      this.index.forEach((blocks, ch) =>
        blocks.forEach((bl, b) => {
          const hay = bl.text.toLowerCase();
          for (let i = hay.indexOf(this.needle); i !== -1; i = hay.indexOf(this.needle, i + this.needle.length)) {
            const e = i + this.needle.length;
            this.matches.push({ from: n, to: n++, part: ch, text: bl.text, s: i, e, b, sec: bl.sec });
          }
        }),
      );
    }
    const entries = this.host.outline()?.entries ?? [];
    for (const ui of this.uis) {
      ui.root.toggleAttribute('data-finding', this.finding);
      ui.hits.hidden = !this.finding;
      ui.count.textContent = this.finding
        ? renderHits(ui.hits, this.matches, entries, (m) => (m as ReaderMatch).sec)
        : '';
      if (!this.finding) ui.hits.replaceChildren();
    }
    this.paint();
  }

  /** Enter: the next match from where you are reading (Shift: the previous), across chapters. */
  step(dir: 1 | -1): void {
    if (!this.matches.length) return;
    if (this.hit < 0) {
      const ch = this.host.ch();
      const first = this.matches.findIndex((m) => m.part >= ch);
      this.go(dir > 0 ? (first < 0 ? 0 : first) : (first <= 0 ? this.matches.length : first) - 1);
      return;
    }
    this.go((this.hit + dir + this.matches.length) % this.matches.length);
  }

  /** Show match `n`: here, or on its own chapter's page. */
  go(n: number, instant = false): void {
    const m = this.matches[n];
    if (!m) return;
    this.hit = n;
    this.mark();
    if (m.part !== this.host.ch()) {
      const qi = this.matches.filter((x) => x.part === m.part).indexOf(m);
      this.host.turn(m.part, this.term, qi);
      return;
    }
    this.paint();
    const el = this.live()[m.b];
    const r = el && rangeIn(el, m.s, m.e);
    if (!r) return;
    // A third of the way down, not the top: a match is read in context.
    const { scroller, viewTop, viewBottom } = this.host.surface;
    const top = viewTop();
    const at = r.getBoundingClientRect().top;
    const want = scroller.scrollTop + at - top - (viewBottom() - top) * 0.3;
    const target = Math.max(0, Math.min(scroller.scrollHeight - scroller.clientHeight, want));
    if (instant) {
      const before = scroller.style.scrollBehavior;
      scroller.style.scrollBehavior = 'auto';
      scroller.scrollTop = target;
      scroller.style.scrollBehavior = before;
    } else void glide(scroller, target);
  }

  /**
   * Arriving on a chapter page to show its match `qi` for `term` — the other
   * half of `turn`. The field keeps the term, so opening the contents shows
   * the results with this one marked. (On a new page the index is asked for
   * again — the browser's cache usually has it.)
   */
  arrive(term: string, qi: number): void {
    void this.load().then(() => {
      this.set(term);
      const ch = this.host.ch();
      const n = this.matches.findIndex((m) => m.part === ch);
      if (n >= 0) this.go(n + Math.max(0, qi), true);
    });
  }

  /** The current chapter is new (the sheet hopped): repaint its marks, keep the results. */
  refresh(): void {
    this.paint();
    this.mark();
  }

  /** Which result is the stop, in every list, and the count line that says so. */
  private mark(): void {
    for (const ui of this.uis) {
      ui.hits.querySelectorAll('.lf-hit[data-active]').forEach((b) => b.removeAttribute('data-active'));
      const b = ui.hits.querySelector<HTMLElement>(`.lf-hit[data-n="${this.hit}"]`);
      if (b) {
        b.setAttribute('data-active', '');
        keepInBox(b);
      }
      if (this.finding && this.hit >= 0) {
        ui.count.textContent = `${this.hit + 1} of ${this.matches.length.toLocaleString()}`;
      }
    }
  }

  /** The matches on this page, painted on the text; the stop more strongly. */
  private paint(): void {
    if (!('highlights' in CSS)) return;
    const all = new Highlight();
    const cur = new Highlight();
    if (this.finding) {
      const ch = this.host.ch();
      const live = this.live();
      this.matches.forEach((m, n) => {
        if (m.part !== ch) return;
        const r = live[m.b] && rangeIn(live[m.b], m.s, m.e);
        if (r) (n === this.hit ? cur : all).add(r);
      });
    }
    CSS.highlights.set('lf-match', all);
    CSS.highlights.set('lf-current', cur);
  }

  /** Off the fields, which stay: their listeners, their term and their results. */
  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.ac.abort();
    this.needle = '';
    for (const ui of this.uis) {
      ui.field.value = '';
      ui.root.removeAttribute('data-finding');
      ui.hits.hidden = true;
      ui.hits.replaceChildren();
      ui.count.textContent = '';
    }
    if ('highlights' in CSS) {
      CSS.highlights.delete('lf-match');
      CSS.highlights.delete('lf-current');
    }
  }
}
