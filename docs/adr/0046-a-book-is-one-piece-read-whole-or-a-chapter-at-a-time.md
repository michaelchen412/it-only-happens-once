# 0046 — A book is one piece, read whole or a chapter at a time

Status: **Accepted** *(2026-12-06)*
Date: 2026-12-06

## Context

[ADR 0045](0045-a-long-piece-is-navigated-by-its-headings.md) gave a long piece
an outline. A book needs one more thing: a way to be read, and written, a
chapter at a time. Michael is writing toward one, and the bench (plan 47,
`docs/plans/47-the-long-form-lab.md`) held a generated 60,000-word book —
341,000 characters, thirteen chapters of 28,000–37,000 — next to the
manifesto, so the questions could be answered by use.

The first question was what a chapter IS. The obvious data model makes each
chapter a fragment of its own, or a row in a binder table, and Michael closed
it before anything was built on it: *"I would never publish chapter by chapter
of a work. only full work."* That was the one thing a storage split would have
bought.

The second was whether the writer's view and the reader's are two settings.
They were, briefly — the bench remembered the editor's view per device, and a
separate choice decided how readers got the piece. Michael, 2026-12-05: *"it
should be one and the same."*

The rest was decided on the bench and then shipped in five steps (plan 47,
phase B, 2026-12-05 and 06), and this ADR exists so the reasoning outlives the
plan.

## Decision

**A book is one `writing` fragment with one body. Its chapters are its
top-level headings — a cut of the text, computed every time, never stored —
and one per-piece setting decides whether the piece is read whole or a
chapter per page.**

1. **The cut is computed, never stored.** `bookOf` (`lib/book.ts`) cuts a body
   at its top-level headings, by ADR 0045's rule of relative depth. The text
   before the first is the opening; a last part named like Notes or Sources is
   end matter, not a numbered chapter. The editor's chapter 3, the reader's
   page 3 and the address `/blog/<work>/<chapter>` are the same cut of the same
   text, so they cannot disagree. A piece needs two top-level headings to be
   read a chapter at a time; one that loses them reads whole whatever its
   setting says.
2. **One setting: `fragments.reader_format`** (`whole` or `chapters`). The
   writing sheet's switch between *Whole piece* and *One chapter at a time* is
   that column, written the moment it is pressed. **Changing it is not an
   edit:** the `fragments_set_updated_at` trigger skips an update that touched
   only it (and `music_url`, ADR 0044), because `updated_at` is the sheet's
   concurrency token and the public "Updated" date, and a change of layout is
   neither.
3. **The editor holds one chapter's state; every save is the whole piece.**
   In the chapter view the editor holds one chapter with its own undo history
   (`scripts/editor-chapters.ts`) — one history over a book lets ⌘Z in chapter
   7 undo a sentence in chapter 3. Autosave, versions, a conflict copy and the
   publish preflight all read the chapters joined back together. Proofreading
   reads the chapter in hand.
4. **Every page has its own address, and no link that ever worked dies while
   the work exists.** The work's address is always its first page;
   `/blog/<work>/<heading slug>` is every other. Heading ids are the whole
   piece's on every page (`partHeadingIds`), so `#a-section` means the same
   heading read either way. Every miss is a **302**, never a 404 and never a
   301, because each answer depends on headings and a setting the author can
   change tomorrow:
   - a heading inside a chapter goes to its page, at that heading;
   - a name that is no heading now goes to the work;
   - a chapter address on a piece read whole goes to that heading on the whole
     page.
5. **The article carries its page.** `PostArticle` works out which page it is
   rendering — the first, unless a route says otherwise (`lib/chapter-page.ts`)
   — and the article itself carries Previous / Next and what the contents need
   (`data-book`). So everything that renders an essay into a `<template>` — the
   feed, a suite, the composer — carries a book's **first page only**, and the
   reading sheet turns to the others by fetching their own addresses. The
   chapter is the page's title, and the work is a running head above it,
   "A Small Book · 3 of 12" (Michael, 2026-12-04).
6. **A reader of a book always has contents, and can find across the book.**
   A chapter per page always offers contents (they are the only way to chapter
   3 without passing 2), with the work's whole read time; each page's own read
   time is under its title. Find in the contents searches every page — ADR
   0045's find, with the house's search rules — from an index of every page's
   text (`/blog/<work>/pages.json`), rendered by the same function as the page
   and fetched only on first use. A piece read whole gets no find field: the
   browser's own find already sees the whole page.
7. **Everything that names a piece learns its pages.** Public search sends a
   match to the page that has it, at its section. The sitemap lists every page.
   A chapter's share card is the chapter, with the work under it.

## Consequences

- **Every autosave sends the whole book** — 335 KB for the 60,000-word bench
  book, from inside any chapter. It is what one piece costs, and the reason a
  chapter is a view rather than a row.
- **The editor stays responsive at book length.** On the bench book the whole
  piece adds about 11ms a keystroke over a short piece; one chapter adds
  nothing measurable; turning the whole book into Markdown for a save takes
  about 31ms, a chapter about 1ms (plan 47, B4, headless and in dev mode, so
  only the differences mean anything).
- **A renamed chapter heading changes that page's address.** An old link to it
  lands on the work's first page (rule 4). A numbered address would survive a
  rename and break when a chapter moves; moving chapters is one keystroke.
- **No chapter can be published before the book.** Serial publishing does not
  fit one piece, and Michael does not want it.
- **The apparatus closes the work once.** Subjects, share and related are on
  the last page only ([ADR 0023](0023-the-apparatus-closes-the-reading.md));
  under every chapter they would close the book twelve times.
- **Twelve of the bench book's thirteen chapters are still over the
  proofreader's 20,000-character cap.** The chapter view makes a book
  proofreadable chapter by chapter, not chapter by chapter at any length; a long
  chapter is refused out loud, as before.
- **The e2e suite cannot show a book read a chapter at a time.** It is
  read-only against the live project ([ADR
  0028](0028-the-e2e-suite-is-read-only-against-live.md)), and no published
  piece is set to chapters. It covers the redirects every essay can show and a
  stubbed writing sheet; the reading side's chapter coverage is unit tests and
  the bench's specs, which run the shipped find and the shipped renderer.
- **A share card is drawn only for a published piece**, as before. A chapter's
  card is the work's URL with `?chapter=`, so the one route keeps its one
  security line (published only, never a draft).

## Alternatives

- **Chapters as fragments, or a binder table of chapters.** The model a
  publishing tool would choose. It buys serial publishing and a status per
  chapter, which Michael ruled out, and costs a second structure to keep in step
  with the text — the thing ADR 0045 refused for the outline.
- **The editor's view remembered per device, and a separate choice for
  readers.** Built first, and decided for a day (*"it may make more sense to use
  a different view on mobile"*). Superseded the next day by *"it should be one
  and the same"*: the way the author shapes a piece is the way it is read.
- **One editor showing a chapter by hiding the rest.** Simpler, and its one
  undo history reaches into chapters you cannot see. The bench held one
  chapter's state at a time instead.
- **Numbered chapter addresses** (`/blog/<work>/3`). They survive a renamed
  heading and break when a chapter moves; a heading's slug is the opposite
  trade, readable, and its failure lands on the work rather than on the wrong
  chapter.
- **Permanent (301) redirects for old chapter links.** Browsers and crawlers
  would cache an answer that the next edit can make untrue.
- **The whole book in the feed's template.** About 342 KB added to `/blog` for
  every visitor, for a piece most will not open. The template carries the first
  page, and the rest are fetched as they are turned to.
- **An "Opening" row in the chapter view's outline** for the text before the
  first chapter. It sat directly under the title row, which already went there,
  in a word the author never wrote. Dropped at Michael's call, 2026-12-05.
- **Find's term in the URL** when a result turns the page. A link someone copies
  would carry another reader's search; it rides in the history entry instead
  and is taken off once read.
