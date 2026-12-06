// What a Library work IS, for citing (plan 47 · step 5, round two). Shared by
// both benches, server and browser — no dependencies, no DB.
//
// THE MODEL IS CSL'S, NOT OURS. Michael, 2026-12-06, on round one's picker:
// *"are these things already formatted correctly so they are professional-level
// citations?"* — they were not; a hand-written formatter knew "author, *title*"
// and made "Aurelius, Marcus". The Citation Style Language is what Zotero,
// Mendeley and Pandoc use: a work is a set of FACTS (a type, creators with
// roles, what it sits inside, who put it out, when), and a style file turns the
// facts into the citation. So a work here is a CSL-JSON item, and the house
// style (Chicago notes-bibliography, 18th ed.; his call, 2026-12-06) is applied
// by `csl.ts`. Nothing in this file formats a citation.
//
// ⚠ THE LIBRARY DOES NOT HOLD THESE FACTS YET. `works` is a title, one author
// string, a year (0 of 50 set) and a kind (41 of 50 empty) — and most of it is
// music, by bands and by comma-joined lists of players. `fromLibrary` makes the
// best item it honestly can and says what is missing; the citing sheet is
// where the rest gets filled in — in the TAB only, until the facts have a
// column to live in (a migration, at ship time, with Michael's say-so).

// ── CSL-JSON, the parts this uses ───────────────────────────────────────────

export interface CslName {
  given?: string;
  family?: string;
  /** One name, never split or inverted — a band, a mononym, "Marcus Aurelius". */
  literal?: string;
}
export type CslRole = 'author' | 'editor' | 'translator' | 'director' | 'host' | 'guest' | 'composer' | 'performer';
export type CslDate = { 'date-parts': [[number, number?, number?]] };

export interface CslItem {
  id: string;
  type: string;
  title?: string;
  /** What a later, shortened note calls it. Supplied from the title by `csl.ts` when not set. */
  'title-short'?: string;
  'container-title'?: string;
  publisher?: string;
  issued?: CslDate;
  number?: string;
  volume?: string;
  issue?: string;
  page?: string;
  URL?: string;
  genre?: string;
  medium?: string;
  author?: CslName[];
  editor?: CslName[];
  translator?: CslName[];
  director?: CslName[];
  host?: CslName[];
  guest?: CslName[];
  composer?: CslName[];
  performer?: CslName[];
}

export interface LibraryWork {
  /** The citation key, `[@key]`: the work's slug. */
  key: string;
  item: CslItem;
  /** Its type is known — set in the Library, or chosen in this tab. */
  typed: boolean;
  /** `tab`: made or changed in this tab and saved nowhere. */
  origin: 'library' | 'tab';
}

// ── The types offered ───────────────────────────────────────────────────────

export interface Field {
  key: keyof CslItem;
  label: string;
  placeholder?: string;
  /** A date: typed as "2016", "2016-03" or "2016-03-04". */
  date?: boolean;
}
export interface WorkType {
  id: string;
  label: string;
  /** CSL type, and the genre/medium that tell the style more. */
  csl: string;
  genre?: string;
  medium?: string;
  /** Who made it, the first being the one a chip is named by. */
  roles: { role: CslRole; label: string }[];
  fields: Field[];
  /** The facts a professional citation of it cannot do without. */
  needs: (keyof CslItem | 'creator')[];
  /** What "where in it" is for this kind of work. */
  where: { label: string; placeholder: string };
}

const TITLE = (label = 'Title'): Field => ({ key: 'title', label });
const DATE = (label = 'Year'): Field => ({ key: 'issued', label, placeholder: '2016', date: true });
const URL_ = { key: 'URL', label: 'Link', placeholder: 'https://…' } as const satisfies Field;
const PAGE = { label: 'Page', placeholder: 'p. 41' };
const TIME = { label: 'Time', placeholder: '1:12:30' };

/*
  TEN TYPES, EACH TRIED THROUGH THE STYLE BEFORE IT WAS OFFERED (2026-12-06):
  every one gives a complete first note, a short later note and a bibliography
  entry. A talk was tried and left out — the style omits lectures from the
  bibliography, so a talk would be cited and then vanish from Sources.
*/
export const WORK_TYPES: WorkType[] = [
  {
    id: 'book',
    label: 'Book',
    csl: 'book',
    roles: [
      { role: 'author', label: 'Author' },
      { role: 'editor', label: 'Editor' },
      { role: 'translator', label: 'Translator' },
    ],
    fields: [TITLE(), { key: 'publisher', label: 'Publisher' }, DATE()],
    needs: ['creator', 'title', 'publisher', 'issued'],
    where: PAGE,
  },
  {
    id: 'chapter',
    label: 'Chapter or essay in a book',
    csl: 'chapter',
    roles: [
      { role: 'author', label: 'Author' },
      { role: 'editor', label: 'Editor of the book' },
      { role: 'translator', label: 'Translator' },
    ],
    fields: [
      TITLE('Chapter title'),
      { key: 'container-title', label: 'Book' },
      { key: 'publisher', label: 'Publisher' },
      DATE(),
      { key: 'page', label: 'Pages', placeholder: '12–30' },
    ],
    needs: ['creator', 'title', 'container-title', 'publisher', 'issued'],
    where: PAGE,
  },
  {
    id: 'article-journal',
    label: 'Journal article',
    csl: 'article-journal',
    roles: [{ role: 'author', label: 'Author' }],
    fields: [
      TITLE('Article title'),
      { key: 'container-title', label: 'Journal' },
      { key: 'volume', label: 'Volume' },
      { key: 'issue', label: 'Issue' },
      DATE(),
      { key: 'page', label: 'Pages', placeholder: '12–30' },
      URL_,
    ],
    needs: ['creator', 'title', 'container-title', 'issued'],
    where: PAGE,
  },
  {
    id: 'article-magazine',
    label: 'Magazine or newspaper article',
    csl: 'article-magazine',
    roles: [{ role: 'author', label: 'Author' }],
    fields: [TITLE('Article title'), { key: 'container-title', label: 'Magazine or newspaper' }, DATE('Date'), URL_],
    needs: ['title', 'container-title', 'issued'],
    where: PAGE,
  },
  {
    id: 'webpage',
    label: 'Web page',
    csl: 'webpage',
    roles: [{ role: 'author', label: 'Author' }],
    fields: [TITLE('Page title'), { key: 'container-title', label: 'Site' }, DATE('Date'), URL_],
    needs: ['title', 'container-title', 'URL'],
    where: { label: 'Section', placeholder: 'sec. 2' },
  },
  {
    id: 'film',
    label: 'Film',
    csl: 'motion_picture',
    roles: [
      { role: 'director', label: 'Director' },
      { role: 'author', label: 'Writer' },
    ],
    fields: [TITLE(), { key: 'publisher', label: 'Studio or distributor' }, DATE(), URL_],
    needs: ['creator', 'title', 'publisher', 'issued'],
    where: TIME,
  },
  {
    id: 'tv',
    label: 'TV episode',
    csl: 'broadcast',
    roles: [
      { role: 'director', label: 'Director' },
      { role: 'author', label: 'Writer' },
    ],
    fields: [
      TITLE('Episode title'),
      { key: 'container-title', label: 'Series' },
      { key: 'number', label: 'Season and episode', placeholder: 'season 4, episode 5' },
      { key: 'publisher', label: 'Network or service' },
      DATE('Aired'),
      URL_,
    ],
    needs: ['title', 'container-title', 'issued'],
    where: TIME,
  },
  {
    id: 'podcast',
    label: 'Podcast episode',
    csl: 'broadcast',
    genre: 'podcast',
    roles: [
      { role: 'host', label: 'Host' },
      { role: 'guest', label: 'Guest' },
    ],
    fields: [
      TITLE('Episode title'),
      { key: 'container-title', label: 'Podcast' },
      { key: 'number', label: 'Episode', placeholder: 'episode 12' },
      { key: 'publisher', label: 'Network' },
      DATE('Date'),
      URL_,
    ],
    needs: ['creator', 'title', 'container-title', 'issued'],
    where: TIME,
  },
  {
    id: 'song',
    label: 'Song',
    csl: 'song',
    roles: [
      { role: 'author', label: 'Artist' },
      { role: 'composer', label: 'Composer' },
    ],
    fields: [
      TITLE('Song title'),
      { key: 'container-title', label: 'Album' },
      { key: 'publisher', label: 'Label' },
      DATE(),
      URL_,
    ],
    needs: ['creator', 'title', 'issued'],
    where: TIME,
  },
  {
    id: 'album',
    label: 'Album',
    csl: 'song',
    medium: 'album',
    roles: [{ role: 'author', label: 'Artist' }],
    fields: [TITLE('Album title'), { key: 'publisher', label: 'Label' }, DATE(), URL_],
    needs: ['creator', 'title', 'publisher', 'issued'],
    where: { label: 'Track or time', placeholder: 'track 3' },
  },
];
const BY_ID = new Map(WORK_TYPES.map((t) => [t.id, t]));
export const ROLES: CslRole[] = [
  'author',
  'editor',
  'translator',
  'director',
  'host',
  'guest',
  'composer',
  'performer',
];

/** The type a CSL item is, read back from its CSL type, genre and medium. */
export function typeOf(item: CslItem): WorkType {
  if (item.type === 'broadcast') return BY_ID.get(item.genre === 'podcast' ? 'podcast' : 'tv')!;
  if (item.type === 'song') return BY_ID.get(item.medium === 'album' ? 'album' : 'song')!;
  if (item.type === 'motion_picture') return BY_ID.get('film')!;
  return BY_ID.get(item.type) ?? BY_ID.get('book')!;
}
export const workType = (id: string) => BY_ID.get(id) ?? BY_ID.get('book')!;

/** Set `item`'s type, keeping every fact the new type still has a place for. */
export function retype(item: CslItem, typeId: string): CslItem {
  const t = workType(typeId);
  const keep = new Set<string>([...t.fields.map((f) => f.key), ...t.roles.map((r) => r.role), 'id']);
  const next: CslItem = { id: item.id, type: t.csl };
  for (const [k, v] of Object.entries(item)) if (keep.has(k)) (next as unknown as Record<string, unknown>)[k] = v;
  // A creator whose role the new type has no place for keeps the type's first role.
  const lost = ROLES.filter((r) => !keep.has(r)).flatMap((r) => item[r] ?? []);
  if (lost.length) next[t.roles[0].role] = [...(next[t.roles[0].role] ?? []), ...lost];
  if (t.genre) next.genre = t.genre;
  if (t.medium) next.medium = t.medium;
  return next;
}

// ── Names ───────────────────────────────────────────────────────────────────

/**
 * A name as typed. "Seth Godin" splits at the last space; "De Biasio, Melanie"
 * says where the surname is; `one` keeps it whole (a band, "Marcus Aurelius").
 */
export function parseName(text: string, one: boolean): CslName | null {
  const t = text.trim().replace(/\s+/g, ' ');
  if (!t) return null;
  if (one) return { literal: t };
  const comma = t.indexOf(',');
  if (comma > 0) return { family: t.slice(0, comma).trim(), given: t.slice(comma + 1).trim() };
  const sp = t.lastIndexOf(' ');
  return sp < 0 ? { literal: t } : { given: t.slice(0, sp), family: t.slice(sp + 1) };
}
/** A name as it would be typed back in — the inverse of `parseName`. */
export function nameText(n: CslName): { text: string; one: boolean } {
  if (n.literal) return { text: n.literal, one: true };
  const given = n.given ?? '';
  const family = n.family ?? '';
  // Written "Family, Given" only when the last-space split would get it wrong.
  return {
    text: /\s/.test(family) || !given ? `${family}${given ? `, ${given}` : ''}` : `${given} ${family}`,
    one: false,
  };
}
export const displayName = (n: CslName) => n.literal ?? [n.given, n.family].filter(Boolean).join(' ');
const shortName = (n: CslName) => n.literal ?? n.family ?? n.given ?? '';

/*
  A NAME FROM THE LIBRARY'S ONE AUTHOR STRING, GUESSED — the Library has never
  said which are people. "The Bad Plus", "FORQ", "Vijay Iyer Trio" are one name
  each; "Ari Hoenig, Gadi Lehavi, Ben Tiberio" is three people. A wrong guess
  shows in the sheet's preview and is one tick to correct.
*/
const GROUP = /\b(trio|quartet|quintet|sextet|ensemble|group|band|orchestra|choir|collective|project)\b/i;
/** Is this probably one name — a band, a mononym — rather than a person's given and family names? */
export const looksLikeOneName = (s: string) => {
  const t = s.trim();
  return /^the\s/i.test(t) || !/\s/.test(t) || GROUP.test(t);
};
function guessName(s: string): CslName {
  const t = s.trim();
  if (looksLikeOneName(t)) return { literal: t };
  return parseName(t, false)!;
}

/** The facts the Library has for a work, as a CSL item — and whether its type was really known. */
export function fromLibrary(row: {
  slug: string;
  title: string;
  year: number | null;
  kind: string | null;
  author: string | null;
}): LibraryWork {
  const typed = row.kind === 'book';
  const item: CslItem = { id: row.slug, type: 'book', title: row.title };
  const names = (row.author ?? '')
    .split(/\s*,\s*/)
    .filter(Boolean)
    .map(guessName);
  if (names.length) item.author = names;
  if (row.year) item.issued = { 'date-parts': [[row.year]] };
  return { key: row.slug, item, typed, origin: 'library' };
}

/**
 * The Library as the tab sees it: the works the writing bench made or changed
 * in its tab (kept in `sessionStorage`, sent with "Read it ↗", saved nowhere)
 * laid over the stored ones. Both benches use it, so they agree.
 */
export function withTabWorks(works: LibraryWork[], posted: unknown): LibraryWork[] {
  let tab: unknown = posted;
  if (typeof posted === 'string') {
    try {
      tab = JSON.parse(posted);
    } catch {
      return works;
    }
  }
  if (!Array.isArray(tab)) return works;
  const byKey = new Map(works.map((w) => [w.key, w]));
  for (const w of tab) {
    if (w && typeof w.key === 'string' && w.item && typeof w.item === 'object') {
      byKey.set(w.key, { key: w.key, item: { ...w.item, id: w.key }, typed: !!w.typed, origin: 'tab' });
    }
  }
  return [...byKey.values()];
}

// ── Saying what a work is, briefly ──────────────────────────────────────────

/** Everyone who made it, in the type's role order. */
export function creatorsOf(item: CslItem): { role: CslRole; name: CslName }[] {
  const t = typeOf(item);
  const order = [...t.roles.map((r) => r.role), ...ROLES.filter((r) => !t.roles.some((x) => x.role === r))];
  return order.flatMap((role) => (item[role] ?? []).map((name) => ({ role, name })));
}
/** "Orr" / "The Bad Plus" / the title when no one is named — what a chip says. */
export function chipName(item: CslItem): string {
  const first = creatorsOf(item)[0];
  return first ? shortName(first.name) : (item.title ?? item.id);
}
/** "David W. Orr", "Ari Hoenig, Gadi Lehavi and Ben Tiberio". */
export function creatorsLine(item: CslItem): string {
  const names = creatorsOf(item).map((c) => displayName(c.name));
  return names.length > 2 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names.join(' and ');
}

/** What a professional citation of it still lacks, in the sheet's words. */
export function missingFacts(w: LibraryWork): string[] {
  const t = typeOf(w.item);
  const out: string[] = w.typed ? [] : ['what kind of work it is'];
  for (const need of t.needs) {
    if (need === 'creator') {
      if (!creatorsOf(w.item).length) out.push(t.roles[0].label.toLowerCase());
    } else if (!w.item[need]) {
      out.push((t.fields.find((f) => f.key === need)?.label ?? need).toLowerCase());
    }
  }
  return out;
}

// ── Dates ───────────────────────────────────────────────────────────────────

/** "2016", "2016-03", "2016-03-04" (or "2016/3/4") → a CSL date; null if it is not one. */
export function parseDate(s: string): CslDate | null {
  const m = /^\s*(\d{4})(?:[-/](\d{1,2})(?:[-/](\d{1,2}))?)?\s*$/.exec(s);
  if (!m) return null;
  const parts = [Number(m[1]), m[2] ? Number(m[2]) : undefined, m[3] ? Number(m[3]) : undefined].filter(
    (x): x is number => x !== undefined,
  );
  return { 'date-parts': [parts as [number, number?, number?]] };
}
export const dateText = (d?: CslDate) =>
  d ? d['date-parts'][0].map((n, i) => (i ? String(n).padStart(2, '0') : String(n))).join('-') : '';

// ── Where in it ─────────────────────────────────────────────────────────────

export interface CiteLocator {
  locator?: string;
  label?: string;
  /** What no CSL label names ("track 3"), set after the citation as written. */
  suffix?: string;
}
const LABELS: [RegExp, string][] = [
  [/^(?:pp?|pages?)\.?\s*/i, 'page'],
  [/^(?:ch|chap|chapters?)\.?\s*/i, 'chapter'],
  [/^(?:sec|sections?|§)\.?\s*/i, 'section'],
  [/^(?:para|paragraphs?|¶)\.?\s*/i, 'paragraph'],
  [/^(?:ll?|lines?)\.?\s+/i, 'line'],
  [/^(?:vv?|verses?)\.?\s*/i, 'verse'],
  [/^(?:vol|volumes?)\.?\s*/i, 'volume'],
  [/^(?:nn?|notes?)\.?\s+/i, 'note'],
];
/**
 * "p. 41", "ch. 3", "1:12:30", "41" (a page, as Pandoc reads a bare number), or
 * anything else ("track 3"), which is kept as written after the citation.
 */
export function parseLocator(s: string): CiteLocator {
  const t = s.trim();
  if (!t) return {};
  const time = /^(?:at\s+)?(\d{1,2}:\d{2}(?::\d{2})?)$/i.exec(t);
  if (time) return { locator: time[1], label: 'timestamp' };
  for (const [re, label] of LABELS) {
    const m = re.exec(t);
    if (m && t.length > m[0].length) return { locator: t.slice(m[0].length).trim(), label };
  }
  if (/^[\divxlcdm]+(?:\s*[–-]\s*[\divxlcdm]+)?(?:\s*,\s*[\divxlcdm]+)*$/i.test(t))
    return { locator: t, label: 'page' };
  return { suffix: `, ${t}` };
}
