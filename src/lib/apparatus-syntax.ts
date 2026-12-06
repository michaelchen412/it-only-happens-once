// Notes and citations in a body — FINDING them (plan 47 · phase C; ADR 0048).
//
// The syntax is Pandoc's, so a body stays portable Markdown:
//   · `^[an aside, with *its own* Markdown]` — an inline note;
//   · `[@work-key]` or `[@work-key, p. 41]` — a citation of a Library work,
//     keyed by the work's slug (or a key it kept through a merge).
//
// ⚠ NO IMPORTS, ON PURPOSE. This is read by the renderer (`apparatus.ts`), by
// every plain-text consumer (`markdown.ts`'s `toPlainText` — ledes, RSS, read
// time — and search's `toPlain`), and by the browser. `lib/markdown.ts` imports
// it, so it must not import `markdown.ts` back.

export type Found =
  | { kind: 'note'; start: number; end: number; text: string }
  | { kind: 'cite'; start: number; end: number; key: string; locator: string };

/*
  Pandoc's key rule: it begins with a letter, a digit or `_`, and punctuation
  (`:.#$%&-+?<>~/`) may only sit INSIDE it — so the full stop in "[@a.b]" is
  the key's, and in "[@ab.]" it is not. `keysCitedIn` (work-types.ts) reads
  keys by the same rule.
*/
const CITE = /^\[@([A-Za-z0-9_](?:[A-Za-z0-9_]|[:.#$%&+?<>~/-](?=[A-Za-z0-9_]))*)(?:,\s*([^\]\n]*?))?\s*\]/;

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
 * backtick spans), and not when escaped (`\^[`, `\[@`), which is how an editor
 * that does not know them writes them: as text.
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

/** Whether a body has a note or a citation at all — the cheap question every reading surface asks first. */
export const hasApparatus = (md: string | null | undefined): boolean =>
  Boolean(md && /\^\[|\[@/.test(md) && findApparatus(md).length);

/**
 * The body without its apparatus, for text that is not the page.
 *
 *   · `'text'`  — the author's sentences only: notes and citations both go.
 *                 A lede, an RSS description, a read time ("counts the text
 *                 only") — an aside's words are not the opening of a piece,
 *                 and a key is nobody's words at all.
 *   · `'words'` — every word a reader can read, notes included, citations
 *                 not. Search's windows: a match inside a note is a match,
 *                 and the window should be able to show it.
 *
 * The space before a citation goes with it, so "as he said [@m]." reads "as
 * he said." and not "as he said .".
 */
export function stripApparatus(md: string, keep: 'text' | 'words' = 'text'): string {
  const found = findApparatus(md);
  if (!found.length) return md;
  let out = '';
  let at = 0;
  for (const f of found) {
    out += md.slice(at, f.start);
    at = f.end;
    if (f.kind === 'cite') out = out.replace(/[ \t]+$/, '');
    else if (keep === 'words') out += ` ${stripApparatus(f.text, 'words')} `;
  }
  return out + md.slice(at);
}
