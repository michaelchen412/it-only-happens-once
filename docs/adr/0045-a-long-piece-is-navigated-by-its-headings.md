# 0045 — A long piece is navigated by its headings

Status: **Accepted** *(2026-12-05)*
Date: 2026-12-05

## Context

Michael began writing long, research-heavy pieces: *A Manifesto for Practical
Empathy* (about 3,000 words in six sections) now, and a book later. In his
words: *"there's no way for me to jump from place to place, whether I'm editing
or I'm reading."*

The rest of the corpus points the other way. 58 of the 59 published essays have
no headings at all, so anything that adds structure to every piece adds chrome
to essays that have no structure to show.

The answers were found by use rather than argument. A dev-only bench was built
in the real app and shell (plan 47, `docs/plans/47-the-long-form-lab.md`;
`/admin/lab/long-form` for the writer, `/lab/long-form` for the reader). Michael
worked in it on the manifesto and on a generated 60,000-word book, and kept one
variant of each question. Most of the alternatives below were built and felt,
not just imagined. That record lives in a git-ignored plan, and this ADR exists
so the reasoning outlives it.

## Decision

**A piece's structure is its headings, and only its headings. The outline is
derived from them on every change, and never stored.** There is one outline
with one set of rules, and it is drawn for a writer in the writing sheet and
for a reader on the permalink and in the Reader sheet.

1. **Derived and never stored.** The headings already are the structure, and a
   second copy would be a second thing to keep in step with the words. Depth is
   relative: the shallowest heading the piece actually uses is the top level,
   whatever its number. The manifesto starts at H3, and "H2 is a section"
   would have indented all six of its rows for no reason. One slugger
   (`lib/book.ts`) names both the rendered heading ids and the outline's rows,
   so a row and its anchor cannot disagree. Ids that the page's own chrome uses
   are reserved, and a test guards them.
2. **One set of rules for both readers and the writer**
   (`scripts/outline-tree.ts`, `styles/outline.css`):
   - **The tree shows the path to where you are.** Every heading above the
     current one is open, and so is the current one, which shows its children
     one level deep. Moving into another branch folds the one you left. A
     triangle opens a branch as a peek, which lasts until your next jump.
   - **The highlight follows where you are reading.** That is the scroll, at a
     line a fifth of the way down, not the caret.
   - **A jump takes about the same quarter-second however far it goes.** It
     jumps most of the way instantly and glides the last stretch, then a brief
     wash marks where you landed.
3. **A reader is shown nothing they did not ask for.** Contents exist only from
   five headings up (`MIN_CONTENTS`). They sit behind one icon beside the read
   time, in the header that scrolls away; back-to-top is the way back to it. On
   a desktop the icon opens a rail that stays open, and folds, and is remembered
   for that visit to that piece. On a phone it opens a sheet from the side. The
   permalink and the Reader sheet behave the same way.
4. **A writer's column arrives with the first heading, and no hint comes
   before it.** The writing sheet widens to the left by exactly the column, and
   the text does not move. The column holds:
   - **Find within the piece.** It uses the house's search rule
     ([`search.md`](../search.md)).
   - **Section moves.** You can move a section with everything under it. A
     section may only go in front of a heading at its own level or above, or
     at the very end. Its level never changes.
   - **Focus.** Every other section folds to its heading.

   An H4 button is added to this sheet's toolbar.
5. **Only an edit touches the document, and an edit is one transaction.** A
   section move is a delete and an insert in a single transaction, so ⌘Z undoes
   the whole move, and the sheet autosaves it like a keystroke. Find, the tree
   and Focus only read the document and paint over it: find uses the CSS Custom
   Highlight API, and Focus uses a generated stylesheet. The shared
   `mountRichEditor` gains no plugin for them.

This binds any future surface that shows a piece's structure, including
chapters read a page at a time and a piece's notes. It uses this outline and
these rules, not a second outline with its own.

## Consequences

- **Essays without headings are untouched.** On both the reading and writing
  side they look exactly as they did; there is no reserved gap and no
  suggestion to add a heading.
- **A renamed heading breaks links to it.** Its anchor (`#every-system-is-made-of-people`)
  is its text. A numbered anchor would survive a rename but break when a
  section moves, and moving sections is now one keystroke.
- **Heading ids are an essay feature, not a renderer default.**
  `renderMarkdown(md, { headingIds: true })` is opt-in, and only `PostArticle`
  asks for it. A quote or a jot renders exactly as before.
- **The rail's remembered state is shared by the permalink and the Reader
  sheet**, because it is keyed per piece rather than per surface.
- **In the writing sheet, ⌘F / Ctrl+F finds within the piece while the
  outline is showing.** It takes the browser's find only on the first press;
  the next press goes through to the browser.
- **Alt+↑/↓ moves things in the text.** On Windows those keys were unused in
  the text. On a Mac they also jump the caret to the start or end of a
  paragraph, and moving takes that away. Michael writes on Windows; if that
  changes, ⌥⇧↑/↓ is the candidate.
- **Phones get the reader's contents but not the writer's column.** There is no
  room for a column beside a column, and the bench never tested writing on a
  phone.
- **An H4 needed a style of its own.** Until this work it rendered as body
  text. It is now an italic minor heading in `.reading`.

## Alternatives

Each of these was built on the bench unless it says otherwise.

- **Other places for the writer's outline.** One version sat in the sheet's
  empty left margin, which was too narrow for a real heading. Another was
  summoned on demand by a button or a ⌥⌘O palette, but an outline is something
  you glance at, not something you call up. *"All the other options are bad"*
  (Michael, 2026-12-04). The wide column won.
- **Bold lead-ins as outline rows.** The manifesto's sections are runs of
  paragraphs that open with a bold claim, so the outline could have listed
  them. *"Each paragraph is way too much to have in the sidebar outline… the
  outline is so cluttered."* Find is how you reach a sentence.
- **A highlight that follows the caret.** The caret can be pages behind what
  you are reading, and the outline's job is to say where you are looking.
- **The browser's smooth scroll for jumps.** It takes longer the further it
  goes. Across the 60,000-word book that was seconds of filler sliding past,
  and there is no setting to change it.
- **Keeping open every branch you clicked**, instead of folding the one you
  left. Michael overruled this in favour of the accordion: clicking a section
  opens its children and folds the old branch.
- **Contents that are always visible, or a "Contents" text link, or a bar that
  appears when you scroll up.** Each puts structure in front of a reader who
  did not ask for it. The single icon in the header that scrolls away was
  Michael's own design.
- **Contents for any piece with a heading at all.** A two-heading essay has no
  journey to navigate, and the icon would sit beside it as noise. The
  threshold is five.
- **An outline stored with the piece**, or shipped to the reader as JSON. That
  is a second copy of the structure. The reader's rows are read off the
  rendered headings themselves, so they always match what is on the page.
- **A ProseMirror plugin for find highlights and Focus.** It would change
  what `mountRichEditor` builds, which is the editor every room shares, for
  the tools of one sheet. Painting over the rendered text with the Highlight
  API and a stylesheet changes nothing the editor owns.
- **A column inside the sheet's existing width, with the text re-centred
  beside it.** The bench did this first. On the reader's side Michael found
  the same fault: the text moving when the rail opened was *"jarring"*. So
  both sheets widen by exactly the column instead.
