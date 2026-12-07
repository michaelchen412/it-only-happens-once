// The Library as the writing sheet cites from it (ADR 0048; plan 47 · C3).
//
// The sheet needs more of a work than a reader's page does: its row id and
// its filing author, because a work made or corrected in the citing sheet is
// SAVED on Cite (decision 5, `works.save` — the whole row); and the keys
// merged works kept (`work_aliases`), so a citation written before a merge
// still shows its work rather than "no work has this key".
//
// Loaded once with the sheet's page (`WritingSheet.astro`), on the session's
// client; the sheet keeps it current as it saves.
import type { createSupabaseServerClient } from './supabase';
import { fromRow, type LibraryWork } from './work-types';

type DB = ReturnType<typeof createSupabaseServerClient>;

export interface CiteWork {
  /** `works.id` — what `works.save` updates. */
  id: string;
  /** `works.author_id` — the filing link, kept as it is when the facts are saved. */
  authorId: string | null;
  work: LibraryWork;
}

export interface CiteLibrary {
  works: CiteWork[];
  /** [kept key, the work's own key] — `work_aliases`. */
  aliases: [string, string][];
  /** The Library's people: "Who made it" offers them, as the quote sheet's Who does. */
  people: { id: string; name: string }[];
}

/**
 * The whole Library, for citing. ⚠ A FAILED READ IS AN EMPTY LIBRARY WITH
 * `failed` SET, not an error page: the writing sheet is where a piece is
 * saved, and losing the ability to write because the Library could not be
 * read would cost more than citing does. The sheet says so where citing is.
 */
export async function loadCiteLibrary(sb: DB): Promise<CiteLibrary & { failed: boolean }> {
  const [w, a, p] = await Promise.all([
    sb.from('works').select('id, slug, title, csl, author_id, authors(name)').order('title'),
    sb.from('work_aliases').select('slug, works(slug)'),
    sb.from('authors').select('id, name').order('name'),
  ]);
  const failed = Boolean(w.error || a.error || p.error);
  const works = (w.data ?? []).map((r) => ({
    id: r.id,
    authorId: r.author_id,
    work: fromRow({ ...r, author: (r.authors as { name: string } | null)?.name ?? null }),
  }));
  const aliases = ((a.data ?? []) as unknown as { slug: string; works: { slug: string } | null }[]).flatMap((r) =>
    r.works ? [[r.slug, r.works.slug] as [string, string]] : [],
  );
  return { works, aliases, people: (p.data ?? []).map((r) => ({ id: r.id, name: r.name })), failed };
}
