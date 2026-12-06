/*
  /blog/[slug]/pages.json — every page of a book read a chapter per page, as
  its text is rendered on that page: `{ pages: string[] }`, page 0 first, each
  the HTML of that page's `.reading`. Find's index (plan 47 D2,
  `scripts/reader-find.ts`), fetched the first time a reader looks for
  something — on a chapter's page or in the reading sheet.

  ⚠ RENDERED BY `readingHtml`, THE FUNCTION PostArticle USES, so the blocks
  find searches are the blocks a reader sees, and a match's place in one is
  its place in the other. Sanitized as every page is; the reader parses it
  inert (DOMParser) and reads only its text.

  ⚠ ONLY A BOOK READ A CHAPTER PER PAGE. A piece read whole has one page and
  the browser's own find for it, so this is a 404 there — as it is for a work
  that does not exist, or a draft asked for by anyone but Michael. The rest
  (the preview rule, the cache headers) is the permalink's, for the
  permalink's reasons (`../[slug].astro`).

  A static segment, so it outranks `[chapter].astro` — and no chapter can be
  called this: a heading's slug never has a dot in it.
*/
import type { APIRoute } from 'astro';
import { getWritingBySlug } from '../../../lib/blog';
import { withApparatus } from '../../../lib/apparatus';
import { essayPage, readingHtml } from '../../../lib/chapter-page';
import { PRIVATE_PAGE, PUBLIC_PAGE } from '../../../lib/http-cache';

export const prerender = false;

export const GET: APIRoute = async ({ params, locals }) => {
  const slug = params.slug ?? '';
  const isAdmin = locals.user?.app_metadata?.role === 'admin';
  const loaded = slug ? await getWritingBySlug(locals.supabase, slug, { includeUnpublished: isAdmin }) : null;
  // As the pages have it (ADR 0048): the notes resolved, so the Notes page and every mark are indexed as shown.
  const item = loaded ? await withApparatus(locals.supabase, loaded) : null;
  const first = item ? essayPage(item, 0) : null;
  if (!item || !first?.paged) {
    return new Response(JSON.stringify({ error: 'not a book read a chapter per page' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': PRIVATE_PAGE },
    });
  }
  const pages = first.book.parts.map((_, k) => readingHtml(k === 0 ? first : essayPage(item, k)));
  return new Response(JSON.stringify({ pages }), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': item.status === 'published' ? PUBLIC_PAGE : PRIVATE_PAGE,
    },
  });
};
