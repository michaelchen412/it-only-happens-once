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
// sanitizer already lets through (`<sup><a href="#lfn-3">3</a></sup>`), and the
// notes and sources are appended as the piece's LAST top-level section — so
// the shipped contents file them as end matter (`lib/end-matter.ts`) with no
// change at all. The bench's script then makes the marks open (popover,
// margin, or a jump to the end), from the HTML returned here.
//
// HOW A CITATION READS IS THE HOUSE STYLE'S (`csl.ts`, Chicago notes-
// bibliography), not this file's — round one wrote its own, and it could not
// cite a film. Author–date went with it: Michael chose notes-bibliography.
//
// ⚠ READ-ONLY. `listWorks` is one `select`, on the session client, like every
// other read in this lab.
import type { createSupabaseServerClient } from '../../../lib/supabase';
import { renderMarkdown } from '../../../lib/markdown';
import { bibliography, formatCitations, type Cluster } from '../../../lib/csl';
import { fromRow, parseLocator, type LibraryWork } from '../../../lib/work-types';

export type { LibraryWork } from '../../../lib/work-types';
export { withTabWorks } from './tab-works';

type DB = ReturnType<typeof createSupabaseServerClient>;

export async function listWorks(supabase: DB): Promise<LibraryWork[]> {
  const { data, error } = await supabase.from('works').select('slug, title, csl, authors(name)').order('title');
  if (error || !data) return [];
  return data.map((w) => fromRow({ ...w, author: (w.authors as { name: string } | null)?.name ?? null }));
}

/** The Library's people, by name — what "Who made it" offers, as the quote sheet's Who does. */
export async function listAuthors(supabase: DB): Promise<string[]> {
  const { data, error } = await supabase.from('authors').select('name').order('name');
  if (error || !data) return [];
  return data.map((a) => a.name as string);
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

const missingRef = (key: string) => `No work in the Library is keyed \`${key}\`.`;

/**
 * The style's HTML, made safe to sit in Markdown: its text's `*`, `_`, `[`…
 * escaped, its tags left alone. A title or a URL with an underscore in it
 * would otherwise turn half a reference italic.
 */
const asMarkdown = (html: string) => html.replace(/(<[^>]*>)|([\\`*_[\]])/g, (_, tag, ch) => tag ?? `\\${ch}`);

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
  /** How many distinct works are cited (the Sources list). */
  sources: number;
  /** Keys cited that no work has. */
  missing: string[];
}

/**
 * The body with its notes and citations resolved.
 *
 * A citation IS a note — it takes the next number, and its note is the
 * reference — so notes and citations share one sequence, as in a book. A
 * citation INSIDE a note is written into the note's own sentence, never as a
 * second mark; the style still counts it, so the next note citing that work
 * gives it short.
 *
 * `top` is the piece's chapter level, so the end matter is a top-level
 * section: "Notes", with "Sources" under it.
 */
export function apparatus(md: string, works: LibraryWork[], top: number): Apparatus {
  const byKey = new Map(works.map((w) => [w.key, w]));
  const found = findApparatus(md);
  if (!found.length) return { body: md, notes: [], sources: 0, missing: [] };

  const missing = new Set<string>();
  const cited: string[] = [];
  const known = (key: string) => {
    if (!byKey.has(key)) {
      missing.add(key);
      return false;
    }
    if (!cited.includes(key)) cited.push(key);
    return true;
  };

  /*
    Two passes. The first lays out the notes and collects every citation, in
    reading order, with the note it sits in — the style needs all of them at
    once to know which mention of a work is the first. The second fills in
    what the style said.
  */
  type Part = { cite: number } | { text: string };
  const clusters: Cluster[] = [];
  const noteParts: Part[][] = [];
  let body = '';
  let at = 0;
  for (const f of found) {
    body += md.slice(at, f.start);
    at = f.end;
    const n = noteParts.length + 1;
    let mark = `<sup><a href="#lfn-${n}">${n}</a></sup>`;
    if (f.kind === 'note') {
      const parts: Part[] = [];
      let from = 0;
      for (const c of findApparatus(f.text)) {
        parts.push({ text: f.text.slice(from, c.start) });
        from = c.end;
        if (c.kind !== 'cite') continue; // a note inside a note is not a thing
        if (known(c.key)) {
          clusters.push({ id: c.key, locator: parseLocator(c.locator), note: n });
          parts.push({ cite: clusters.length - 1 });
        } else parts.push({ text: `@${c.key}?` });
      }
      parts.push({ text: f.text.slice(from) });
      noteParts.push(parts);
    } else {
      if (known(f.key)) {
        clusters.push({ id: f.key, locator: parseLocator(f.locator), note: n });
        noteParts.push([{ cite: clusters.length - 1 }]);
      } else noteParts.push([{ text: missingRef(f.key) }]);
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
  }
  body += md.slice(at);

  const items = cited.map((k) => byKey.get(k)!.item);
  const formatted = formatCitations(items, clusters).map(asMarkdown);
  const noteMd = noteParts.map((parts) => {
    // A citation alone is the whole note, with the style's own full stop; one
    // inside a sentence gives its stop back to the sentence it is in.
    if (parts.length === 1 && 'cite' in parts[0]) return formatted[parts[0].cite];
    return parts
      .map((p) => ('cite' in p ? formatted[p.cite].replace(/\.$/, '') : p.text))
      .join('')
      .trim();
  });

  const h = '#'.repeat(top);
  const end: string[] = [];
  if (noteMd.length) end.push(`${h} Notes`, noteMd.map((t, k) => `${k + 1}. ${t}`).join('\n'));
  const entries = bibliography(items, cited).map(asMarkdown);
  if (entries.length) end.push(`${h}# Sources`, entries.map((e) => `- ${e}`).join('\n'));
  return {
    body: `${body.trimEnd()}\n\n${end.join('\n\n')}\n`,
    notes: noteMd.map(inline),
    sources: entries.length,
    missing: [...missing],
  };
}
