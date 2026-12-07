// Notes and citations, for READERS (plan 47 · phase C · C2; ADR 0048).
// Server-only.
//
// A body's `^[…]` and `[@key]` (found by `apparatus-syntax.ts`) become two
// things, in two passes that every reading surface already goes through:
//
//   1. `withApparatus` — ONCE, where a piece is loaded for reading — rewrites
//      the Markdown: each note or citation becomes a numbered mark the
//      sanitizer already lets through (`<sup><a href="#lfn-3">3</a></sup>`),
//      and the Notes, then the Sources, are appended as the piece's LAST
//      top-level section. So a book's chapters, its contents and its page
//      addresses all see the end matter as a section like any other
//      (`end-matter.ts` sets its row apart), with no change to any of them —
//      and a book read a chapter per page numbers its notes through the whole
//      book and keeps them on its last page. Each note's own HTML rides on
//      the item (`WritingItem.notes`).
//   2. `dressReading` — on every page's HTML (`readingHtml`) — turns each mark
//      into a `Reveal` (the note opens where it is: decision 1, "popover
//      everywhere"), and each number in the Notes list into the way back to
//      its mark. Server-side markup, no ids minted by the browser, so it
//      arrives working wherever the article goes: the permalink, a chapter's
//      page, the feed's template, a fetched page in the reading sheet,
//      `pages.json` (find's index).
//
// HOW A CITATION READS IS NOT DECIDED HERE: the house style (`csl.ts`,
// Chicago notes-bibliography 18th), applied by citeproc. The engine is about
// a megabyte, so it is imported only when a body cites something — a piece
// with only asides never loads it.
import type { createSupabaseServerClient } from './supabase';
import type { WritingItem } from './blog';
import type { Cluster } from './csl';
import { bookOf } from './book';
import { renderMarkdown } from './markdown';
import { findApparatus, type Found } from './apparatus-syntax';
import { fromRow, parseLocator, type CslItem, type LibraryWork } from './work-types';

type DB = ReturnType<typeof createSupabaseServerClient>;

/** The house style's two answers (`csl.ts`) — passed in, so the engine loads only when it is needed. */
export interface Style {
  formatCitations(items: CslItem[], clusters: Cluster[]): string[];
  bibliography(items: CslItem[], ids: string[]): string[];
}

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
  /** The body as a reader's page renders it: marks in place, Notes and Sources at the end. */
  body: string;
  /** Note n's content, as HTML, at [n - 1] — what its popover shows. */
  notes: string[];
  /** How many distinct works are cited (the Sources list). */
  sources: number;
  /** Keys cited that no work has, nor kept through a merge. */
  missing: string[];
}

/** The keys a body cites, in its own text and inside its notes, first mention first. */
export function citedKeys(found: Found[]): string[] {
  const keys = new Set<string>();
  for (const f of found) {
    if (f.kind === 'cite') keys.add(f.key);
    else for (const c of findApparatus(f.text)) if (c.kind === 'cite') keys.add(c.key);
  }
  return [...keys];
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
 * section: "Notes", with "Sources" under it. `aliases` maps a key a work kept
 * through a merge to the work's own (`work_aliases`), so `[@old]` and `[@new]`
 * are one source, cited in full once.
 */
export function apparatus(
  md: string,
  works: LibraryWork[],
  top: number,
  style: Style | null,
  aliases: ReadonlyMap<string, string> = new Map(),
): Apparatus {
  const byKey = new Map(works.map((w) => [w.key, w]));
  const found = findApparatus(md);
  if (!found.length) return { body: md, notes: [], sources: 0, missing: [] };

  const missing = new Set<string>();
  const cited: string[] = [];
  /** The work's own key, or null when no work answers to it. */
  const known = (raw: string): string | null => {
    const key = aliases.get(raw) ?? raw;
    if (!byKey.has(key)) {
      missing.add(raw);
      return null;
    }
    if (!cited.includes(key)) cited.push(key);
    return key;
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
        const key = known(c.key);
        if (key) {
          clusters.push({ id: key, locator: parseLocator(c.locator), note: n });
          parts.push({ cite: clusters.length - 1 });
        } else parts.push({ text: `@${c.key}?` });
      }
      parts.push({ text: f.text.slice(from) });
      noteParts.push(parts);
    } else {
      const key = known(f.key);
      if (key) {
        clusters.push({ id: key, locator: parseLocator(f.locator), note: n });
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

  if (cited.length && !style) throw new Error('apparatus: this body cites works, and no style was given to set them');
  const items = cited.map((k) => byKey.get(k)!.item);
  const formatted = style ? style.formatCitations(items, clusters).map(asMarkdown) : [];
  const noteMd = noteParts.map((parts) => {
    // A citation alone is the whole note, with the style's own full stop; one
    // inside a sentence gives its stop back to the sentence it is in.
    const md =
      parts.length === 1 && 'cite' in parts[0]
        ? formatted[parts[0].cite]
        : parts
            .map((p) => ('cite' in p ? formatted[p.cite].replace(/\.$/, '') : p.text))
            .join('')
            .trim();
    // A note is one paragraph: a line break inside it is a space, so the
    // list item it becomes cannot open a list or a heading of its own.
    return md.replace(/\s*\n\s*/g, ' ');
  });

  /*
    THE NOTES LIST NUMBERS ITSELF WITH LINKS — `1. [1.](#lfn-ref-1) …` — so the
    number is the way back to the mark (`dressReading` makes it so). Michael,
    2026-12-06, of a "↩" after each note: *"it just doesnt look clean to
    me."* The number is already there, already the note's name, and already
    where the eye starts; the list's own markers give way to it in the CSS,
    so there is one number, not two.
  */
  const h = '#'.repeat(top);
  const end: string[] = [];
  if (noteMd.length)
    end.push(`${h} Notes`, noteMd.map((t, k) => `${k + 1}. [${k + 1}.](#lfn-ref-${k + 1}) ${t}`).join('\n'));
  const entries = style ? style.bibliography(items, cited).map(asMarkdown) : [];
  if (entries.length) end.push(`${h}# Sources`, entries.map((e) => `- ${e}`).join('\n'));
  return {
    body: `${body.trimEnd()}\n\n${end.join('\n\n')}\n`,
    notes: noteMd.map(inline),
    sources: entries.length,
    missing: [...missing],
  };
}

// ── Reading the works a body cites ──────────────────────────────────────────

const WORK = 'slug, title, csl, authors(name)';
type WorkRow = { slug: string; title: string; csl: unknown; authors: { name: string } | null };
const toWork = (w: WorkRow) => fromRow({ ...w, author: w.authors?.name ?? null });

/**
 * The works `keys` name: by slug, and then — for a key no work has — by the
 * keys works kept through a merge (`work_aliases`, ADR 0048 · decision 3).
 * Two `select`s on the request's client; works are public, as is the table
 * of kept keys.
 *
 * ⚠ A FAILED READ THROWS. Rendered anyway, every citation would read "No work
 * in the Library is keyed …" — false, and cached for ten minutes in every
 * browser that saw it. An error page is honest, and the next load recovers.
 */
export async function worksFor(
  sb: DB,
  keys: string[],
): Promise<{ works: LibraryWork[]; aliases: Map<string, string> }> {
  const aliases = new Map<string, string>();
  if (!keys.length) return { works: [], aliases };
  const { data, error } = await sb.from('works').select(WORK).in('slug', keys);
  if (error) throw new Error(`Could not read the works this piece cites: ${error.message}`);
  const works = (data as WorkRow[]).map(toWork);
  const have = new Set(works.map((w) => w.key));
  const rest = keys.filter((k) => !have.has(k));
  if (rest.length) {
    const { data: kept, error: e2 } = await sb.from('work_aliases').select(`slug, works(${WORK})`).in('slug', rest);
    if (e2) throw new Error(`Could not read the keys merged works kept: ${e2.message}`);
    for (const a of kept as unknown as { slug: string; works: WorkRow | null }[]) {
      if (!a.works) continue;
      aliases.set(a.slug, a.works.slug);
      if (!have.has(a.works.slug)) {
        works.push(toWork(a.works));
        have.add(a.works.slug);
      }
    }
  }
  return { works, aliases };
}

/**
 * The keys `md` cites that no work has — not by its slug, and not by a key a
 * merged work kept. What publishing refuses (ADR 0048 · decision 6): a reader
 * would find "No work in the Library is keyed …" where the note should be.
 * Throws when the Library cannot be read, as `worksFor` does — refusing to
 * publish then is right; publishing unchecked is not.
 */
export async function unknownKeys(sb: DB, md: string): Promise<string[]> {
  const keys = citedKeys(findApparatus(md));
  if (!keys.length) return [];
  const { works, aliases } = await worksFor(sb, keys);
  const have = new Set(works.map((w) => w.key));
  return keys.filter((k) => !have.has(k) && !aliases.has(k));
}

/**
 * The piece as a reader gets it: its notes and citations resolved into its
 * body, and each note's HTML on `notes`. Idempotent — an item that has been
 * through here carries `notes` (empty when it has none), and is returned as
 * it is — so a route that resolves first and the component that would
 * otherwise do it never do it twice.
 */
export async function withApparatus<T extends WritingItem>(sb: DB, item: T): Promise<T> {
  if (item.notes) return item;
  const found = findApparatus(item.bodyMarkdown);
  if (!found.length) return { ...item, notes: [] };
  const keys = citedKeys(found);
  const [{ works, aliases }, style] = await Promise.all([
    worksFor(sb, keys),
    keys.length ? import('./csl') : Promise.resolve(null),
  ]);
  const book = bookOf(item.bodyMarkdown);
  const app = apparatus(item.bodyMarkdown, works, book.outline.length ? book.top : 2, style, aliases);
  return { ...item, bodyMarkdown: app.body, notes: app.notes };
}

// ── Dressing a page's HTML ──────────────────────────────────────────────────

/** Where the number of note n leads back to, when its mark is on another page of a book. */
export type MarkPlace = (n: number) => { href: string; read: string } | null;

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/*
  What the sanitizer makes of the two shapes `apparatus` wrote — exact,
  because `sanitize-html`'s output of them is (the attribute order, no
  whitespace). The unit tests render through the real renderer to hold that.
*/
const MARK = /<sup><a href="#lfn-(\d+)">\1<\/a><\/sup>/g;
const NUMBER = /<li><a href="#lfn-ref-(\d+)">\1\.<\/a>\s*/g;

/**
 * A page's rendered HTML with its marks made to open and its Notes list made
 * to lead back. `notes` is the piece's (`WritingItem.notes`); `elsewhere`
 * says where a note's mark is when it is not on this page (a book read a
 * chapter per page, whose notes are on its last).
 *
 * THE MARK IS A `Reveal` — the site's register for "there is more behind
 * this": the words, here the numeral, are the control, and the note opens in
 * the top layer, a bottom sheet on a phone (Reveal's own). Its markup is
 * `Reveal.astro`'s, paired by `initReveal` wherever it lands.
 */
export function dressReading(html: string, notes: readonly string[], elsewhere?: MarkPlace): string {
  if (!notes.length) return html;
  return html
    .replace(MARK, (whole, num: string) => {
      const n = Number(num);
      const note = notes[n - 1];
      if (note === undefined) return whole;
      return (
        `<span class="rv lfn" data-rv data-lfn="${n}" id="lfn-ref-${n}">` +
        `<button type="button" class="rv__trigger" aria-label="Note ${n}">${n}</button>` +
        `<span class="rv__pop rv__pop--wide lfn-pop" popover="auto">` +
        `<span class="lfn-pop-n" aria-hidden="true">${n}</span> ${note}</span></span>`
      );
    })
    .replace(NUMBER, (_, num: string) => {
      const n = Number(num);
      const away = elsewhere?.(n);
      const href = away ? `${away.href}#lfn-ref-${n}` : `#lfn-ref-${n}`;
      const read = away ? ` data-read="${attr(away.read)}"` : '';
      return (
        `<li id="lfn-${n}" class="lfn-note">` +
        `<a class="lfn-num" href="${attr(href)}"${read} data-lfn-back="${n}" aria-label="Note ${n}, back to the text">${n}.</a> `
      );
    });
}

/** The note numbers whose marks are in `md` (a page's Markdown, after `withApparatus`). */
export function marksIn(md: string): number[] {
  return [...md.matchAll(/<sup><a href="#lfn-(\d+)">/g)].map((m) => Number(m[1]));
}
