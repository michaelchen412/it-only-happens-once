# 0047 — The editors' Markdown is TipTap's own, held to the page

Status: **Accepted** *(2026-12-06)*
Date: 2026-12-06

Supersedes the **Markdown package** in [ADR 0006](0006-composer-editor-tiptap.md).
The rest of 0006 (TipTap, a fixed toolbar, a `.reading` surface, `body` stays
Markdown) still stands.

## Context

ADR 0006 read and wrote Markdown through `tiptap-markdown` 0.9, and named the
risk: *"a community dependency … `body` remains portable Markdown if we ever
replace it."* Plan 47's notes and citations (`^[…]`, `[@key]`) are inline
syntax with nodes of their own, and TipTap now has a Markdown API of its own
(`@tiptap/markdown`: `parseMarkdown`, `renderMarkdown`, `markdownTokenizer` on
each node). The old package sat outside that API, and read Markdown with
`markdown-it` while the site renders with `marked`, so the editor and the page
were two parsers agreeing by luck.

Plan 47 asked for the swap as *"a fidelity check over every body, not a feel
question."* So it was checked before anything wrote: all 231 Markdown bodies in
the building (essays, notes, quotes, versions, constellation and set
descriptions, log entries, goals, the About page), each loaded into the old
editor and the new one in a browser, both results rendered by the site's
renderer and compared, plus thirty hand-made edge cases. Read-only throughout.

Out of the box the new package would have damaged real bodies on their next
save:
- every loose list in seven published essays would have lost its spacing;
- one essay's quoted attribution, `\- Seth Godin`, would have become a bullet;
- an underlined link would have printed `++` on the page;
- two hard breaks in a row in a log entry would have become two paragraphs.

In the short-form editors it would have erased content outright: a body
holding a heading or a list that the editor has no node for would have opened
empty.

## Decision

**The editors read and write Markdown with `@tiptap/markdown`, through one
house layer (`scripts/editor-markdown.ts`) that holds it to what the page
renders. Nothing else configures Markdown.**

1. **Each editor parses with its own `Marked`, and it is the site's.** The
   package otherwise reconfigures the one global `marked`, so two editors on a
   page (a goal's *why* without `breaks`, its notes with) overwrote each other.
   It is the `marked` `lib/markdown.ts` renders with, so the editor and the page
   read a body with the same lexer.
2. **A string given to an editor is Markdown.** The package reads a string as
   HTML unless each call says otherwise; this building has some thirty
   `setContent(body)` calls, and one omission would have read a stored body as
   HTML and saved it back. The default is the editor's, not the call site's.
3. **What the page shows is what is kept.** Each difference the check found
   is fixed at a public seam (a node's own `parseMarkdown`/`renderMarkdown`,
   the manager's `parse`/`serialize`) and pinned by a unit test
   (`src/tests/editor-markdown.test.ts`):
   - a list keeps its spacing (`tight`), as the old editor did;
   - a line of prose that looks like a block is escaped;
   - a hard break is `\` + newline, and none ends a paragraph;
   - underline is `<u>`, and `++` is not underline;
   - an entity is its character;
   - a soft line break is a space where `breaks` is off;
   - an image is never inside a paragraph;
   - blank lines are not empty paragraphs, and empty paragraphs are not saved;
   - an editor reads what it cannot hold as paragraphs, never as nothing.
4. **The clipboard speaks Markdown, as it did.** Plain text pasted is parsed
   as Markdown (⇧ pastes it as text); a copy from an essay puts Markdown on the
   clipboard.

## Consequences

- **After the fixes, the check found no difference a reader can see.**
  - All 231 bodies are stable over two round trips.
  - Every heading's id, every plain-text excerpt and every read time is
    unchanged.
  - Nine bodies render differently only in whitespace that HTML collapses.
  - The essay whose image and caption share a line renders the caption as its
    own paragraph, which is what the editor already showed.
- **Stored text changes on a piece's next save, and the page does not.** The
  package escapes more than the old one did (`snake\_case`, `&amp;`), and a
  bare URL is written `[url](url)`. Both render exactly as before. Reaching into
  the package's private escaping to avoid this was rejected (below).
- **The editor now agrees with the page where the old one did not.** A single
  `~tilde~` is strikethrough in the editor, as `marked` always rendered it, and
  a run of spaces is kept rather than collapsed.
- **A short-form editor turns structure it cannot hold into paragraphs.** A
  quote that holds a list opens as one paragraph per item, where the old
  editor ran the items together.
- **An upgrade of `@tiptap/markdown` is a fidelity question again.** The layer
  replaces the package's `onBeforeCreate` (to put its own manager in), and
  relies on the list tokenizers' output. The unit tests are the guard: a
  change that breaks a fix fails a named test.

## Alternatives

- **Keep `tiptap-markdown`.** It worked. It cannot carry step 5's nodes
  through TipTap's own API, and it parses with a different library from the
  page.
- **`contentType: 'markdown'` at every call site.** Correct on the day it is
  written, and one forgotten option from reading a body as HTML.
- **Accept the package’s tight lists.** Seven published essays would have changed
  spacing on their next save, without anyone touching a list.
- **Hard breaks as two trailing spaces** (the package's default). Two in a row
  leave a line of only spaces, which Markdown reads as a blank line; and
  trailing spaces are the one spelling a trimmer erases.
- **Override the package's private text escaping** to keep the stored text
  closer to the old. It would buy a tidier raw body at the cost of depending
  on internals that are free to change in any release, for no difference on
  the page.
