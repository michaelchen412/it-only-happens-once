// What a Library work IS, for citing (docs/plans/47, step 5 → phase C; ADR
// 0048). Isomorphic — the Library page, the citing sheet, the reading page and
// the `works.save` action all read it — with no dependencies and no DB.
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
// THE FACTS LIVE ON THE WORK, in `works.csl` (migration
// `20261206201637_a_work_holds_its_citation_facts`): the item minus its `id`
// (the slug is the key) and its `title` (the work's own column). `cleanFacts`
// is the one gate into that column — `works.save` runs every write through it.
// A work whose facts were never filled in (most of the Library is music, filed
// by bands and by comma-joined lists of players) still cites: `fromRow` makes
// the best item it honestly can from the filing author, and `missingFacts`
// says what a full citation still lacks.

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
  /** Its kind is known — `csl.type` is set. An unknown kind cites as a book, and says so. */
  typed: boolean;
  /** `tab`: the long-form lab's stand-in for a save — made or changed in its tab, stored nowhere. */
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

/** A Library row, as a work: its stored facts, its title and key, and — when no one is named in them — its filing author. */
export function fromRow(row: { slug: string; title: string; csl: unknown; author: string | null }): LibraryWork {
  const facts = isObject(row.csl) ? (row.csl as Partial<CslItem>) : {};
  const typed = typeof facts.type === 'string';
  const item: CslItem = { ...facts, id: row.slug, type: facts.type ?? 'book', title: row.title };
  // ⚠ THE FILING AUTHOR STANDS IN ONLY FOR NOBODY. `author_id` is which
  // Library author the work is filed under; the facts' people are how it is
  // cited, with roles. Once anyone is named in the facts they are the whole
  // answer — a film filed under its director and cited with its writer too
  // must not grow a third person out of the filing link.
  if (!creatorsOf(item).length && row.author?.trim()) {
    item[typeOf(item).roles[0].role] = row.author
      .split(/\s*,\s*/)
      .filter(Boolean)
      .map(guessName);
  }
  return { key: row.slug, item, typed, origin: 'library' };
}

/**
 * What `works.csl` holds for a work: its item without the key and the title —
 * and without a kind when none was ever chosen. An untyped work cites as a
 * book, but that is a stand-in; stored, it would become a fact nobody stated.
 */
export function storedFacts(w: LibraryWork): Record<string, unknown> {
  const { id: _id, title: _title, ...facts } = w.item;
  if (!w.typed) {
    delete (facts as Partial<CslItem>).type;
    delete facts.genre;
    delete facts.medium;
  }
  return facts;
}

/** The year a work's stored facts give, if any — the Library row and a person's shelf show it. */
export function yearOf(csl: unknown): number | null {
  const y = isObject(csl) ? (csl as Partial<CslItem>).issued?.['date-parts']?.[0]?.[0] : undefined;
  return typeof y === 'number' ? y : null;
}

// ── The one gate into `works.csl` ───────────────────────────────────────────

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

const TEXT_FACTS = new Set<string>([
  'title-short',
  'container-title',
  'publisher',
  'number',
  'volume',
  'issue',
  'page',
  'URL',
]);
const CSL_TYPES = new Set(WORK_TYPES.map((t) => t.csl));
const NAME_PARTS = ['given', 'family', 'literal'] as const;
const MAX_TEXT = 500;
const MAX_PEOPLE = 30;

type Cleaned = { ok: true; facts: Record<string, unknown> } | { ok: false; error: string };

/**
 * Facts as `works.csl` may hold them — or the sentence saying what is wrong.
 *
 * ⚠ A REFUSAL, NOT A FILTER. A fact this file does not define is refused
 * rather than dropped: the only writer is the facts editor, which writes only
 * what this file defines, so an unknown key is a bug on its way in — and
 * dropping it would store something other than what the preview showed,
 * silently. Blank text is the one thing removed: an emptied field means "not
 * known".
 */
export function cleanFacts(raw: unknown): Cleaned {
  if (!isObject(raw)) return { ok: false, error: 'The facts arrived as something other than facts.' };
  const facts: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === 'type') {
      if (typeof v !== 'string' || !CSL_TYPES.has(v))
        return { ok: false, error: `“${String(v)}” is not a kind of work.` };
      facts.type = v;
    } else if (k === 'genre' || k === 'medium') {
      if (v !== (k === 'genre' ? 'podcast' : 'album')) return { ok: false, error: `Unknown ${k}: “${String(v)}”.` };
      facts[k] = v;
    } else if (TEXT_FACTS.has(k)) {
      if (typeof v !== 'string') return { ok: false, error: `${k} must be text.` };
      const t = v.trim();
      if (t.length > MAX_TEXT) return { ok: false, error: `${k} is too long.` };
      if (k === 'URL' && t && !/^https?:\/\/\S+$/i.test(t)) return { ok: false, error: 'A link starts with https://.' };
      if (t) facts[k] = t;
    } else if (k === 'issued') {
      const date = cleanDate(v);
      if (!date) return { ok: false, error: 'A date is a year, or year-month-day.' };
      facts.issued = date;
    } else if ((ROLES as string[]).includes(k)) {
      if (!Array.isArray(v) || v.length > MAX_PEOPLE) return { ok: false, error: `${k} must be a list of names.` };
      const names: CslName[] = [];
      for (const n of v) {
        const name = cleanName(n);
        if (typeof name === 'string') return { ok: false, error: name };
        if (name) names.push(name);
      }
      if (names.length) facts[k] = names;
    } else {
      // `title` and `id` land here: the title is its own column and the key is
      // the slug — the database refuses both too (`works_csl_has_no_title_or_key`).
      return { ok: false, error: `“${k}” is not a fact a work keeps.` };
    }
  }
  return { ok: true, facts };
}

function cleanDate(v: unknown): CslDate | null {
  const parts = isObject(v) ? v['date-parts'] : null;
  const d = Array.isArray(parts) && Array.isArray(parts[0]) ? (parts[0] as unknown[]) : null;
  if (!d || d.length < 1 || d.length > 3 || !d.every((n) => Number.isInteger(n))) return null;
  const [y, m, day] = d as number[];
  if (y < 1 || y > 9999 || (m !== undefined && (m < 1 || m > 12)) || (day !== undefined && (day < 1 || day > 31)))
    return null;
  return { 'date-parts': [d as [number, number?, number?]] };
}

/** A name, a sentence saying why it is not one, or null for a blank row. */
function cleanName(n: unknown): CslName | string | null {
  if (!isObject(n)) return 'A person must be a name.';
  const name: CslName = {};
  for (const [part, t] of Object.entries(n)) {
    if (!(NAME_PARTS as readonly string[]).includes(part)) return `Unknown part of a name: ${part}.`;
    if (typeof t !== 'string' || t.length > MAX_TEXT) return 'A name must be text.';
    if (t.trim()) name[part as (typeof NAME_PARTS)[number]] = t.trim();
  }
  if (name.literal && (name.given || name.family)) return 'One name cannot also be split.';
  return name.literal || name.family || name.given ? name : null;
}

// ── Keys in a body ──────────────────────────────────────────────────────────

/*
  `[@key` wherever it stands — in the text, or inside a note's own text, where
  a citation is just more Markdown. Pandoc's rule for a key: it starts with a
  letter, digit or `_`, and punctuation is allowed only INSIDE it, so the full
  stop in `[@seneca.]` ends the key rather than joining it. A backslash before
  the `[` makes it literal text.
*/
const KEY_IN_BODY = /(?<!\\)\[@([A-Za-z0-9_](?:[A-Za-z0-9_]|[:.#$%&+?<>~/-](?=[A-Za-z0-9_]))*)/g;

/** Every work key a Markdown body cites, notes included. */
export function keysCitedIn(md: string): Set<string> {
  return new Set([...md.matchAll(KEY_IN_BODY)].map((m) => m[1]));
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
/** "a, b and c" — a list as a sentence says it. */
export const andList = (xs: string[]) =>
  xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : (xs[0] ?? '');
/** "David W. Orr", "Ari Hoenig, Gadi Lehavi and Ben Tiberio". */
export const creatorsLine = (item: CslItem) => andList(creatorsOf(item).map((c) => displayName(c.name)));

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
