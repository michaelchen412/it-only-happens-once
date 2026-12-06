/*
  /sitemap.xml — the route (plan 34 · §4). The XML lives in `lib/sitemap.ts`,
  which explains why `@astrojs/sitemap` cannot do this job; this file is the
  gathering half.

  ── WHAT IS IN IT, AND WHAT IS DELIBERATELY NOT ─────────────────────────────

  In: `/`, `/blog`, `/listening`, `/about`, every published constellation, and
  every published writing and quote — the seven URL shapes a reader can reach.

  ⚠ `/listening` JOINED ON 2026-08-21 AND COULD NOT HAVE BEFORE (ADR 0040). As
  `/blog?view=music` it was unlistable in principle rather than by oversight:
  `canonicalPath` drops the query string — filter state is not a document — so
  the room's canonical pointed at `/blog`, the writing feed. The sets have been
  live since 2026-08-11 and no crawler has ever been told they exist. That is
  the quietest thing the route move fixes and the one nobody would have noticed.

  Out, and each for its own reason rather than by oversight:

    • `/reading`, `/styleguide`, `/lab/*` — **dev-gated**. They are benches, not
      rooms, and `/reading` in particular was gated in 2026-08-09 precisely
      because a fabricated essay was indexable one route away from the real one.
      Plan 34 · §4 listed `/reading` in its sketch; that was written before this
      was checked, and it is wrong.
    • `/constellations` — a 301 to `/`. A sitemap lists canonical URLs; putting
      a redirect in one asks a crawler to discover the real page twice.
    • Songs — a `song` fragment has no permalink. `/blog/[slug]` resolves a
      writing or a quote and nothing else, so a song slug in here would be a
      404 with an invitation.
    • `/sign-in`, `/auth/*`, `/admin/*` — `robots.txt` already asks crawlers
      past them, and RLS is what actually stops them.
*/
import type { APIRoute } from 'astro';
import { buildSitemap, type SitemapEntry } from '../lib/sitemap';
import { listConstellations } from '../lib/constellations';
import { noted } from '../lib/read-log';
import { bookOf, partPath, readsInChapters } from '../lib/book';
import { publicSupabase } from '../lib/supabase';

export const GET: APIRoute = async ({ url }) => {
  // Session-free, so this document cannot vary by who asked for it — see
  // `publicSupabase`, and the block at the `status` filter below for what the
  // route used to have to reason about instead.
  const supabase = publicSupabase();

  const [constellations, { data: fragments, error: fragmentsError }] = await Promise.all([
    // Reused rather than re-queried, and that is the point: this helper already
    // encodes "the public truth" — published only, and empty constellations
    // filtered out because one with no published placements is not in the sky
    // yet. A second query here would be a second definition of the same word.
    //
    // ⚠ IT TAKES NO CLIENT ANY MORE (2026-08-27). It reads on the session-free
    // one by default, which is a stronger version of the guard the block below
    // reasons about: this route's document can no longer vary by who asked for
    // it, rather than merely being filtered until it doesn't.
    listConstellations(),
    supabase
      .from('fragments')
      .select('slug, updated_at, reader_format')
      .in('type', ['writing', 'quote'])
      /*
        ⚠ EXPLICIT, EVEN THOUGH RLS ALREADY SAYS SO — and plan 34 · §4 was
        wrong to argue otherwise. Its reasoning was "let RLS decide, so a draft
        cannot be listed by construction". True for a stranger. But this route
        runs under the CALLER's session, and Michael's session can read drafts:
        an admin who opened `/sitemap.xml` would generate a document containing
        unpublished slugs, and the cache header below would then be free to
        serve that document to everyone.

        `listConstellations` carries the same guard for the same reason, in its
        own words — *"the overview always shows the PUBLIC truth, even to the
        admin, whose session could otherwise see drafts."* One rule, stated
        twice, because the failure is silent both times.

        ⚠ AND IT NO LONGER RUNS UNDER THE CALLER'S SESSION AT ALL (2026-08-27).
        Both reads on this route are session-free now, so the sentence above
        describes a hazard that has been closed rather than one being held
        back by a filter. The filter stays: it is one line, it is the thing a
        reader checks first, and plan 34 · §4 was still wrong.
      */
      .eq('status', 'published')
      .is('deleted_at', null)
      .order('updated_at', { ascending: false })
      // A failed read here is a sitemap quietly missing its fragments — valid
      // XML, fewer URLs, and nothing anywhere to say it happened (plan 43 §4).
      .then(noted('sitemap: fragments')),
  ]);

  /*
    ⚠ A BOOK READ A CHAPTER PER PAGE IS SEVERAL DOCUMENTS (plan 47, phase B):
    every page after the first has its own address and is its own canonical
    (`lib/canonical.ts` keeps the path), so each is listed. The pages come
    from the body, which the list above does not read for every piece — a
    second read fetches it for the books alone. Its failure is the same
    degradation as the first's: URLs missing, and the document not cached.
  */
  const bookSlugs = (fragments ?? []).filter((f) => f.reader_format === 'chapters').map((f) => f.slug);
  const { data: books, error: booksError } = bookSlugs.length
    ? await supabase
        .from('fragments')
        .select('slug, body, updated_at')
        .in('slug', bookSlugs)
        .eq('type', 'writing')
        .eq('status', 'published')
        .is('deleted_at', null)
        .then(noted('sitemap: books'))
    : { data: [], error: null };
  const pages = (books ?? []).flatMap((b) => {
    const book = bookOf(b.body ?? '');
    if (!readsInChapters('chapters', book)) return [];
    // Page 0 is the work's own address, already listed.
    return book.parts.slice(1).map((_, i) => ({ path: partPath(b.slug, book, i + 1), lastmod: b.updated_at }));
  });

  const entries: SitemapEntry[] = [
    // No `lastmod` on the four static rooms — see the type's own note. `/`,
    // `/listening` and `/about` genuinely cannot be dated from here, and one
    // honest omission beats four plausible guesses.
    { path: '/' },
    { path: '/blog' },
    { path: '/listening' },
    { path: '/about' },
    ...(constellations ?? []).map((c) => ({ path: `/${c.slug}` })),
    ...(fragments ?? []).map((f) => ({ path: `/blog/${f.slug}`, lastmod: f.updated_at })),
    ...pages,
  ];

  /*
    ⚠ A TRUNCATED SITEMAP IS NOT WORTH AN HOUR AT THE EDGE (2026-08-27). Either
    read failing leaves valid XML with URLs missing from it — the degradation
    this route wants, and the one its `noted()` line exists to make visible —
    but caching that document is how a few seconds of Supabase trouble becomes
    an hour of telling crawlers the writing is gone. `/` learned the same lesson
    from the same incident, with a shorter window and higher stakes.
  */
  const complete = constellations !== null && !fragmentsError && !booksError;

  return new Response(buildSitemap(url.origin, entries), {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      // The same register `/blog/[slug]` uses for a published piece. Safe to
      // share precisely because of the `status` filter above: every caller now
      // gets a byte-identical document, so there is no per-session variant for
      // the CDN to hand to the wrong person.
      'Cache-Control': complete ? 'public, s-maxage=3600, stale-while-revalidate=86400' : 'private, no-store',
    },
  });
};
