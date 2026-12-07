// Notes and citations in the WRITING sheet — the editor's half of
// `lib/apparatus.ts` (ADR 0048; plan 47 · C3). `mountRichEditor` and
// `mountMiniEditor` take these nodes through their `extensions` option.
//
// THE SYNTAX IS THE PAGE'S: `^[an aside]` and `[@work-key, p. 41]` (Pandoc's),
// read by the same rule the page reads them by (`lib/apparatus-syntax.ts`), so
// what this editor writes is what a reader is shown.
//
// BOTH ARE ATOMS — ONE CHIP IN THE LINE, NOT TEXT YOU TYPE INTO. A citation is
// a pointer at a Library work; typing its key by hand is how a wrong key gets
// in, so it is chosen from the Library (the citing sheet) and shown by its
// author. A note is a sentence or two of its own, and the alternative that
// lost was editing it in place, inline: ProseMirror's inline nodes with
// content are the one place its selection model is unreliable, and a note
// mid-sentence pushing the line apart while you write it is the experience
// Word's inline comments are disliked for. So a note is a chip in the line —
// its number and its first words — and opens to be written, the way a link
// opens its dialog.
import { InputRule, Node, mergeAttributes } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { citeAt, findApparatus, noteAt } from '../lib/apparatus-syntax';
import { chipName, creatorsLine, type LibraryWork } from '../lib/work-types';

// ── How a chip says what it holds ───────────────────────────────────────────

/** A citation chip's words: "Orr, p. 41" — or the key, flagged, when no work has it. */
export function citeLabel(works: Map<string, LibraryWork>, key: string, locator: string): string {
  const w = works.get(key);
  const who = w ? chipName(w.item) : `@${key}?`;
  return locator ? `${who}, ${locator}` : who;
}

/** A note's first words, as plain text: its Markdown's marks dropped, a link its words, a citation its author. */
export function noteExcerpt(works: Map<string, LibraryWork>, md: string): string {
  let named = '';
  let at = 0;
  for (const c of findApparatus(md)) {
    if (c.kind !== 'cite') continue;
    named += md.slice(at, c.start) + citeLabel(works, c.key, c.locator);
    at = c.end;
  }
  return (named + md.slice(at))
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\\([\\`*_[\]])/g, '$1')
    .replace(/[*_`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Every citation in `doc`, in reading order: each chip, and each one written
 * inside a note (at the note's place — the note is what the caret can reach).
 * What the citing sheet's "In this piece" and the rail's Sources count.
 */
export function citationsIn(doc: PMNode): { key: string; pos: number }[] {
  const out: { key: string; pos: number }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'citation') out.push({ key: node.attrs.key as string, pos });
    else if (node.type.name === 'note') {
      for (const c of findApparatus(node.attrs.text as string)) if (c.kind === 'cite') out.push({ key: c.key, pos });
    }
  });
  return out;
}

/** Everything a citation chip shows, from the works as they stand. */
function citeChip(works: Map<string, LibraryWork>, key: string, locator: string) {
  const w = works.get(key);
  return {
    label: citeLabel(works, key, locator),
    title: w
      ? [creatorsLine(w.item), w.item.title, locator].filter(Boolean).join(', ')
      : `No work in the Library is keyed “${key}”`,
    className: `lf-chip lf-chip--cite${w ? '' : ' lf-chip--missing'}`,
  };
}

/**
 * Redraw every chip in `view` from `works` — after a work is added or its facts
 * change in the citing sheet, so "Godin, p. 41" says what the work now says.
 *
 * ⚠ IN THE DOM, NOT BY A TRANSACTION. ProseMirror redraws a node only when
 * the node changes, and these have not (the key is the same key); a no-op
 * attribute write would put a step on the undo stack for nothing. Writing into
 * a leaf chip's own DOM is safe: a node view with no content hole ignores
 * mutations inside it, and the next real redraw renders the same thing from
 * the same works.
 */
export function redrawChips(view: EditorView, works: Map<string, LibraryWork>) {
  view.state.doc.descendants((node, pos) => {
    const dom = view.nodeDOM(pos);
    if (!(dom instanceof HTMLElement)) return;
    if (node.type.name === 'citation') {
      const c = citeChip(works, node.attrs.key as string, node.attrs.locator as string);
      dom.textContent = c.label;
      dom.title = c.title;
      dom.className = `${c.className}${dom.classList.contains('ProseMirror-selectednode') ? ' ProseMirror-selectednode' : ''}`;
    } else if (node.type.name === 'note') {
      const words = noteExcerpt(works, node.attrs.text as string);
      dom.textContent = words || 'Empty note';
      dom.title = words;
    }
  });
}

// ── The nodes ───────────────────────────────────────────────────────────────

export interface ApparatusOptions {
  works: Map<string, LibraryWork>;
  /** Open the editor for the chip at `pos` (a click, or Enter on a selected chip). */
  onEdit: (kind: 'note' | 'citation', pos: number) => void;
  /** `[@` was typed: pick a work to cite, at the caret. */
  onCite: () => void;
  /** `^[` was typed: write a new note, at the caret. */
  onNote: () => void;
}

/** Enter on a selected chip opens it; a chip is otherwise an unbroken thing the caret steps over. */
function editSelected(type: string, kind: 'note' | 'citation', onEdit: ApparatusOptions['onEdit']) {
  return ({ editor }: { editor: { state: { selection: unknown } } }) => {
    const sel = editor.state.selection;
    if (!(sel instanceof NodeSelection) || sel.node.type.name !== type) return false;
    onEdit(kind, sel.from);
    return true;
  };
}

export const Citation = Node.create<ApparatusOptions>({
  name: 'citation',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addOptions: () => ({ works: new Map(), onEdit: () => {}, onCite: () => {}, onNote: () => {} }),
  addAttributes: () => ({
    key: { default: '' },
    locator: { default: '' },
  }),
  parseHTML: () => [
    {
      tag: 'span[data-cite]',
      getAttrs: (el) => ({ key: el.getAttribute('data-cite') ?? '', locator: el.getAttribute('data-locator') ?? '' }),
    },
  ],
  renderHTML({ node, HTMLAttributes }) {
    const { key, locator } = node.attrs as { key: string; locator: string };
    const c = citeChip(this.options.works, key, locator);
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        'data-cite': key,
        'data-locator': locator,
        class: c.className,
        title: c.title,
      }),
      c.label,
    ];
  },
  markdownTokenizer: {
    name: 'citation',
    level: 'inline',
    start: (src: string) => src.indexOf('[@'),
    tokenize: (src: string) => {
      const m = citeAt(src);
      return m ? { type: 'citation', ...m } : undefined;
    },
  },
  parseMarkdown: (token) => ({
    type: 'citation',
    attrs: { key: (token as { key?: string }).key ?? '', locator: (token as { locator?: string }).locator ?? '' },
  }),
  renderMarkdown: (node) => {
    const { key, locator } = (node.attrs ?? {}) as { key: string; locator: string };
    return `[@${key}${locator ? `, ${locator}` : ''}]`;
  },
  addInputRules() {
    return [
      new InputRule({
        find: /\[@$/,
        handler: ({ range, chain }) => {
          chain().deleteRange(range).run();
          // After the transaction: the picker must insert at the caret as it
          // stands once "[@" is gone, not where it was.
          queueMicrotask(() => this.options.onCite());
        },
      }),
    ];
  },
  addKeyboardShortcuts() {
    return { Enter: editSelected(this.name, 'citation', this.options.onEdit) };
  },
});

export const Note = Node.create<ApparatusOptions>({
  name: 'note',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addOptions: () => ({ works: new Map(), onEdit: () => {}, onCite: () => {}, onNote: () => {} }),
  addAttributes: () => ({ text: { default: '' } }),
  parseHTML: () => [{ tag: 'span[data-note]', getAttrs: (el) => ({ text: el.getAttribute('data-note') ?? '' }) }],
  renderHTML({ node, HTMLAttributes }) {
    const text = (node.attrs as { text: string }).text;
    const words = noteExcerpt(this.options.works, text);
    // The number is a CSS counter (`.lf-chip--note::before`), so it renumbers
    // as notes are added, moved or cut, with nothing here to keep in step.
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        'data-note': text,
        class: 'lf-chip lf-chip--note',
        title: words,
      }),
      words || 'Empty note',
    ];
  },
  markdownTokenizer: {
    name: 'note',
    level: 'inline',
    start: (src: string) => src.indexOf('^['),
    tokenize: (src: string) => {
      const m = noteAt(src);
      return m ? { type: 'note', ...m } : undefined;
    },
  },
  parseMarkdown: (token) => ({ type: 'note', attrs: { text: (token as { text?: string }).text ?? '' } }),
  renderMarkdown: (node) => `^[${(node.attrs as { text: string }).text}]`,
  addInputRules() {
    return [
      new InputRule({
        find: /\^\[$/,
        handler: ({ range, chain }) => {
          chain().deleteRange(range).run();
          queueMicrotask(() => this.options.onNote());
        },
      }),
    ];
  },
  addKeyboardShortcuts() {
    return { Enter: editSelected(this.name, 'note', this.options.onEdit) };
  },
});

/** Both nodes, for one editor. A note's own editor takes only `Citation` — a note in a note is not a thing. */
export function apparatusNodes(opts: ApparatusOptions, notes = true) {
  return [Citation.configure(opts), ...(notes ? [Note.configure(opts)] : [])];
}
