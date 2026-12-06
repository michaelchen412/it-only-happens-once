// The long-form lab's notes and citations in the EDITOR (plan 47 · step 5,
// `pages/lab/_long-form/editor-apparatus.ts`): the Markdown the reading bench
// reads must come back out of the editor exactly as it went in.
import { describe, expect, it } from 'vitest';
import StarterKit from '@tiptap/starter-kit';
import { getSchema, type JSONContent } from '@tiptap/core';
import { REPLACED_BY_EDITOR_MARKDOWN, editorMarkdown, markdownManager } from '../scripts/editor-markdown';
import { apparatusNodes, citationsIn, citeLabel, noteExcerpt } from '../pages/lab/_long-form/editor-apparatus';
import { fromLibrary } from '../pages/lab/_long-form/work-types';

const works = new Map(
  [
    fromLibrary({ slug: 'eco', title: 'Ecological Literacy', year: null, kind: 'book', author: 'David W. Orr' }),
    fromLibrary({ slug: 'stria', title: 'Stria', year: null, kind: null, author: 'The Band CAMINO' }),
  ].map((w) => [w.key, w]),
);
const noop = () => {};
const opts = { works, onEdit: noop, onCite: noop, onNote: noop };

const extensions = () => [
  StarterKit.configure(REPLACED_BY_EDITOR_MARKDOWN),
  ...editorMarkdown({ breaks: false, copyAsMarkdown: true }),
  ...apparatusNodes(opts),
];
const essay = () => markdownManager(extensions(), false);
/** The parsed JSON as the editor holds it — a ProseMirror document. */
const editorDoc = (json: JSONContent) => getSchema(extensions()).nodeFromJSON(json);
const inline = (doc: JSONContent) => doc.content?.[0]?.content ?? [];

describe('the syntax becomes chips, and back', () => {
  it.each([
    'A claim.^[An aside.] Then more.',
    'From [@eco, p. 41] and [@stria].',
    'x^[See [the page](https://a.b/c) and [@eco, 7].] y',
    'x^[An *aside* with **weight**.]',
    'A [@nobody] key no work has.',
  ])('%s', (md) => {
    const m = essay();
    expect(m.serialize(m.parse(md))).toBe(md);
  });

  it('a citation is one atom holding its key and locator', () => {
    const nodes = inline(essay().parse('From [@eco, p. 41].'));
    expect(nodes.map((n) => n.type)).toEqual(['text', 'citation', 'text']);
    expect(nodes[1].attrs).toMatchObject({ key: 'eco', locator: 'p. 41' });
  });

  it('a note holds its Markdown whole — a citation inside it stays text in the note', () => {
    const nodes = inline(essay().parse('x^[Compare [@eco].]'));
    expect(nodes.map((n) => n.type)).toEqual(['text', 'note']);
    expect(nodes[1].attrs).toMatchObject({ text: 'Compare [@eco].' });
  });

  it('a link is not a citation, and an unclosed note is text', () => {
    expect(inline(essay().parse('[a link](https://x.y) ^[never closed')).map((n) => n.type)).not.toContain('note');
  });
});

describe('what a chip says', () => {
  it('a citation by its author’s surname, a group by its name, a missing key flagged', () => {
    expect(citeLabel(works, 'eco', 'p. 41')).toBe('Orr, p. 41');
    expect(citeLabel(works, 'stria', '')).toBe('The Band CAMINO');
    expect(citeLabel(works, 'nobody', '')).toBe('@nobody?');
  });
  it('a note by its first words, as plain text', () => {
    expect(noteExcerpt(works, 'See [the page](https://a.b) and *this*, [@eco, 7].')).toBe(
      'See the page and this, Orr, 7.',
    );
  });
});

it('every citation in a piece, in order — a chip, and one written inside a note, at the note', () => {
  const m = essay();
  const doc = m.parse('A [@eco, 4] then^[Compare [@stria] and \\[@not-a-cite].] and [@eco].');
  const found = citationsIn(editorDoc(doc));
  expect(found.map((c) => c.key)).toEqual(['eco', 'stria', 'eco']);
  expect(found[1].pos).toBeLessThan(found[2].pos);
});
