// Notes and citations on the READING bench (plan 47 · step 5). Server-only.
//
// What resolves them is SHIPPED now (`lib/apparatus.ts`, `lib/apparatus-syntax.ts`;
// ADR 0048), so the bench shows what readers get: the body rewritten with a
// numbered mark per note or citation, and the Notes and Sources as its last
// top-level section. What is still the bench's own: the Library read whole
// (the shipped path reads only the works a body cites), the writing bench's
// tab-made works, and the three ways a mark can open (`notes-reading.ts`) —
// the shipped one, the popover, is drawn by the shipped `readingHtml`.
//
// ⚠ READ-ONLY. `listWorks` is one `select`, on the session client, like every
// other read in this lab.
import type { createSupabaseServerClient } from '../../../lib/supabase';
import * as csl from '../../../lib/csl';
import { apparatus as resolve, type Apparatus } from '../../../lib/apparatus';
import { fromRow, type LibraryWork } from '../../../lib/work-types';

export type { LibraryWork } from '../../../lib/work-types';
export { withTabWorks } from './tab-works';

type DB = ReturnType<typeof createSupabaseServerClient>;

export async function listWorks(supabase: DB): Promise<LibraryWork[]> {
  const { data, error } = await supabase.from('works').select('slug, title, csl, authors(name)').order('title');
  if (error || !data) return [];
  return data.map((w) => fromRow({ ...w, author: (w.authors as { name: string } | null)?.name ?? null }));
}

/** The Library's people, by name — what "Who made it" offers, as the quote sheet's Who does. */
export async function listAuthors(supabase: DB): Promise<string[]> {
  const { data, error } = await supabase.from('authors').select('name').order('name');
  if (error || !data) return [];
  return data.map((a) => a.name as string);
}

// ── Notes and citations: the shipped modules (plan 47 · C2) ────────────────
//
// The finder and the resolver live in `lib/` now — what readers get is what
// this bench shows. The bench keeps its own signature (it always has the
// style to hand; the engine is loaded with the bench anyway).
export { findApparatus } from '../../../lib/apparatus-syntax';
export type { Apparatus } from '../../../lib/apparatus';

/** The body with its notes and citations resolved, in the house style — `lib/apparatus.ts`'s `apparatus`. */
export const apparatus = (md: string, works: LibraryWork[], top: number): Apparatus => resolve(md, works, top, csl);
