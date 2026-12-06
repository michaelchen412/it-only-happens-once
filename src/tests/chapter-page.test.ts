// Which page of an essay a reader is on, and what it shows
// (`lib/chapter-page.ts`, plan 47 phase B). The routes and the frame all ask
// this one function, so the tab's title, the text and the turn agree.
import { describe, expect, it } from 'vitest';
import { essayPage, totalTime } from '../lib/chapter-page';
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

  it('closes the work once: the apparatus only on the last page', () => {
    const n = { constellations: [], related: [], relatedTotal: 0, sharesWholeSignature: false } as never;
    expect(essayPage(item({ neighbourhood: n }), 2).shown.neighbourhood).toBeUndefined();
    expect(essayPage(item({ neighbourhood: n }), 3).shown.neighbourhood).toBe(n);
  });

  it('a piece set to chapters that lost them reads whole', () => {
    expect(essayPage(item({ bodyMarkdown: 'Just words.' })).paged).toBe(false);
  });
});

describe('totalTime', () => {
  it('reads as a person would say it', () => {
    expect(totalTime(45)).toBe('45 min');
    expect(totalTime(60)).toBe('1 hr');
    expect(totalTime(250)).toBe('4 hr 10 min');
  });
});
