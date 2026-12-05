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
