-- Applied 2026-12-06 03:14 UTC, rehearsed first in a rolled-back block on a
-- real essay, and verified straight after:
--
--     rows                          196, every one 'whole'
--     format-only update kept updated_at    true
--     a title edit still bumped it          true
--     a quote set to 'chapters'             refused (fragments_reader_format_is_writing)
--     an unknown value                      refused (fragments_reader_format_is_known)
--     fragments_set_updated_at enabled      yes
--
-- ══════════════════════════════════════════════════════════════════════════
-- A long piece is read WHOLE, or A CHAPTER AT A TIME — the author's choice,
-- one setting per piece (docs/plans/47, phase B).
--
-- Michael, 2026-12-05: *"from the backend, choose for the public frontend
-- whether it's chapter view or whole scroll"* — and then, folding the editor's
-- own view into it: *"I think it should be one and the same, so as to not
-- confuse the implementation and also because I dont see any practical case
-- where if I select one way for the reader, I wouldnt want to work on it in the
-- same way."* So the writing sheet's Whole / One-chapter switch IS this column:
-- what the author works in is what readers get.
--
-- ⚠ A BOOK IS STILL ONE PIECE. Chapters are a VIEW of one body, split at its
-- top-level headings by one splitter (`lib/book.ts`); nothing here stores a
-- chapter, an order or a count. The alternative that lost — a row per chapter
-- under a parent — would make every chapter a separately published,
-- separately versioned thing, and moving a section across a chapter boundary
-- (one keystroke since ADR 0045) a write to two rows.
--
-- ⚠ A WORD, NOT A BOOLEAN. `is_chaptered` would say the same today; a text
-- with a check leaves room for a third way of reading (a page per section,
-- say) without a second migration to turn a boolean into an enum. Two values
-- are all that exist, and the check says so.
--
-- ⚠ NON-BREAKING FOR THE DEPLOYED SITE, which never selects this column. The
-- default is today's behaviour for every existing row, so applying this ahead
-- of the code changes nothing anyone can see.
-- ══════════════════════════════════════════════════════════════════════════

alter table public.fragments
  add column reader_format text not null default 'whole'
    constraint fragments_reader_format_is_known check (reader_format in ('whole', 'chapters'));

comment on column public.fragments.reader_format is
  'How readers get a long piece: ''whole'' (one page) or ''chapters'' (a page per top-level heading, at /blog/<slug>/<chapter-slug>). The writing sheet''s Whole / One-chapter switch writes it. Not an edit: exempt from fragments_set_updated_at. Added 2026-12-05.';

-- Writing only, as `music_url` is: a quote or a jot has no chapters to turn.
-- Phrased as "or 'whole'" rather than "is null", because the column always
-- has a value — every other type simply keeps the default.
alter table public.fragments
  add constraint fragments_reader_format_is_writing check (reader_format = 'whole' or type = 'writing');

-- ══════════════════════════════════════════════════════════════════════════
-- Flipping the format is not an edit of the piece — the argument
-- `music_is_not_an_edit` made, made again for a second column.
--
-- `updated_at` is the writing sheet's concurrency token AND the public
-- "Updated" line. The switch writes `reader_format` straight to the row (like
-- the Music tab), so if it bumped `updated_at`, the sheet's next autosave
-- would answer CONFLICT and file a conflict copy, and a 2026 essay would read
-- "updated" for a change of page layout. Not one word changed.
--
-- ⚠ STILL NARROW: skipped only when `music_url` and/or `reader_format`
-- changed AND NOTHING ELSE DID. Any other update — a title, a body, a no-op
-- save — bumps exactly as before. Both columns are in one exemption rather
-- than two, because the trigger has one WHEN clause; a write that sets both
-- (nothing does, today) is still not an edit.
--
-- `create or replace`, as before: one statement, no instant without the
-- trigger, and nothing the MCP server reads as destructive.
-- ══════════════════════════════════════════════════════════════════════════
create or replace trigger fragments_set_updated_at
  before update on public.fragments
  for each row
  when (
    not (
      (old.music_url is distinct from new.music_url or old.reader_format is distinct from new.reader_format)
      and (to_jsonb(old) - 'music_url' - 'reader_format' - 'updated_at')
        = (to_jsonb(new) - 'music_url' - 'reader_format' - 'updated_at')
    )
  )
  execute function extensions.moddatetime(updated_at);
