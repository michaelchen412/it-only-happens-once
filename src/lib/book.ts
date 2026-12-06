// A piece's structure: its headings, and the parts its top-level headings cut
// it into (docs/plans/47). Server-side — it runs where the article is rendered.
//
// ⚠ ONE SLUGGER FOR EVERY ANCHOR. The renderer stamps each top-level heading
// with an `id` (`renderMarkdown`'s `headingIds`), the outline names the same
// heading in a link, and a chapter's URL will be the same name again (plan 47
// D1). All three come from `headingSlugs` below, fed the same `marked` lexer
// tokens — so a link someone copied from the contents lands on the heading the
// page rendered, and there is no second rule that could drift from the first.
//
// ⚠ TOP-LEVEL TOKENS ONLY: a heading inside a blockquote or a list item is
// neither a section of the piece nor a row of its outline, so it gets no id
// and takes no slug. The client pairs rows with `.reading`'s DIRECT-child
// headings for the same reason: one list becomes the other.

import { marked, type Tokens } from 'marked';
import { isEndMatter } from './end-matter';

/**
 * A heading's text as a reader sees it: inline Markdown rendered, tags dropped.
 *
 * ⚠ INLINE ONLY. The first build used `toPlainText`, which renders a whole
 * DOCUMENT — and a heading reading "3. Inheritance", parsed as a document, is
 * an ordered list starting at 3, whose number is list markup, not text. Every
 * chapter of the book lost its number in the outline.
 */
function headingText(md: string): string {
  return (marked.parseInline(md, { async: false }) as string)
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Below this many headings a piece gets no contents: five sections are a page
 * you can see the shape of by scrolling, and an icon offering to list them
 * would be furniture. (Michael, 2026-12-04.) A piece read a chapter per page
 * always has contents (plan 47 D3) — there the contents are how you turn.
 */
export const MIN_CONTENTS = 5;

/** Whether a piece read whole offers its contents: `MIN_CONTENTS` top-level headings or more. */
export function hasContents(md: string | null | undefined): boolean {
  return marked.lexer(md ?? '').filter((t) => t.type === 'heading').length >= MIN_CONTENTS;
}

export interface OutlineRow {
  /** The Markdown level, 1–6. */
  level: number;
  text: string;
  /** Which chapter it is in — an index into `Book.parts`. */
  ch: number;
  /** What a link to it says after the `#`, unique within the piece. */
  slug: string;
}

export interface BookPart {
  md: string;
  /**
   * The chapter without its own heading — what is shown under it when the
   * heading has become the page's title (a chapter per page). The opening has
   * no heading, so this is all of it.
   */
  body: string;
  /** The writing before the first top-level heading. */
  opening: boolean;
  title: string;
  /** The piece's notes: the last part, when it is one (`end-matter.ts`). */
  end: boolean;
}

export interface Book {
  parts: BookPart[];
  outline: OutlineRow[];
  /** The shallowest heading level used — what "a chapter" is in this piece. */
  top: number;
  /** Two or more top-level headings: the piece CAN be read a chapter at a time. */
  hasChapters: boolean;
}

/**
 * A heading's name in a link: lower-case words joined by hyphens, accents
 * dropped, numbering kept ("3. Inheritance" → `3-inheritance`). Readable in a
 * URL someone pastes, which a position (`#s7`) is not, and stable until the
 * heading itself is reworded — which is the honest moment for an old link to
 * stop finding it.
 */
export function slugify(text: string): string {
  return (
    text
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'section'
  );
}

/**
 * Ids the site's own chrome already uses on a page an essay is rendered into
 * — the permalink, the feed, a constellation's suite. A heading named
 * "Sidebar" would otherwise share an id with the sidebar, and every
 * `#sidebar` rule and lookup would find both. Such a heading takes `-2`, as a
 * second heading of the same name would. `src/tests/book.test.ts` reads every
 * static id in `src/layouts` and the public components, so a new one that is
 * missing here fails there rather than colliding quietly.
 */
export const RESERVED_IDS: ReadonlySet<string> = new Set([
  // The contents' own shells (ContentsRail, ContentsDrawer) — beside the essay
  // on every page that offers them.
  'lfr-drawer-page',
  'lfr-drawer-sheet',
  'lfr-rail-page',
  'lfr-rail-sheet',
  // Static ids in `src/layouts` and `src/components` (outside `admin/`).
  'admin-main',
  'admin-signout',
  'cf-email',
  'cf-message',
  'cf-name',
  'contact-form',
  'contact-status',
  'contact-turnstile',
  'day-turn',
  'hq',
  'menu-toggle',
  'nav-progress',
  'push-open',
  'sb-backdrop',
  'sb-close',
  'sb-open',
  'set-data',
  'set-desc',
  'set-detail',
  'set-embed-frame',
  'set-embed-mount',
  'set-embed-slot',
  'set-quote',
  'sidebar',
  'site-colophon',
  'site-menu',
  'site-reader',
  'site-search',
  'ss-results',
  'suite',
  'theme-toggle',
]);

/**
 * Names for a piece's headings, in order: `slugify`, made unique within the
 * piece (a second "First, the evidence" is `first-the-evidence-2`) and clear
 * of the page's own ids. Stateful on purpose — one per piece, fed every
 * top-level heading in document order.
 */
export function headingSlugger(): (text: string) => string {
  const seen = new Map<string, number>();
  const taken = new Set(RESERVED_IDS);
  return (text) => {
    const base = slugify(text);
    let n = seen.get(base) ?? 0;
    let slug = n ? `${base}-${n + 1}` : base;
    while (taken.has(slug)) slug = `${base}-${++n + 1}`;
    seen.set(base, n + 1);
    taken.add(slug);
    return slug;
  };
}

/** A heading token's text as a reader sees it — what the outline shows and the slug is made from. */
export const headingTextOf = (t: Tokens.Heading): string => headingText(t.text);

export function bookOf(md: string): Book {
  const tokens = marked.lexer(md ?? '');
  let top = 7;
  for (const t of tokens) if (t.type === 'heading') top = Math.min(top, (t as Tokens.Heading).depth);

  const parts: BookPart[] = [];
  const outline: OutlineRow[] = [];
  const slug = headingSlugger();
  for (const t of tokens) {
    const heading = t.type === 'heading' ? (t as Tokens.Heading) : null;
    const text = heading ? headingText(heading.text) : '';
    if ((heading && heading.depth === top) || !parts.length) {
      const opening = !(heading && heading.depth === top);
      parts.push({ md: '', body: '', opening, title: opening ? 'Opening' : text, end: false });
      parts[parts.length - 1].md += t.raw;
      if (opening) parts[parts.length - 1].body += t.raw;
    } else {
      parts[parts.length - 1].md += t.raw;
      parts[parts.length - 1].body += t.raw;
    }
    if (heading) outline.push({ level: heading.depth, text, ch: parts.length - 1, slug: slug(text) });
  }
  if (!parts.length) parts.push({ md: '', body: '', opening: true, title: 'Opening', end: false });
  const last = parts.at(-1)!;
  if (!last.opening && parts.length > 1 && isEndMatter(last.title)) last.end = true;
  return { parts, outline, top, hasChapters: outline.filter((r) => r.level === top).length >= 2 };
}

// ── A chapter per page (plan 47, phase B) ────────────────────────────────────
//
// ⚠ A BOOK IS ONE PIECE; A CHAPTER IS AN ADDRESS INTO IT. Nothing below stores
// anything: every answer is computed from the body and the piece's
// `reader_format`, so the editor's chapter 3, the reader's page 3 and the
// URL `/blog/<work>/<chapter>` are one cut of one text.

/** How a piece is read — the `fragments.reader_format` column. */
export type ReaderFormat = 'whole' | 'chapters';

/**
 * A row's `reader_format` as the app's type. Anything but `'chapters'` is
 * read whole — the column's default, and the only safe reading of a value
 * this code does not know.
 */
export function asReaderFormat(v: string | null | undefined): ReaderFormat {
  return v === 'chapters' ? 'chapters' : 'whole';
}

/**
 * Whether readers get this piece a chapter per page: the author chose it, AND
 * the piece has the chapters to do it with. A piece set to chapters that lost
 * its headings falls back to one page rather than a book of one.
 */
export function readsInChapters(format: ReaderFormat | null | undefined, book: Book): boolean {
  return format === 'chapters' && book.hasChapters;
}

/** The outline row of part `k`'s own heading — none for the opening. */
function partRow(book: Book, k: number): OutlineRow | undefined {
  if (!book.parts[k] || book.parts[k].opening) return undefined;
  return book.outline.find((r) => r.ch === k && r.level === book.top);
}

/**
 * Part `k`'s address. ⚠ THE FIRST PAGE IS THE WORK'S OWN URL, whatever it
 * holds — the opening, or chapter one when there is no opening — so a piece
 * has one front door and a link to the work always lands on page one. Every
 * other page is `/blog/<work>/<its heading's slug>` (plan 47 D1: readable, and
 * a renamed heading is the honest moment for an old link to stop finding it —
 * it then lands on the work, never a 404).
 */
export function partPath(workSlug: string, book: Book, k: number): string {
  const row = k > 0 ? partRow(book, k) : undefined;
  return row ? `/blog/${workSlug}/${row.slug}` : `/blog/${workSlug}`;
}

/**
 * The ids of the headings INSIDE part `k`'s text, in order — the whole piece's
 * slugs, not ones counted afresh from the chapter, so `#first-the-evidence-5`
 * means the same heading on its chapter's page as on the whole page. The
 * chapter's own heading is not among them: on its page it is the title
 * (`BookPart.body`).
 */
export function partHeadingIds(book: Book, k: number): string[] {
  const own = partRow(book, k);
  return book.outline.filter((r) => r.ch === k && r !== own).map((r) => r.slug);
}

/** The chapters proper: not the opening, which comes before chapter one, nor the notes after the last. */
export function chapterPlace(book: Book, k: number): string {
  const chapters = book.parts.filter((p) => !p.opening && !p.end);
  const n = chapters.indexOf(book.parts[k]);
  return n < 0 ? '' : `${n + 1} of ${chapters.length}`;
}

/**
 * Where `/blog/<work>/<name>` leads, for a piece read a chapter per page:
 *   · the page whose heading is `name`, as itself;
 *   · a heading INSIDE a page — its page, at that heading (a link to a section
 *     made when the piece was read whole, or sent by hand);
 *   · anything else (a renamed or deleted heading) — the work's first page.
 * `hash` is set when the answer is a heading rather than a page.
 */
export function resolveChapter(book: Book, name: string): { k: number; hash?: string } {
  const row = book.outline.find((r) => r.slug === name);
  if (!row) return { k: 0 };
  return partRow(book, row.ch) === row ? { k: row.ch } : { k: row.ch, hash: row.slug };
}

/**
 * Where a piece's text first says `needle` (case-insensitive), as an address
 * into the book: its page, and the section on that page it is under, if any.
 * For public search (`lib/search-public.ts`): a match in a book read a chapter
 * per page must open on the page that has it, not on page one — the excerpt a
 * result shows is from the text, and the text is chapters long.
 *
 * Read in the book's own cut and with its own heading ids (`partHeadingIds`),
 * so the answer is the page and the id the reader's page has. A chapter's own
 * heading is its page's title, so a match there is the page itself. Null when
 * the text does not say it (a match in the title alone, or one the database's
 * `ilike` found across a cut) — the work's first page is then the answer.
 */
export function pageOfText(book: Book, needle: string): { k: number; hash?: string } | null {
  const n = needle.trim().toLowerCase();
  if (!n) return null;
  for (let k = 0; k < book.parts.length; k++) {
    const part = book.parts[k];
    if (!part.opening && part.title.toLowerCase().includes(n)) return { k };
    if (!part.body.toLowerCase().includes(n)) continue;
    const ids = partHeadingIds(book, k);
    let at = -1;
    for (const t of marked.lexer(part.body)) {
      if (t.type === 'heading') at++;
      if (t.raw.toLowerCase().includes(n)) return at >= 0 && ids[at] ? { k, hash: ids[at] } : { k };
    }
    return { k };
  }
  return null;
}
