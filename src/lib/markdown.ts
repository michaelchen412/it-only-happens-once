// Render stored Markdown → HTML for public display.
//
// `fragments.body` and `pages` content are contractually Markdown (data-model
// §4, ADR-0003), authored through the TipTap composer by the single admin
// account. Even so, we sanitize the rendered HTML as defense-in-depth: `marked`
// passes raw HTML through untouched and this output is injected with `set:html`,
// so the whole site's safety shouldn't rest on one uncontrolled sink — a stray
// <script>/onerror/`javascript:` must never reach a reader. Callers wrap the
// output in `.reading` so it picks up the article typography from app.css.
import { Marked, marked, type MarkedExtension, type RendererObject, type Token, type Tokens } from 'marked';
import sanitizeHtml from 'sanitize-html';
import { headingSlugger, headingTextOf } from './book';
import { imageDims } from './essay-image-attrs';
import { countWords, minutesForWords } from './reading';
import { stripApparatus } from './apparatus-syntax';
import { MIN_SEARCH, highlight } from './search-highlight';

marked.setOptions({ gfm: true, breaks: false });

// Allowlist tuned to what `marked` emits from Markdown: prose, links, images,
// code, and tables. Everything else — scripts, iframes, event-handler attrs,
// `javascript:` URLs — is dropped. Image srcs may be remote or data: URIs.
const SANITIZE: sanitizeHtml.IOptions = {
  allowedTags: [...sanitizeHtml.defaults.allowedTags, 'img'],
  allowedAttributes: {
    a: ['href', 'title', 'name', 'target', 'rel'],
    img: ['src', 'alt', 'title', 'width', 'height', 'loading', 'decoding'],
    code: ['class'],
    // The search highlight below, and only that — `allowedClasses` pins the
    // value, so an authored `<mark class="anything-else">` still loses it.
    mark: ['class'],
    // A heading's anchor (`headingIds` below) — the ONE place an `id` survives.
    // Everywhere else it is still dropped: an id is a global name on the page,
    // and the only ones a body may claim are those its own headings were given.
    h1: ['id'],
    h2: ['id'],
    h3: ['id'],
    h4: ['id'],
    h5: ['id'],
    h6: ['id'],
  },
  allowedClasses: { code: ['language-*', 'lang-*'], mark: ['hl'] },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedSchemesByTag: { img: ['http', 'https', 'data'] },
  transformTags: {
    /**
     * A link that opens a new tab hands that tab a `window.opener` back to this
     * page, and the opened site can then navigate its opener somewhere else —
     * reverse tabnabbing. `noopener` severs that reference.
     *
     * ⚠ ONLY WHEN `target` IS SET, and that is the whole shape of this. Markdown
     * cannot emit `target`, so this can only ever fire on raw HTML written into
     * a body — which makes it defense-in-depth exactly like the allowlist above,
     * and means the ordinary link every essay is full of stays untouched rather
     * than carrying an attribute it has no use for.
     *
     * ⚠ `noopener` AND NOT `noreferrer`, WHICH IS A DECISION RATHER THAN AN
     * OMISSION. `noreferrer` additionally strips the `Referer` header, and this
     * site already answers that question one layer up: `src/middleware.ts` sets
     * `Referrer-Policy: strict-origin-when-cross-origin` on every response, on
     * the stated reasoning that a reader arriving at Spotify from a
     * constellation should hand over the origin and not the path. Quietly making
     * a subset of links stricter than the site's own policy would put the answer
     * in two places and let them disagree.
     *
     * Any `rel` the author wrote is kept — this adds to the set rather than
     * replacing it, so `rel="nofollow"` survives with `noopener` beside it.
     */
    a: (tagName, attribs) => {
      if (!attribs.target) return { tagName, attribs };
      const rel = new Set((attribs.rel ?? '').split(/\s+/).filter(Boolean));
      rel.add('noopener');
      return { tagName, attribs: { ...attribs, rel: [...rel].join(' ') } };
    },
    /**
     * Every rendered image loads lazily and decodes off the main thread
     * (plan 43 §5). Essays here run 5,700–14,000 characters, and until
     * 2026-08-18 every photo in one loaded EAGERLY — a phone on a slow
     * connection paid for the last image in a long essay before the first
     * paragraph settled. Markdown cannot say `loading=`, so the `??` matters
     * only for raw-HTML bodies — where an authored `loading="eager"` is kept,
     * which is also the escape hatch if a piece ever leads with its image and
     * that image becomes the LCP.
     *
     * `width`/`height` come out of the URL itself (`?w=&h=` — the uploader
     * writes them, `imageDims` reads them, essay-image-attrs.ts owns the
     * convention): the box is reserved before the bytes arrive, so a long
     * essay stops reflowing as its photos land. Older bodies don't carry the
     * params yet — scripts/backfill-image-dims.mjs adds them, and running it
     * is a production content write that stays Michael's call. Until then
     * those images simply keep today's behaviour, minus the eager loading.
     */
    img: (tagName, attribs) => {
      const out: Record<string, string> = {
        ...attribs,
        loading: attribs.loading ?? 'lazy',
        decoding: attribs.decoding ?? 'async',
      };
      const dims = imageDims(attribs.src);
      if (dims && !attribs.width && !attribs.height) {
        out.width = String(dims.width);
        out.height = String(dims.height);
      }
      return { tagName, attribs: out };
    },
  },
};

export interface RenderOptions {
  /**
   * Treat a lone newline as a line break, the way the notes pile needs.
   *
   * ⚠ OFF for an essay, and that is the whole reason this is an option rather
   * than a setting. In prose a wrapped source line is not a break, and turning
   * every one into a `<br>` would shred fifty imported essays. A **jotting** is
   * the opposite case: its line breaks are its structure, and the pile has to
   * render the plain text typed before the editor was rich exactly as it looks
   * in the box. Both forms land in the same place — a `\`-terminated hard break
   * (what TipTap serializes) renders as one `<br>` either way.
   */
  breaks?: boolean;
  /**
   * Wrap every occurrence of this term in `<mark class="hl">` — the same markup
   * `Highlighted.astro` emits, so a highlighted body and a highlighted
   * attribution read as one result. Below `MIN_SEARCH` it is ignored, which
   * matches the DB filter and the client debounce.
   *
   * ⚠ WHY THIS LIVES INSIDE THE RENDERER AND NOT AFTER IT. The obvious shape is
   * to render first and mark the HTML afterwards, and it is wrong twice over:
   * the offsets you would be slicing at are in ENCODED space, so a match beside
   * an entity cuts `&amp;` in half, and a naive text-node walk has to un-escape
   * and re-escape user text — the one thing `Highlighted` was built never to do
   * ("only the `<mark>` element is real markup"). Marking at the token level
   * keeps both properties: the offsets come from the RAW text, where they are
   * honest, and each segment is escaped on its own, so no author's characters
   * ever pass through a decode step.
   *
   * The cost, stated: a match that straddles a mark boundary — `treat` across
   * `*treat* others` — is two tokens and highlights as neither. That is the
   * same limit every HTML-aware highlighter has, and it fails by showing you an
   * unmarked hit rather than by breaking the markup.
   */
  highlight?: string;
  /**
   * Give each top-level heading an `id` — its name in a link (`#3-inheritance`)
   * and what the reader's contents jump to (plan 47, phase A).
   *
   * ⚠ OPT-IN, FOR AN ESSAY'S BODY. An id is a name on the whole page, and this
   * renderer draws thirty-odd surfaces — a note, a quote, a goal, a check-in —
   * several of them many to a page, where two bodies each with a "Notes"
   * heading would claim one id twice. `PostArticle` is the one surface whose
   * headings are sections a reader navigates, so it is the one that asks.
   *
   * The names are `lib/book.ts`'s, from the same lexer tokens, so an outline
   * row's slug and the rendered heading's id are one string by construction.
   *
   * A LIST names them instead, in order: a chapter rendered on its own page
   * keeps the ids its headings have in the WHOLE piece (`partHeadingIds`), so
   * a section link means one heading wherever it is read. Counted afresh, the
   * fifth "First, the evidence" of a book would be `first-the-evidence` on its
   * chapter's page and `first-the-evidence-5` everywhere else.
   */
  headingIds?: boolean | readonly string[];
}

/** Marked's own escaping rule, applied per segment (see `highlight` above). */
const escapeText = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/**
 * A `text` renderer that marks `term` and otherwise behaves exactly like the
 * stock one — the two guard clauses are Marked v18's own (`Renderer.prototype
 * .text`), and dropping either would swallow every inline child token.
 */
function markingRenderer(term: string): RendererObject {
  return {
    text(token: Tokens.Text | Tokens.Escape): string {
      if ('tokens' in token && token.tokens) return this.parser.parseInline(token.tokens);
      if ('escaped' in token && token.escaped) return token.text;
      return highlight(token.text, term)
        .map((s) => (s.hit ? `<mark class="hl">${escapeText(s.text)}</mark>` : escapeText(s.text)))
        .join('');
    },
  };
}

/** A heading token that has been given its anchor (`HEADING_IDS`). */
type AnchoredHeading = Tokens.Heading & { anchor?: string };

/**
 * Stamps every TOP-LEVEL heading with its slug, then renders the slug as the
 * heading's `id`. ⚠ THE NAMES ARE CHOSEN IN A HOOK, NOT IN THE RENDERER: the
 * slugger is stateful per piece (a second "Notes" is `notes-2`), and a hook
 * runs once per parse with the whole token list in hand, so the state lives
 * and dies inside one call. A renderer keeping it would carry it into the next
 * essay. The heading markup is marked's own (`Renderer.prototype.heading`)
 * plus the attribute — the slug is `[a-z0-9-]` by construction, so it needs no
 * escaping.
 */
function headingIdsFrom(given?: readonly string[]): MarkedExtension {
  return {
    hooks: {
      processAllTokens(tokens: Token[]) {
        const heads = tokens.filter((t): t is AnchoredHeading => t.type === 'heading');
        /*
          ⚠ A GIVEN LIST IS USED ONLY IF IT FITS. It was counted from the
          whole piece's lexing; a chapter's text lexed alone has the same
          top-level headings in the same order, but should that ever not hold,
          counted ids beat ids landing on the wrong headings.
        */
        if (given && given.length === heads.length) heads.forEach((t, i) => (t.anchor = given[i]));
        else {
          const slug = headingSlugger();
          for (const t of heads) t.anchor = slug(headingTextOf(t));
        }
        return tokens;
      },
    },
    renderer: {
      heading(token: AnchoredHeading): string {
        // The slug is `[a-z0-9-]` by construction; a given one is checked here.
        const id = token.anchor && /^[a-z0-9-]+$/.test(token.anchor) ? ` id="${token.anchor}"` : '';
        return `<h${token.depth}${id}>${this.parser.parseInline(token.tokens)}</h${token.depth}>\n`;
      },
    },
  };
}
const HEADING_IDS = headingIdsFrom();

/** Built once: the essay renderer, which is called on every permalink and feed page. */
const anchored = new Marked({ gfm: true, breaks: false }).use(HEADING_IDS);

/** Markdown string → sanitized HTML string (for `set:html`). Empty in → empty out. */
export function renderMarkdown(md: string | null | undefined, opts: RenderOptions = {}): string {
  if (!md || !md.trim()) return '';
  const breaks = opts.breaks ?? false;
  const term = opts.highlight?.trim() ?? '';
  // ⚠ A FRESH INSTANCE PER HIGHLIGHTED CALL, never `marked.use(…)`. `use` is
  // global and permanent: one search would leave its own term marking every
  // essay rendered by every later request this server handles.
  // A list of ids is per call (it is one chapter's), so it gets its own instance.
  const ids = Array.isArray(opts.headingIds)
    ? headingIdsFrom(opts.headingIds as readonly string[])
    : opts.headingIds
      ? HEADING_IDS
      : null;
  const html =
    term.length >= MIN_SEARCH
      ? ((ids ? new Marked({ gfm: true, breaks }).use(ids) : new Marked({ gfm: true, breaks }))
          .use({ renderer: markingRenderer(term) })
          .parse(md, { async: false }) as string)
      : ids === HEADING_IDS
        ? (anchored.parse(md, { async: false, breaks }) as string)
        : ids
          ? (new Marked({ gfm: true, breaks }).use(ids).parse(md, { async: false }) as string)
          : (marked.parse(md, { async: false, breaks }) as string);
  return sanitizeHtml(html, SANITIZE);
}

/**
 * Markdown → a single flat line of plain text — for excerpts, meta descriptions,
 * and word counts. Renders to HTML first (so entities/formatting resolve the same
 * way they will on the page), then strips tags and collapses whitespace. Block
 * boundaries become spaces so paragraphs don't run together.
 */
export function toPlainText(md: string | null | undefined): string {
  /*
    ⚠ THE AUTHOR'S SENTENCES ONLY: notes and citations go (ADR 0048). A
    lede, an RSS description, a meta description and a read time are all
    made here, and none of them is a note's aside or a `[@key]`. Twice over,
    because a body may arrive as written (`^[…]`, `[@…]`) or as a reader's
    page has it after `withApparatus` (its numbered marks — "asked.³" is not
    a word with a 3 in it).
  */
  const html = renderMarkdown(md ? stripApparatus(md, 'text') : md).replace(
    /<sup><a href="#lfn-\d+">\d+<\/a><\/sup>/g,
    '',
  );
  if (!html) return '';
  return html
    .replace(/<\/(p|h[1-6]|li|blockquote|div|pre|tr)>/gi, ' ') // block ends → space
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '') // drop remaining tags
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&rsquo;|&lsquo;/g, "'")
    .replace(/&quot;|&ldquo;|&rdquo;/g, '"')
    .replace(/&hellip;/g, '…')
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * A short plain-text lede from Markdown, cut on a word boundary with an ellipsis.
 * Used for the blog feed cards; `line-clamp` handles the visual trim, so this
 * only needs to supply enough text to fill a few lines.
 */
export function excerpt(md: string | null | undefined, max = 400): string {
  const text = toPlainText(md);
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:—–-]+$/, '') + '…';
}

/** Estimated minutes to read a Markdown body, at ~220 wpm (min 1). The rule
 *  itself lives in ./reading, dependency-free, so the writing composer's live
 *  gauge can share it without pulling this module into the client bundle. */
export function readingMinutes(md: string | null | undefined): number {
  return minutesForWords(countWords(toPlainText(md)));
}
