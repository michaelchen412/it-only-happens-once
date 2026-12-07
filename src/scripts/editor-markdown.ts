// The editors' Markdown layer (`@tiptap/markdown`, plan 47 phase C). Every
// editor in the building stores Markdown, and this file is what makes that true
// — `rich-editor.ts` mounts it; nothing else configures Markdown.
//
// It replaced the community `tiptap-markdown` 0.9 (ADR 0047), which read
// Markdown with `markdown-it` — not the `marked` the page renders with — and
// sat outside TipTap's own Markdown API, the one plan 47's notes and citations
// are written against. The swap was held to a fidelity check rather than a
// feel: every stored body in the building (233 of them, 2026-12-06) was
// loaded into the old editor and the new one, and each
// difference that a reader or the editor could see is answered below, where it
// is fixed. What was let through is in "Accepted" at the foot of this comment.
//
// ⚠ EVERY PROBLEM WAS FIXED AT A PUBLIC SEAM — a node's own `renderMarkdown` or
// `parseMarkdown`, an option, `MarkdownManager.parse`/`serialize` — never by
// reaching into the manager's private methods, so an upgrade of the package
// breaks loudly in a type or a test, not quietly in a body.
//
// Accepted, because the page cannot tell:
//   · inline escaping is the package's, and wider than the old one: `snake\_case`,
//     `Tom &amp; Jerry`. Both render exactly as before; only the stored text
//     reads differently, and only after the next save of that piece.
//   · a bare URL becomes `[url](url)` — the page autolinked it anyway (GFM), and
//     now the editor shows the link the reader gets.
//   · `~one tilde~` is strikethrough in the editor, as it always was on the page.
//   · runs of spaces inside a line are kept, not collapsed; HTML collapses them.
import {
  Extension,
  getSchema,
  type AnyExtension,
  type Editor,
  type JSONContent,
  type MarkdownParseHelpers,
  type MarkdownParseResult,
} from '@tiptap/core';
import HardBreak from '@tiptap/extension-hard-break';
import { BulletList, OrderedList } from '@tiptap/extension-list';
import Paragraph from '@tiptap/extension-paragraph';
import Underline from '@tiptap/extension-underline';
import { Markdown, MarkdownManager } from '@tiptap/markdown';
import { Fragment, Slice, type Node as PMNode, type Schema } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Marked } from 'marked';

type ManagerOptions = NonNullable<ConstructorParameters<typeof MarkdownManager>[0]>;
type MarkedOption = NonNullable<ManagerOptions['marked']>;

/**
 * The StarterKit nodes this file replaces with its own. Spread into
 * `StarterKit.configure(…)` beside `editorMarkdown(…)`, or the schema has two
 * of each.
 */
export const REPLACED_BY_EDITOR_MARKDOWN = {
  paragraph: false,
  hardBreak: false,
  underline: false,
  bulletList: false,
  orderedList: false,
} as const;

export interface EditorMarkdownOptions {
  /** A lone newline is a hard break — the editor's half of `renderMarkdown`'s `breaks`. */
  breaks: boolean;
  /** Copying puts Markdown on the clipboard's plain text, not the bare words. */
  copyAsMarkdown?: boolean;
  /** Bullet and numbered lists exist in this editor (`mountMiniEditor`'s `lists`). */
  lists?: boolean;
  /**
   * This editor has no headings, quotations, code blocks or rules (the
   * `mountMiniEditor` tier). Markdown that holds them is read as paragraphs.
   */
  plain?: boolean;
}

/**
 * ⚠ EVERY EDITOR PARSES WITH ITS OWN `Marked`, never the module's shared one.
 * Left to itself `@tiptap/markdown` calls `setOptions` on the one global
 * `marked`, so on a page with two editors — the goal sheet's *why*
 * (`breaks: false`) beside its notes (`breaks: true`), the About builder's four
 * — whichever mounted last decided how the other read a newline. The global is
 * also where every editor's tokenizers would have piled up, once per mount.
 *
 * And it is the SITE's `marked` (the one `lib/markdown.ts` renders with), not
 * the copy `@tiptap/markdown` brings: the editor reading a body with the lexer
 * the page will use is the point of storing Markdown at all. The package uses
 * five members of it (`Lexer`, `defaults`, `lexer`, `setOptions`, `use`), all on
 * a `Marked` instance; the cast is only because its type names the default
 * export of its own copy.
 */
function markedFor(breaks: boolean): MarkedOption {
  return new Marked({ gfm: true, breaks }) as unknown as MarkedOption;
}

// ── Reading ─────────────────────────────────────────────────────────────────

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
let decoder: HTMLTextAreaElement | null = null;
/** One entity → its character. A `<textarea>` knows every named one, and runs nothing. */
function decodeEntity(entity: string): string {
  const m = /^&#(x[\da-f]+|\d+);$/i.exec(entity);
  if (m) {
    const code = m[1][0].toLowerCase() === 'x' ? parseInt(m[1].slice(1), 16) : parseInt(m[1], 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '�';
  }
  if (typeof document === 'undefined') return NAMED[entity.slice(1, -1)] ?? entity;
  decoder ??= document.createElement('textarea');
  decoder.innerHTML = entity;
  return decoder.value;
}

/**
 * ⚠ AN ENTITY IS ITS CHARACTER. The package decodes only the four it writes
 * (`&amp;` `&lt;` `&gt;` `&quot;`), so `&copy;` or `&nbsp;` in a stored or
 * pasted body arrived in the editor as those letters — and was saved back as
 * `&amp;copy;`, which prints them on the page where `©` had been.
 */
const Entities = Extension.create({
  name: 'markdownEntities',
  // The handler is found by token name, which is the extension's name unless
  // this says otherwise — and a token with no handler is silently dropped.
  markdownTokenName: 'htmlEntity',
  markdownTokenizer: {
    name: 'htmlEntity',
    level: 'inline',
    start: (src: string) => src.indexOf('&'),
    tokenize: (src: string) => {
      const m = /^&(?:#x[\da-f]{1,6}|#\d{1,7}|[a-z][a-z\d]{1,31});/i.exec(src);
      if (!m) return undefined;
      const text = decodeEntity(m[0]);
      return text === m[0] ? undefined : { type: 'htmlEntity', raw: m[0], text };
    },
  },
  parseMarkdown: (token) => ({ type: 'text', text: token.text ?? '' }),
});

/**
 * What the lexer reads and the editor must not hold, set right in one pass
 * over the parsed document:
 *
 * ⚠ 1. A SOFT LINE BREAK IS A SPACE where `breaks` is off. The package keeps the
 * newline inside the text, and the editor (which shows whitespace as it is)
 * then drew a line break that the page — and the old editor — never did.
 *
 * ⚠ 2. A BLOCK INSIDE A PARAGRAPH IS LIFTED OUT. `![…](…)` with text on the same
 * line parses as one paragraph holding an image — but an image is a block here
 * (`inline: false`), so that document is invalid, and ProseMirror's behaviour on
 * an invalid document is undefined. One essay in the corpus has exactly this
 * (an image and its caption on one line); the old editor split them, as this does.
 *
 * ⚠ 3. NO EMPTY PARAGRAPHS FROM BLANK LINES. Extra blank lines in a body are
 * nothing on the page, and the package turned them into empty paragraphs — gaps
 * in the editor that the reader never sees. (The reverse is `renderMarkdown`
 * below: an empty paragraph written in the editor is not saved.)
 */
function normalize(doc: JSONContent, breaks: boolean, schema: Schema): JSONContent {
  const isBlock = (type: string | undefined) => !!type && schema.nodes[type] != null && !schema.nodes[type].isInline;
  const isEmptyPara = (n: JSONContent) =>
    n.type === 'paragraph' && !(n.content ?? []).some((c) => c.type !== 'text' || (c.text ?? '').trim() !== '');

  const walk = (node: JSONContent, inCode: boolean): JSONContent[] => {
    if (node.type === 'text') {
      const code = inCode || (node.marks ?? []).some((m) => m.type === 'code');
      if (breaks || code || !node.text?.includes('\n')) return [node];
      return [{ ...node, text: node.text.replace(/[ \t]*\n[ \t]*/g, ' ') }];
    }
    const kids = (node.content ?? []).flatMap((c) => walk(c, inCode || node.type === 'codeBlock'));
    if (node.type === 'paragraph' && kids.some((k) => isBlock(k.type))) {
      const out: JSONContent[] = [];
      let run: JSONContent[] = [];
      const flush = () => {
        if (run.some((k) => k.type !== 'text' || (k.text ?? '').trim() !== '')) out.push({ ...node, content: run });
        run = [];
      };
      for (const k of kids) {
        if (isBlock(k.type)) {
          flush();
          out.push(k);
        } else run.push(k);
      }
      flush();
      return out;
    }
    if (!node.content) return [node];
    const content =
      node.type === 'doc' || node.type === 'blockquote'
        ? kids.filter((k) => !isEmptyPara(k)).length
          ? kids.filter((k) => !isEmptyPara(k))
          : kids.slice(0, 1)
        : kids;
    return [{ ...node, content }];
  };
  return walk(doc, false)[0] ?? doc;
}

class EditorMarkdownManager extends MarkdownManager {
  constructor(
    options: ManagerOptions,
    private readonly breaks: boolean,
    private readonly schema: Schema,
  ) {
    super(options);
  }

  override parse(markdown: string): JSONContent {
    return normalize(super.parse(markdown), this.breaks, this.schema);
  }

  /** No trailing blank lines: a stored body ends where its last word does, as it always has. */
  override serialize(docOrContent: JSONContent): string {
    return super.serialize(docOrContent).replace(/\n+$/, '');
  }
}

/**
 * ⚠ WHAT AN EDITOR CANNOT HOLD, IT READS AS PARAGRAPHS — NEVER AS NOTHING. The
 * package drops a token no node claims, text and all: a quote whose body held a
 * list, opened in the quote's editor (which has none), opened EMPTY, and the
 * next save would have written that. The old editor kept the words and lost
 * only the shape, which is what these do. A rule has no words, and is dropped.
 */
type Tok = { type?: string; text?: string; tokens?: Tok[]; items?: { tokens?: Tok[] }[] };
type ParseHelpers = MarkdownParseHelpers;
const inlineOf = (t: Tok, h: ParseHelpers) => h.parseInline((t.tokens ?? []) as never);
const linesOf = (text: string): JSONContent[] =>
  text
    .split('\n')
    .flatMap((line, i) => [...(i ? [{ type: 'hardBreak' }] : []), ...(line ? [{ type: 'text', text: line }] : [])]);
const asParagraphs = (name: string, parse: (t: Tok, h: ParseHelpers) => JSONContent[]) =>
  Extension.create({
    name: `markdownPlain_${name}`,
    markdownTokenName: name,
    parseMarkdown: (token, h) => parse(token as Tok, h),
  });
const blocksOf = (tokens: Tok[] | undefined, h: ParseHelpers): JSONContent[] =>
  (tokens ?? []).flatMap((t) =>
    t.type === 'text'
      ? [{ type: 'paragraph', content: inlineOf(t, h) }]
      : (h.parseChildren([t] as never) as JSONContent[]),
  );
const PLAIN = [
  asParagraphs('heading', (t, h) => [{ type: 'paragraph', content: inlineOf(t, h) }]),
  asParagraphs('blockquote', (t, h) => blocksOf(t.tokens, h)),
  asParagraphs('code', (t) => [{ type: 'paragraph', content: linesOf(t.text ?? '') }]),
  asParagraphs('hr', () => []),
];
const PLAIN_LISTS = [asParagraphs('list', (t, h) => (t.items ?? []).flatMap((item) => blocksOf(item.tokens, h)))];

/**
 * The manager an editor reads and writes with, built from its extensions. The
 * editor builds it in `onBeforeCreate`; the unit tests build it here, with no
 * editor and no DOM (`src/tests/editor-markdown.test.ts`).
 */
export function markdownManager(extensions: AnyExtension[], breaks: boolean, schema = getSchema(extensions)) {
  return new EditorMarkdownManager({ marked: markedFor(breaks), extensions }, breaks, schema);
}

// ── Writing ─────────────────────────────────────────────────────────────────

/**
 * ⚠ A LINE OF PROSE THAT LOOKS LIKE A BLOCK IS ESCAPED. The package escapes
 * inline syntax only, so a paragraph line beginning `- `, `# `, `> ` or
 * `1986. ` was saved bare and came back as a list, a heading, a quotation — one
 * published essay's attribution, `\- Seth Godin` inside a blockquote, would have
 * become a bullet on its next save. Lines start at the paragraph's start and
 * after each hard break; that is all this needs to see. `*`, `_`, `` ` `` and
 * `~` are already escaped wherever they stand.
 *
 * Leading spaces and tabs go: the page never shows them (CommonMark strips
 * them), and four of them would turn the line into a code block.
 */
function escapeLineStart(line: string): string {
  return line
    .replace(/^[ \t]+/, '')
    .replace(/^(#{1,6})(?=[ \t]|$)/, '\\$1')
    .replace(/^([-+])(?=[ \t]|$)/, '\\$1')
    .replace(/^>/, '\\>')
    .replace(/^(\d{1,9})([.)])(?=[ \t]|$)/, '$1\\$2')
    .replace(/^(=+|-+)[ \t]*$/, '\\$1');
}

const EditorParagraph = Paragraph.extend({
  /**
   * An empty paragraph is not written (see `normalize` 3 for the way back in),
   * and nor is a hard break at a paragraph's end, which would print its `\`.
   * Both are what the old serializer did.
   */
  renderMarkdown: (node, h) => {
    const content = node.content ?? [];
    if (!content.length) return '';
    return h
      .renderChildren(content)
      .replace(/(?:\\\n)+$/, '')
      .split('\n')
      .map(escapeLineStart)
      .join('\n');
  },
});

/**
 * ⚠ A HARD BREAK IS `\` + NEWLINE, not two trailing spaces. Two breaks in a row
 * written as spaces leave a line of nothing but spaces — which Markdown reads as
 * a blank line, so a `<br><br>` in a log entry came back as two paragraphs.
 * Spaces are also the one spelling that anything trimming a line erases.
 */
const EditorHardBreak = HardBreak.extend({
  renderMarkdown: () => '\\\n',
});

/**
 * ⚠ UNDERLINE IS `<u>…</u>`, the HTML the site's renderer allows. The package
 * writes `++…++`, which the page prints as plus signs; it also reads `++` as
 * underline, so `C++ and C++` came back half underlined. That tokenizer is
 * switched off (`null`, because an `undefined` field falls through to the
 * parent's); `<u>` arrives as HTML, which the package parses through the schema.
 */
const EditorUnderline = Underline.extend({
  markdownTokenizer: null as unknown as undefined,
  renderMarkdown: (node, h) => `<u>${h.renderChildren(node)}</u>`,
});

/**
 * ⚠ A LIST KEEPS ITS SPACING. A loose list (blank lines between its items)
 * renders each item as a paragraph, with a paragraph's margin; a tight one
 * does not, and on the page the two look nothing alike. The package writes
 * every list tight, so seven published essays would have lost their spacing on
 * their next save. The old editor kept a `tight` attribute; so does this, read
 * from the list (`loose` from `marked`, or a blank line in the list's own text
 * where a list tokenizer gives none) and written back as it was. A list made in
 * the editor is tight, as before.
 */
const tight = {
  tight: {
    default: true,
    parseHTML: (el: HTMLElement) => el.getAttribute('data-tight') === 'true' || !el.querySelector('p'),
    renderHTML: (attrs: { tight?: boolean }) => (attrs.tight ? { 'data-tight': 'true' } : {}),
  },
};
type ListToken = { loose?: boolean; raw?: string };
const isTight = (token: ListToken) =>
  typeof token.loose === 'boolean' ? !token.loose : !/\n[ \t]*\n/.test((token.raw ?? '').trimEnd());
/**
 * The list's spacing, on what the package's own list parser made.
 *
 * ⚠ THAT PARSER IS REACHED THROUGH `this.parent`, NOT `BulletList.config`. The
 * package calls `parseMarkdown` bound to the extension (`name`, `options`,
 * `storage`, `parent`) and its own parsers are entitled to use that `this`;
 * lifting one off `.config` and calling it bare passes `this` as undefined.
 * @tiptap 3.35 typed that binding, and the bare call stopped compiling.
 */
const keepingTight = (out: MarkdownParseResult, token: ListToken): MarkdownParseResult =>
  out && !Array.isArray(out) && 'type' in out && out.type
    ? { ...out, attrs: { ...out.attrs, tight: isTight(token) } }
    : out;
const renderList = (node: JSONContent, h: { renderChildren: (n: JSONContent[], sep?: string) => string }) =>
  node.content ? h.renderChildren(node.content, node.attrs?.tight === false ? '\n\n' : '\n') : '';

const EditorBulletList = BulletList.extend({
  addAttributes() {
    return { ...this.parent?.(), ...tight };
  },
  parseMarkdown(token, helpers) {
    return keepingTight(this.parent!(token, helpers), token);
  },
  renderMarkdown: renderList,
});

const EditorOrderedList = OrderedList.extend({
  addAttributes() {
    return { ...this.parent?.(), ...tight };
  },
  parseMarkdown(token, helpers) {
    return keepingTight(this.parent!(token, helpers), token);
  },
  renderMarkdown: renderList,
});

// ── The editor's side ───────────────────────────────────────────────────────

/**
 * ⚠ A STRING GIVEN TO THE EDITOR IS MARKDOWN. `@tiptap/markdown` parses a
 * string as HTML unless each call says `contentType: 'markdown'`, and this
 * building has some thirty `setContent(body)` calls across its sheets. One that
 * forgot would read a stored body as HTML — its newlines gone, its `**` literal —
 * and the next autosave would write that back. The alternative that lost was
 * the option at every call site: right today, and one omission from silent
 * damage. Here it is a property of the editor, as it was under `tiptap-markdown`.
 * A caller that means HTML says `contentType: 'html'`.
 */
const asMarkdown = <O extends { contentType?: 'json' | 'html' | 'markdown' }>(value: unknown, options?: O) =>
  typeof value === 'string' && !options?.contentType ? { ...options, contentType: 'markdown' as const } : options;

function markdownExtension(breaks: boolean) {
  return Markdown.extend({
    addCommands() {
      const parent = this.parent!();
      return {
        setContent: (content, options) => parent.setContent!(content, asMarkdown(content, options)),
        insertContent: (value, options) => parent.insertContent!(value, asMarkdown(value, options)),
        insertContentAt: (position, value, options) =>
          parent.insertContentAt!(position, value, asMarkdown(value, options)),
      };
    },
    /**
     * The package's own `onBeforeCreate`, with this file's manager in place of
     * its own — the one way to have every parse go through `normalize`,
     * including the editor's initial content, which is parsed here and nowhere
     * else.
     */
    onBeforeCreate() {
      const manager = markdownManager(this.editor.extensionManager.baseExtensions, breaks, this.editor.schema);
      this.storage.manager = manager;
      this.editor.markdown = manager;
      this.editor.getMarkdown = () => manager.serialize(this.editor.getJSON());
      const { content, contentType } = this.editor.options;
      if (contentType !== 'markdown' || typeof content !== 'string') return;
      const json = manager.parse(content);
      if (json.content?.length) this.editor.options.content = json;
    },
  });
}

/**
 * ⚠ THE CLIPBOARD SPEAKS MARKDOWN, both ways, as it did. `@tiptap/markdown`
 * has no clipboard handling at all, so without this a paste of `**bold**` from
 * a text file lands as asterisks, and a copy out of an essay is its bare words.
 *
 * Paste: plain text (and only plain text — a paste that brought HTML keeps it)
 * is parsed as Markdown with the editor's own rules, then opened as far as it
 * will go, so a single line joins the paragraph it lands in. ⇧ held down is
 * ProseMirror's "paste as plain text", and is left to it.
 */
function clipboard(editor: Editor, copyAsMarkdown: boolean) {
  return new Plugin({
    key: new PluginKey('editorMarkdownClipboard'),
    props: {
      // ProseMirror falls back to its own plain-text paste when this returns
      // nothing (`someProp` takes the first truthy answer); the type does not
      // say so, hence the cast.
      clipboardTextParser: (text, _$context, plain) => {
        if (plain || !editor.markdown) return null as unknown as Slice;
        try {
          const doc = editor.schema.nodeFromJSON(editor.markdown.parse(text));
          return Slice.maxOpen(doc.content);
        } catch {
          return null as unknown as Slice;
        }
      },
      clipboardTextSerializer: copyAsMarkdown ? (slice) => serializeFragment(editor, slice.content) : undefined,
    },
  });
}

export function editorMarkdown(opts: EditorMarkdownOptions) {
  return [
    markdownExtension(opts.breaks),
    Entities,
    EditorParagraph,
    EditorHardBreak,
    EditorUnderline,
    ...(opts.lists === false ? (opts.plain ? PLAIN_LISTS : []) : [EditorBulletList, EditorOrderedList]),
    ...(opts.plain ? PLAIN : []),
    Extension.create({
      name: 'editorMarkdownClipboard',
      addProseMirrorPlugins() {
        return [clipboard(this.editor, opts.copyAsMarkdown ?? false)];
      },
    }),
  ];
}

/**
 * Markdown for a run of nodes that is not the editor's document — a chapter
 * held aside, the book joined back together, a copied slice. A run that starts
 * inline (a copy inside one paragraph) is a paragraph's worth of it.
 */
export function serializeFragment(editor: Editor, content: Fragment | PMNode): string {
  const nodes = content instanceof Fragment ? content : content.content;
  const json = (nodes.toJSON() as JSONContent[] | null) ?? [];
  const blocks = nodes.firstChild?.isInline ? [{ type: 'paragraph', content: json }] : json;
  return editor.markdown!.serialize({ type: 'doc', content: blocks });
}
