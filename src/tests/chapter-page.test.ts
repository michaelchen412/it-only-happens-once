// Which page of an essay a reader is on, and what it shows
// (`lib/chapter-page.ts`, plan 47 phase B). The routes and the frame all ask
// this one function, so the tab's title, the text and the turn agree.
import { describe, expect, it } from 'vitest';
import { bookData, chapterCard, essayPage, readingHtml, totalTime } from '../lib/chapter-page';
import type { WritingItem } from '../lib/blog';

const BODY = [
  'An opening.',
  '## One',
  'Words in one.',
  '### Inside',
  'More.',
  '## Two',
  'Words in two.',
  '## Notes',
  'A note.',
].join('\n\n');
const item = (over: Partial<WritingItem> = {}): WritingItem => ({
  id: 'x',
  slug: 'a-book',
  title: 'A Book',
  bodyMarkdown: BODY,
  excerpt: '',
  hasMore: false,
  occurredAt: '2026-12-06',
  updatedAt: null,
  precision: 'day',
  readMinutes: 9,
  subjects: [],
  music: null,
  neighbourhood: null,
  readerFormat: 'chapters',
  ...over,
});

describe('essayPage', () => {
  it('read whole, it is the piece as it always was', () => {
    const v = essayPage(item({ readerFormat: 'whole' }), 2);
    expect(v.paged).toBe(false);
    expect(v.shown.bodyMarkdown).toBe(BODY);
    expect(v.chapter).toBeUndefined();
  });

  it('a chapter page: the chapter is the title, the work its running head, its own read time', () => {
    const v = essayPage(item(), 1);
    expect(v.paged).toBe(true);
    expect(v.shown.title).toBe('One');
    expect(v.shown.bodyMarkdown).not.toContain('## One');
    expect(v.shown.bodyMarkdown).toContain('### Inside');
    expect(v.chapter).toMatchObject({ work: 'A Book', place: '1 of 2', id: 'one', headingIds: ['inside'] });
    expect(v.shown.readMinutes).toBe(1);
  });

  it('the opening keeps the work’s title and has no running head', () => {
    const v = essayPage(item(), 0);
    expect(v.shown.title).toBe('A Book');
    expect(v.chapter?.work).toBeUndefined();
  });

  it('names and addresses every page — the opening by the work', () => {
    const v = essayPage(item(), 0);
    expect(v.names).toEqual(['A Book', 'One', 'Two', 'Notes']);
    expect(v.paths).toEqual(['/blog/a-book', '/blog/a-book/one', '/blog/a-book/two', '/blog/a-book/notes']);
  });

  it('names every page for the reading sheet by its address under /blog/', () => {
    // Reader.astro fetches `/blog/<that>`: a page turned in the sheet is the page a link opens.
    expect(essayPage(item(), 2).reads).toEqual(['a-book', 'a-book/one', 'a-book/two', 'a-book/notes']);
    expect(essayPage(item({ readerFormat: 'whole' })).reads).toEqual([]);
  });

  it('closes the work once: the apparatus only on the last page', () => {
    const n = { constellations: [], related: [], relatedTotal: 0, sharesWholeSignature: false } as never;
    expect(essayPage(item({ neighbourhood: n }), 2).shown.neighbourhood).toBeUndefined();
    expect(essayPage(item({ neighbourhood: n }), 3).shown.neighbourhood).toBe(n);
  });

  it('a piece set to chapters that lost them reads whole', () => {
    expect(essayPage(item({ bodyMarkdown: 'Just words.' })).paged).toBe(false);
  });
});

describe('readingHtml — the one rendering of a page’s text', () => {
  it('gives a chapter’s headings the ids they have in the whole piece', () => {
    const html = readingHtml(essayPage(item(), 1));
    expect(html).toContain('id="inside"');
    expect(html).not.toContain('<h2'); // the chapter's own heading is the page's title, not its text
  });

  it('read whole, every heading is in the text with its id', () => {
    const html = readingHtml(essayPage(item({ readerFormat: 'whole' })));
    expect(html).toContain('id="one"');
    expect(html).toContain('id="inside"');
  });
});

describe('bookData — what the article carries for its contents', () => {
  it('a piece read whole carries none', () => {
    const w = item({ readerFormat: 'whole' });
    expect(bookData(w, essayPage(w))).toBeUndefined();
  });

  it('a page of a book: the work’s name and length, every page, and which this is', () => {
    const b = bookData(item(), essayPage(item(), 2))!;
    expect(b).toMatchObject({ title: 'A Book', total: '9 min in all', top: 2, ch: 2 });
    expect(b.reads).toEqual(['a-book', 'a-book/one', 'a-book/two', 'a-book/notes']);
    expect(b.rows.map((r) => [r.text, r.ch])).toEqual([
      ['One', 1],
      ['Inside', 1],
      ['Two', 2],
      ['Notes', 3],
    ]);
  });
});

describe('totalTime', () => {
  it('reads as a person would say it', () => {
    expect(totalTime(45)).toBe('45 min');
    expect(totalTime(60)).toBe('1 hr');
    expect(totalTime(250)).toBe('4 hr 10 min');
  });
});

describe('chapterCard — a chapter page’s share card', () => {
  const row = { title: 'A Book', body: BODY, reader_format: 'chapters' };
  it('the chapter is the line; the work and its place are under it', () => {
    expect(chapterCard(row, 'a-book', 'one')).toEqual({ title: 'One', under: 'A Book · 1 of 2' });
    // The notes are not a numbered chapter.
    expect(chapterCard(row, 'a-book', 'notes')).toEqual({ title: 'Notes', under: 'A Book' });
  });

  it('anything not a page by its own name draws the work’s card', () => {
    expect(chapterCard(row, 'a-book', null)).toBeNull();
    expect(chapterCard(row, 'a-book', 'inside')).toBeNull(); // a section inside a page
    expect(chapterCard(row, 'a-book', 'renamed')).toBeNull();
    expect(chapterCard({ ...row, reader_format: 'whole' }, 'a-book', 'one')).toBeNull();
  });
});
