// What a Library work is, for citing (plan 47 · step 5, round two):
// `pages/lab/_long-form/work-types.ts` — the facts the house style is given.
import { describe, expect, it } from 'vitest';
import {
  fromLibrary,
  missingFacts,
  nameText,
  parseDate,
  parseLocator,
  parseName,
  retype,
  typeOf,
  withTabWorks,
} from '../pages/lab/_long-form/work-types';

describe('names', () => {
  it('split at the last space; a comma says where the surname is; one name stays whole', () => {
    expect(parseName('Seth Godin', false)).toEqual({ given: 'Seth', family: 'Godin' });
    expect(parseName('De Biasio, Melanie', false)).toEqual({ family: 'De Biasio', given: 'Melanie' });
    expect(parseName('Marcus Aurelius', true)).toEqual({ literal: 'Marcus Aurelius' });
    expect(parseName('  ', false)).toBeNull();
  });
  it('come back as they would be typed', () => {
    expect(nameText({ given: 'Seth', family: 'Godin' })).toEqual({ text: 'Seth Godin', one: false });
    expect(nameText({ given: 'Melanie', family: 'De Biasio' })).toEqual({ text: 'De Biasio, Melanie', one: false });
    expect(nameText({ literal: 'The Bad Plus' })).toEqual({ text: 'The Bad Plus', one: true });
  });
});

describe('a Library row, as a work', () => {
  it('a band is one name, a list of players is several people', () => {
    const band = fromLibrary({ slug: 'x', title: 'X', year: null, kind: null, author: 'The Bad Plus' });
    expect(band.item.author).toEqual([{ literal: 'The Bad Plus' }]);
    const trio = fromLibrary({ slug: 'y', title: 'Y', year: null, kind: null, author: 'Vijay Iyer Trio' });
    expect(trio.item.author).toEqual([{ literal: 'Vijay Iyer Trio' }]);
    const three = fromLibrary({ slug: 'z', title: 'Z', year: 2019, kind: null, author: 'Ari Hoenig, Gadi Lehavi' });
    expect(three.item.author).toEqual([
      { given: 'Ari', family: 'Hoenig' },
      { given: 'Gadi', family: 'Lehavi' },
    ]);
    expect(three.item.issued).toEqual({ 'date-parts': [[2019]] });
  });
  it('says what a full citation still needs — the kind first, when the Library never said', () => {
    const w = fromLibrary({ slug: 'z', title: 'Z', year: null, kind: null, author: 'FORQ' });
    expect(w.typed).toBe(false);
    expect(missingFacts(w)).toEqual(['what kind of work it is', 'publisher', 'year']);
    const book = fromLibrary({ slug: 'b', title: 'B', year: 2002, kind: 'book', author: null });
    expect(missingFacts(book)).toEqual(['author', 'publisher']);
  });
});

describe('kinds', () => {
  it('are read back from CSL’s type, genre and medium', () => {
    expect(typeOf({ id: 'a', type: 'broadcast', genre: 'podcast' }).id).toBe('podcast');
    expect(typeOf({ id: 'a', type: 'broadcast' }).id).toBe('tv');
    expect(typeOf({ id: 'a', type: 'song', medium: 'album' }).id).toBe('album');
    expect(typeOf({ id: 'a', type: 'motion_picture' }).id).toBe('film');
    expect(typeOf({ id: 'a', type: 'nonsense' }).id).toBe('book');
  });
  it('a change of kind keeps every fact the new kind has a place for', () => {
    const book = { id: 'a', type: 'book', title: 'T', publisher: 'P', author: [{ literal: 'A' }] };
    const pod = retype(book, 'podcast');
    expect(pod).toMatchObject({ type: 'broadcast', genre: 'podcast', title: 'T', publisher: 'P' });
    // No author on a podcast: the maker becomes its host, never dropped.
    expect(pod.host).toEqual([{ literal: 'A' }]);
    expect(pod.author).toBeUndefined();
  });
});

describe('where in it', () => {
  it.each([
    ['p. 41', { locator: '41', label: 'page' }],
    ['41', { locator: '41', label: 'page' }],
    ['12–30', { locator: '12–30', label: 'page' }],
    ['ch. 9', { locator: '9', label: 'chapter' }],
    ['1:12:30', { locator: '1:12:30', label: 'timestamp' }],
    ['at 4:05', { locator: '4:05', label: 'timestamp' }],
    ['track 3', { suffix: ', track 3' }],
    ['', {}],
  ])('%s', (typed, want) => expect(parseLocator(typed)).toEqual(want));
});

it('a date is a year, a month or a day', () => {
  expect(parseDate('2016')).toEqual({ 'date-parts': [[2016]] });
  expect(parseDate('2016-03-04')).toEqual({ 'date-parts': [[2016, 3, 4]] });
  expect(parseDate('20166')).toBeNull();
  expect(parseDate('March 2016')).toBeNull();
});

it('the tab’s works lie over the Library’s, from the storage string or the list', () => {
  const lib = [fromLibrary({ slug: 'a', title: 'A', year: null, kind: 'book', author: null })];
  const tab = [{ key: 'a', item: { id: 'x', type: 'book', title: 'A, corrected' }, typed: true }];
  for (const posted of [tab, JSON.stringify(tab)]) {
    const [w] = withTabWorks(lib, posted);
    // The key is the work's name; an item's own id never overrides it.
    expect(w).toMatchObject({ key: 'a', origin: 'tab', item: { id: 'a', title: 'A, corrected' } });
  }
  expect(withTabWorks(lib, null)).toBe(lib);
});
