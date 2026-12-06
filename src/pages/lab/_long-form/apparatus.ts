// Notes and citations on the READING bench (plan 47 · step 5). Server-only,
// lab-local: the shipped renderer is not touched.
//
// The syntax is Pandoc's, so a body written here stays portable Markdown:
//   · `^[an aside, with *its own* Markdown]` — an inline note;
//   · `[@work-slug]` or `[@work-slug, p. 41]` — a citation of a Library work,
//     keyed by the work's slug (the one stable name a work already has).
//
// HOW IT REACHES THE PAGE WITHOUT A NEW RENDERER. The body is rewritten before
// `PostArticle` sees it: each note or citation becomes a mark the shipped
// sanitizer already lets through (`<sup><a href="#lfn-3">3</a></sup>`, or an
// author–date `(<a href="#lfc-2">Godin n.d., p. 41</a>)`), and the notes and
// sources are appended as the piece's LAST top-level section — so the shipped
// contents file them as end matter (`lib/end-matter.ts`) with no change at
// all. The bench's script then makes the marks open (popover, margin, or a
// jump to the end), from the HTML returned here.
//
// ⚠ READ-ONLY. `listWorks` is one `select`, on the session client, like every
// other read in this lab.
import type { createSupabaseServerClient } from '../../../lib/supabase';
import { renderMarkdown } from '../../../lib/markdown';

type DB = ReturnType<typeof createSupabaseServerClient>;

export interface LibraryWork {
  /** The citation key: the work's slug. */
  key: string;
  title: string;
  author: string | null;
  year: number | null;
  kind: string | null;
}

export type CiteStyle = 'numbered' | 'author-date';

export async function listWorks(supabase: DB): Promise<LibraryWork[]> {
  const { data, error } = await supabase.from('works').select('slug, title, year, kind, authors(name)').order('title');
  if (error || !data) return [];
  return data.map((w) => ({
    key: w.slug,
    title: w.title,
    year: w.year,
    kind: w.kind,
    author: (w.authors as { name: string } | null)?.name ?? null,
  }));
}

// ── Finding them ─────────────────────────────────────────────────────────────

type Found =
  | { kind: 'note'; start: number; end: number; text: string }
  | { kind: 'cite'; start: number; end: number; key: string; locator: string };

const CITE = /^\[@([A-Za-z0-9_][\w:.#$%&+?<>~/-]*)(?:,\s*([^\]\n]*?))?\s*\]/;

/** The index just past the `]` that closes the `[` at `open`, or -1. Escapes and nesting respected. */
function closing(src: string, open: number): number {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === '\\') i++;
    else if (c === '\n' && src[i + 1] === '\n')
      return -1; // a note never crosses a paragraph
    else if (c === '[') depth++;
    else if (c === ']' && --depth === 0) return i + 1;
  }
  return -1;
}

/**
 * Every note and citation in reading order — outside code (fenced blocks and
 * backtick spans), and not when escaped (`\^[`, `\[@`), which is how the
 * shipped editor writes them today: as text.
 */
export function findApparatus(src: string): Found[] {
  const out: Found[] = [];
  let fenced: string | null = null;
  let lineStart = true;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (lineStart) {
      const fence = /^ {0,3}(`{3,}|~{3,})/.exec(src.slice(i, i + 40));
      if (fence && (!fenced || fence[1][0] === fenced[0])) {
        fenced = fenced ? null : fence[1];
        const nl = src.indexOf('\n', i);
        if (nl < 0) break;
        i = nl;
        continue;
      }
    }
    lineStart = c === '\n';
    if (fenced) continue;
    if (c === '\\') {
      i++;
      continue;
    }
    if (c === '`') {
      let run = 1;
      while (src[i + run] === '`') run++;
      const close = src.indexOf('`'.repeat(run), i + run);
      if (close > 0) i = close + run - 1;
      continue;
    }
    if (c === '^' && src[i + 1] === '[') {
      const end = closing(src, i + 1);
      if (end > 0) {
        out.push({ kind: 'note', start: i, end, text: src.slice(i + 2, end - 1).trim() });
        i = end - 1;
      }
      continue;
    }
    if (c === '[' && src[i + 1] === '@') {
      const m = CITE.exec(src.slice(i));
      if (m) {
        out.push({ kind: 'cite', start: i, end: i + m[0].length, key: m[1], locator: (m[2] ?? '').trim() });
        i += m[0].length - 1;
      }
    }
  }
  return out;
}

// ── Saying them ──────────────────────────────────────────────────────────────

const mdEscape = (s: string) => s.replace(/([\\`*_[\]])/g, '\\$1');
const htmlEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A group ("The Band CAMINO") or a single name is never turned around. */
const single = (name: string) => /^the\s/i.test(name) || !/\s/.test(name.trim());
const surname = (name: string) => (single(name) ? name : name.trim().split(/\s+/).at(-1)!);
const inverted = (name: string) => {
  if (single(name)) return name;
  const words = name.trim().split(/\s+/);
  return `${words.at(-1)}, ${words.slice(0, -1).join(' ')}`;
};

/**
 * A note's reference: "Seth Godin, *This Is Strategy*, p. 41." (Chicago's note
 * form, without the imprint the Library does not hold.) The SECOND time a work
 * is cited it is the short form — "Godin, *This Is Strategy*, 41." — surname
 * and the title before its colon, as a book's notes do: the full reference is
 * one note up, and repeating it is what makes a page of notes a wall.
 */
function noteRef(w: LibraryWork, locator: string, again = false): string {
  const loc = locator ? `, ${mdEscape(locator)}` : '';
  if (again) {
    const short = w.title.split(/:\s/)[0];
    return `${w.author ? `${mdEscape(surname(w.author))}, ` : ''}*${mdEscape(short)}*${loc}.`;
  }
  return `${w.author ? `${mdEscape(w.author)}, ` : ''}*${mdEscape(w.title)}*${w.year ? ` (${w.year})` : ''}${loc}.`;
}
/**
 * ⚠ AUTHOR–DATE NEEDS A DATE, AND NO WORK IN THE LIBRARY HAS ONE (0 of 50,
 * 2026-12-06). So this says "n.d." — honestly, on the page — rather than
 * inventing a style that hides the gap. Choosing author–date means filling in
 * years first.
 */
function shortRef(w: LibraryWork, locator: string): string {
  return `${w.author ? surname(w.author) : w.title} ${w.year ?? 'n.d.'}${locator ? `, ${locator}` : ''}`;
}
function bibEntry(w: LibraryWork): string {
  // "Orr, David W." already ends its sentence; a second stop would be "W..".
  const name = w.author ? inverted(w.author).replace(/\.$/, '') : '';
  return `${name ? `${mdEscape(name)}. ` : ''}*${mdEscape(w.title)}*.${w.year ? ` ${w.year}.` : ''}`;
}
const missingRef = (key: string) => `No work in the Library is keyed \`${key}\`.`;

/** One paragraph's Markdown as inline HTML (the `<p>` dropped), by the shipped renderer. */
const inline = (md: string) =>
  renderMarkdown(md)
    .trim()
    .replace(/^<p>([\s\S]*)<\/p>$/, '$1');

export interface Apparatus {
  /** The body as `PostArticle` should render it: marks in place, notes and sources at the end. */
  body: string;
  /** Note n's content, as HTML — what a popover or a margin note shows. */
  notes: string[];
  /** Author–date citation i's full reference, as HTML. */
  cites: string[];
  /** Author–date citation i's entry in the Sources list (1-based), or 0 for a key no work has. */
  citeSources: number[];
  /** How many distinct works are cited (the Sources list). */
  sources: number;
  /** Keys cited that no work has. */
  missing: string[];
}

/**
 * The body with its notes and citations resolved, for `style`.
 *
 * Numbered: a citation IS a note — it takes the next number, and its note is
 * the reference — so notes and citations share one sequence, as in a book.
 * Author–date: a citation stays in the line, "(Godin n.d., p. 41)", and notes
 * are numbered alone. Either way a citation INSIDE a note is written out in
 * the note's own words, never as a second mark.
 *
 * `top` is the piece's chapter level, so the end matter is a top-level
 * section: "Notes", with "Sources" under it — or "Sources" alone.
 */
export function apparatus(md: string, works: LibraryWork[], style: CiteStyle, top: number): Apparatus {
  const byKey = new Map(works.map((w) => [w.key, w]));
  const found = findApparatus(md);
  if (!found.length) return { body: md, notes: [], cites: [], citeSources: [], sources: 0, missing: [] };

  const cited: LibraryWork[] = [];
  const missing = new Set<string>();
  const cite = (key: string) => {
    const w = byKey.get(key);
    if (!w) missing.add(key);
    else if (!cited.includes(w)) cited.push(w);
    return w;
  };
  /** Works already given in full in a note — the next note gives them short. */
  const inFull = new Set<LibraryWork>();
  const ref = (w: LibraryWork, locator: string) => {
    const again = inFull.has(w);
    inFull.add(w);
    return noteRef(w, locator, again);
  };
  /** A citation written into text — a note's, or the line's in author–date. */
  const inText = (key: string, locator: string) => {
    const w = cite(key);
    if (!w) return `@${key}?`;
    return style === 'numbered' ? ref(w, locator).replace(/\.$/, '') : `(${shortRef(w, locator)})`;
  };
  const resolveInside = (text: string) => {
    let s = text;
    for (const f of findApparatus(text).reverse()) {
      s = s.slice(0, f.start) + (f.kind === 'cite' ? inText(f.key, f.locator) : '') + s.slice(f.end);
    }
    return s;
  };

  const noteMd: string[] = [];
  const cites: string[] = [];
  const citeWorks: (LibraryWork | undefined)[] = [];
  let body = '';
  let at = 0;
  for (const f of found) {
    body += md.slice(at, f.start);
    at = f.end;
    if (f.kind === 'note' || style === 'numbered') {
      const n = noteMd.length + 1;
      let mark = `<sup><a href="#lfn-${n}">${n}</a></sup>`;
      if (f.kind === 'note') noteMd.push(resolveInside(f.text));
      else {
        const w = cite(f.key);
        noteMd.push(w ? ref(w, f.locator) : missingRef(f.key));
        /*
          A CITATION WRITTEN IN THE LINE'S PLACE, "where it came from [@x].",
          becomes a note mark — and a mark hangs on the word, after the
          punctuation ("from.²"), never after a space ("from ²."). Pandoc does
          the same for a citation in a note style. An aside `^[…]` is placed by
          its writer, so it is left where it was put.
        */
        body = body.trimEnd();
        const punct = /^[.,;:!?]+/.exec(md.slice(at))?.[0] ?? '';
        mark = punct + mark;
        at += punct.length;
      }
      body += mark;
    } else {
      const w = cite(f.key);
      const i = cites.length + 1;
      citeWorks.push(w);
      cites.push(inline(w ? noteRef(w, f.locator) : missingRef(f.key)));
      body += `(<a href="#lfc-${i}">${htmlEscape(w ? shortRef(w, f.locator) : `@${f.key}?`)}</a>)`;
    }
  }
  body += md.slice(at);

  const h = '#'.repeat(top);
  const end: string[] = [];
  const entries = [...cited].sort((a, b) => surname(a.author ?? a.title).localeCompare(surname(b.author ?? b.title)));
  if (noteMd.length) end.push(`${h} Notes`, noteMd.map((t, k) => `${k + 1}. ${t}`).join('\n'));
  if (cited.length) {
    end.push(`${noteMd.length ? `${h}#` : h} Sources`, entries.map((w) => `- ${bibEntry(w)}`).join('\n'));
  }
  return {
    body: `${body.trimEnd()}\n\n${end.join('\n\n')}\n`,
    notes: noteMd.map(inline),
    cites,
    citeSources: citeWorks.map((w) => (w ? entries.indexOf(w) + 1 : 0)),
    sources: cited.length,
    missing: [...missing],
  };
}
