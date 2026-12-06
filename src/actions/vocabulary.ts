// ============================================================================
// Vocabulary management (docs/admin.md §8): subjects, authors, works.
//
// Delete is FK-safe: fragment_subjects cascades; fragments.author_id/work_id and
// works.author_id are ON DELETE SET NULL — a fragment is never orphaned.
//
// ⚠ MERGE IS NOT A DELETE, and this file used to treat it as one. Each merge
// ran its remapping writes with the result thrown away and then hard-deleted
// the merged-from row, so a transient failure mid-way NULLED a fragment's
// author instead of moving it — and the works merge never remapped
// `person_works` at all, whose FK cascades, so it destroyed people's shelf
// links and the notes on them. Both were silent; both reported success.
//
// The remapping now lives in three plpgsql functions
// (`20260809013157_vocabulary_merges_are_one_transaction.sql`), which is what
// makes it atomic: one call, one transaction, no half-merged state to find
// later. **Read that migration before changing anything here** — the absorption
// rule and the ordering are argued there, and this file is only the door.
// ============================================================================
import { defineAction } from 'astro:actions';
import { z } from 'astro/zod';
import { slugify } from '../lib/slug';
import { cleanFacts, keysCitedIn } from '../lib/work-types';
import type { Json } from '../lib/database.types';
import { type DB, fail, likeLiteral, requireAdmin, uniqueSlug, optText, optUuid } from './_shared';

/** `from` and `into`, the only input any of the four merges takes. */
const mergeInput = z.object({ from: z.uuid(), into: z.uuid() });

/**
 * Call one of the merge functions and turn a refusal into the sentence it
 * deserves.
 *
 * The mapping is by SQLSTATE rather than by message so that the words stay the
 * database's to change: `22023` is the function's own "pick two different
 * ones", `P0002` is "one of them is already gone" (someone deleted it in
 * another tab), `42501` is the is_admin() line — unreachable from here, since
 * the handler guards first, but mapped anyway rather than surfacing as a 500 if
 * that ever stops being true.
 */
async function merge(sb: DB, fn: 'merge_subjects' | 'merge_authors' | 'merge_works', from: string, into: string) {
  const { error } = await sb.rpc(fn, { from_id: from, into_id: into });
  if (!error) return { ok: true };
  const code =
    error.code === '22023'
      ? 'BAD_REQUEST'
      : error.code === 'P0002'
        ? 'NOT_FOUND'
        : error.code === '42501'
          ? 'FORBIDDEN'
          : 'INTERNAL_SERVER_ERROR';
  throw fail(error.message, code);
}

export const subjects = {
  update: defineAction({
    accept: 'form',
    input: z.object({ id: z.uuid(), name: z.string().min(1), definition: optText }),
    handler: async (input, ctx) => {
      requireAdmin(ctx);
      const sb = ctx.locals.supabase;
      const slug = await uniqueSlug(sb, 'subjects', slugify(input.name), input.id);
      const { error } = await sb
        .from('subjects')
        .update({ name: input.name.trim(), slug, definition: input.definition ?? null })
        .eq('id', input.id);
      if (error) throw fail(error.message);
      return { ok: true };
    },
  }),
  remove: defineAction({
    accept: 'form',
    input: z.object({ id: z.uuid() }),
    handler: async (input, ctx) => {
      requireAdmin(ctx);
      const { error } = await ctx.locals.supabase.from('subjects').delete().eq('id', input.id);
      if (error) throw fail(error.message);
      return { ok: true };
    },
  }),
  merge: defineAction({
    accept: 'form',
    input: mergeInput,
    handler: async (input, ctx) => {
      requireAdmin(ctx);
      // Checked here as well as in the function: this one is a slip of the
      // hand, not a failure, and it deserves an answer without a round trip.
      if (input.from === input.into) throw fail('Pick two different subjects', 'BAD_REQUEST');
      return merge(ctx.locals.supabase, 'merge_subjects', input.from, input.into);
    },
  }),
};

export const authors = {
  update: defineAction({
    accept: 'form',
    input: z.object({ id: z.uuid(), name: z.string().min(1), note: optText }),
    handler: async (input, ctx) => {
      requireAdmin(ctx);
      const sb = ctx.locals.supabase;
      const slug = await uniqueSlug(sb, 'authors', slugify(input.name), input.id);
      const { error } = await sb
        .from('authors')
        .update({ name: input.name.trim(), slug, note: input.note ?? null })
        .eq('id', input.id);
      if (error) throw fail(error.message);
      return { ok: true };
    },
  }),
  remove: defineAction({
    accept: 'form',
    input: z.object({ id: z.uuid() }),
    handler: async (input, ctx) => {
      requireAdmin(ctx);
      const { error } = await ctx.locals.supabase.from('authors').delete().eq('id', input.id);
      if (error) throw fail(error.message);
      return { ok: true };
    },
  }),
  merge: defineAction({
    accept: 'form',
    input: mergeInput,
    handler: async (input, ctx) => {
      requireAdmin(ctx);
      if (input.from === input.into) throw fail('Pick two different authors', 'BAD_REQUEST');
      return merge(ctx.locals.supabase, 'merge_authors', input.from, input.into);
    },
  }),
};

/**
 * The pieces whose text cites a work — by its key or by any key a merge left
 * pointing at it — and the pieces only an EARLIER VERSION of which does.
 *
 * Trashed pieces count: a restore brings the text back, citations and all.
 * Versions count because resuming one restores its body (plan 47 · phase C,
 * decision 3: "in the text and in old versions"). `like` narrows it in the
 * database; `keysCitedIn` decides, so `[@meditations-2]` does not count as
 * citing `meditations`.
 */
async function piecesCiting(sb: DB, workId: string): Promise<string[]> {
  const [{ data: work, error }, { data: aliases, error: aliasErr }] = await Promise.all([
    sb.from('works').select('slug').eq('id', workId).maybeSingle(),
    sb.from('work_aliases').select('slug').eq('work_id', workId),
  ]);
  if (error || aliasErr) throw fail((error ?? aliasErr)!.message);
  if (!work) return [];
  const keys = [work.slug, ...(aliases ?? []).map((a) => a.slug)];
  const names = new Map<string, string>();
  const older = new Set<string>();
  for (const key of keys) {
    const pattern = `%[@${likeLiteral(key)}%`;
    const [{ data: live, error: e1 }, { data: versions, error: e2 }] = await Promise.all([
      sb.from('fragments').select('id, title, body').like('body', pattern),
      sb.from('fragment_versions').select('fragment_id, body').like('body', pattern),
    ]);
    if (e1 || e2) throw fail((e1 ?? e2)!.message);
    for (const f of live ?? []) {
      if (keysCitedIn(f.body ?? '').has(key))
        names.set(f.id, f.title?.trim() ? `“${f.title.trim()}”` : 'an untitled piece');
    }
    for (const v of versions ?? []) if (keysCitedIn(v.body ?? '').has(key)) older.add(v.fragment_id);
  }
  const missing = [...older].filter((id) => !names.has(id));
  if (missing.length) {
    const { data, error: e3 } = await sb.from('fragments').select('id, title').in('id', missing);
    if (e3) throw fail(e3.message);
    for (const f of data ?? [])
      names.set(f.id, `an earlier version of ${f.title?.trim() ? `“${f.title.trim()}”` : 'an untitled piece'}`);
  }
  return [...names.values()];
}

export const works = {
  /*
    ⚠ THE ONE WRITE PATH FOR A WORK (ADR 0034): the Library's row and its
    "Cited as" sheet, and the citing sheet's "＋ Add" — all of them here.

    IT OWNS THE WHOLE ROW, as `_shared.ts` says an action must when a field
    can be cleared: an empty form field never reaches the schema, so "cleared"
    and "not sent" are the same thing. An absent author means none; the facts
    are always sent — `{}` when nothing is known.

    ⚠ THE SLUG IS NEVER RE-DERIVED. It was, on every rename, until 2026-12-06 —
    harmless while nothing addressed a work by it, and fatal once `[@slug]` in a
    body does: a retitled book would orphan every citation of it, in published
    text and in every saved version. The slug is fixed when the work is first
    filed (decision 3 of plan 47's phase C; ADR 0048).
  */
  save: defineAction({
    accept: 'form',
    input: z.object({
      id: optUuid,
      title: z.string().trim().min(1, 'A work needs a title'),
      author_id: optUuid,
      facts: z.string().min(1),
    }),
    handler: async (input, ctx) => {
      requireAdmin(ctx);
      const sb = ctx.locals.supabase;
      let raw: unknown;
      try {
        raw = JSON.parse(input.facts);
      } catch {
        throw fail('The facts arrived garbled — nothing was saved.', 'BAD_REQUEST');
      }
      const clean = cleanFacts(raw);
      if (!clean.ok) throw fail(clean.error, 'BAD_REQUEST');
      const row = { title: input.title, author_id: input.author_id ?? null, csl: clean.facts as Json };
      if (input.id) {
        const { data, error } = await sb.from('works').update(row).eq('id', input.id).select('id, slug').maybeSingle();
        if (error) throw fail(error.message);
        if (!data) throw fail('That work no longer exists.', 'NOT_FOUND');
        return { ok: true, id: data.id, key: data.slug };
      }
      const slug = await uniqueSlug(sb, 'works', slugify(input.title));
      const { data, error } = await sb
        .from('works')
        .insert({ ...row, slug })
        .select('id, slug')
        .single();
      if (error) throw fail(error.message);
      return { ok: true, id: data.id, key: data.slug };
    },
  }),
  /*
    ⚠ REFUSED WHILE A PIECE CITES IT — the one delete in the Library that is.
    `library-delete.ts` argues the opposite for a quote or a shelf, and both
    are right: a quote filed under a deleted work keeps its words and its
    attribution line (`work_id` is set null), and a shelf link is ten seconds
    to re-add. A citation is a key in someone's text; delete the work and the
    published note reads as a hole, with nothing to say what was there.
    Merge is the way to retire a duplicate — its key lives on as an alias.
  */
  remove: defineAction({
    accept: 'form',
    input: z.object({ id: z.uuid() }),
    handler: async (input, ctx) => {
      requireAdmin(ctx);
      const sb = ctx.locals.supabase;
      const citing = await piecesCiting(sb, input.id);
      if (citing.length) {
        const list =
          citing.length > 3 ? `${citing.slice(0, 3).join(', ')} and ${citing.length - 3} more` : citing.join(', ');
        throw fail(
          `Not deleted — cited in ${list}. To retire a duplicate, merge it into the other: its citations follow.`,
          'CONFLICT',
        );
      }
      const { error } = await sb.from('works').delete().eq('id', input.id);
      if (error) throw fail(error.message);
      return { ok: true };
    },
  }),
  merge: defineAction({
    accept: 'form',
    input: mergeInput,
    handler: async (input, ctx) => {
      requireAdmin(ctx);
      if (input.from === input.into) throw fail('Pick two different works', 'BAD_REQUEST');
      return merge(ctx.locals.supabase, 'merge_works', input.from, input.into);
    },
  }),
};
