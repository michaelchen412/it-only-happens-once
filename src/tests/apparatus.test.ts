// Notes and citations as readers get them (ADR 0048; plan 47 · C2):
// `lib/apparatus.ts` resolves a body's `^[…]` and `[@key]` once, where the
// piece is loaded, and dresses every page's HTML; `lib/apparatus-syntax.ts`
// keeps them out of the text that is not the page. The house style itself is
// pinned by `lab-apparatus.test.ts`'s goldens (Chicago, by citeproc).
import { describe, expect, it, vi } from 'vitest';
import * as csl from '../lib/csl';
import { apparatus, dressReading, unknownKeys, withApparatus, worksFor } from '../lib/apparatus';
import { findApparatus, hasApparatus, stripApparatus, unknownKeysLine } from '../lib/apparatus-syntax';
import { essayPage, readingHtml } from '../lib/chapter-page';
import { excerpt, readingMinutes, renderMarkdown, toPlainText } from '../lib/markdown';
import { toPlain } from '../lib/search-highlight';
import type { WritingItem } from '../lib/blog';
import type { LibraryWork } from '../lib/work-types';

const work = (key: string, item: Omit<LibraryWork['item'], 'id'>): LibraryWork => ({
  key,
  item: { id: key, ...item },
  typed: true,
  origin: 'library',
});
const meditations = work('meditations', {
  type: 'book',
  title: 'Meditations',
  author: [{ literal: 'Marcus Aurelius' }],
  publisher: 'Modern Library',
  issued: { 'date-parts': [[2002]] },
});

const item = (bodyMarkdown: string, over: Partial<WritingItem> = {}): WritingItem => ({
  id: 'x',
  slug: 'a-book',
  title: 'A Book',
  bodyMarkdown,
  excerpt: '',
  hasMore: false,
  occurredAt: '2026-12-06',
  updatedAt: null,
  precision: 'day',
  readMinutes: 9,
  subjects: [],
  music: null,
  neighbourhood: null,
  ...over,
});

/**
 * A read-only Supabase stand-in: `from(table).select(cols).in(col, keys)`,
 * answering from `rows[table]` by `slug`, and recording every ask.
 */
function fakeDb(rows: Record<string, Record<string, unknown>[]>, fail?: string) {
  const asked: { table: string; keys: string[] }[] = [];
  const db = {
    from: (table: string) => ({
      select: () => ({
        in: async (_col: string, keys: string[]) => {
          asked.push({ table, keys });
          if (fail === table) return { data: null, error: { message: 'down' } };
          return { data: (rows[table] ?? []).filter((r) => keys.includes(r.slug as string)), error: null };
        },
      }),
    }),
  };
  return { db: db as unknown as Parameters<typeof withApparatus>[0], asked };
}
const MEDITATIONS_ROW = {
  slug: 'meditations',
  title: 'Meditations',
  csl: { type: 'book', publisher: 'Modern Library', issued: { 'date-parts': [[2002]] } },
  authors: { name: 'Marcus Aurelius' },
};

describe('the syntax, kept out of text that is not the page', () => {
  const md = 'He asked.^[An *aside*, with [@m].] Then [@meditations, 4.3]. And `[@code]`.';

  it('a lede and a read time are the author’s sentences only', () => {
    expect(stripApparatus(md, 'text')).toBe('He asked. Then. And `[@code]`.');
    expect(toPlainText(md)).toBe('He asked. Then. And [@code].');
    expect(excerpt(md)).not.toContain('aside');
    expect(readingMinutes('word '.repeat(220) + '^[' + 'note '.repeat(2000) + ']')).toBe(1);
  });

  it('search keeps a note’s words — a match there is a match — and never a key', () => {
    const flat = toPlain(md);
    expect(flat).toContain('An aside, with');
    expect(flat).not.toContain('@meditations');
    expect(flat).not.toContain('^[');
  });

  it('a reader’s page’s marks are no words either', () => {
    expect(toPlainText('Asked.<sup><a href="#lfn-3">3</a></sup> Then.')).toBe('Asked. Then.');
  });

  it('asks cheaply first', () => {
    expect(hasApparatus('No notes at all [here](https://x.y).')).toBe(false);
    expect(hasApparatus('\\^[escaped]')).toBe(false);
    expect(hasApparatus(md)).toBe(true);
  });

  it('keys follow Pandoc: punctuation only inside one', () => {
    expect(findApparatus('[@a.b] [@ab.]').map((f) => (f.kind === 'cite' ? f.key : ''))).toEqual(['a.b']);
  });
});

describe('a key kept through a merge', () => {
  it('cites the work it went into — and an old key and the new are one source', () => {
    const a = apparatus(
      'First [@marcus-meditations, 2.1]. Again [@meditations, 4.3].',
      [meditations],
      2,
      csl,
      new Map([['marcus-meditations', 'meditations']]),
    );
    expect(a.missing).toEqual([]);
    expect(a.notes[0]).toContain('Marcus Aurelius, <i>Meditations</i> (Modern Library, 2002), 2.1.');
    expect(a.notes[1]).toBe('Marcus Aurelius, <i>Meditations</i>, 4.3.');
    expect(a.sources).toBe(1);
  });

  it('the Notes list leads with each number as a link back', () => {
    const a = apparatus('One.^[An aside.] Two [@nobody].', [], 2, null);
    expect(a.body).toContain('## Notes\n\n1. [1.](#lfn-ref-1) An aside.\n2. [2.](#lfn-ref-2) No work in the Library');
    expect(a.missing).toEqual(['nobody']);
  });

  it('a body with only asides needs no style — the engine is never loaded for it', () => {
    expect(() => apparatus('x^[aside]', [], 2, null)).not.toThrow();
    expect(() => apparatus('x [@meditations]', [meditations], 2, null)).toThrow(/no style/);
  });
});

describe('a page, dressed', () => {
  const a = apparatus('He asked.^[An *aside*.] Then [@meditations].', [meditations], 2, csl);
  const html = dressReading(renderMarkdown(a.body, { headingIds: true }), a.notes);

  it('each mark opens its note where it is — a Reveal, paired wherever it lands', () => {
    expect(html).toContain(
      '<span class="rv lfn" data-rv data-lfn="1" id="lfn-ref-1"><button type="button" class="rv__trigger" aria-label="Note 1">1</button><span class="rv__pop rv__pop--wide lfn-pop" popover="auto"><span class="lfn-pop-n" aria-hidden="true">1</span> An <em>aside</em>.</span></span>',
    );
    expect(html).toContain('Then.<span class="rv lfn" data-rv data-lfn="2"');
    expect(html).not.toContain('<sup>');
  });

  it('each number in the Notes list leads back to its mark', () => {
    expect(html).toContain(
      '<li id="lfn-1" class="lfn-note"><a class="lfn-num" href="#lfn-ref-1" data-lfn-back="1" aria-label="Note 1, back to the text">1.</a> An <em>aside</em>.</li>',
    );
    expect(html).toMatch(/<h2 id="notes">Notes<\/h2>/);
    expect(html).toMatch(/<h3 id="sources">Sources<\/h3>\s*<ul>\s*<li>Marcus Aurelius\. <i>Meditations<\/i>/);
  });

  it('nothing changes without the notes, and a mark with no note is left alone', () => {
    const raw = renderMarkdown(a.body);
    expect(dressReading(raw, [])).toBe(raw);
    expect(dressReading('<p>x<sup><a href="#lfn-9">9</a></sup></p>', ['one'])).toBe(
      '<p>x<sup><a href="#lfn-9">9</a></sup></p>',
    );
  });
});

describe('resolving, where a piece is loaded', () => {
  it('a body with neither asks nothing, and says so', async () => {
    const { db, asked } = fakeDb({});
    const out = await withApparatus(db, item('Plain words.'));
    expect(out.notes).toEqual([]);
    expect(out.bodyMarkdown).toBe('Plain words.');
    expect(asked).toEqual([]);
  });

  it('only asides: the Library is never asked', async () => {
    const { db, asked } = fakeDb({});
    const out = await withApparatus(db, item('One.^[An aside.]'));
    expect(out.notes).toEqual(['An aside.']);
    expect(asked).toEqual([]);
  });

  it('the cited works by key, then the kept keys — and only what is cited', async () => {
    const { db, asked } = fakeDb({
      works: [MEDITATIONS_ROW],
      work_aliases: [{ slug: 'marcus', works: MEDITATIONS_ROW }],
    });
    const out = await withApparatus(db, item('A [@meditations, 1.1]. B [@marcus, 2.2]. C [@gone].'));
    expect(asked).toEqual([
      { table: 'works', keys: ['meditations', 'marcus', 'gone'] },
      { table: 'work_aliases', keys: ['marcus', 'gone'] },
    ]);
    // A short note — the old key is the same work, already cited in full.
    // (The filing author stands in, parsed: one name is a fact of the work's
    // own `csl`, which this row does not carry.)
    expect(out.notes?.[1]).toBe('Aurelius, <i>Meditations</i>, 2.2.');
    expect(out.notes?.[2]).toContain('No work in the Library is keyed <code>gone</code>');
  });

  it('a failed read is an error, never "no work is keyed" — that would be cached as true', async () => {
    const { db } = fakeDb({}, 'works');
    await expect(withApparatus(db, item('A [@meditations].'))).rejects.toThrow(/Could not read the works/);
    const kept = fakeDb({ works: [] }, 'work_aliases');
    await expect(worksFor(kept.db, ['old'])).rejects.toThrow(/merged works kept/);
  });

  it('once: an item already resolved is returned as it is', async () => {
    const { db, asked } = fakeDb({ works: [MEDITATIONS_ROW] });
    const once = await withApparatus(db, item('A [@meditations].'));
    const spy = vi.fn();
    expect(await withApparatus({ from: spy } as never, once)).toBe(once);
    expect(spy).not.toHaveBeenCalled();
    expect(asked).toHaveLength(1);
  });
});

describe('what publishing refuses (decision 6)', () => {
  const lib = () =>
    fakeDb({
      works: [MEDITATIONS_ROW],
      work_aliases: [{ slug: 'marcus-meditations', works: MEDITATIONS_ROW }],
    });

  it('a key no work has — in the line or inside a note — and not a key a merge kept', async () => {
    const md = 'A [@meditations]. B [@marcus-meditations, 2]. C.^[See [@nobody, 4].] D [@ghost].';
    expect(await unknownKeys(lib().db, md)).toEqual(['nobody', 'ghost']);
  });

  it('asks nothing of a body that cites nothing', async () => {
    const { db, asked } = lib();
    expect(await unknownKeys(db, 'Plain.^[An aside.]')).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('cannot read the Library, so cannot say — it throws rather than publish unchecked', async () => {
    await expect(unknownKeys(fakeDb({}, 'works').db, 'A [@meditations].')).rejects.toThrow(/could not read/i);
  });

  it('says each key once, as it is written', () => {
    expect(unknownKeysLine(['ghost'])).toMatch(/^No work in the Library is keyed @ghost — readers would find a hole/);
    expect(unknownKeysLine(['a', 'b', 'c'])).toContain('keyed @a, @b or @c — readers would find holes');
  });
});

describe('a book read a chapter per page', () => {
  const BODY = ['An opening.^[First.]', '## One', 'In one.^[Second.]', '## Two', 'In two [@meditations].'].join('\n\n');
  const resolved = async () =>
    withApparatus(fakeDb({ works: [MEDITATIONS_ROW] }).db, item(BODY, { readerFormat: 'chapters' }));

  it('numbers its notes through the book and keeps them on its last page', async () => {
    const it = await resolved();
    const first = essayPage(it, 0);
    expect(first.names).toEqual(['A Book', 'One', 'Two', 'Notes']);
    expect(readingHtml(essayPage(it, 1))).toContain('data-lfn="2"');
    expect(readingHtml(essayPage(it, 2))).toContain('data-lfn="3"');
  });

  it('a number on the Notes page leads to the page its mark is on — turning the sheet there', async () => {
    const it = await resolved();
    const notes = readingHtml(essayPage(it, 3));
    expect(notes).toContain('href="/blog/a-book#lfn-ref-1" data-read="a-book" data-lfn-back="1"');
    expect(notes).toContain('href="/blog/a-book/one#lfn-ref-2" data-read="a-book/one" data-lfn-back="2"');
    expect(notes).toContain('href="/blog/a-book/two#lfn-ref-3" data-read="a-book/two" data-lfn-back="3"');
  });

  it('a chapter’s read time is its text, not its marks', async () => {
    const it = await resolved();
    expect(essayPage(it, 1).shown.readMinutes).toBe(1);
    expect(toPlainText(essayPage(it, 1).shown.bodyMarkdown)).toBe('In one.');
  });
});
