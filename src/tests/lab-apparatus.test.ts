// The long-form lab's notes and citations on the reading bench (plan 47 ·
// step 5, `pages/lab/_long-form/apparatus.ts`).
import { describe, expect, it } from 'vitest';
import { apparatus, findApparatus, type LibraryWork } from '../pages/lab/_long-form/apparatus';
import { bookOf } from '../lib/book';
import { renderMarkdown } from '../lib/markdown';

const works: LibraryWork[] = [
  { key: 'this-is-strategy', title: 'This Is Strategy', author: 'Seth Godin', year: null, kind: 'book' },
  { key: 'the-human-condition', title: 'The Human Condition', author: 'Hannah Arendt', year: 1958, kind: 'book' },
  { key: 'stria', title: 'Stria', author: 'The Band CAMINO', year: null, kind: null },
];

describe('finding notes and citations', () => {
  it('finds both, in order, with a locator', () => {
    const f = findApparatus('A claim.^[An aside.] Then [@this-is-strategy, p. 41] and [@stria].');
    expect(f.map((x) => (x.kind === 'note' ? `note:${x.text}` : `cite:${x.key}|${x.locator}`))).toEqual([
      'note:An aside.',
      'cite:this-is-strategy|p. 41',
      'cite:stria|',
    ]);
  });

  it('a note may hold a link and a citation — brackets nest', () => {
    const f = findApparatus('x^[See [the page](https://a.b/c) and [@stria].] y');
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: 'note', text: 'See [the page](https://a.b/c) and [@stria].' });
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

describe('numbered', () => {
  const md = 'One.^[An *aside*.] Two [@this-is-strategy, p. 41]. Three [@nobody].';
  const a = apparatus(md, works, 'numbered', 2);

  it('notes and citations share one sequence of marks', () => {
    expect(a.body).toContain('One.<sup><a href="#lfn-1">1</a></sup>');
    // A citation's mark hangs after the punctuation, with no space before it.
    expect(a.body).toContain('Two.<sup><a href="#lfn-2">2</a></sup>');
    expect(a.body).toContain('Three.<sup><a href="#lfn-3">3</a></sup>');
    expect(a.notes).toEqual([
      'An <em>aside</em>.',
      'Seth Godin, <em>This Is Strategy</em>, p. 41.',
      'No work in the Library is keyed <code>nobody</code>.',
    ]);
    expect(a.missing).toEqual(['nobody']);
  });

  it('the notes and sources are the last top-level section — end matter to the shipped contents', () => {
    const b = bookOf(a.body);
    expect(b.parts.at(-1)).toMatchObject({ title: 'Notes', end: true });
    expect(b.outline.map((r) => `${r.level}:${r.text}`)).toEqual(['2:Notes', '3:Sources']);
  });

  it('the marks survive the shipped sanitizer', () => {
    expect(renderMarkdown(a.body)).toContain('<sup><a href="#lfn-2">2</a></sup>');
  });
});

describe("a book's notes", () => {
  const orr: LibraryWork = {
    key: 'eco',
    title: 'Ecological Literacy: Educating Our Children',
    author: 'David W. Orr',
    year: null,
    kind: 'book',
  };
  it('a work is given in full once, then short — surname and the title before its colon', () => {
    const a = apparatus('One [@eco, p. 41]. Two [@eco, p. 112].', [orr], 'numbered', 2);
    expect(a.notes).toEqual([
      'David W. Orr, <em>Ecological Literacy: Educating Our Children</em>, p. 41.',
      'Orr, <em>Ecological Literacy</em>, p. 112.',
    ]);
  });
  it('a name that ends in a stop does not get a second one in Sources', () => {
    expect(apparatus('[@eco]', [orr], 'numbered', 2).body).toContain('- Orr, David W. *Ecological');
  });
});

describe('author–date', () => {
  it('a citation stays in the line, and says n.d. when the Library has no year', () => {
    const a = apparatus('As argued [@this-is-strategy, p. 41], and [@the-human-condition].', works, 'author-date', 2);
    expect(a.body).toContain('(<a href="#lfc-1">Godin n.d., p. 41</a>)');
    expect(a.body).toContain('(<a href="#lfc-2">Arendt 1958</a>)');
    expect(a.notes).toEqual([]);
    expect(a.body).toMatch(/## Sources\n\n- Arendt, Hannah\. \*The Human Condition\*\. 1958\.\n- Godin, Seth\./);
  });

  it('notes are numbered alone, and a citation inside one is written out', () => {
    const a = apparatus('x^[Compare [@the-human-condition, 7].] [@stria]', works, 'author-date', 3);
    expect(a.notes).toEqual(['Compare (Arendt 1958, 7).']);
    expect(a.body).toContain('### Notes');
    expect(a.body).toContain('#### Sources');
    expect(a.body).toContain('- The Band CAMINO. *Stria*.');
  });
});

it('a body with neither is returned as it was', () => {
  expect(apparatus('Plain text.', works, 'numbered', 2).body).toBe('Plain text.');
});
