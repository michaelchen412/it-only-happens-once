// Which page of an essay a reader is on, and what that page shows (plan 47,
// phase B). Server-side — both essay routes (`/blog/[slug]`, and
// `/blog/[slug]/[chapter]`) and the frame they share (`EssayPage.astro`) ask
// it, so the title in the tab, the text on the page and the Previous / Next at
// its foot are one answer.
//
// ⚠ A BOOK IS ONE PIECE; A PAGE IS A VIEW OF IT. A chapter's page is the same
// essay with a shorter body: its own title, its own text (without the heading
// that became the title), its own read time (D4 — the number a reader deciding
// whether to start this sitting wants). Everything else — the date, the music,
// the subjects — is the work's.

import {
  asReaderFormat,
  bookOf,
  chapterPlace,
  partHeadingIds,
  partPath,
  readsInChapters,
  resolveChapter,
  type Book,
  type OutlineRow,
} from './book';
import type { WritingItem } from './blog';
import { readingMinutes, renderMarkdown, toPlainText } from './markdown';
import { dressReading, marksIn, type MarkPlace } from './apparatus';

export interface EssayPageView {
  /** What PostArticle renders: the whole piece, or one page of it. */
  shown: WritingItem;
  /** Read a chapter per page. */
  paged: boolean;
  book: Book;
  /** The page, 0-based; 0 when the piece is read whole. */
  k: number;
  /** Every page's address, in order — empty when the piece is read whole. */
  paths: string[];
  /**
   * Every page as the reading sheet names it (`data-read`, `#read=…`): its
   * address under `/blog/` — `work` for the first page, `work/chapter` for
   * the rest. Reader.astro fetches `/blog/<that>`, so a page turned in the
   * sheet is the very page a link to it opens.
   */
  reads: string[];
  /** What Previous / Next call a page: its chapter, or — for the opening — the work. */
  names: string[];
  /** PostArticle's `chapter`, on a page that is a chapter. */
  chapter?: { work?: string; place: string; id?: string; headingIds: readonly string[] };
  /** The whole outline, for the contents — every page's headings, not only this one's. */
  rows: OutlineRow[];
}

export function essayPage(item: WritingItem, k = 0): EssayPageView {
  const book = bookOf(item.bodyMarkdown);
  const paged = readsInChapters(item.readerFormat, book);
  if (!paged) return { shown: item, paged, book, k: 0, paths: [], reads: [], names: [], rows: book.outline };

  const at = Math.min(Math.max(0, k), book.parts.length - 1);
  const part = book.parts[at];
  const own = part.opening ? undefined : book.outline.find((r) => r.ch === at && r.level === book.top);
  const last = at === book.parts.length - 1;
  const paths = book.parts.map((_, j) => partPath(item.slug, book, j));
  return {
    shown: {
      ...item,
      title: part.opening ? item.title : part.title,
      bodyMarkdown: part.body,
      readMinutes: readingMinutes(part.body),
      /*
        ⚠ THE APPARATUS ONLY ON THE LAST PAGE. Subjects, share and related close
        the reading of the WORK (ADR 0023); under every chapter they would close
        the book twelve times.
      */
      neighbourhood: last ? item.neighbourhood : undefined,
    },
    paged,
    book,
    k: at,
    paths,
    reads: paths.map((p) => p.slice('/blog/'.length)),
    names: book.parts.map((p) => (p.opening ? item.title : p.title)),
    chapter: {
      // The opening keeps the work's title, so it needs no running head.
      work: part.opening ? undefined : item.title,
      place: chapterPlace(book, at),
      id: own?.slug,
      headingIds: partHeadingIds(book, at),
    },
    rows: book.outline,
  };
}

/** A work's whole read time, for the head of its contents: "45 min", "4 hr 10 min". */
export function totalTime(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} hr ${m} min` : `${h} hr`;
}

/**
 * A page's text as HTML — what PostArticle puts in `.reading`, and what find's
 * index is made of (`/blog/[slug]/pages.json`). ONE function, so the blocks a
 * reader's find searches are the blocks on the page, and a match's place in
 * one is its place in the other. The heading ids are the whole piece's, on
 * every page (`partHeadingIds`).
 */
export function readingHtml(view: EssayPageView): string {
  const html = renderMarkdown(view.shown.bodyMarkdown, { headingIds: view.chapter ? view.chapter.headingIds : true });
  /*
    The notes and citations (ADR 0048): each mark opens its note, and each
    number in the Notes list leads back to its mark. Here, so the page, the
    sheet and find's index (`pages.json`) are dressed by one hand. In a book
    read a chapter per page the Notes are on the last page and most marks are
    not — so a number leads to the page its mark is on (`data-read` turns the
    reading sheet there; on the permalink, the address does).
  */
  const notes = view.shown.notes;
  if (!notes?.length) return html;
  let place: MarkPlace | undefined;
  if (view.paged) {
    const pageOf = new Map<number, number>();
    view.book.parts.forEach((p, k) => marksIn(p.body).forEach((n) => pageOf.set(n, k)));
    place = (n) => {
      const k = pageOf.get(n);
      return k === undefined || k === view.k ? null : { href: view.paths[k], read: view.reads[k] };
    };
  }
  return dressReading(html, notes, place);
}

/**
 * What a book's contents need that its page does not show (`data-book` on the
 * article): every page's headings, address and sheet name, which one this is,
 * and the work's own name and length. The article carries it, not the page
 * around it, so it travels wherever the article does — into the feed's
 * template and out of a fetch into the reading sheet.
 */
export interface BookData {
  /** The work's title — the head of the contents, which on a chapter's page is not the h1. */
  title: string;
  /** The work's whole read time (D4): "4 hr 10 min in all". */
  total: string;
  /** The level of the book's chapter headings. */
  top: number;
  rows: OutlineRow[];
  ch: number;
  paths: string[];
  reads: string[];
}

export function bookData(item: WritingItem, view: EssayPageView): BookData | undefined {
  if (!view.paged) return undefined;
  return {
    title: item.title,
    total: `${totalTime(item.readMinutes)} in all`,
    top: view.book.top,
    rows: view.rows,
    ch: view.k,
    paths: view.paths,
    reads: view.reads,
  };
}

/**
 * A chapter page's share card (`/og/<work>.png?chapter=<name>`): the chapter
 * is the line, and the work — its running head, "A Small Book · 3 of 12" — is
 * under it. Null for anything that is not a page of a book read a chapter per
 * page by its own name (read whole again, renamed, a section inside a page, or
 * the first page, whose address is the work's): those draw the work's card, as
 * the page's own address would land on the work (D1/D5).
 */
export function chapterCard(
  row: { title: string | null; body: string | null; reader_format: string | null },
  slug: string,
  name: string | null,
): { title: string; under: string } | null {
  if (!name) return null;
  const book = bookOf(row.body ?? '');
  if (!readsInChapters(asReaderFormat(row.reader_format), book)) return null;
  const at = resolveChapter(book, name);
  if (at.hash || at.k === 0 || partPath(slug, book, at.k) !== `/blog/${slug}/${name}`) return null;
  const work = toPlainText(row.title ?? '');
  const place = chapterPlace(book, at.k);
  return { title: book.parts[at.k].title, under: place ? `${work} · ${place}` : work };
}
