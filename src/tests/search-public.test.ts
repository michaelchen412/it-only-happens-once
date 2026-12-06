// Where a public search result for an essay goes (`lib/search-public.ts`).
// ⚠ A BOOK READ A CHAPTER PER PAGE opens on the page that has the match
// (plan 47, phase B) — its first page usually does not.
import { describe, expect, it } from 'vitest';
import { writingHref } from '../lib/search-public';

const BOOK = ['An opening.', '## One', 'Words.', '### Inside', 'The boring fix.', '## Two', 'Other words.'].join(
  '\n\n',
);

describe('writingHref', () => {
  it('a piece read whole is its page, wherever the match is', () => {
    expect(writingHref('w', BOOK, 'whole', 'boring fix')).toBe('/blog/w');
  });

  it('a book: the page with the match, at the section it is under', () => {
    expect(writingHref('w', BOOK, 'chapters', 'boring fix')).toBe('/blog/w/one#inside');
    expect(writingHref('w', BOOK, 'chapters', 'other words')).toBe('/blog/w/two');
    expect(writingHref('w', BOOK, 'chapters', 'an opening')).toBe('/blog/w');
  });

  it('a match the text does not hold (the title alone) opens the first page', () => {
    expect(writingHref('w', BOOK, 'chapters', 'Something Else')).toBe('/blog/w');
  });
});
