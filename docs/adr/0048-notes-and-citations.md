# 0048 — Notes and citations: Pandoc's syntax, Chicago's style, the Library's facts

Status: **Proposed** *(2026-12-06 — accepted when plan 47's phase C ships)*
Date: 2026-12-06

## Context

A long piece needs an apparatus: an aside that does not belong in the
sentence, and a way to say where a thing came from. Plan 47
(`docs/plans/47-the-long-form-lab.md`, step 5) built both on the lab's two
benches against the real Library, in three rounds, before anything shipped.

Round one wrote its own formatter — "author, *title*" — and Michael asked the
question that ended it: *"are these things already formatted correctly so they
are professional-level citations?"* They were not; it made "Aurelius, Marcus"
and could not cite a film. Round two put the Citation Style Language behind it
and Chicago's notes-bibliography style in front. Round three made citing a
sheet in the quote sheet's grammar rather than a dialog, because *"same editing
experience as the normal workflow of attributing work, e.g. creating a quote."*

What the bench could not settle is where a work's facts live, and what keeps a
citation pointing at its work for as long as the text exists. Those were
decided on 2026-12-06 (phase C, decisions 1–6).

## Decision

**A note and a citation are Pandoc Markdown in the body. A citation names a
Library work by its key. How it reads is Chicago notes-bibliography (18th
edition), applied by citeproc from facts the work keeps. A work's key never
breaks.**

1. **The syntax is Pandoc's.** `^[an aside, with its own *Markdown*]` is a
   note; `[@key]` or `[@key, p. 41]` is a citation, and the key is the work's
   slug. A body stays portable Markdown — it would typeset through Pandoc
   unchanged — and nothing new is stored beside it.

2. **The style is not ours.** `chicago-notes-bibliography.csl`, vendored
   unchanged from the CSL project, applied by citeproc-js through Citation.js
   (`lib/csl.ts`) — the engine Zotero uses. A full note the first time a work
   is cited, a short note after, no *ibid.*, a bibliography (*Sources*) at the
   end. Nothing in this codebase decides how a citation reads. The engine is
   about a megabyte and server-only; the sheets ask for a preview through an
   admin action rather than ship it.

3. **A work's facts live on the work, once** — `works.csl`, a CSL-JSON item
   without its `id` (the slug) or `title` (its column). Ten kinds of work, each
   with its fields and roles (`lib/work-types.ts`); `cleanFacts` is the one gate
   in. `author_id` stays, and is a different fact: where the work is *filed*
   (a quote's Who, "everything by X"), where `csl`'s people are how it is
   *cited*. With nobody in `csl`, the filing author stands in. `year` and `kind`
   folded into `csl` and are dropped.

4. **One facts editor, two doors.** `WorkFacts` is the Library's "Cited as"
   sheet and the citing sheet's lower half; `works.save` is the one write.

5. **A key never breaks.** A rename keeps the slug (it was re-derived from the
   title until now). A merge keeps the loser's slug as a `work_aliases` row of
   the survivor, so `[@old]` resolves in the text and in every saved version
   without a body being rewritten. A delete is refused while any piece, or any
   saved version of one, cites the work. A slug lives in `works` or in
   `work_aliases`, never both (triggers on both tables).

6. **A reader opens a note where it is** (decision 1). Each note or citation
   is a numbered mark, and the mark is a `Reveal` — the site's register for
   "there is more behind this": the numeral is the control, and the note
   opens in the top layer (a bottom sheet on a phone). One behaviour on the
   permalink, a chapter's page and the reading sheet.

7. **The Notes are written out, then the Sources** (decision 2), as the
   piece's last top-level section — the author's own apparatus, as a book
   has it, which the contents already reach. Each note's number is the way
   back to its mark; no "↩" (*"it just doesnt look clean"*). A book read a
   chapter per page numbers its notes through the book and keeps them on its
   last page, where a number leads to the page its mark is on.

8. **Resolved once, on the server, before the pages are cut.** Where a piece
   is loaded for reading (`lib/apparatus.ts` · `withApparatus`), the body is
   rewritten with its marks and its end matter, and each note's HTML rides on
   the item; every page's HTML is then dressed by one function
   (`readingHtml`), so the permalink, the feed's template, a fetched page in
   the sheet and find's index (`pages.json`) are the same markup. A key
   resolves through `works.slug`, then `work_aliases`. A failed read of the
   Library is an error page, never "no work is keyed …", which a cache would
   keep as true.

9. **Text that is not the page leaves them out.** Ledes, RSS descriptions,
   meta descriptions and read times are the author's sentences only; search
   keeps a note's words and drops a key (`lib/apparatus-syntax.ts`).

10. **Written as chips, in the writing sheet** (`scripts/editor-apparatus.ts`).
    A note and a citation are inline atoms in the editor — a pill the caret
    steps over, a note numbered by a CSS counter so it renumbers itself — and
    serialise back to the same Pandoc, so opening a piece writes nothing. The
    toolbar's Note and Cite, or typing `^[` and `[@`, open them. A note is
    written in its own small dialog (`NoteDialog`; one paragraph, bold, italic
    and citations; Enter is Done); a citation in a sheet in the quote sheet's
    grammar (`CiteSheet` — from what, where in it, what the reader will see,
    and the work's facts under it). The rail lists the piece's Sources: each
    work once, how often it is cited, what its facts lack, and a key no work
    has.

11. **Cite saves the work** (`works.save`, the one write path for a work). A
    work made in the citing sheet, or one whose facts were changed there, is
    Library data and is written on Cite; the citation itself is text, saved
    with the piece.

12. **Publishing refuses a key no work has, and warns of a thin work.** A
    citation no work answers would print "No work in the Library is keyed …"
    where its note should be — a hole, not a piece that could be fuller — so
    the publish dialog says so the moment it opens and Publish waits; the
    server refuses it on every path that publishes (`saveWriting` at
    `published`, which "Save changes" on a live piece also is, and the
    manager's bulk Publish). A work missing facts stays an instrument in the
    preflight's hint line: its entry reads "n.d." where the date would be,
    which is honest.

13. **The proofreader is sent each note and citation as `¹`** — the mark a
    reader sees there, one character for its one position in the document.
    It never sees a key to "correct", and a fix whose span would cross a mark
    is dropped, because applying it would replace the note with text. A
    note's own words are not proofread.

## Alternatives that lost

- **A formatter of our own.** Round one. It knew one shape and got names wrong;
  every kind of work it met afterwards would have been a new branch.
- **Author–date** (*(Orr 1992, 41)*). Tried on the bench; Michael chose notes.
- **A column per fact.** About twenty-five mostly-null columns that citeproc
  never reads directly and that every new kind of work widens.
- **Facts kept in the piece** (a per-piece bibliography, as Pandoc's YAML
  does). The same work cited in two essays would be described twice, and
  correcting a publisher would mean finding every piece that cites it.
- **Rewriting bodies on merge.** It edits published text, bumps `updated_at`
  (a conflict copy in any open sheet), and still leaves saved versions broken.
- **Publishing anyway, with a warning, for a key no work has.** The
  preflight's rule is that nothing there is a gate, and it holds for every
  measure of a piece's completeness. A missing work is not one: it is a
  visible defect on the page, and the fix (choose the work) is one sheet away.
- **The proofreader given a citation's short form** ("Aurelius, 2.1"), as the
  plan first had it. Several characters standing for one position would
  misplace every mark after it; the mark is what a reader sees anyway.
- **Allowing the delete and leaving the hole.** `library-delete.ts` argues
  for allowing deletes of quoted or shelved works, and is right for those — a
  quote keeps its words and its line. A citation is a key in someone's
  sentence; deleted, its note reads as nothing at all.

## Consequences

- The Library's works carry more than a label now, and the Library is where
  their facts are groomed.
- A slug is permanent. A work filed with a wrong title keeps a slug made from
  it; that costs nothing a reader sees, because no page is addressed by it.
- `resolveWork` (the quote sheet's typed From) matches a title before a slug,
  since a renamed work's slug no longer follows its title.
- The export carries `work_aliases`; without it, every merged key would stop
  resolving.
- The citation engine costs a cold start. Measured 2026-12-06: importing it
  ~50 ms, the first citation formatted 0.6–1.5 s (the style and locale
  parsed), each after ~10 ms. A page with no citation never loads it, and a
  public page is cached and revalidated in the background, so a reader rarely
  pays it — the first preview in an admin sheet does.
