// The long-form lab's samples (docs/plans/47). Server-only.
//
// ⚠ `_long-form/` IS UNDERSCORED SO ASTRO NEVER ROUTES IT, and the whole
// experiment lives in this folder plus `pages/admin/lab/long-form.astro`, so it
// deletes in two moves once its questions are answered.
//
// ⚠ READ-ONLY, AND THAT IS MICHAEL'S ONE CONDITION ON THE BENCH: *"as long as
// its not ACTUALLY editing and saving the data in the db."* Every database touch
// in this lab is the single `select` in `listPieces` below, on the caller's
// session client — so a draft reads because RLS lets the admin read drafts, and
// nothing anywhere in the lab could write one back. No action is imported here
// or in the client script; that is the structural half of the promise.

import type { createSupabaseServerClient } from '../../../lib/supabase';
import type { LibraryWork } from '../../../lib/work-types';

/** A work the Library knows is a book, and by whom — what the samples cite. */
const isAuthoredBook = (w: LibraryWork) => w.typed && w.item.type === 'book' && !!w.item.author?.length;

type DB = ReturnType<typeof createSupabaseServerClient>;

export interface LabPiece {
  /** A fragment id, or one of the generated samples' keys. */
  key: string;
  /** A real piece's slug — what the reading bench loads it by. Absent on a generated sample. */
  slug?: string;
  title: string;
  body: string;
  /** `draft` / `published` / `note` for a real piece; `sample` for a generated one. */
  status: string;
  /** How many Markdown headings the stored body carries, any level. */
  headings: number;
  chars: number;
  /** One line for the picker: what this sample is for. */
  role?: string;
}

/** Headings at any level, tolerant of the `\r\n` the manifesto is stored with. */
export function countHeadings(md: string): number {
  return (md.match(/(^|\r?\n)#{1,6} /g) ?? []).length;
}

/**
 * Every writing fragment the session can see, newest first.
 *
 * Bodies come along because the picker's default is chosen by STRUCTURE, which
 * needs the text — and at ~100 rows this is one cheap query on a bench nobody
 * else loads.
 */
export async function listPieces(supabase: DB): Promise<LabPiece[]> {
  const { data, error } = await supabase
    .from('fragments')
    .select('id, slug, title, status, body')
    .eq('type', 'writing')
    .is('deleted_at', null)
    .order('updated_at', { ascending: false });
  if (error || !data) return [];
  return data.map((r) => {
    const body = r.body ?? '';
    return {
      key: r.id,
      slug: r.slug,
      title: (r.title ?? '').trim() || 'Untitled',
      body,
      status: r.status,
      headings: countHeadings(body),
      chars: body.length,
    };
  });
}

/**
 * The default piece: the most structured one, longest on a tie.
 *
 * ⚠ CHOSEN BY SHAPE, NOT BY NAME. Hardcoding the manifesto's id or title would
 * put a private draft's identity into a public repository and break the day it
 * is renamed. Today this picks the manifesto (six H3 sections, 16.7k chars);
 * tomorrow it picks whatever Michael is building that has the most structure,
 * which is the piece this bench is for.
 */
export function defaultPiece(pieces: LabPiece[]): LabPiece | undefined {
  return [...pieces].filter((p) => p.headings > 0).sort((a, b) => b.headings - a.headings || b.chars - a.chars)[0];
}

/**
 * The control: the newest published essay with no headings at all.
 *
 * Every option on the bench must leave this one looking exactly as it does
 * today. 58 of the 59 published essays are this shape, so a variant that adds
 * chrome here is a variant that changes the whole blog.
 */
export function controlPiece(pieces: LabPiece[]): LabPiece | undefined {
  return pieces.find((p) => p.status === 'published' && p.headings === 0 && p.chars > 1500);
}

export const BLANK: LabPiece = {
  key: 'blank',
  title: '',
  body: '',
  status: 'sample',
  headings: 0,
  chars: 0,
  role: 'Start empty. Write, add a heading, and watch the outline arrive.',
};

// ── The book ────────────────────────────────────────────────────────────────

/** mulberry32 — deterministic, so the book is the same book on every load. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CHAPTERS = [
  'The weight of ordinary days',
  'What the job is actually for',
  'Inheritance',
  'The people upstream',
  'Rooms that teach',
  'A theory of small repairs',
  'When the system is the story',
  'The second voice',
  'Practice, not policy',
  'Grief at work',
  'Authorship',
  'What we owe the next shift',
];

const SECTIONS = [
  'Where it starts',
  'An objection',
  'The case in front of us',
  'What the numbers hide',
  'A detour through memory',
  'Two ways to read it',
  'The cost of the easy answer',
  'What changes on Monday',
  'A harder version',
  'The part nobody writes down',
];

const SUBSECTIONS = ['First, the evidence', 'Then, the exception', 'And the residue'];

// Filler, and labelled as filler wherever it is shown. Real-sounding enough that
// a line length and a paragraph rhythm can be judged; never real enough to be
// mistaken for Michael's writing.
const SENTENCES = [
  'Most of what happens in a day is decided long before anyone arrives.',
  'The schedule was written by someone who never had to keep it.',
  'It is tempting to call this a failure of character, and it almost never is.',
  'A rule that nobody follows is still a rule; it just teaches something else.',
  'The work arrives already shaped by the hands that passed it along.',
  'Nobody chose the conditions, and everybody inherits them.',
  'What looks like carelessness is often a reasonable answer to an unreasonable room.',
  'There is a version of this story where the person is the problem, and it is shorter.',
  'Every handoff is a small act of trust, and most of them go unnoticed.',
  'The easiest thing to measure is rarely the thing that matters.',
  'You can learn a great deal about a place from what it is embarrassed to write down.',
  'People adapt to the system faster than the system adapts to people.',
  'The fix that lasts is usually the boring one.',
  'Someone has to notice first, and noticing is rarely rewarded.',
  'It is not that nobody cares; it is that caring has nowhere to go.',
  'A good process makes the right thing the easy thing.',
  'The cost of a shortcut is paid by whoever comes next.',
  'Stories about heroes are often stories about broken systems.',
  'The question is not who, but what produced this.',
  'What we tolerate becomes what we teach.',
  'Most people are doing their best with what they were handed.',
  'The quiet failures compound, and the loud ones get the meetings.',
  'An apology without a change is a forecast.',
  'It takes longer to see clearly than to judge quickly.',
  'Every system is perfectly designed to get the results it gets.',
  'The map was drawn before the territory moved.',
  'A culture is what happens when nobody is watching the policy.',
  'Small repairs, made often, outlast grand redesigns.',
];

const LEADS = [
  'Conditions come first.',
  'This is not a moral failing.',
  'The handoff is the work.',
  'Attention is a budget.',
  'Nobody is exempt.',
  'Repair beats replacement.',
  'Look upstream.',
  'Name the second cause.',
];

function paragraph(r: () => number, lead: boolean): string {
  const n = 5 + Math.floor(r() * 4); // 5–8 sentences ≈ 70–140 words
  const body = Array.from({ length: n }, () => SENTENCES[Math.floor(r() * SENTENCES.length)]).join(' ');
  return lead ? `**${LEADS[Math.floor(r() * LEADS.length)]}** ${body}` : body;
}

/**
 * ~60,000 words in 12 chapters (60,618 measured) — the book this site does not have yet, at the
 * size where one-piece-or-many stops being a matter of taste.
 *
 * Chapters are H2, sections H3, and roughly one section in three carries H4
 * subsections, because "is H4 worth having" is one of the bench's questions and
 * it cannot be judged against a document that has none. About a third of
 * paragraphs open with a bold lead — the manifesto's own pattern.
 */
export function bookPiece(works: LibraryWork[] = []): LabPiece {
  const r = rng(47);
  const out: string[] = [];
  /*
    STEP 5 · notes as a book has them: about forty through the twelve
    chapters, in the text (Pandoc's `^[…]` and `[@work]`), which the reading
    bench turns into marks and a Notes section at the back. Until step 5 this
    was a Notes list written out at the end, a stand-in for the contents to
    reach. Citations go to real Library works (books with an author), keyed by
    slug; with none, every note is an aside. Placeholder words, plainly so.
  */
  // ⚠ THEIR OWN SEED: drawing from `r` would shift every chapter after the
  // first note, and the book's measured size and shape would no longer be the
  // book the numbers in plan 47 were taken on.
  const rn = rng(5);
  const books = works.filter(isAuthoredBook);
  let n = 0;
  const withNote = (para: string) => {
    if (rn() > 0.045) return para;
    n++;
    const page = 10 + Math.floor(rn() * 290);
    const note =
      books.length && n % 3 !== 0
        ? `[@${books[n % books.length].key}, p. ${page}]`
        : `^[Placeholder note ${n}: an aside that would interrupt the sentence, kept at the foot instead.]`;
    return para.replace(/\.$/, `.${note}`);
  };
  CHAPTERS.forEach((chapter, ci) => {
    out.push(`## ${ci + 1}. ${chapter}`);
    out.push(paragraph(r, false));
    const sections = 4 + Math.floor(r() * 3); // 4–6
    for (let s = 0; s < sections; s++) {
      out.push(`### ${SECTIONS[Math.floor(r() * SECTIONS.length)]}`);
      const deep = r() < 0.33;
      // 13–18: measured, not estimated — 9–13 came out at 49.5k words. This
      // gives 60.6k, which is a real book (most non-fiction runs 50–80k).
      const paras = 13 + Math.floor(r() * 6);
      for (let p = 0; p < paras; p++) {
        if (deep && p % 4 === 2) out.push(`#### ${SUBSECTIONS[Math.floor(p / 4) % SUBSECTIONS.length]}`);
        out.push(withNote(paragraph(r, r() < 0.33)));
      }
    }
  });
  const body = out.join('\n\n');
  return {
    key: 'book',
    title: 'A Book in Twelve Chapters',
    body,
    status: 'sample',
    headings: countHeadings(body),
    chars: body.length,
    role: 'Generated filler at book size — judge the structure and the speed, never the prose.',
  };
}

// ── Notes and citations (step 5) ─────────────────────────────────────────────

/**
 * A short piece that exercises every case the reading bench has to render:
 * a plain aside, an aside with a link and emphasis, a citation with and
 * without a page, a citation INSIDE a note, two citations of one work, and a
 * key no work has. Four sections, so the contents (five headings up) appear
 * once the Notes are added at the back.
 *
 * ⚠ CHOSEN BY SHAPE, NOT BY NAME, like the default piece: its citations go to
 * the first Library works that are books with an author, whatever they are
 * that day — so no title is written into the repository, and the sample keeps
 * working when the Library changes. Generated words, labelled so.
 */
export function notesPiece(works: LibraryWork[]): LabPiece {
  const books = works.filter(isAuthoredBook).slice(0, 3);
  const cite = (k: number, locator = '') =>
    books[k]
      ? `[@${books[k].key}${locator ? `, ${locator}` : ''}]`
      : `^[A citation would go here; the Library has no book with an author.]`;
  const body = [
    '## Why a note at all',
    `A note is the part of a sentence that would break it. The claim stays in the line and the qualification goes somewhere else — the foot of the page, the margin, a box that opens when asked.^[The Chicago manual calls these *discursive notes*, to tell them from notes that only cite.] This sample is generated to show every case the reading bench has to draw, not to argue anything.`,
    `A citation is the other kind of note: it says where something came from ${cite(0, 'p. 41')}. Said twice, it is the same source twice ${cite(0, 'p. 112')}, and the Sources list names it once.`,
    '## A note with things inside it',
    `An aside can carry its own formatting and links.^[Like *this*, or [a link to the blog](/blog) — the note is Markdown too.] It can cite, as well.^[On the same point, compare ${cite(1, 'ch. 2')}, which puts it more gently.] A citation inside a note is written out in the note's words, never as a second mark.`,
    '## What happens when a key is wrong',
    `A key no work has [@no-such-work-in-the-library] is drawn as a question, not hidden — a wrong key should be the first thing a proofread finds.`,
    '## The last section',
    `The end matter comes after this: Notes, then Sources ${cite(2)}. Where it sits relative to the subjects and the share row is one of the bench's questions.^[ADR 0023 put the apparatus at the close of the reading, and rejected long sections at the foot.]`,
  ].join('\n\n');
  return {
    key: 'notes',
    title: 'Notes and Citations: A Sample',
    body,
    status: 'sample',
    headings: countHeadings(body),
    chars: body.length,
    role: 'Every kind of note and citation the bench draws, on a short piece. Generated, labelled so.',
  };
}
