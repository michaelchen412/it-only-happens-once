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

import { bookOf, chapterPlace, partHeadingIds, partPath, readsInChapters, type Book, type OutlineRow } from './book';
import type { WritingItem } from './blog';
import { readingMinutes } from './markdown';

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
  if (!paged) return { shown: item, paged, book, k: 0, paths: [], names: [], rows: book.outline };

  const at = Math.min(Math.max(0, k), book.parts.length - 1);
  const part = book.parts[at];
  const own = part.opening ? undefined : book.outline.find((r) => r.ch === at && r.level === book.top);
  const last = at === book.parts.length - 1;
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
    paths: book.parts.map((_, j) => partPath(item.slug, book, j)),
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
