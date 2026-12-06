// What a Library work is, for citing (plan 47 · step 5 → phase C):
// `lib/work-types.ts` — the facts the house style is given, and the one gate
// into `works.csl`.
import { describe, expect, it } from 'vitest';
import {
  cleanFacts,
  fromRow,
  missingFacts,
  nameText,
  parseDate,
  parseLocator,
  parseName,
  retype,
  storedFacts,
  typeOf,
  yearOf,
} from '../lib/work-types';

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
    const band = fromRow({ slug: 'x', title: 'X', csl: {}, author: 'The Bad Plus' });
    expect(band.item.author).toEqual([{ literal: 'The Bad Plus' }]);
    const trio = fromRow({ slug: 'y', title: 'Y', csl: {}, author: 'Vijay Iyer Trio' });
    expect(trio.item.author).toEqual([{ literal: 'Vijay Iyer Trio' }]);
    const three = fromRow({
      slug: 'z',
      title: 'Z',
      csl: { issued: { 'date-parts': [[2019]] } },
      author: 'Ari Hoenig, Gadi Lehavi',
    });
    expect(three.item.author).toEqual([
      { given: 'Ari', family: 'Hoenig' },
      { given: 'Gadi', family: 'Lehavi' },
    ]);
    expect(three.item.issued).toEqual({ 'date-parts': [[2019]] });
  });
  it('says what a full citation still needs — the kind first, when the Library never said', () => {
    const w = fromRow({ slug: 'z', title: 'Z', csl: {}, author: 'FORQ' });
    expect(w.typed).toBe(false);
    expect(missingFacts(w)).toEqual(['what kind of work it is', 'publisher', 'year']);
    const book = fromRow({
      slug: 'b',
      title: 'B',
      csl: { type: 'book', issued: { 'date-parts': [[2002]] } },
      author: null,
    });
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

describe('a row’s stored facts', () => {
  it('are the item, keyed by the slug and titled by the column', () => {
    const w = fromRow({
      slug: 'arrival',
      title: 'Arrival',
      csl: { type: 'motion_picture', director: [{ given: 'Denis', family: 'Villeneuve' }] },
      author: 'Ted Chiang',
    });
    expect(w).toMatchObject({ key: 'arrival', typed: true, item: { id: 'arrival', title: 'Arrival' } });
    // Someone is named in the facts, so the filing author does not become a third person.
    expect(w.item.author).toBeUndefined();
    expect(storedFacts(w)).toEqual({
      type: 'motion_picture',
      director: [{ given: 'Denis', family: 'Villeneuve' }],
    });
  });
  it('store no kind when none was chosen — a book is only the stand-in', () => {
    const w = fromRow({ slug: 'a', title: 'A', csl: { publisher: 'P' }, author: 'FORQ' });
    expect(storedFacts(w)).toEqual({ publisher: 'P', author: [{ literal: 'FORQ' }] });
  });
  it('without anyone named, the filing author stands in — in the kind’s main role', () => {
    const w = fromRow({ slug: 'a', title: 'A', csl: { type: 'motion_picture' }, author: 'Denis Villeneuve' });
    expect(w.item.director).toEqual([{ given: 'Denis', family: 'Villeneuve' }]);
  });
  it('give a year when they have a date', () => {
    expect(yearOf({ issued: { 'date-parts': [[2016, 3]] } })).toBe(2016);
    expect(yearOf({})).toBeNull();
    expect(yearOf(null)).toBeNull();
  });
});

describe('the gate into works.csl', () => {
  it('keeps what a work may hold, trimmed, and drops blank text', () => {
    expect(
      cleanFacts({
        type: 'broadcast',
        genre: 'podcast',
        'container-title': '  The Daily ',
        publisher: '',
        issued: { 'date-parts': [[2021, 4, 5]] },
        host: [{ given: 'Michael', family: 'Barbaro' }, { literal: '  ' }],
        URL: 'https://example.com/ep',
      }),
    ).toEqual({
      ok: true,
      facts: {
        type: 'broadcast',
        genre: 'podcast',
        'container-title': 'The Daily',
        issued: { 'date-parts': [[2021, 4, 5]] },
        host: [{ given: 'Michael', family: 'Barbaro' }],
        URL: 'https://example.com/ep',
      },
    });
  });
  it.each([
    [{ title: 'X' }, 'not a fact'],
    [{ id: 'x' }, 'not a fact'],
    [{ colour: 'red' }, 'not a fact'],
    [{ type: 'thesis' }, 'not a kind'],
    [{ issued: { 'date-parts': [[2016, 13]] } }, 'A date'],
    [{ URL: 'javascript:alert(1)' }, 'https://'],
    [{ author: [{ literal: 'A', family: 'B' }] }, 'One name'],
    [{ author: 'Seneca' }, 'list of names'],
    [[], 'something other'],
  ])('refuses %j', (raw, says) => {
    const r = cleanFacts(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(says);
  });
});
