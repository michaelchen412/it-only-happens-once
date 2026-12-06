// The long-form lab's notes and citations on the reading bench (plan 47 ·
// step 5): `_long-form/apparatus.ts`, with the house style applied by
// `_long-form/csl.ts` (Chicago notes-bibliography, 18th ed.).
import { describe, expect, it } from 'vitest';
import { apparatus, findApparatus, withTabWorks } from '../pages/lab/_long-form/apparatus';
import { preview } from '../pages/lab/_long-form/csl';
import type { LibraryWork } from '../pages/lab/_long-form/work-types';
import { bookOf } from '../lib/book';
import { renderMarkdown } from '../lib/markdown';

const work = (key: string, item: Omit<LibraryWork['item'], 'id'>): LibraryWork => ({
  key,
  item: { id: key, ...item },
  typed: true,
  origin: 'library',
});
const works: LibraryWork[] = [
  work('strategy', {
    type: 'book',
    title: 'This Is Strategy: Make Better Plans',
    author: [{ given: 'Seth', family: 'Godin' }],
    publisher: 'Portfolio',
    issued: { 'date-parts': [[2024]] },
  }),
  work('meditations', {
    type: 'book',
    title: 'Meditations',
    author: [{ literal: 'Marcus Aurelius' }],
    translator: [{ given: 'Gregory', family: 'Hays' }],
    publisher: 'Modern Library',
    issued: { 'date-parts': [[2002]] },
  }),
  work('arrival', {
    type: 'motion_picture',
    title: 'Arrival',
    director: [{ given: 'Denis', family: 'Villeneuve' }],
    publisher: 'Paramount Pictures',
    issued: { 'date-parts': [[2016]] },
  }),
];

describe('finding notes and citations', () => {
  it('finds both, in order, with a locator', () => {
    const f = findApparatus('A claim.^[An aside.] Then [@strategy, p. 41] and [@arrival].');
    expect(f.map((x) => (x.kind === 'note' ? `note:${x.text}` : `cite:${x.key}|${x.locator}`))).toEqual([
      'note:An aside.',
      'cite:strategy|p. 41',
      'cite:arrival|',
    ]);
  });

  it('a note may hold a link and a citation — brackets nest', () => {
    const f = findApparatus('x^[See [the page](https://a.b/c) and [@arrival].] y');
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: 'note', text: 'See [the page](https://a.b/c) and [@arrival].' });
  });

  it('nothing in code, nothing escaped, and a link is not a citation', () => {
    const md = [
      '`^[not]` and \\^[not] and \\[@not]',
      '```',
      '[@not] ^[not]',
      '```',
      '[a link](https://x.y) [@yes]',
    ].join('\n');
    expect(findApparatus(md).map((x) => (x.kind === 'cite' ? x.key : x.text))).toEqual(['yes']);
  });

  it('an unclosed note is text', () => {
    expect(findApparatus('a ^[never closed\n\nnext paragraph]')).toEqual([]);
  });
});

describe('notes in the house style', () => {
  const md = 'One.^[An *aside*.] Two [@strategy, p. 41]. Three [@strategy, 52]. Four [@nobody].';
  const a = apparatus(md, works, 2);

  it('notes and citations share one sequence; a citation’s mark hangs after the stop', () => {
    expect(a.body).toContain('One.<sup><a href="#lfn-1">1</a></sup>');
    expect(a.body).toContain('Two.<sup><a href="#lfn-2">2</a></sup>');
    expect(a.body).toContain('Four.<sup><a href="#lfn-4">4</a></sup>');
  });

  it('a work in full the first time, short after — Chicago’s, not ours', () => {
    expect(a.notes).toEqual([
      'An <em>aside</em>.',
      'Seth Godin, <i>This Is Strategy: Make Better Plans</i> (Portfolio, 2024), 41.',
      'Godin, <i>This Is Strategy</i>, 52.',
      'No work in the Library is keyed <code>nobody</code>.',
    ]);
    expect(a.missing).toEqual(['nobody']);
  });

  it('the notes and sources are the last top-level section — end matter to the shipped contents', () => {
    const b = bookOf(a.body);
    expect(b.parts.at(-1)).toMatchObject({ title: 'Notes', end: true });
    expect(b.outline.map((r) => `${r.level}:${r.text}`)).toEqual(['2:Notes', '3:Sources']);
    expect(a.body).toMatch(
      /### Sources\n\n- Godin, Seth\. <i>This Is Strategy: Make Better Plans<\/i>\. Portfolio, 2024\./,
    );
  });

  it('the marks and the style’s italics survive the shipped sanitizer', () => {
    const html = renderMarkdown(a.body);
    expect(html).toContain('<sup><a href="#lfn-2">2</a></sup>');
    expect(html).toContain('<i>This Is Strategy: Make Better Plans</i>');
  });

  it('a citation inside a note is written into its sentence, and counts as the first mention', () => {
    const b = apparatus('x^[Compare [@meditations, sec. 4.3], on the same point.] Then [@meditations].', works, 3);
    expect(b.notes).toEqual([
      'Compare Marcus Aurelius, <i>Meditations</i>, trans. Gregory Hays (Modern Library, 2002), sec. 4.3, on the same point.',
      'Marcus Aurelius, <i>Meditations</i>.',
    ]);
    expect(b.body).toContain('### Notes');
    // One name stays one name — never "Aurelius, Marcus".
    expect(b.body).toContain('- Marcus Aurelius. <i>Meditations</i>. Translated by Gregory Hays.');
  });

  it('a film is cited by its director, and a time stamp is a place in it', () => {
    const b = apparatus('Seen [@arrival, 1:12:30]. Again [@arrival, 1:40:02].', works, 2);
    expect(b.notes).toEqual([
      '<i>Arrival</i>, directed by Denis Villeneuve (Paramount Pictures, 2016), at 1:12:30.',
      '<i>Arrival</i>, at 1:40:02.',
    ]);
  });

  it('a title with an underscore stays a title — the style’s text is escaped for Markdown', () => {
    const odd = work('odd', { type: 'book', title: 'snake_case_life', author: [{ literal: 'Anon' }] });
    // (Capitalised by the style, as a title should be; the underscores kept.)
    expect(apparatus('[@odd]', [odd], 2).notes[0]).toContain('<i>Snake_case_life</i>');
  });
});

describe('the works the writing bench made in its tab', () => {
  it('lie over the stored ones, and are marked as the tab’s', () => {
    const tab = [{ key: 'strategy', item: { ...works[0].item, publisher: 'Penguin' }, typed: true }];
    const merged = withTabWorks(works, JSON.stringify(tab));
    expect(merged.find((w) => w.key === 'strategy')).toMatchObject({ origin: 'tab', item: { publisher: 'Penguin' } });
    expect(withTabWorks(works, 'not json')).toBe(works);
  });
});

it('the sheet’s preview: first note, a later one, the bibliography entry', () => {
  expect(preview(works[0].item, { locator: '41', label: 'page' })).toEqual({
    first: 'Seth Godin, <i>This Is Strategy: Make Better Plans</i> (Portfolio, 2024), 41.',
    again: 'Godin, <i>This Is Strategy</i>, 41.',
    entry: 'Godin, Seth. <i>This Is Strategy: Make Better Plans</i>. Portfolio, 2024.',
  });
});

it('a body with neither is returned as it was', () => {
  expect(apparatus('Plain text.', works, 2).body).toBe('Plain text.');
});
