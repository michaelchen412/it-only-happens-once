// The reading bench's view of a piece's structure (docs/plans/47 · step 2).
// Server-side: it runs where the article is rendered.
//
// ⚠ THE SHIPPED RENDERER IS NOT TOUCHED. `lib/markdown.ts` sanitizes every
// `id` away, so a rendered heading has no anchor, and changing that is a
// decision for the shipped feature, not for a bench. So the structure is read
// HERE, from the same Markdown, with the same parser (`marked`'s lexer — the
// one `renderMarkdown` uses), and handed to the page as data. The client pairs
// each row with the rendered heading in the same position: the lexer's
// top-level heading tokens and `.reading`'s direct-child headings are the same
// list, in the same order, because one becomes the other.

import { marked, type Tokens } from 'marked';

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

export interface OutlineRow {
  /** The Markdown level, 1–6. */
  level: number;
  text: string;
  /** Which chapter it is in — an index into `Book.parts`. */
  ch: number;
  /** What a link to it says after the `#`, unique within the piece. */
  slug: string;
  /** The piece's notes — the last section, when it is one. See `END_MATTER`. */
  end?: boolean;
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
 * ⚠ A STAND-IN FOR STEP 5, NOT ITS ANSWER. Michael wants the contents to reach
 * the citations as well as the sections (2026-12-04), and the site renders no
 * citations at all yet — how they are written and shown is step 5's question.
 * Until then, the one shape that already works in plain Markdown counts: a
 * piece whose LAST top-level section is called Notes (or Sources, References…)
 * has notes, and the contents set that row apart as the way to them.
 */
const END_MATTER = /^(notes|endnotes|sources|references|bibliography|works cited|citations)$/i;

export function bookOf(md: string): Book {
  const tokens = marked.lexer(md ?? '');
  let top = 7;
  for (const t of tokens) if (t.type === 'heading') top = Math.min(top, (t as Tokens.Heading).depth);

  const parts: BookPart[] = [];
  const outline: OutlineRow[] = [];
  const seen = new Map<string, number>();
  for (const t of tokens) {
    const heading = t.type === 'heading' ? (t as Tokens.Heading) : null;
    const text = heading ? headingText(heading.text) : '';
    if ((heading && heading.depth === top) || !parts.length) {
      const opening = !(heading && heading.depth === top);
      parts.push({ md: '', body: '', opening, title: opening ? 'Opening' : text });
      parts[parts.length - 1].md += t.raw;
      if (opening) parts[parts.length - 1].body += t.raw;
    } else {
      parts[parts.length - 1].md += t.raw;
      parts[parts.length - 1].body += t.raw;
    }
    if (heading) {
      const base = slugify(text);
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      outline.push({ level: heading.depth, text, ch: parts.length - 1, slug: n ? `${base}-${n + 1}` : base });
    }
  }
  if (!parts.length) parts.push({ md: '', body: '', opening: true, title: 'Opening' });
  const last = outline.findLast((r) => r.level === top);
  if (last && END_MATTER.test(last.text)) last.end = true;
  return { parts, outline, top, hasChapters: outline.filter((r) => r.level === top).length >= 2 };
}
