// ============================================================================
// How a work reads in the house style — for the two sheets that edit a work's
// facts: the Library's "Cited as" and the writing sheet's citing sheet (ADR
// 0048). Reads and writes nothing: the facts arrive in the request and the
// citation leaves in the answer.
//
// WHY A ROUND TRIP AND NOT THE ENGINE IN THE PAGE. The style is applied by
// citeproc-js (`lib/csl.ts`), about a megabyte with the style file — shipping
// that to the browser to preview one work would make it the admin's heaviest
// script by far. The server has it for the reading page; the sheet asks it,
// debounced.
//
// ⚠ THE ENGINE IS IMPORTED ON THE FIRST CALL, NOT WITH THIS FILE. Every action
// namespace is loaded by `index.ts` on every action request, so a top-level
// import would put citeproc's start-up on a check-in's autosave.
// ============================================================================
import { defineAction } from 'astro:actions';
import { z } from 'astro/zod';
import { cleanFacts, parseLocator, type CslItem } from '../lib/work-types';
import { fail, requireAdmin } from './_shared';

export const citations = {
  /** `{ first, again, entry }`: the first note, a later short note, and the Sources entry — HTML, `<i>` for titles. */
  preview: defineAction({
    accept: 'json',
    input: z.object({
      title: z.string().max(500),
      facts: z.unknown(),
      where: z.string().max(200).default(''),
    }),
    handler: async (input, ctx) => {
      requireAdmin(ctx);
      const clean = cleanFacts(input.facts);
      if (!clean.ok) throw fail(clean.error, 'BAD_REQUEST');
      const { preview } = await import('../lib/csl');
      const item = { type: 'book', ...clean.facts, id: 'preview', title: input.title.trim() } as CslItem;
      return preview(item, parseLocator(input.where));
    },
  }),
};
