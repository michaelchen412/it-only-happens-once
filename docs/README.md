# Documentation

Durable records of what this site is and how it's built — so that neither a human nor an AI collaborator has to re-derive the architecture, and so the design doesn't drift as we build.

## Read in this order

⚠ **The first three are local-only and are not in this repository.** They are
git-ignored on purpose — `about-michael.md` is a personal document, and the
other two are the working files it feeds. **If you are reading this on GitHub,
those three links are dead**, and that is the intended state rather than rot;
start at 4. *(Said out loud here since 2026-08-09, because three unmarked dead
links are the first thing a stranger meets in `docs/`.)*

1. **`../vision.md`** *(local only)* — product vision & conceptual model (the "what and why"). The walkable self-portrait, the Sky, the fragments/constellations model.
2. **`../design.md`** *(local only)* — visual design system (the "how it looks"). Type, color, iconography, components, the anti-drift law.
3. **`../about-michael.md`** *(local only)* — who this is for.
4. **[`architecture.md`](architecture.md)** — system architecture: rendering, hosting, data flow, public vs. admin, the incremental admin roadmap.
5. **[`data-model.md`](data-model.md)** — database schema, ERD, and how the domain maps to tables.
6. **[`auth.md`](auth.md)** — authentication (Supabase Auth), Row Level Security, admin protection, secrets.
7. **[`admin.md`](admin.md)** — the Observatory: the third room. Every surface that writes, the editor, the fragment tiers, draft versions, and how installing it to a home screen works.
8. **[`search.md`](search.md)** — search & match-highlighting: the engine, the XSS boundary, the perf traps, and the checklist for reusing it on the public frontend.
9. **[`backups.md`](backups.md)** — how the corpus is protected: the nightly dump (private repo), what it covers, what it doesn't.
10. **[`adr/`](adr/)** — Architecture Decision Records: the reasoning, alternatives, and consequences behind each major choice.

## Decisions locked so far

| Area | Decision | ADR |
|---|---|---|
| Content surface name | Stays **"blog"** for now (Library/Commonplace/Record judged misleading) | — |
| Rendering | Astro **`output: 'server'`** + Vercel adapter; public SSR + edge caching; admin SSR | [0001](adr/0001-rendering-and-hosting.md) |
| Auth | **Supabase Auth** — Google OAuth, single admin. *(0002 also took beta passkeys; they were never built — [`auth.md`](auth.md) §1)* | [0002](adr/0002-authentication-provider.md) |
| Data model | Single **`fragments`** table, two types (writing, quote) | [0003](adr/0003-fragments-single-table.md) |
| Content store | **Supabase** is the single source of truth; **no** content collections | [0004](adr/0004-supabase-over-content-collections.md) |
| Type direction | **Editorial** — Newsreader + Atkinson Hyperlegible | `design.md` |
| Themes | **dusk** (dark) / **paper** (light), OKLCH, semantic tokens only | `design.md` |
| Theme default | **dusk always** — the OS `prefers-color-scheme` is not consulted; `paper` is a sticky opt-in via the toggle | [0021](adr/0021-dark-is-the-default-not-the-system-preference.md) |
| Composer editor | **TipTap** (ProseMirror), fixed toolbar, stores Markdown | [0006](adr/0006-composer-editor-tiptap.md) |
| AI subject tagging | **Claude Haiku 4.5**, structured output, human-in-loop | [0007](adr/0007-ai-subject-tagging.md) |
| Provenance | **authors/works** as query facets (the browse axis) | [0008](adr/0008-provenance-and-facets.md) |
| Quote provenance | A quote is **three facts — Who / From / Where**; the shown line is *derived* from them, and the citation opens behind the attribution itself | [0017](adr/0017-quote-provenance-three-facts.md) |
| Music | Three roles — **score / paired / annotated fragment**; a song's `body` is its *why*, the embed is the citation | [0009](adr/0009-music-three-roles.md) |
| Offline | **Online-first.** No outbox, no service worker, no queue — one was built and removed within two days | [0010](adr/0010-online-first-writing.md) |
| An essay's music | **One link on the essay** (`music_url`) — no song record behind it. Supersedes 0011's "a fragment, not a column" | [0044](adr/0044-music-is-a-link-on-the-essay.md) |
| A long piece's structure | **Its headings, and only its headings** — one derived outline for reader and writer; contents behind one icon from five headings; the writing column arrives with the first heading | [0045](adr/0045-a-long-piece-is-navigated-by-its-headings.md) |
| A book | **One piece, read whole or a chapter at a time** — chapters are its top-level headings, a cut never stored; one setting (`reader_format`) for the writer's view and the reader's; every page its own address, and no link ever dies | [0046](adr/0046-a-book-is-one-piece-read-whole-or-a-chapter-at-a-time.md) |
| The editors' Markdown | **`@tiptap/markdown`, held to the page** — one layer (`scripts/editor-markdown.ts`); each editor parses with the site's own `marked`; a string is Markdown; what the page shows is what is kept | [0047](adr/0047-the-editors-markdown-is-tiptaps-own-held-to-the-page.md) |
| Notes and citations | **Pandoc's syntax, Chicago's style, the Library's facts** — `^[note]` and `[@key, p. 41]` in the body; notes-bibliography set by citeproc from `works.csl`; a work's key never breaks (frozen slugs, `work_aliases`, a cited work cannot be deleted); publishing refuses a key no work has | [0048](adr/0048-notes-and-citations.md) |
| HQ | A **private second domain** — its tables carry no `anon` policy at all; private by omission | [0012](adr/0012-hq-is-a-private-second-domain.md) |
| Arrears | **Absence never accumulates.** One row and one date per answer, so a queue of overdue occurrences cannot come into existence | [0013](adr/0013-absence-never-accumulates.md) |
| Google calendar | **One-way mirror.** The token carries `calendar.events.readonly`, so the rule is enforced by the credential rather than by discipline | [0014](adr/0014-calendar-is-one-way.md) |
| The front door | `/admin` is **Today**; the Fragment Manager moved to `/admin/fragments`; the building is the Observatory | [0015](adr/0015-admin-root-becomes-today.md) |
| HQ layering | **Rules are pure, loaders gather, pages render** — and routing belongs to the page | [0016](adr/0016-hq-layering.md) |
| Editing a published piece | Never mutates the canonical row: edits autosave into a **draft version**, and **promotion** is a deliberate act that preserves what it replaces | [admin.md §5a](admin.md) |
| Fragment tiers | **note → draft → published**, one linear promotion. Notes are a `status`, private by RLS allowlist | [admin.md §5b](admin.md) |
| Notes editor | **The composer's editor on both note surfaces** — the ✚ box and the pile. Plan 14's "plain `<textarea>`, ever" rule is retired, and the dictation trade is on the record rather than in the past | [0018](adr/0018-notes-use-the-composer-editor.md) |
| Push | HQ may reach you when nothing is open — **two contracts** (an ambient signal vs. an escalation you sign), no service worker, the scheduler in Supabase. Built as a **tripwire**: it speaks only on a morning the check-in is still unanswered | [0019](adr/0019-push-is-a-contract-you-sign.md) · **Proposed** |
| The About page | **It does not summarise the sky.** Interests, headline and thesis are removed; no surface restates what a constellation delivers | [0020](adr/0020-the-about-page-does-not-summarise.md) |

## Status

*As of 2026-08-09.*

**Built and live:** the public blog (writing / quotes, with search and subject filters), the **Listening** room at `/listening` — curated sets, its own route since 2026-08-21 ([0040](adr/0040-a-view-state-is-not-a-room.md)) — the **Sky** (constellation overview and typeset suites), About with a contact form, the **Workshop** (fragment manager, composer, versions, constellations, Library, About builder), and **HQ** (Today, People, the Agenda, Notes).

**Since 2026-08-05, four more shipped that this block previously claimed were not coming** — it read *"what's open is not new surfaces"* while all four were being built:

- **The attention badge** ([`admin.md`](admin.md) §2c) — the building says what it is still waiting for, in the sidebar, the tab title and the app icon.
- **Push** ([`admin.md`](admin.md) §9a, [ADR 0019](adr/0019-push-is-a-contract-you-sign.md)) — a tripwire that speaks only on a morning the check-in was skipped.
- **Proofread** ([`admin.md`](admin.md) §5e) — in-editor marks on outright mistakes, never on style.
- **The About rebuild** ([ADR 0020](adr/0020-the-about-page-does-not-summarise.md)) — the page stops summarising the sky.

**What's open** is the rough edges — freshness, controls, accessibility — and a set of verification items that need a real morning rather than a test run.

## Before you commit

```
npm run verify     format:check + lint + astro check + test   ← ~22s
```

A pre-commit hook formats and lints staged files. ⚠ **Since 2026-08-09 `verify` also runs inside the deploy** — `npm run build` is `verify && astro build`, and Vercel's build command is `npm run build`, so a red check fails the build and the last good version keeps serving. ⚠ **Green checks are necessary and nowhere near sufficient** — see [`architecture.md`](architecture.md) §9a for both.
