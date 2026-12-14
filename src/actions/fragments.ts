// ============================================================================
// Fragment mutations — writing and quote, plus trash/bulk, the read-only
// helpers the editor sheets call, and an essay's music (docs/admin.md §4–§6).
//
// `persist` lives here rather than in _shared.ts: it is the fragment write, not
// a general utility, and it owns the two date rules and the concurrency guard.
// ============================================================================
import { defineAction } from 'astro:actions';
import { getSecret } from 'astro:env/server';
import { z } from 'astro/zod';
import { slugify } from '../lib/slug';
import { musicEmbed, musicRefUrl, parseMusicRef } from '../lib/media';
import { provenanceLine } from '../lib/provenance';
import type { Database, Json } from '../lib/database.types';
import {
  type DB,
  fail,
  fragmentStatus,
  fragmentSlug,
  likeLiteral,
  requireAdmin,
  optDatetimeLocal,
  optText,
  optUrl,
  optUuid,
} from './_shared';
// ⚠ THE CORPUS BORROWS HQ'S CLOCK, AND ONLY FOR THE CALENDAR HALF. `homeTimezone`
// reads the configured zone from `settings`; `localToday` + `ymdToUtc` turn it
// into the calendar position `occurred_at` is supposed to hold. See `autoOccurredAt`.
import { homeTimezone, localToday, ymdToUtc } from '../lib/hq/time';
import { citedKeys, unknownKeys } from '../lib/apparatus';
import { findApparatus, unknownKeysLine } from '../lib/apparatus-syntax';

type FragmentInsert = Database['public']['Tables']['fragments']['Insert'];

/** `unknownKeys`, its read failure said as an action's: publishing waits for the Library. */
async function lostKeys(sb: DB, md: string): Promise<string[]> {
  try {
    return await unknownKeys(sb, md);
  } catch (e) {
    throw fail(`Not published — ${(e as Error).message}`);
  }
}

// ⚠ The next two are exported for `src/tests/actions-pure.test.ts` and are
// imported by nothing else. They are the slug and date rules a fragment is
// saved under — pure, total, and previously unreachable from any test.

/** The first `n` words of a body, whitespace collapsed — a slug's last resort. */
export function firstWords(text: string, n = 7): string {
  return text.trim().split(/\s+/).slice(0, n).join(' ');
}

/**
 * The date a piece is filed under when nobody chose one — TODAY in the
 * configured home zone, stored as that day's UTC midnight.
 *
 * ⚠⚠ THIS WAS `new Date().toISOString()` AND IT FILED THINGS UNDER THE WRONG DAY
 * (plan 42 · §4.C.7, ADR 0039). `occurred_at` at `date_precision: 'day'` is a
 * CALENDAR DATE — the day the piece belongs to — and `now` is an INSTANT. On a
 * UTC server those disagree for every evening in the Americas: a quote saved at
 * 6pm Pacific stored `…T01:00Z` and was filed under TOMORROW, on the public
 * blog, permanently. **No rendering repairs a wrong day that is already in the
 * column**, which is why this is the write site and not `shortDate`.
 *
 * ⚠ IT MATCHES WHAT A BACKDATED PIECE ALREADY STORES, which is the test that
 * makes the two paths agree: `occurredAtFrom('2023-04-19T00:00')` gives
 * `2023-04-19T00:00:00Z`, and so does this for the 19th. One convention, one
 * reader (`shortDate` and `Timestamp`, both in UTC), two writers that agree.
 *
 * ⚠ NOT `zonedTimeToUtc(today, '00:00', tz)`, which is the tempting near-miss:
 * that stores local midnight as a real instant — `07:00Z` for Los Angeles,
 * fine — but `15:00Z` the *previous day* for Tokyo, so the UTC read comes back
 * a day early and the bug returns wearing the other hemisphere. A calendar
 * position has no zone by construction, and `ymdToUtc` is the function that
 * says so.
 */
export function autoOccurredAtFor(tz: string, now = new Date()): string {
  return ymdToUtc(localToday(tz, now)).toISOString();
}

/** The same rule, reading the zone the site is configured to live in. */
async function autoOccurredAt(sb: DB): Promise<string> {
  return autoOccurredAtFor(await homeTimezone(sb));
}

/** A bare year → Jan 1 noon UTC. Paired with date_precision 'year'. */
export function yearToISO(year: number): string {
  return new Date(`${year}-01-01T12:00:00Z`).toISOString();
}

/**
 * The manual `<input type="datetime-local">` override → the instant we store.
 *
 * ⚠ THE SHAPE IS THE SCHEMA'S JOB AND THE INSTANT IS THIS ONE'S, exactly as
 * `optYmd` splits with `parseYmd`. `optDatetimeLocal` has already refused
 * anything that isn't `YYYY-MM-DDTHH:MM`; what it cannot see is a string of
 * the right shape naming a moment that does not exist, and `new Date` answers
 * that with `NaN` rather than a throw — so a `RangeError` used to escape
 * `toISOString()` as a 500 on a save the person could have fixed in a second.
 *
 * ⚠ AND ONE HOLE SURVIVES BOTH CHECKS, deliberately, because closing it costs
 * more than it is worth: `2026-02-31T10:00` is neither malformed nor NaN — V8
 * rolls it forward to **3 March**. No browser's date picker can produce it, it
 * can only arrive from a hand-built request, and the failure it causes is a
 * fragment dated three days late rather than anything lost. `optYmd` carries
 * the same limit and says so in the same words.
 */
function occurredAtFrom(local: string): string {
  // ⚠ `+ 'Z'` — READ AS A WALL CLOCK, NOT IN THE SERVER'S ZONE (plan 42 ·
  // §4.C.7). `new Date('2023-04-19T00:00')` is parsed in whatever zone the
  // process happens to be in: UTC on Vercel, so production was right by
  // accident, and four hours off on the machine this repo's tests run on —
  // which is how the unit test that pins the two write paths together found it.
  // A `datetime-local` field has no zone by construction, `occurred_at` at day
  // precision is a calendar date with no zone either (ADR 0039), and the only
  // thing standing between them was an environment variable.
  //
  // ⚠ A NO-OP IN PRODUCTION, deliberately: on a UTC server both readings are the
  // same instant, so this changes no stored value and nothing needs backfilling
  // on its account. It removes a dependency, not a behaviour.
  const at = new Date(`${local}Z`);
  if (Number.isNaN(at.getTime())) throw fail('That posted date isn’t a real moment', 'BAD_REQUEST');
  return at.toISOString();
}

/** Upsert an author by name; return its id (or null for blank). Idempotent by slug. */
async function resolveAuthor(sb: DB, name?: string): Promise<string | null> {
  const n = name?.trim();
  if (!n) return null;
  const slug = slugify(n);
  const { error } = await sb.from('authors').upsert({ name: n, slug }, { onConflict: 'slug', ignoreDuplicates: true });
  if (error) throw fail(error.message);
  // ⚠ THE FOLLOW-UP READ'S ERROR IS CHECKED TOO, and it is not ceremony: this
  // read is the only thing that turns a name into the id the fragment stores.
  // A transient failure here used to return null, which is indistinguishable
  // from "nobody was named" — so the quote saved with its WHO facet silently
  // dropped and the derived attribution line lost the author. Same for the
  // row-not-found case: the upsert just succeeded, so an absent row means the
  // read is lying, not that there is no author.
  const { data, error: readErr } = await sb.from('authors').select('id').eq('slug', slug).maybeSingle();
  if (readErr) throw fail(readErr.message);
  if (!data) throw fail('Couldn’t file that author — nothing was saved.');
  return data.id;
}

/**
 * The work a typed title names — or a new one, filed under `authorId`.
 *
 * ⚠ BY TITLE FIRST, THEN BY KEY, AND ONLY THEN A NEW ROW. Until 2026-12-06 a
 * work's slug was re-derived from its title on every rename, so "the work with
 * this title's slug" and "the work with this title" were the same question and
 * an upsert on `slug` answered it. Slugs are frozen now (a citation's `[@key]`
 * must never break; ADR 0048), so a renamed work keeps its OLD slug — and
 * typing its new title would have filed a second copy beside it. A merged-away
 * work's key is an alias of the work it went into; typing its title files
 * there, and the database would refuse a new row taking that key anyway
 * (`works_slug_is_free_of_aliases`).
 */
async function resolveWork(sb: DB, title?: string, authorId?: string | null): Promise<string | null> {
  const t = title?.trim();
  if (!t) return null;
  const slug = slugify(t);
  const [{ data: named, error: nameErr }, { data: alias, error: aliasErr }] = await Promise.all([
    sb.from('works').select('id').ilike('title', likeLiteral(t)).order('created_at').limit(1),
    sb.from('work_aliases').select('work_id').eq('slug', slug).maybeSingle(),
  ]);
  if (nameErr || aliasErr) throw fail((nameErr ?? aliasErr)!.message);
  if (named?.length) return named[0].id;
  if (alias) return alias.work_id;
  const { error } = await sb
    .from('works')
    .upsert({ title: t, slug, author_id: authorId ?? null }, { onConflict: 'slug', ignoreDuplicates: true });
  if (error) throw fail(error.message);
  // Checked for the same reason as `resolveAuthor`'s — a dropped read here is a
  // fragment filed under no work at all, reported as success.
  const { data, error: readErr } = await sb.from('works').select('id').eq('slug', slug).maybeSingle();
  if (readErr) throw fail(readErr.message);
  if (!data) throw fail('Couldn’t file that work — nothing was saved.');
  return data.id;
}

/**
 * Reconcile a fragment's subject links, creating any new subjects on the fly.
 *
 * ⚠ A DIFF, NOT A WIPE, AND IT USED TO BE A WIPE WITH THE WIDEST WINDOW IN THE
 * LAYER (plans/30 · §4). The old shape deleted every link FIRST and then did
 * three more things — upsert the new subjects, read their ids, insert the links
 * — so a failure at any of the three left the piece with no subjects at all,
 * having reported nothing. That is not a rare corner: this runs on every save
 * of every fragment, including each autosave of a draft, and the tags are how
 * a piece is found again.
 *
 * The shape is `links.setPeople`'s, which had already worked it out next door
 * (plans/26): remove exactly what was unticked, add exactly what was ticked,
 * leave what was already right alone. Two properties fall out, and the second
 * is the one that matters:
 *
 *   1. The common save — a body edit with the tags untouched — now writes
 *      NOTHING, where before it rewrote every link.
 *   2. A failure can only ever cost the tags you were actually changing. There
 *      is no longer any moment at which the fragment has fewer subjects than
 *      both the before and the after state.
 *
 * The target set is resolved BEFORE anything is removed, which is the half a
 * naive diff gets wrong: reading `subjects` after the delete would put the same
 * three fallible steps back inside the window.
 */
export async function syncSubjects(sb: DB, fragmentId: string, raw?: string): Promise<void> {
  const rows = (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((name) => ({ name, slug: slugify(name) }))
    .filter((r) => r.slug);

  let wanted: string[] = [];
  if (rows.length) {
    const { error: upErr } = await sb.from('subjects').upsert(rows, { onConflict: 'slug', ignoreDuplicates: true });
    if (upErr) throw fail(upErr.message);

    const { data: subs, error: selErr } = await sb
      .from('subjects')
      .select('id')
      .in(
        'slug',
        rows.map((r) => r.slug),
      );
    if (selErr) throw fail(selErr.message);
    // Deduped: two spellings of one subject ("Grief, grief") slug to the same
    // row, and inserting that pair twice is a unique-violation, not a tag.
    wanted = [...new Set((subs ?? []).map((s) => s.id))];
  }

  const { data: current, error: readErr } = await sb
    .from('fragment_subjects')
    .select('subject_id')
    .eq('fragment_id', fragmentId);
  if (readErr) throw fail(readErr.message);

  const have = new Set((current ?? []).map((r) => r.subject_id));
  const gone = [...have].filter((id) => !wanted.includes(id));
  const added = wanted.filter((id) => !have.has(id));

  if (gone.length) {
    const { error } = await sb.from('fragment_subjects').delete().eq('fragment_id', fragmentId).in('subject_id', gone);
    if (error) throw fail(error.message);
  }
  if (added.length) {
    const { error } = await sb
      .from('fragment_subjects')
      .insert(added.map((subject_id) => ({ fragment_id: fragmentId, subject_id })));
    if (error) throw fail(error.message);
  }
}

/**
 * Insert or update a fragment, then reconcile its subjects. Handles two dates:
 *
 *  - `published_at` — stamped on the FIRST publish only; never cleared on
 *    unpublish (it's the historical "first went live" moment).
 *  - `occurred_at` (the public posted/added date) — if `row` carries an explicit
 *    value (a manual override, or quote/song provenance), it wins. Otherwise, on
 *    a writing's first publish it snaps to now (so the posted date = publish
 *    date, automatically). Otherwise it's left untouched (draft edits, or
 *    re-editing a published piece don't move its posted date).
 *
 * A present `id` whose row doesn't exist is an INSERT with that id — the
 * editor mints ids client-side, so "unknown id" means "created before the
 * server had seen it", not an error.
 *
 * `baseUpdatedAt` is the optimistic-concurrency token: when given, the update
 * only applies if the row's `updated_at` still equals it — enforced in the
 * UPDATE's WHERE clause, so the check is atomic — and a miss is a CONFLICT the
 * client resolves (never a silent overwrite). Callers treat the value as an
 * opaque string: compared verbatim, never reformatted.
 */
async function persist(
  sb: DB,
  id: string | undefined,
  row: Omit<FragmentInsert, 'id' | 'published_at'>,
  subjects: string | undefined,
  baseUpdatedAt?: string,
): Promise<{ id: string; slug: string; updated_at: string }> {
  const publishing = row.status === 'published';
  const now = new Date().toISOString();

  let existing: { published_at: string | null; occurred_at: string } | null = null;
  if (id) {
    const { data, error } = await sb.from('fragments').select('published_at, occurred_at').eq('id', id).maybeSingle();
    if (error) throw fail(error.message);
    existing = data;
  }

  const published_at = publishing ? (existing?.published_at ?? now) : (existing?.published_at ?? null);

  const payload: FragmentInsert = { ...row, published_at };
  if (row.occurred_at === undefined) {
    // No explicit date: today on a first publish, and on any insert; otherwise
    // leave it alone, so a draft edit or a re-publish never moves the date.
    //
    // ⚠ `autoOccurredAt`, NOT `now` — different KINDS of value, and the
    // difference is a whole day for every evening west of Greenwich. ADR 0039.
    //
    // ⚠ AND AN INSERT NOW SETS IT RATHER THAN FALLING THROUGH TO THE COLUMN
    // DEFAULT. `occurred_at timestamptz not null default now()` is the same
    // instant-for-a-calendar-date mistake one layer down, in SQL, where this
    // fix cannot reach it — so a DRAFT created at 6pm Pacific was filed under
    // tomorrow too. It only ever showed in the manager's Posted column, because
    // a first publish overwrites it, but "wrong until you publish" is still
    // wrong. Setting it here fixes that without a migration, and leaves the
    // column default as nothing but a backstop.
    const firstPublish = publishing && !existing?.published_at;
    if (!existing || firstPublish) payload.occurred_at = await autoOccurredAt(sb);
    else delete payload.occurred_at;
  }

  let saved: { id: string; slug: string; updated_at: string };
  if (id && existing) {
    let q = sb.from('fragments').update(payload).eq('id', id);
    if (baseUpdatedAt) q = q.eq('updated_at', baseUpdatedAt);
    const { data, error } = await q.select('id, slug, updated_at').maybeSingle();
    if (error) throw fail(error.message);
    if (!data) {
      // Zero rows: the guard didn't match (or the row vanished mid-flight).
      if (baseUpdatedAt) throw fail('This piece changed on the server after it was loaded here', 'CONFLICT');
      throw fail('That fragment no longer exists', 'NOT_FOUND');
    }
    saved = data;
  } else {
    const { data, error } = await sb
      .from('fragments')
      .insert(id ? { ...payload, id } : payload)
      .select('id, slug, updated_at')
      .single();
    if (error) throw fail(error.message);
    saved = data;
  }

  await syncSubjects(sb, saved.id, subjects);
  return saved;
}

export const fragments = {
  /**
   * Create or edit a long-form `writing` fragment (body is Markdown).
   * Title and body are optional so autosave can persist an untitled draft;
   * both are required to *publish*. `occurred_at` is an optional override
   * (datetime-local) for backdating legacy posts — absent means automatic.
   */
  saveWriting: defineAction({
    accept: 'form',
    input: z.object({
      id: optUuid, // minted client-side, so a first save is an insert-with-id
      title: optText,
      slug: optText,
      excerpt: optText,
      body: optText,
      occurred_at: optDatetimeLocal, // override; absent = auto (publish date)
      status: fragmentStatus,
      subjects: optText,
      base_updated_at: optText, // opaque concurrency token; mismatch → CONFLICT
    }),
    handler: async (input, ctx) => {
      requireAdmin(ctx);
      const sb = ctx.locals.supabase;
      const publishing = input.status === 'published';
      const title = input.title?.trim() ?? '';
      const body = input.body ?? '';
      if (publishing && !title) throw fail('Add a title before publishing', 'BAD_REQUEST');
      if (publishing && !body.trim()) throw fail('Write something before publishing', 'BAD_REQUEST');
      /*
        ⚠ A CITATION NO WORK HAS IS NOT PUBLISHED (ADR 0048 · decision 6) —
        here, not only in the publish dialog, because the dialog is one of
        three ways a piece goes live: "Save changes" on a published piece
        saves at this status without it, and so does the manager's bulk
        Publish (`bulk`, below). A draft keeps one freely: it is being written.
      */
      if (publishing) {
        const lost = await lostKeys(sb, body);
        if (lost.length) throw fail(unknownKeysLine(lost), 'BAD_REQUEST');
      }

      const slug = await fragmentSlug(sb, {
        id: input.id,
        override: input.slug,
        base: title || firstWords(body) || 'untitled',
      });
      const row: Omit<FragmentInsert, 'id' | 'published_at'> = {
        type: 'writing',
        title: title || null,
        slug,
        excerpt: input.excerpt ?? null,
        body: body || null,
        status: input.status,
      };
      if (input.occurred_at) {
        row.occurred_at = occurredAtFrom(input.occurred_at);
        row.date_precision = 'day';
      }
      return persist(sb, input.id, row, input.subjects, input.base_updated_at);
    },
  }),

  /** Create or edit a `quote` fragment. */
  saveQuote: defineAction({
    accept: 'form',
    input: z.object({
      id: optText,
      body: z.string().min(1, 'The quote can’t be empty'),
      /**
       * The per-quote OVERRIDE, and nothing else (docs/plans/17a). Absent means
       * "derive it", which is the case for every quote in the corpus. It is
       * still the column both public renderers read, so it is written on every
       * save — just never typed.
       */
      attribution: optText,
      /** WHERE in the work: "Book 2:2", "John 3:16", "Letter 24:19–20, p. 19". */
      citation: optText,
      source_url: optUrl,
      // provenance facets. The combo submits an id when an existing entity was
      // chosen; the *_name is only used to create-by-name when the id is absent.
      author_id: optUuid, // WHO
      work_id: optUuid, //   FROM
      author_name: optText,
      work_name: optText,
      /**
       * WHO = ME. Sent as '1' or not at all — the sheet strips its "Me" sentinel
       * out of `author_id`/`author_name` and sets this instead, so there is no
       * path by which Michael becomes a row in `authors`.
       */
      is_self: optText,
      occurred_at: optDatetimeLocal, // override for legacy quotes; absent = automatic
      status: fragmentStatus,
      subjects: optText,
      slug: optText,
    }),
    handler: async (input, ctx) => {
      requireAdmin(ctx);
      const sb = ctx.locals.supabase;
      // ⚠ `details` IS DOWN TO ONE KEY, and that is the whole story of plan 17.
      // It is a drawer, not a schema: a key here is write-only until something
      // renders it, and nothing warns you when nothing does. Four have gone —
      // `source_author` and `work_year` (0 rows each, dead in three files),
      // `source_title` (42 rows, 41 of them a verbatim copy of `works.title`,
      // labelled in the form as "shown after the attribution" and shown in
      // exactly zero places a reader could reach), and `page` (7 rows, folded
      // into the locator beside it — "p. 41" is a reference like any other).
      // What is left is the WHERE, and it is about to get a public surface.
      const details: Record<string, Json> = {};
      if (input.citation) details.citation = input.citation;
      // ⚠ Me is a FLAG, never an author. Belt and braces with the sheet's strip:
      // this is the line that guarantees no `authors` row is ever upserted for
      // Michael, whatever a client sends.
      const is_self = input.is_self === '1';
      // Prefer the chosen entity's id; fall back to creating one by name.
      let author_id = is_self ? null : (input.author_id ?? (await resolveAuthor(sb, input.author_name)));
      const work_id = input.work_id ?? (await resolveWork(sb, input.work_name, author_id));
      // Integrity: a work belongs to one author, so the work's canonical author is
      // authoritative — this keeps fragment.author_id and work.author_id from ever
      // disagreeing (e.g. "Letters from a Stoic" can't be filed under Ocean Vuong),
      // even if the client sent a mismatched pair. Authorless works (The Bible)
      // leave the chosen author untouched.
      let workTitle: string | null = null;
      if (work_id) {
        // ⚠ THIS READ DECIDES THE ATTRIBUTION, so a failure of it cannot be
        // allowed to read as an answer. Unchecked, a blip left `w` undefined —
        // the snap below didn't happen and `workTitle` stayed null — and the
        // quote saved with a *wrong* line under a correct `work_id`, silently.
        // That is the one failure this whole derivation exists to prevent.
        const { data: w, error: workErr } = await sb
          .from('works')
          .select('author_id, title')
          .eq('id', work_id)
          .maybeSingle();
        if (workErr) throw fail(workErr.message);
        if (!w) throw fail('That work no longer exists.', 'NOT_FOUND');
        // ⚠ but never onto a self-authored quote — the snap exists to keep the
        // facet honest, and "Michael's own line, filed under a book he was
        // reading" must not become "by that book's author".
        if (!is_self && w.author_id) author_id = w.author_id;
        workTitle = w.title;
      }
      // ⚠ THE SHOWN LINE IS DERIVED HERE, FROM WHAT WAS ACTUALLY STORED — not
      // in the browser, and not from the names the form happened to send.
      //
      // The sheet computes the same line for its preview, and that duplication
      // is deliberate: the preview has to be instant. But only ONE of the two
      // may be authoritative, and it has to be the one that also decides
      // `author_id` — otherwise the work-wins snap just above could reassign the
      // author while the client's line went on naming the old one. Re-reading
      // the canonical name costs a round trip on an admin save and removes an
      // entire class of "the label doesn't match the facet" bug.
      let authorName: string | null = null;
      if (author_id) {
        // Checked for the same reason as the work read: an unchecked failure
        // here writes a quote whose stored `author_id` and whose shown line
        // disagree — the exact class of bug the paragraph above is about.
        const { data: a, error: authorErr } = await sb.from('authors').select('name').eq('id', author_id).maybeSingle();
        if (authorErr) throw fail(authorErr.message);
        if (!a) throw fail('That author no longer exists.', 'NOT_FOUND');
        authorName = a.name;
      }
      const derived = provenanceLine({ isSelf: is_self, who: authorName, from: workTitle, where: input.citation });
      // An explicit override wins; otherwise the derivation; otherwise silence,
      // which both renderers already handle by drawing no line at all.
      const attribution = input.attribution?.trim() || derived || null;
      const slug = await fragmentSlug(sb, {
        id: input.id,
        override: input.slug,
        base: `${attribution ?? ''} ${firstWords(input.body)}`,
      });
      const row: Omit<FragmentInsert, 'id' | 'published_at'> = {
        type: 'quote',
        title: null,
        slug,
        body: input.body,
        attribution,
        source_url: input.source_url ?? null,
        details,
        author_id,
        work_id,
        is_self,
        status: input.status,
      };
      if (input.occurred_at) {
        row.occurred_at = occurredAtFrom(input.occurred_at);
        row.date_precision = 'day';
      }
      return persist(sb, input.id, row, input.subjects);
    },
  }),

  /**
   * Load one fragment for the WritingSheet (drafts included — the session
   * client sees them via RLS; anon sessions only ever get published rows).
   * Fetched on demand so the manager table doesn't embed every essay body.
   */
  get: defineAction({
    input: z.object({ id: z.uuid() }),
    handler: async ({ id }, ctx) => {
      requireAdmin(ctx);
      const { data, error } = await ctx.locals.supabase
        .from('fragments')
        .select(
          `id, type, title, slug, excerpt, body, status, occurred_at, updated_at, fragment_subjects(subjects(name)), fragment_constellations(constellation_id), music_url, reader_format`,
        )
        .eq('id', id)
        .maybeSingle();
      /*
        ⚠ THE TWO FAILURES ARE TOLD APART, and conflating them is what turned a
        one-line schema slip into a debugging session. This read `error || !data`
        and answered both with "That fragment no longer exists" — so a rejected
        QUERY reported itself as a missing ROW, sending the reader to look at a
        database that was perfectly healthy. `maybeSingle` gives zero rows as
        `data: null` with no error, which is what lets these be two branches:
        say what the server said when the server said something.
      */
      if (error) throw fail(error.message);
      if (!data) throw fail('That fragment no longer exists', 'NOT_FOUND');
      return {
        // The Music tab shows the link and its player without a second round
        // trip. The embed is built HERE so the sheet does not re-derive it:
        // `embedForUrl` is the renderer's own answer, the same one PostArticle
        // gives a reader.
        music: data.music_url ? { url: data.music_url, embed: embedOf(data.music_url) } : null,
        constellationIds: (data.fragment_constellations ?? []).map((l) => l.constellation_id),
        // How readers get it, which is also the view the sheet opens it in —
        // one setting (`readerFormat.set`).
        readerFormat: data.reader_format === 'chapters' ? ('chapters' as const) : ('whole' as const),
        id: data.id,
        type: data.type,
        title: data.title ?? '',
        slug: data.slug ?? '',
        excerpt: data.excerpt ?? '',
        body: data.body ?? '',
        status: data.status,
        occurredIso: data.occurred_at ?? '',
        updatedAt: data.updated_at, // concurrency token for saveWriting's base_updated_at
        subjects: (data.fragment_subjects ?? [])
          .map((l) => (l.subjects as { name: string } | null)?.name)
          .filter(Boolean)
          .join(', '),
      };
    },
  }),

  /**
   * AI subject suggestions for a fragment (read-only; no DB write). Returns
   * existing subjects that apply + an optional proposed new one. The human
   * accepts/edits in the editor; a proposed subject only becomes real if it's
   * still in the `subjects` field at save time. Degrades cleanly when no key.
   */
  suggestSubjects: defineAction({
    input: z.object({
      text: z.string().min(1).max(20_000),
      /*
        ⚠ NO `song`, AND ITS ABSENCE IS THE AI BOUNDARY THIS CORPUS DRAWS
        (ADR 0031). Subjects are model-suggested (ADR-0007) because a subject is
        what a piece is ABOUT and that is legible from the text. A song is not
        about anything you can paraphrase — the one time this corpus filed one
        that way it produced `jazz` — and what a song does to you is a FEELING,
        which is not a property of the song at all: it is what happened in
        Michael. So there is no `suggestFeelings` beside this, and now no song
        arm within it either. **No part of a song is machine-taggable.**
      */
      kind: z.enum(['quote', 'writing']),
    }),
    handler: async ({ text, kind }, ctx) => {
      requireAdmin(ctx);
      const apiKey = getSecret('ANTHROPIC_API_KEY');
      if (!apiKey) throw fail('AI suggestions aren’t configured — add ANTHROPIC_API_KEY.', 'BAD_REQUEST');
      const { data: taxonomy, error } = await ctx.locals.supabase
        .from('subjects')
        .select('name, definition')
        .order('name');
      if (error) throw fail(error.message);
      try {
        const { suggestSubjects } = await import('../lib/suggest-subjects');
        return await suggestSubjects(text, kind, apiKey, taxonomy ?? []);
      } catch (e) {
        // This catch used to discard the reason and report EVERY failure as
        // "couldn't reach the model" — including a 400 whose body said, in
        // plain words, that the account was out of credit. That sends you
        // looking at your network for a billing problem. The action is
        // admin-gated, so the API's own message is both safe to show and the
        // only thing that says where to go.
        const err = e as { status?: number; error?: { error?: { message?: string } } } | null;
        const detail = err?.error?.error?.message;
        console.error('[suggestSubjects] model call failed', err?.status ?? '', detail ?? e);
        if (detail) throw fail(`The model refused this: ${detail}`, 'BAD_REQUEST');
        throw fail('Couldn’t reach the model — tag it manually.', 'INTERNAL_SERVER_ERROR');
      }
    },
  }),

  /**
   * Proofread a piece of writing (read-only; no DB write). Outright mistakes
   * only — the body's are marked in the editor where the typo is, the title's
   * are reported in the status chip because an `<input>` cannot hold a
   * decoration. Second tenant of ANTHROPIC_API_KEY (docs/plans/22); the subject
   * call above is deliberately not shared with — see that plan's §1.
   */
  proofread: defineAction({
    input: z.object({
      // TWO FIELDS, NOT ONE STRING. A title fix has no ProseMirror position, so
      // it has to be tellable apart from a body fix after the model answers.
      // Concatenating them here would throw that away at the only moment it is
      // free to keep.
      title: z.string().max(300).optional(),
      // A guard, not a budget: the composer refuses (out loud) before it ever
      // sends something this long, because a proofread that quietly skipped the
      // last third is the exact failure this feature exists to prevent.
      text: z.string().min(1).max(20_000),
    }),
    handler: async ({ title, text }, ctx) => {
      requireAdmin(ctx);
      const apiKey = getSecret('ANTHROPIC_API_KEY');
      if (!apiKey) throw fail('Proofreading isn’t configured — add ANTHROPIC_API_KEY.', 'BAD_REQUEST');
      // Imported outside the try so the catch can name the incomplete case,
      // while still keeping the SDK out of everything that doesn't call it.
      const { proofread, IncompleteProofread } = await import('../lib/proofread');
      try {
        return await proofread(title ?? '', text, apiKey);
      } catch (e) {
        // "It came back half-finished" and "it never answered" are both zero
        // fixes and need completely different sentences — only one of them
        // means try again.
        if (e instanceof IncompleteProofread) throw fail(e.message, 'INTERNAL_SERVER_ERROR');
        // Same lesson as suggestSubjects above, and copied deliberately: a 400
        // whose body said, in plain words, that the account was out of credit
        // was being reported as "couldn't reach the model", which sends you
        // looking at your network for a billing problem. Admin-gated, so the
        // API's own message is both safe to show and the only thing that says
        // where to go.
        const err = e as { status?: number; error?: { error?: { message?: string } } } | null;
        const detail = err?.error?.error?.message;
        console.error('[proofread] model call failed', err?.status ?? '', detail ?? e);
        if (detail) throw fail(`The model refused this: ${detail}`, 'BAD_REQUEST');
        throw fail('Couldn’t reach the model — this one you proofread yourself.', 'INTERNAL_SERVER_ERROR');
      }
    },
  }),

  /** Soft-delete: move a fragment to Trash (recoverable). */
  trash: defineAction({
    accept: 'form',
    input: z.object({ id: z.string().min(1) }),
    handler: async (input, ctx) => {
      requireAdmin(ctx);
      const { error } = await ctx.locals.supabase
        .from('fragments')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', input.id);
      if (error) throw fail(error.message);
      return { ok: true };
    },
  }),

  /** Restore a fragment from Trash. */
  restore: defineAction({
    accept: 'form',
    input: z.object({ id: z.string().min(1) }),
    handler: async (input, ctx) => {
      requireAdmin(ctx);
      const { error } = await ctx.locals.supabase.from('fragments').update({ deleted_at: null }).eq('id', input.id);
      if (error) throw fail(error.message);
      return { ok: true };
    },
  }),

  /** Permanently delete (only from Trash; join rows cascade). */
  purge: defineAction({
    accept: 'form',
    input: z.object({ id: z.string().min(1) }),
    handler: async (input, ctx) => {
      requireAdmin(ctx);
      const { error } = await ctx.locals.supabase
        .from('fragments')
        .delete()
        .eq('id', input.id)
        .not('deleted_at', 'is', null); // guard: never hard-delete a live fragment
      if (error) throw fail(error.message);
      return { ok: true };
    },
  }),

  /** Permanently delete everything currently in Trash. */
  emptyTrash: defineAction({
    accept: 'form',
    input: z.object({}),
    handler: async (_input, ctx) => {
      requireAdmin(ctx);
      const { error } = await ctx.locals.supabase.from('fragments').delete().not('deleted_at', 'is', null);
      if (error) throw fail(error.message);
      return { ok: true };
    },
  }),

  /**
   * Triage a brain dump INTO an existing piece (14 · Piece 1, §5).
   *
   * The other motion out of the pile — *make it a piece* — is a status flip on
   * the row you already typed: no copy, no second row, nothing to keep in step.
   * This one cannot be. You are merging two texts, so the words are genuinely
   * copied, and that is exactly why the dump is CONSUMED rather than left
   * behind: a pile that keeps showing you a thought you have already filed is a
   * pile you stop trusting, and two copies of one paragraph is the sync problem
   * ADR-0010 paid to delete.
   *
   * ⚠ COMPARE-AND-SET ON THE TARGET, not a blind append — and it is worth
   * being exact about what that does and does not buy, because the obvious
   * reading is wrong. This is a read-modify-write: the body is fetched, the
   * dump is concatenated onto it, the result is written back. The `.eq` closes
   * THAT window — two appends racing, or a save landing between the read and
   * the write, which would otherwise silently drop one of them.
   *
   * What protects against the other direction — a writing sheet open in another
   * tab, holding a copy of the body from before this append — is not here at
   * all. It is `saveWriting`'s own `base_updated_at` guard, and this write
   * arms it by moving `updated_at`: the stale tab's next autosave matches zero
   * rows and surfaces as CONFLICT rather than as a silent overwrite.
   *
   * Bodies are Markdown, so the join is a blank line and nothing more. No
   * separator, no timestamp, no "— from a note" marker: the dump becomes the
   * last paragraph of the piece and you move it where it belongs in the editor.
   * A marker would be a thing to delete every single time.
   */
  appendToPiece: defineAction({
    input: z.object({ noteId: z.uuid(), targetId: z.uuid() }),
    handler: async ({ noteId, targetId }, ctx) => {
      requireAdmin(ctx);
      const sb = ctx.locals.supabase;

      const { data: note } = await sb
        .from('fragments')
        .select('id, body')
        .eq('id', noteId)
        .eq('status', 'note') // only a dump can be filed this way
        .is('deleted_at', null)
        .maybeSingle();
      if (!note) throw fail('That note is no longer in the pile', 'NOT_FOUND');
      if (!note.body?.trim()) throw fail('There’s nothing in that note to add', 'BAD_REQUEST');

      const { data: target } = await sb
        .from('fragments')
        .select('id, title, slug, body, updated_at')
        .eq('id', targetId)
        .eq('type', 'writing')
        .neq('status', 'note') // a dump is not a destination
        .is('deleted_at', null)
        .maybeSingle();
      if (!target) throw fail('That piece no longer exists', 'NOT_FOUND');

      const joined = [target.body?.replace(/\s+$/, ''), note.body.trim()].filter(Boolean).join('\n\n');
      const { data: written, error } = await sb
        .from('fragments')
        .update({ body: joined })
        .eq('id', targetId)
        .eq('updated_at', target.updated_at)
        .select('id')
        .maybeSingle();
      if (error) throw fail(error.message);
      if (!written) throw fail('That piece changed while this was open — open the pile again', 'CONFLICT');

      // Soft, so the undo strip has something to restore. Only once the append
      // is known to have landed: the reverse order could eat a thought on a
      // failed write.
      const { error: delErr } = await sb
        .from('fragments')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', noteId);
      if (delErr) throw fail(delErr.message);

      return { title: target.title ?? '', slug: target.slug };
    },
  }),

  /** Bulk actions over a comma-joined id list. */
  bulk: defineAction({
    accept: 'form',
    input: z.object({
      ids: z.string().min(1),
      // 'draft' and 'note' are plain tier moves, named for the tier they land
      // in — they run in either direction along note → draft → published.
      op: z.enum(['publish', 'draft', 'note', 'trash', 'restore', 'purge']),
    }),
    handler: async (input, ctx) => {
      requireAdmin(ctx);
      const sb = ctx.locals.supabase;
      const ids = input.ids
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (!ids.length) return { ok: true, count: 0 };
      const now = new Date().toISOString();

      if (input.op === 'trash') {
        const { error } = await sb.from('fragments').update({ deleted_at: now }).in('id', ids);
        if (error) throw fail(error.message);
      } else if (input.op === 'restore') {
        const { error } = await sb.from('fragments').update({ deleted_at: null }).in('id', ids);
        if (error) throw fail(error.message);
      } else if (input.op === 'purge') {
        const { error } = await sb.from('fragments').delete().in('id', ids).not('deleted_at', 'is', null);
        if (error) throw fail(error.message);
      } else if (input.op === 'publish') {
        // A piece citing a key no work has is not published — by any path
        // (ADR 0048 · decision 6; `saveWriting` says why). The whole selection
        // waits, rather than publishing all but one behind a message.
        const { data: rows, error: readErr } = await sb
          .from('fragments')
          .select('title, slug, body')
          .in('id', ids)
          .eq('type', 'writing');
        if (readErr) throw fail(readErr.message);
        // One read for the whole selection: the bodies joined (a note never
        // crosses a blank line, so joining cannot make or break one).
        const lost = new Set(await lostKeys(sb, (rows ?? []).map((r) => r.body ?? '').join('\n\n')));
        const first = lost.size
          ? (rows ?? []).find((r) => citedKeys(findApparatus(r.body ?? '')).some((k) => lost.has(k)))
          : undefined;
        if (first) {
          const keys = citedKeys(findApparatus(first.body ?? ''))
            .filter((k) => lost.has(k))
            .map((k) => `@${k}`)
            .join(', ');
          throw fail(
            `Nothing was published: “${first.title || first.slug}” cites ${keys}, which no work in the Library has. Open it to choose the work, or take the citation out.`,
            'BAD_REQUEST',
          );
        }
        const { error: tsErr } = await sb
          .from('fragments')
          .update({ published_at: now })
          .in('id', ids)
          .is('published_at', null);
        if (tsErr) throw fail(tsErr.message);
        const { error } = await sb.from('fragments').update({ status: 'published' }).in('id', ids);
        if (error) throw fail(error.message);
      } else {
        // 'draft' | 'note' — the op IS the tier. `published_at` is deliberately
        // left alone: it records when a piece first went live, not where it is.
        const { error } = await sb.from('fragments').update({ status: input.op }).in('id', ids);
        if (error) throw fail(error.message);
      }

      /*
        ⚠ A ROW LEAVING THE NOTE TIER LEAVES ITS SHELVES BEHIND (2026-09-01).

        This is the hazard the shelves migration was written around, and moving
        off `subjects` did not fix it — it only stopped it being public.
        **Make a piece** is a tier move on the SAME ROW, so `fragment_shelves`
        links survive it exactly the way `fragment_subjects` links do. Without
        this, a promoted essay would keep `Applications` for ever: invisible in
        the manager (which has no shelf column, chip or filter), invisible on
        the page, and visible only in an export.

        ⚠ IT RUNS FOR `publish` AND `draft` AND NOT FOR `note`, which is the
        whole distinction — 'note' is the move INTO the pile, where a shelf is
        the point. `trash`/`restore` do not touch `status` at all, so a
        discarded jotting keeps its drawer and comes back to it.

        ⚠ AND IT IS UNCONDITIONAL RATHER THAN GUARDED ON "was it a note?". The
        delete is a no-op for a row that never had a shelf, and asking first
        would cost a round trip to learn something the delete already knows.
      */
      if (input.op === 'draft' || input.op === 'publish') {
        const { error } = await sb.from('fragment_shelves').delete().in('fragment_id', ids);
        if (error) throw fail(error.message);
      }
      return { ok: true, count: ids.length };
    },
  }),
};

/** The player for a stored link, in the plain shape the Music tab renders. */
function embedOf(url: string) {
  const ref = parseMusicRef(url);
  const e = ref ? musicEmbed(ref) : null;
  return e ? { src: e.src, height: e.height, allow: e.allow } : null;
}

/**
 * Write one of the columns that are NOT AN EDIT of the piece — `music_url`,
 * `reader_format` — to a writing, and only if it actually changes.
 *
 * ⚠ "ONLY IF IT CHANGES" IS THE WHOLE POINT, NOT AN OPTIMISATION. The
 * `fragments_set_updated_at` trigger leaves `updated_at` (the writing sheet's
 * concurrency token) alone only when one of these columns CHANGED and nothing
 * else did. A write of the value already there changes nothing, so the trigger
 * bumps the token like any other no-op update — and the sheet's next autosave
 * answers CONFLICT and files a "conflict copy" of a piece nobody else touched.
 * Seen live 2026-12-14: a Spotify link pasted onto a draft went to the server
 * twice (the paste, then the field's `change` as focus left it, while the first
 * was still in flight); the second write was a same-value one.
 *
 * ⚠ IN THE UPDATE'S WHERE, NOT A READ FIRST. Read-then-write loses exactly that
 * race: both requests read the old value, both write. As one statement the
 * second waits on the first's row lock, re-checks `isdistinct` against the
 * committed row, and matches nothing. The alternative that lost was widening the
 * trigger to skip same-value writes too — it would also stop a no-op SAVE from
 * bumping the token, a change to what `updated_at` means for every writer, made
 * in production, to fix two callers.
 *
 * Zero rows is "already so" or "no such piece"; a second read tells them apart.
 */
async function setNonEdit(
  sb: DB,
  id: string,
  patch: { music_url: string | null } | { reader_format: 'whole' | 'chapters' },
): Promise<void> {
  const [[column, value]] = Object.entries(patch) as [[string, string | null]];
  let q = sb.from('fragments').update(patch).eq('id', id).eq('type', 'writing');
  // `isdistinct` treats NULL as a value, as the trigger's `is distinct from`
  // does; `neq` would never match a row whose column is NULL.
  q = value === null ? q.not(column, 'is', null) : q.filter(column, 'isdistinct', value);
  const { data, error } = await q.select('id').maybeSingle();
  if (error) throw fail(error.message);
  if (data) return;
  const { data: row, error: readError } = await sb
    .from('fragments')
    .select('id')
    .eq('id', id)
    .eq('type', 'writing')
    .maybeSingle();
  if (readError) throw fail(readError.message);
  if (!row) throw fail('That piece no longer exists.', 'NOT_FOUND');
}

/**
 * An essay's music — ONE LINK on the row (ADR 0044). There is no song to make,
 * search or name: a Spotify track, album or playlist, or a YouTube video is
 * pasted onto the piece and plays above it.
 */
export const music = {
  /**
   * Set an essay's music, or clear it (`url` absent or blank).
   *
   * Applies IMMEDIATELY, like constellation membership: it is not a field of
   * the document, so it must not ride along with `saveWriting`'s
   * compare-and-set — setting music can never be what loses a rewrite, and a
   * draft takes music without going near the publish dialog. The
   * `music_is_not_an_edit` trigger is what keeps it from moving the
   * concurrency token that compare-and-set reads.
   *
   * The link is stored CANONICAL (`musicRefUrl`), never as pasted: Spotify's
   * share sheet appends a `?si=` tracking token that has no business on a
   * public page. The answer carries the canonical form back, so the field
   * shows what was saved rather than what was typed.
   */
  set: defineAction({
    input: z.object({ fragment_id: z.uuid(), url: z.string().max(500).optional() }),
    handler: async ({ fragment_id, url }, ctx) => {
      requireAdmin(ctx);
      const pasted = (url ?? '').trim();
      let stored: string | null = null;
      if (pasted) {
        const ref = parseMusicRef(pasted);
        // One sentence for every refusal, and it names what WILL work — the
        // fix for a wrong link is always "paste a different one".
        if (!ref) {
          throw fail(
            'That link can’t play here — paste a Spotify track, album or playlist, or a YouTube video.',
            'BAD_REQUEST',
          );
        }
        stored = musicRefUrl(ref);
      }
      // Writing only: music plays above an essay, and the
      // `fragments_music_url_is_writing` constraint says so too. RLS is still
      // the boundary — a non-admin's update matches zero rows regardless.
      // ⚠ Through `setNonEdit`, never a bare update: a same-link write moves
      // the sheet's concurrency token (see there).
      await setNonEdit(ctx.locals.supabase, fragment_id, { music_url: stored });
      return { url: stored, embed: stored ? embedOf(stored) : null };
    },
  }),
};

/**
 * How readers get a long piece — whole, or a chapter per page — which is also
 * the view the writing sheet holds it in: ONE setting (docs/plans/47, Michael
 * 2026-12-05: *"I dont see any practical case where if I select one way for
 * the reader, I wouldnt want to work on it in the same way"*).
 */
export const readerFormat = {
  /**
   * Applies IMMEDIATELY, like the music link and for the same reasons: it is
   * not a word of the piece, so it does not ride `saveWriting`'s
   * compare-and-set, and a published piece changes format without a "Save
   * changes". The `fragments_set_updated_at` trigger skips a write that
   * changes only this column, so the sheet's concurrency token stays good and
   * the piece is not stamped "Updated" for a change of layout.
   *
   * ⚠ A PUBLISHED PIECE CHANGES FOR READERS THE MOMENT THIS LANDS — the whole
   * point of one setting. Its chapter URLs keep working either way (plan 47 D5).
   */
  set: defineAction({
    input: z.object({ fragment_id: z.uuid(), format: z.enum(['whole', 'chapters']) }),
    handler: async ({ fragment_id, format }, ctx) => {
      requireAdmin(ctx);
      // Writing only, as `fragments_reader_format_is_writing` says — and only
      // if it changes, or pressing the side already chosen would move the
      // sheet's concurrency token (`setNonEdit`).
      await setNonEdit(ctx.locals.supabase, fragment_id, { reader_format: format });
      return { format };
    },
  }),
};
