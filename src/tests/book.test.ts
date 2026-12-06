// A piece's structure (`lib/book.ts`) and the anchors the renderer gives its
// headings (`renderMarkdown`'s `headingIds`) — plan 47, phase A.
//
// ⚠ THE PROPERTY THAT MATTERS: an outline row's slug and the rendered
// heading's id are the SAME STRING. The reader's contents jump by them, and a
// copied section link (`/blog/<slug>#<id>`) is only as good as that agreement.

import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  MIN_CONTENTS,
  RESERVED_IDS,
  bookOf,
  chapterPlace,
  hasContents,
  headingSlugger,
  pageOfText,
  partHeadingIds,
  partPath,
  readsInChapters,
  resolveChapter,
  slugify,
} from '../lib/book';
import { renderMarkdown } from '../lib/markdown';

const idsIn = (html: string) => [...html.matchAll(/<h[1-6] id="([^"]+)"/g)].map((m) => m[1]);

describe('slugify', () => {
  it('keeps numbering, drops accents and punctuation', () => {
    expect(slugify('3. Inheritance')).toBe('3-inheritance');
    expect(slugify('Café — “Why”?')).toBe('cafe-why');
    expect(slugify('…')).toBe('section');
  });
});

describe('headingSlugger', () => {
  it('numbers a repeated heading from its second appearance', () => {
    const next = headingSlugger();
    expect(['Notes', 'Notes', 'Notes'].map(next)).toEqual(['notes', 'notes-2', 'notes-3']);
  });

  it('never repeats a name, even when a heading is literally called what a repeat would be', () => {
    const next = headingSlugger();
    expect(['Notes 2', 'Notes', 'Notes'].map(next)).toEqual(['notes-2', 'notes', 'notes-3']);
  });

  it('steps around an id the page chrome already uses', () => {
    const next = headingSlugger();
    expect(next('Sidebar')).toBe('sidebar-2');
    expect(next('Sidebar')).toBe('sidebar-3');
  });
});

describe('heading ids', () => {
  const md = [
    'An opening.',
    '## 1. The *first* part',
    'text',
    '### First, the evidence',
    '> ## A heading in a quote',
    '### First, the evidence',
    '## Sidebar',
    '## Notes',
  ].join('\n\n');

  it('are the outline’s slugs, in order', () => {
    const html = renderMarkdown(md, { headingIds: true });
    expect(idsIn(html)).toEqual(bookOf(md).outline.map((r) => r.slug));
    expect(idsIn(html)).toEqual([
      '1-the-first-part',
      'first-the-evidence',
      'first-the-evidence-2',
      'sidebar-2',
      'notes',
    ]);
  });

  it('go on top-level headings only — a heading inside a blockquote is not a section', () => {
    expect(renderMarkdown(md, { headingIds: true })).toContain('<h2>A heading in a quote</h2>');
  });

  it('survive a search highlight, which renders through another instance', () => {
    expect(idsIn(renderMarkdown(md, { headingIds: true, highlight: 'evidence' }))).toEqual(
      idsIn(renderMarkdown(md, { headingIds: true })),
    );
  });

  it('are opt-in: every other body renders exactly as before', () => {
    expect(renderMarkdown(md)).not.toMatch(/ id="/);
    // A second render starts its names afresh — the slugger lives in one call.
    expect(idsIn(renderMarkdown(md, { headingIds: true }))[0]).toBe('1-the-first-part');
  });

  it('are the only ids a body keeps', () => {
    expect(renderMarkdown('<p id="site-reader">x</p>', { headingIds: true })).toBe('<p>x</p>');
  });
});

describe('hasContents', () => {
  const headings = (n: number) => Array.from({ length: n }, (_, i) => `## Part ${i + 1}\n\ntext`).join('\n\n');
  it(`from ${MIN_CONTENTS} top-level headings up`, () => {
    expect(hasContents(headings(MIN_CONTENTS - 1))).toBe(false);
    expect(hasContents(headings(MIN_CONTENTS))).toBe(true);
    expect(hasContents(null)).toBe(false);
  });
});

describe('RESERVED_IDS', () => {
  /*
    Every static id the site's chrome puts on a page an essay can be rendered
    into. ⚠ THIS IS THE GUARD, not documentation: add an id to a layout or a
    public component and this fails until it is reserved, rather than a heading
    of the same name quietly sharing it.
  */
  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
      const p = path.join(dir, d.name);
      if (d.isDirectory()) return d.name === 'admin' ? [] : walk(p);
      return p.endsWith('.astro') ? [p] : [];
    });

  it('holds every static id in the layouts and the public components', () => {
    const files = [...walk('src/layouts'), ...walk('src/components')];
    const ids = new Set(
      files.flatMap((f) => [...fs.readFileSync(f, 'utf8').matchAll(/\bid="([^"{}]+)"/g)].map((m) => m[1])),
    );
    const missing = [...ids].filter((id) => slugify(id) === id && !RESERVED_IDS.has(id));
    expect(missing, 'Add these to RESERVED_IDS in src/lib/book.ts').toEqual([]);
  });
});

describe('a chapter per page (phase B)', () => {
  const BOOK = [
    'An opening.',
    '## One',
    'Words.',
    '### First, the evidence',
    'More.',
    '## Two',
    'Words.',
    '### First, the evidence',
    'More.',
    '## Notes',
    'A note.',
  ].join('\n\n');
  const b = bookOf(BOOK);

  it('is the author’s choice, and only where there are chapters to turn', () => {
    expect(readsInChapters('chapters', b)).toBe(true);
    expect(readsInChapters('whole', b)).toBe(false);
    expect(readsInChapters(null, b)).toBe(false);
    expect(readsInChapters('chapters', bookOf('Just words.\n\n## One heading'))).toBe(false);
  });

  it('gives page one the work’s own address, and every other page its heading’s', () => {
    expect(b.parts.map((_, k) => partPath('w', b, k))).toEqual([
      '/blog/w',
      '/blog/w/one',
      '/blog/w/two',
      '/blog/w/notes',
    ]);
    // No opening: chapter one IS page one, at the work's address.
    const c = bookOf('## One\n\nA.\n\n## Two\n\nB.');
    expect(partPath('w', c, 0)).toBe('/blog/w');
  });

  it('keeps the whole piece’s ids inside a chapter — the second “First, the evidence” stays -2', () => {
    expect(partHeadingIds(b, 1)).toEqual(['first-the-evidence']);
    expect(partHeadingIds(b, 2)).toEqual(['first-the-evidence-2']);
    const html = renderMarkdown(b.parts[2].body, { headingIds: partHeadingIds(b, 2) });
    expect(idsIn(html)).toEqual(['first-the-evidence-2']);
    // Counted afresh it would have been the first one's name.
    expect(idsIn(renderMarkdown(b.parts[2].body, { headingIds: true }))).toEqual(['first-the-evidence']);
  });

  it('falls back to counting when a given list does not fit', () => {
    expect(idsIn(renderMarkdown('## A\n\n## B', { headingIds: ['only-one'] }))).toEqual(['a', 'b']);
  });

  it('numbers the chapters proper — not the opening, not the notes', () => {
    expect(b.parts.map((_, k) => chapterPlace(b, k))).toEqual(['', '1 of 2', '2 of 2', '']);
  });

  it('resolves a chapter URL: a page, a heading inside one, or the work', () => {
    expect(resolveChapter(b, 'two')).toEqual({ k: 2 });
    expect(resolveChapter(b, 'first-the-evidence-2')).toEqual({ k: 2, hash: 'first-the-evidence-2' });
    expect(resolveChapter(b, 'a-renamed-heading')).toEqual({ k: 0 });
  });

  it('finds the page a search term is on — and the section on it', () => {
    expect(pageOfText(b, 'an opening')).toEqual({ k: 0 });
    expect(pageOfText(b, 'two')).toEqual({ k: 2 }); // a chapter's title is its page
    expect(pageOfText(b, 'MORE')).toEqual({ k: 1, hash: 'first-the-evidence' }); // the first one, case aside
    expect(pageOfText(b, 'a note')).toEqual({ k: 3 });
    expect(pageOfText(b, 'not in it')).toBeNull();
    // The second "First, the evidence" keeps the whole piece's id on its page.
    const c = bookOf(BOOK.replace('More.\n\n## Notes', 'Later.\n\n## Notes'));
    expect(pageOfText(c, 'later')).toEqual({ k: 2, hash: 'first-the-evidence-2' });
  });
});
