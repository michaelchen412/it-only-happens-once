// The long-form lab's shaping rules (docs/plans/47 · step 3) — where a moved
// section may land, how Alt+↑/↓ steps, and what Focus folds. Pure functions over
// a real ProseMirror document, so the outline under test is the one the bench
// derives (`outlineOf`), not a hand-made list that could drift from it.
//
// ⚠ The rule that matters most is the one a screenshot cannot show: a section
// never lands in front of a DEEPER heading, because there it would adopt that
// section's remaining sub-sections and silently rewrite the outline below it.

import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Node, Slice } from '@tiptap/pm/model';
import { outlineOf } from '../pages/lab/_long-form/outline';
import {
  blockMove,
  focusAt,
  focusCss,
  focusRange,
  reorder,
  sectionOf,
  slotsFor,
  stepSlot,
} from '../pages/lab/_long-form/moving';

const schema = getSchema([StarterKit]);
const h = (level: number, t: string) => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text: t }] });
const p = (t: string) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] });
const build = (content: unknown[]) => Node.fromJSON(schema, { type: 'doc', content });

/*
  The fixture: an opening, two chapters, sections, and an H4 inside 1.1.

    [opening]          p
    ## One             (0)
      ### 1.1          (1)
        #### 1.1.a     (2)
      ### 1.2          (1)
    ## Two             (0)
      ### 2.1          (1)
*/
const doc = build([
  p('opening'),
  h(2, 'One'),
  p('one intro'),
  h(3, '1.1'),
  p('a'),
  h(4, '1.1.a'),
  p('b'),
  h(3, '1.2'),
  p('c'),
  h(2, 'Two'),
  p('two intro'),
  h(3, '2.1'),
  p('d'),
]);
const entries = outlineOf(doc);
const size = doc.content.size;
const at = (text: string) => entries.findIndex((e) => e.text === text);
const none = () => false;
const names = (slots: { before: number }[]) => slots.map((s) => (s.before < 0 ? 'END' : entries[s.before].text));

describe('a section', () => {
  it('is its heading and everything under it, down to the next heading at its level or above', () => {
    const [from, to] = sectionOf(entries, at('1.1'), size);
    expect(from).toBe(entries[at('1.1')].pos);
    expect(to).toBe(entries[at('1.2')].pos); // 1.1.a travels with it
    expect(sectionOf(entries, at('Two'), size)).toEqual([entries[at('Two')].pos, size]);
  });
});

describe('where a section may go', () => {
  it('in front of a heading at its level or above, or at the end — never in front of a deeper one', () => {
    // 1.2 may go in front of 1.1, in front of Two (= last in chapter One… it
    // already is), in front of 2.1, or at the end. Never in front of 1.1.a.
    expect(names(slotsFor(entries, at('1.2'), size, none, false))).toEqual(['One', '1.1', '2.1', 'END']);
  });

  it('never where it already is: its own heading, inside itself, or right after itself', () => {
    const s = names(slotsFor(entries, at('1.1'), size, none, false));
    expect(s).not.toContain('1.1');
    expect(s).not.toContain('1.1.a');
    expect(s).not.toContain('1.2'); // in front of the next one = where it is
  });

  it('a chapter moves among chapters only', () => {
    expect(names(slotsFor(entries, at('Two'), size, none, false))).toEqual(['One']);
    expect(names(slotsFor(entries, at('One'), size, none, false))).toEqual(['END']);
  });

  it('in the chapter view, never in front of the chapter’s own heading', () => {
    expect(names(slotsFor(entries, at('1.2'), size, none, true))).not.toContain('One');
  });
});

describe('Alt+↑ / Alt+↓', () => {
  const step = (name: string, up: boolean) => {
    const k = at(name);
    const [from, to] = sectionOf(entries, k, size);
    const s = stepSlot(slotsFor(entries, k, size, none, false), from, to, up);
    return s ? (s.before < 0 ? 'END' : entries[s.before].text) : null;
  };

  it('steps past one section at its level', () => {
    expect(step('1.2', true)).toBe('1.1'); // in front of 1.1
    expect(step('1.1', false)).toBe('Two'); // past 1.2: in front of Two
  });

  it('crosses a chapter edge rather than stopping at it', () => {
    // The first section of chapter Two, moved up, becomes the last of One.
    expect(step('2.1', true)).toBe('Two');
    // The last section of One, moved down, becomes the first of Two.
    expect(step('1.2', false)).toBe('2.1');
  });

  it('stops at the ends', () => {
    expect(step('One', true)).toBeNull(); // the opening stays first
    expect(step('Two', false)).toBeNull();
  });
});

describe('Alt+↑ / Alt+↓ in a paragraph', () => {
  // Block indices in the fixture: 0 opening, 1 ## One, 2 one intro, 3 ### 1.1, 4 a, …
  const text = (i: number) => doc.child(i).textContent;
  /** The fixture's blocks after the move, by text. */
  const after = (m: { from: number; to: number; target: number }) => {
    const moved = doc.slice(m.from, m.to).content;
    const at = m.target > m.from ? m.target - (m.to - m.from) : m.target;
    const out = doc.replace(m.from, m.to, Slice.empty).replace(at, at, new Slice(moved, 0, 0));
    return Array.from({ length: out.childCount }, (_, i) => out.child(i).textContent);
  };

  it('trades places with the block before or after it', () => {
    expect(after(blockMove(doc, 4, 4, false, false)!).slice(3, 7)).toEqual(['1.1', '1.1.a', 'a', 'b']);
    expect(after(blockMove(doc, 6, 6, true, false)!).slice(3, 7)).toEqual(['1.1', 'a', 'b', '1.1.a']);
  });

  it('crosses a heading into the section before — the headings stay put', () => {
    // "a", first under 1.1, moved up: the last block of chapter One's intro.
    expect(after(blockMove(doc, 4, 4, true, false)!).slice(1, 5)).toEqual(['One', 'one intro', 'a', '1.1']);
  });

  it('moves a selection’s blocks together', () => {
    const m = blockMove(doc, 10, 12, true, false)!;
    expect(after(m).slice(8)).toEqual(['c', 'two intro', '2.1', 'd', 'Two']);
  });

  it('stops at the ends, and never above a chapter’s own heading', () => {
    expect(blockMove(doc, 0, 0, true, false)).toBeNull();
    expect(blockMove(doc, doc.childCount - 1, doc.childCount - 1, false, false)).toBeNull();
    // In a chapter's document the first block is its heading: block 1 cannot pass it.
    expect(blockMove(doc, 1, 1, true, true)).toBeNull();
    expect(text(1)).toBe('One');
  });
});

describe('reorder', () => {
  it('moves an item in front of another, or to the end', () => {
    expect(reorder(['a', 'b', 'c', 'd'], 1, 3)).toEqual(['a', 'c', 'b', 'd']);
    expect(reorder(['a', 'b', 'c', 'd'], 2, 0)).toEqual(['c', 'a', 'b', 'd']);
    expect(reorder(['a', 'b', 'c', 'd'], 0, 4)).toEqual(['b', 'c', 'd', 'a']);
  });
});

describe('focus', () => {
  it('follows the caret at the level in focus — widening to a chapter on its heading', () => {
    const inside = entries[at('1.1.a')].pos + 2;
    // Focused on an H3: the caret in 1.1.a keeps 1.1 (an H3) in focus.
    expect(focusAt(entries, inside, 1)).toEqual({ pos: entries[at('1.1')].pos, depth: 1 });
    // On chapter Two's heading, the chapter itself.
    expect(focusAt(entries, entries[at('Two')].pos + 1, 1)).toEqual({ pos: entries[at('Two')].pos, depth: 0 });
    // Before the first heading: the opening.
    expect(focusAt(entries, 1, 1)).toEqual({ pos: 0, depth: -1 });
    // In a chapter's introduction, at the section level: the chapter — it
    // belongs to no section below it.
    expect(focusAt(entries, entries[at('One')].pos + 'One'.length + 4, 1)).toEqual({
      pos: entries[at('One')].pos,
      depth: 0,
    });
  });

  it('loses its section when the heading it was kept by is gone', () => {
    expect(focusRange(entries, { pos: entries[at('1.2')].pos + 1, depth: 1 }, size)).toBeNull();
  });

  it('folds the blocks before and after it, and dims their headings', () => {
    const [from, to] = focusRange(entries, { pos: entries[at('1.1')].pos, depth: 1 }, size)!;
    const css = focusCss(doc, from, to, '.doc');
    // 1.1 is blocks 4–7 (1-based), so blocks 1–3 and 8 onwards fold.
    expect(css).toContain(':nth-child(-n+3 of :not(.ProseMirror-widget))');
    expect(css).toContain(':nth-child(n+8 of :not(.ProseMirror-widget))');
    expect(css).toMatch(/:not\(h1, h2, h3, h4, h5, h6\)\s*,?[^{]*\{ display: none; \}/);
    expect(css).toContain('opacity: 0.5');
    // The whole piece in focus folds nothing.
    expect(focusCss(doc, 0, size, '.doc')).toBe('');
  });
});
