// The editors' Markdown layer (`scripts/editor-markdown.ts`): each case here is
// a difference the old `tiptap-markdown` → `@tiptap/markdown` fidelity check
// found between the two editors, pinned so an upgrade of the package cannot
// bring it back quietly. Built headless — the same manager an editor builds,
// over the same extensions its mount gives it, with no DOM.
import { describe, expect, it } from 'vitest';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import type { JSONContent } from '@tiptap/core';
import { REPLACED_BY_EDITOR_MARKDOWN, editorMarkdown, markdownManager } from '../scripts/editor-markdown';
import { renderMarkdown } from '../lib/markdown';

/** `mountRichEditor`'s extensions (an essay: no `breaks`, images). */
const essay = () =>
  markdownManager(
    [
      StarterKit.configure(REPLACED_BY_EDITOR_MARKDOWN),
      ...editorMarkdown({ breaks: false, copyAsMarkdown: true }),
      Image.configure({ inline: false }),
    ],
    false,
  );

/** `mountMiniEditor`'s (a quote: `breaks`, no lists, no headings). */
const quote = (breaks = true) =>
  markdownManager(
    [
      StarterKit.configure({
        heading: false,
        blockquote: false,
        codeBlock: false,
        horizontalRule: false,
        ...REPLACED_BY_EDITOR_MARKDOWN,
      }),
      ...editorMarkdown({ breaks, lists: false, plain: true }),
    ],
    breaks,
  );

const trip = (m: ReturnType<typeof essay>, md: string) => m.serialize(m.parse(md));
const types = (doc: JSONContent) => (doc.content ?? []).map((n) => n.type);
const textOf = (doc: JSONContent): string =>
  doc.text ?? (doc.content ?? []).map(textOf).join(doc.type === 'doc' ? '\n' : '');

describe('a line of prose that looks like a block stays prose', () => {
  it.each([
    ['> \\- Seth Godin, *The Practice*', '- Seth Godin'],
    ['\\# not a heading', '# not a heading'],
    ['1986\\. A great year.', '1986. A great year.'],
    ['\\+ one', '+ one'],
  ])('%s', (md, text) => {
    const m = essay();
    const once = trip(m, md);
    expect(trip(m, once)).toBe(once);
    // The page after a save is the page before it: the words, not a list or a heading.
    expect(renderMarkdown(once)).toBe(renderMarkdown(md));
    expect(renderMarkdown(once)).toContain(text);
  });

  it('escapes a line after a hard break as well as a paragraph’s first', () => {
    const m = essay();
    const doc: JSONContent = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'first' },
            { type: 'hardBreak' },
            { type: 'text', text: '- not a list' },
            { type: 'hardBreak' },
            { type: 'text', text: '---' },
          ],
        },
      ],
    };
    const md = m.serialize(doc);
    expect(md).toBe('first\\\n\\- not a list\\\n\\---');
    expect(renderMarkdown(md)).toBe('<p>first<br />- not a list<br />---</p>\n');
  });
});

describe('hard breaks', () => {
  it('are `\\` + newline, so two in a row stay two breaks, not a paragraph', () => {
    const m = quote(false);
    const md = trip(m, 'Park. \\\n\\\nHe talked');
    expect(md).toBe('Park. \\\n\\\nHe talked');
    expect(types(m.parse(md))).toEqual(['paragraph']);
  });

  it('are not written at the end of a paragraph, where `\\` would print', () => {
    const m = essay();
    const doc: JSONContent = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'end' }, { type: 'hardBreak' }] }],
    };
    expect(m.serialize(doc)).toBe('end');
  });
});

describe('lists keep their spacing', () => {
  it('a loose list stays loose', () => {
    const md = '1. one\n\n2. two';
    expect(trip(essay(), md)).toBe(md);
    expect(renderMarkdown(trip(essay(), md))).toContain('<li><p>');
  });
  it('a tight list stays tight', () => {
    expect(trip(essay(), '- a\n- b')).toBe('- a\n- b');
  });
});

describe('reading', () => {
  it('a soft line break is a space where `breaks` is off', () => {
    expect(textOf(essay().parse('line one\nline two'))).toBe('line one line two');
  });

  it('a soft line break is a hard break where `breaks` is on', () => {
    const para = quote(true).parse('line one\nline two').content![0];
    expect(para.content!.map((n) => n.type)).toEqual(['text', 'hardBreak', 'text']);
  });

  it('an entity is its character, and survives a second trip', () => {
    const m = essay();
    expect(textOf(m.parse('P&amp;L and &#169; and &nbsp;x'))).toBe('P&L and © and  x');
    const once = trip(m, 'P&amp;L');
    expect(trip(m, once)).toBe(once);
    expect(textOf(m.parse(once))).toBe('P&L');
  });

  it('an image on a line with text is lifted out of the paragraph', () => {
    const doc = essay().parse('![alt](https://x.y/a.png)> Snow covered the ground');
    expect(types(doc)).toEqual(['image', 'paragraph']);
  });

  it('blank lines are not empty paragraphs', () => {
    expect(types(essay().parse('a\n\n\n\nb'))).toEqual(['paragraph', 'paragraph']);
  });

  it('a body ends where its last word does', () => {
    expect(trip(essay(), '- a\n- b')).not.toMatch(/\n$/);
  });
});

describe('what a mini editor cannot hold, it reads as paragraphs', () => {
  it.each([
    ['- a\n- b', 'a\nb'],
    ['# Title\n\nbody', 'Title\nbody'],
    ['> quoted', 'quoted'],
    ['1. one\n   - nested\n2. two', 'one\nnested\ntwo'],
  ])('%j keeps its words', (md, text) => {
    expect(textOf(quote().parse(md))).toBe(text);
  });

  it('a rule has no words, and is dropped', () => {
    expect(textOf(quote().parse('above\n\n---\n\nbelow'))).toBe('above\nbelow');
  });
});

describe('underline', () => {
  it('is written as `<u>`, which the page renders, not `++`', () => {
    const doc: JSONContent = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'u', marks: [{ type: 'underline' }] }] }],
    };
    expect(essay().serialize(doc)).toBe('<u>u</u>');
  });

  it('`++` is not underline: `C++ and C++` is text', () => {
    expect(textOf(essay().parse('C++ and C++'))).toBe('C++ and C++');
  });
});
