// The house style, applied (plan 47 · step 5, round two). Server-only.
//
// Chicago Manual of Style, 18th edition, notes and bibliography — Michael's
// call, 2026-12-06 — as the Citation Style Language publishes it
// (`chicago-notes-bibliography.csl`, vendored UNCHANGED from
// github.com/citation-style-language/styles; CC BY-SA 3.0, its authors and
// licence in its own <info>). citeproc-js does the work, through Citation.js
// (the same engine Zotero uses). Nothing here decides how a citation reads:
// a full note the first time a work is cited, a short one after, no "ibid."
// (Chicago 18 discourages it), the bibliography's order and inversion — all
// the style's.
//
// ⚠ ONE ENGINE, SHARED AND SYNCHRONOUS. Citation.js caches an engine per
// style and locale, and every call below resets it before use and finishes
// without awaiting, so two requests cannot interleave on it.
import { plugins } from '@citation-js/core';
import '@citation-js/plugin-csl';
import style from './chicago-notes-bibliography.csl?raw';
import type { CiteLocator, CslItem } from './work-types';

const STYLE = 'chicago-notes-bibliography-18';
const config = plugins.config.get('@csl') as {
  styles: { has(k: string): boolean; add(k: string, v: string): void };
  engine: (data: CslItem[], style: string, locale: string, format: string) => Engine;
};
if (!config.styles.has(STYLE)) config.styles.add(STYLE, style);

interface Engine {
  rebuildProcessorState(
    citations: { citationID: string; citationItems: CiteItem[]; properties: { noteIndex: number } }[],
    format: string,
    uncited: string[],
  ): [string, number, string][];
  updateItems(ids: string[]): void;
  makeBibliography(): [unknown, string[]] | false;
}
type CiteItem = { id: string } & CiteLocator;

/**
 * ⚠ A SHORT NOTE NEEDS A SHORT TITLE, AND THE ENGINE DOES NOT MAKE ONE. Chicago
 * shortens a title in a later note to its main title — "Godin, *This Is
 * Strategy*, 52.", not the subtitle again — and CSL expects that short form to
 * be a FACT of the work (`title-short`). citeproc did not derive it, so the
 * later notes repeated "This Is Strategy: Make Better Plans" in full (caught
 * by the tests). The main title is the part before the subtitle's colon.
 */
const withShortTitle = (item: CslItem): CslItem => {
  if (item['title-short'] || !item.title) return item;
  const main = item.title.split(/:\s/)[0];
  return main === item.title ? item : { ...item, 'title-short': main };
};

/** One citation, at the note it appears in (1-based). */
export interface Cluster {
  id: string;
  locator: CiteLocator;
  note: number;
}

/**
 * Every citation in a piece, in reading order, each as its note reads it — the
 * position (first, or a later short form) worked out across the whole piece.
 * HTML (`<i>` for titles), which the shipped sanitizer keeps.
 */
export function formatCitations(items: CslItem[], clusters: Cluster[]): string[] {
  if (!clusters.length) return [];
  const engine = config.engine(items.map(withShortTitle), STYLE, 'en-US', 'html');
  const out = engine.rebuildProcessorState(
    clusters.map((c, i) => ({
      citationID: `c${i}`,
      citationItems: [{ id: c.id, ...c.locator }],
      properties: { noteIndex: c.note },
    })),
    'html',
    [],
  );
  const byId = new Map(out.map(([id, , html]) => [id, html]));
  return clusters.map((_, i) => byId.get(`c${i}`) ?? '');
}

/** The bibliography of `ids`, in the style's order; each entry's HTML without its wrapper. */
export function bibliography(items: CslItem[], ids: string[]): string[] {
  if (!ids.length) return [];
  const engine = config.engine(items.map(withShortTitle), STYLE, 'en-US', 'html');
  engine.updateItems(ids);
  const bib = engine.makeBibliography();
  if (!bib) return [];
  return bib[1].map((e) =>
    e
      .trim()
      .replace(/^<div class="csl-entry">/, '')
      .replace(/<\/div>$/, '')
      .trim(),
  );
}

/** How one work reads at `where`: as its first note, as a later one, and in the bibliography — the sheet's preview. */
export function preview(item: CslItem, where: CiteLocator): { first: string; again: string; entry: string } {
  const [first, again] = formatCitations(
    [item],
    [
      { id: item.id, locator: where, note: 1 },
      { id: item.id, locator: where, note: 2 },
    ],
  );
  return { first, again, entry: bibliography([item], [item.id])[0] ?? '' };
}
