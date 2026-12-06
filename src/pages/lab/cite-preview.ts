/*
  /lab/cite-preview — how one work reads in the house style, for the writing
  bench's citing sheet (plan 47 · step 5, round two): POST `{ item, where }`,
  get back `{ first, again, entry }` — its first note, a later short note, and
  its bibliography entry, as HTML (`<i>` for titles).

  WHY A ROUND TRIP AND NOT THE ENGINE IN THE PAGE. The style is applied by
  citeproc-js (`_long-form/csl.ts`), and shipping it and the style file to the
  browser to preview one work would be the page's heaviest script by far. The
  server already has it, for the reading bench; the sheet asks it, debounced.

  ⚠ LAB-ONLY, LIKE THE BENCHES: a 404 in production. It reads and writes
  nothing — the work arrives in the request and leaves in the answer.
*/
import type { APIRoute } from 'astro';
import { preview } from './_long-form/csl';
import { parseLocator, type CslItem } from './_long-form/work-types';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  if (import.meta.env.PROD) return new Response(null, { status: 404 });
  let body: { item?: CslItem; where?: unknown };
  try {
    body = await request.json();
  } catch {
    return new Response('Not JSON', { status: 400 });
  }
  const item = body.item;
  if (!item || typeof item !== 'object' || typeof item.type !== 'string') {
    return new Response('No work', { status: 400 });
  }
  const where = typeof body.where === 'string' ? body.where : '';
  const out = preview({ ...item, id: 'preview' }, parseLocator(where));
  return new Response(JSON.stringify(out), {
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
};
