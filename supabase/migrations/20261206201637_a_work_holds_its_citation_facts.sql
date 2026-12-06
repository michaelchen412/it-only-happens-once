-- Applied 2026-12-06 by Michael in the Supabase SQL editor (so it is not in
-- the remote migration history), its own check at the end passing, and
-- verified straight after:
--
--     works                          50
--     csl typed 'book'                9   (8 book + 1 collection)
--     csl empty                      41
--     csl with a date                 0   (no work had a year)
--     work_aliases                    0 rows, RLS on, 4 policies
--     namespace triggers          both present; neither callable by a role
--     merge_works                 the new body; anon cannot execute it
--     security advisors           nothing new
--
-- ══════════════════════════════════════════════════════════════════════════
-- A work in the Library holds the facts it is CITED by (docs/plans/47,
-- phase C · C1; ADR 0048).
--
-- A long piece cites Library works by key — `[@meditations, 4.3]` — and the
-- house style (Chicago notes-bibliography, applied by citeproc) needs more than
-- a title and an author to set a note: what kind of thing it is, who made it in
-- which role, publisher, place, date, edition, URL… Ten kinds of work, each
-- with its own fields. Michael, 2026-12-06, decision 4: those facts live ON THE
-- WORK, in the Library, once — not in each piece that cites it.
--
-- ⚠ ONE JSONB COLUMN, NOT A COLUMN PER FACT. The facts ARE a CSL-JSON item —
-- the shape citeproc reads, minus `id` (the key is the slug) and `title` (the
-- work's own column). A column per field would be ~25 mostly-null columns that
-- citeproc never reads directly and that every new kind of work widens. What
-- `csl` may hold is decided in one place, `lib/work-types.ts`, which is also
-- the only writer. The checks below hold the two lines that matter to the
-- database: it is an object, and it never carries its own title or key.
--
-- ⚠ `author_id` STAYS, AND IT IS NOT `csl.author`. `author_id` is the FILING
-- link — which Library author a quote snaps to, which shelf a work sits on.
-- `csl.author` (or `director`, `host`, `composer`…) is how the work is CITED:
-- several people, each with a role, a given and a family name. A work with no
-- `csl` people is cited by its filing author's name, parsed.
--
-- ⚠ `year` AND `kind` ARE FOLDED IN, BUT NOT DROPPED HERE. The deployed site
-- still reads and writes them (the Library's Year field, the People shelf), and
-- this applies ahead of the code that stops. They go in a follow-up migration
-- AFTER the push, which first re-folds anything the old Library wrote in the
-- meantime — filling gaps only, so a fact set in `csl` always wins.
--
-- Today: 50 works, 41 with no kind, 8 'book', 1 'collection' (The Bible — CSL
-- has no "collection"; scripture is cited as a book), and none with a year.
-- ══════════════════════════════════════════════════════════════════════════

alter table public.works
  add column csl jsonb not null default '{}'::jsonb
    constraint works_csl_is_an_object check (jsonb_typeof(csl) = 'object')
    constraint works_csl_has_no_title_or_key check (not (csl ? 'title' or csl ? 'id'));

comment on column public.works.csl is
  'How the work is cited: a CSL-JSON item without id (the slug is the key) or title (the title column). Written only through lib/work-types.ts. author_id stays the filing link. Added 2026-12-06.';

-- The fold. Only the two kinds that exist are mapped; the check at the end
-- refuses to commit if any other has appeared, rather than guessing at it.
update public.works
   set csl = jsonb_strip_nulls(jsonb_build_object(
         'type',   case when kind in ('book', 'collection') then 'book' end,
         'issued', case when year is not null
                        then jsonb_build_object('date-parts', jsonb_build_array(jsonb_build_array(year))) end))
 where kind in ('book', 'collection') or year is not null;

-- ══════════════════════════════════════════════════════════════════════════
-- A work's KEY never changes, and a merged work's key still finds it.
--
-- A citation is plain text in a body: `[@letters-from-a-stoic, 7]`. Two things
-- would break it silently — the slug changing under it, or the work it names
-- disappearing. Decision 3, three parts:
--
--   1. A rename no longer re-slugs (`works.save`, in code). The key is the
--      name the work had when it was first filed.
--   2. A MERGE keeps the loser's key as an ALIAS of the survivor — this table.
--      Every `[@old-key]` in every body goes on resolving, and nothing has to
--      rewrite a body (which would be an edit, a new `updated_at`, and a
--      conflict copy waiting in any open sheet).
--   3. A DELETE is refused while a body cites the work (`works.remove`, in
--      code — the bodies are text, so it is the action that can name them).
--
-- ⚠ ONE NAMESPACE ACROSS TWO TABLES. A key must name one work, so a slug may
-- be in `works` or in `work_aliases`, never both. The triggers below hold
-- that; a unique index cannot span two tables. Writes to both come from one
-- admin, so the read-then-raise is not racing anyone.
-- ══════════════════════════════════════════════════════════════════════════

create table public.work_aliases (
  slug       text primary key,
  work_id    uuid not null references public.works(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index work_aliases_work_idx on public.work_aliases (work_id);

comment on table public.work_aliases is
  'Keys that still name a work after a merge: [@slug] in a body resolves through works.slug, then here. Written by merge_works. Added 2026-12-06.';

-- Grants and RLS mirror `works`: anyone reads (the public reading page resolves
-- keys), only the admin writes.
revoke all on public.work_aliases from anon, authenticated;
grant select on public.work_aliases to anon;
grant select, insert, update, delete on public.work_aliases to authenticated;
alter table public.work_aliases enable row level security;

create policy "work_aliases_select_all" on public.work_aliases
  for select to anon, authenticated using (true);
create policy "work_aliases_insert_admin" on public.work_aliases
  for insert to authenticated with check ((select public.is_admin()));
create policy "work_aliases_update_admin" on public.work_aliases
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "work_aliases_delete_admin" on public.work_aliases
  for delete to authenticated using ((select public.is_admin()));

create or replace function public.work_slug_is_free_of_aliases()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if exists (select 1 from public.work_aliases a where a.slug = new.slug) then
    raise exception 'The key "%" already names a merged work.', new.slug using errcode = '23505';
  end if;
  return new;
end;
$$;

create or replace function public.work_alias_is_free_of_works()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if exists (select 1 from public.works w where w.slug = new.slug) then
    raise exception 'The key "%" already names a work.', new.slug using errcode = '23505';
  end if;
  return new;
end;
$$;

create trigger works_slug_is_free_of_aliases
  before insert or update of slug on public.works
  for each row execute function public.work_slug_is_free_of_aliases();

create trigger work_aliases_slug_is_free_of_works
  before insert or update of slug on public.work_aliases
  for each row execute function public.work_alias_is_free_of_works();

revoke execute on function public.work_slug_is_free_of_aliases() from public, anon, authenticated;
revoke execute on function public.work_alias_is_free_of_works() from public, anon, authenticated;

-- ══════════════════════════════════════════════════════════════════════════
-- `merge_works`, again: the facts and the key travel too.
--
-- Everything the 2026-08-09 version did, unchanged, plus:
--
--   • `csl` is absorbed by the same rule as every other field — the survivor's
--     facts stand and the loser's fill its gaps — with one refusal: if both
--     say what KIND of work they are and the kinds differ, nothing is
--     absorbed. A film's director is not a gap in a book.
--   • the loser's own aliases move to the survivor, and the loser's slug
--     becomes one. Captured before the delete, inserted after it, so the
--     namespace trigger never sees the slug in both tables.
--
-- `year` and `kind` are still coalesced while they exist (the follow-up
-- migration drops those two lines with the columns).
-- ══════════════════════════════════════════════════════════════════════════
create or replace function public.merge_works(from_id uuid, into_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  from_slug text;
begin
  if from_id = into_id then
    raise exception 'Pick two different works.' using errcode = '22023';
  end if;
  if not public.is_admin() then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;
  select slug into from_slug from public.works where id = from_id;
  if from_slug is null or not exists (select 1 from public.works where id = into_id) then
    raise exception 'One of those works no longer exists.' using errcode = 'P0002';
  end if;

  update public.works w
     set author_id = coalesce(w.author_id, f.author_id),
         year      = coalesce(w.year, f.year),
         kind      = coalesce(nullif(btrim(w.kind), ''), nullif(btrim(f.kind), '')),
         csl       = case
                       when w.csl ? 'type' and f.csl ? 'type' and w.csl -> 'type' <> f.csl -> 'type' then w.csl
                       else f.csl || w.csl
                     end
    from public.works f
   where w.id = into_id and f.id = from_id;

  update public.fragments set work_id = into_id where work_id = from_id;

  -- The shelf links, as before: the note and the shelf date travel with the
  -- row, the survivor's note stands, the earlier date wins.
  insert into public.person_works as survivor (person_id, work_id, note, created_at)
  select pw.person_id, into_id, pw.note, pw.created_at
    from public.person_works pw
   where pw.work_id = from_id
  on conflict (person_id, work_id) do update
     set note       = coalesce(nullif(btrim(survivor.note), ''), nullif(btrim(excluded.note), '')),
         created_at = least(survivor.created_at, excluded.created_at);

  -- Keys the loser already carried from earlier merges — re-pointed BEFORE the
  -- delete, whose cascade would otherwise take them.
  update public.work_aliases set work_id = into_id where work_id = from_id;

  delete from public.works where id = from_id;

  insert into public.work_aliases (slug, work_id) values (from_slug, into_id);
end;
$$;

revoke execute on function public.merge_works(uuid, uuid) from public, anon;
grant execute on function public.merge_works(uuid, uuid) to authenticated;

comment on function public.merge_works(uuid, uuid) is
  'Fold one work into another, atomically: absorb blank fields (csl only when the kinds agree), remap fragments.work_id AND person_works (keeping the note and the shelf date), keep the source''s slug as an alias of the survivor, delete the source.';

-- ══════════════════════════════════════════════════════════════════════════
-- The fold, checked before this commits. The check rides inside the migration
-- rather than in a separate rehearsal: one transaction, so a failure here
-- undoes all of it.
--
-- ⚠ BY RULE, NOT BY COUNT: every row with a kind this knows is typed, every
-- row with a year carries it, nothing else gained a fact, and no kind exists
-- that the fold did not map. A count copied from a query would be stale the
-- moment a work was added between writing this and applying it.
-- ══════════════════════════════════════════════════════════════════════════
do $$
declare
  unmapped  int;
  untyped   int;
  undated   int;
  stray     int;
begin
  select count(*) into unmapped from public.works where kind is not null and kind not in ('book', 'collection');
  if unmapped > 0 then
    raise exception 'Fold refused: % work(s) have a kind it does not map.', unmapped;
  end if;
  select count(*) into untyped from public.works
   where kind in ('book', 'collection') and csl ->> 'type' is distinct from 'book';
  select count(*) into undated from public.works
   where year is not null and (csl -> 'issued' -> 'date-parts' -> 0 ->> 0)::int is distinct from year;
  select count(*) into stray from public.works
   where kind is null and year is null and csl <> '{}'::jsonb;
  if untyped + undated + stray > 0 then
    raise exception 'Fold check failed: % untyped, % undated, % with facts from nowhere.', untyped, undated, stray;
  end if;
end;
$$;
