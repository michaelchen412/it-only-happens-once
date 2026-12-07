// Notes and citations in the shipped writing sheet (ADR 0048; plan 47 · C3):
// the chips, the note dialog, the citing sheet, the rail's Sources, the
// publish gate (decision 6), and what the proofreader is sent.
//
// FULLY STUBBED at `/_actions/**`, as writing-outline.spec.ts is: the piece is
// invented here, and so are the answers to its saves, its previews and its
// proofread. And the LIBRARY is invented too — the sheet's page carries it
// (`#ws-cite-library`, rendered from the live project), so the page's own
// response is rewritten to hold three works this spec knows: one with every
// fact, one thin, one a merge kept a key for. Nothing reaches the live project
// but the page's own read.
import type { Page, Request } from '@playwright/test';
import type { actions } from 'astro:actions';
import { test, expect, stubActions, formFields } from './fixtures';
import { fromRow } from '../../src/lib/work-types';

type Returns<T> = T extends (...a: never[]) => Promise<infer R>
  ? R extends { data: infer D }
    ? NonNullable<D>
    : never
  : never;
type FragmentGet = Returns<typeof actions.fragments.get>;
type SaveWriting = Returns<typeof actions.fragments.saveWriting>;

const ID = '55555555-5555-4555-8555-555555555555';
const ISO = '2026-12-06T12:00:00.000Z';

const LIBRARY = {
  works: [
    {
      id: '00000000-0000-4000-8000-000000000001',
      authorId: null,
      work: fromRow({
        slug: 'meditations',
        title: 'Meditations',
        csl: { type: 'book', publisher: 'Modern Library', issued: { 'date-parts': [[2002]] } },
        author: 'Marcus Aurelius',
      }),
    },
    {
      id: '00000000-0000-4000-8000-000000000002',
      authorId: null,
      // Typed, with a maker, and nothing else: a book still wants its publisher and its date.
      work: fromRow({ slug: 'walden', title: 'Walden', csl: { type: 'book' }, author: 'Henry David Thoreau' }),
    },
  ],
  aliases: [['marcus-meditations', 'meditations']],
  people: [],
  failed: false,
};

/** The page as served, with the Library above in place of the live one. */
async function withLibrary(page: Page) {
  await page.route('**/admin/fragments', async (route) => {
    const res = await route.fetch();
    const html = (await res.text()).replace(
      /(<script[^>]*id="ws-cite-library"[^>]*>)[\s\S]*?(<\/script>)/,
      (_m, open: string, close: string) => open + JSON.stringify(LIBRARY).replace(/</g, '\\u003c') + close,
    );
    await route.fulfill({ response: res, body: html });
  });
}

async function openPiece(page: Page, body: string, more: Record<string, (req: Request) => unknown> = {}) {
  const saves: Record<string, string>[] = [];
  await withLibrary(page);
  const seen = await stubActions(page, {
    'fragments.get': (): FragmentGet => ({
      readerFormat: 'whole',
      id: ID,
      type: 'writing',
      title: 'A cited piece',
      slug: 'a-cited-piece',
      excerpt: 'An excerpt.',
      body,
      status: 'draft',
      occurredIso: ISO,
      updatedAt: ISO,
      subjects: 'Reading',
      constellationIds: [],
      music: null,
    }),
    'fragments.saveWriting': (req): SaveWriting => {
      saves.push(formFields(req));
      return { id: ID, slug: 'a-cited-piece', updated_at: ISO } as SaveWriting;
    },
    'citations.preview': () => ({ first: 'Marcus Aurelius, <i>Meditations</i>, 4.3.', again: '', entry: '' }),
    ...more,
  });
  await page.goto(`/admin/fragments#edit=${ID}`);
  await expect(page.locator('#wsheet')).toBeVisible();
  await expect(doc(page)).toContainText(body.slice(0, 6));
  await page.waitForTimeout(400); // the slide-in
  return { saves, seen };
}

const doc = (page: Page) => page.locator('#ws-editor .tiptap-doc');
const chips = (page: Page) => doc(page).locator('.lf-chip');
const sources = (page: Page) => page.locator('[data-lf-sources]');
/** The autosave is 1.2s after an edit; this waits it out. */
const settle = (page: Page) => page.waitForTimeout(1800);

const BODY = 'As he has it [@meditations, 2.1]. A walk.^[Thoreau went [@walden, p. 4].] Again [@marcus-meditations].';

test.describe('notes and citations in the writing sheet', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('a body opens as chips — a kept key its work — and opening it writes nothing', async ({ page }) => {
    const { saves } = await openPiece(page, BODY);
    await expect(chips(page)).toHaveText(['Aurelius, 2.1', /^Thoreau went Thoreau, p\. 4/, 'Aurelius']);
    await expect(doc(page).locator('.lf-chip--missing')).toHaveCount(0);
    // The rail's Sources: each work once — the merged key counts as Meditations.
    await expect(sources(page)).toBeVisible();
    await expect(sources(page).locator('.lf-src-title')).toHaveText(['Meditations', 'Walden']);
    await expect(sources(page).locator('.lf-src', { hasText: 'Meditations' })).toContainText('cited 2 times');
    await expect(sources(page).locator('.lf-src', { hasText: 'Walden' }).locator('.lf-src-facts')).toHaveText(
      '2 missing',
    );
    await settle(page);
    expect(saves).toEqual([]);
  });

  test('a note is written in its own dialog, and saved as Pandoc', async ({ page }) => {
    const { saves } = await openPiece(page, 'As he has it.');
    await doc(page).locator('p').click();
    await page.keyboard.press('End');
    await page.locator('[data-ws-cmd="note"]').click();
    const dialog = page.locator('#note-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('[data-nd-h]')).toHaveText('Note 1');
    await page.keyboard.type('An aside, in a breath.');
    await page.keyboard.press('Enter'); // Enter is Done
    await expect(dialog).toBeHidden();
    await expect(chips(page)).toHaveText(['An aside, in a breath.']);
    await settle(page);
    expect(saves.at(-1)?.body).toBe('As he has it.^[An aside, in a breath.]');
  });

  test('a citation is changed in the citing sheet, and nothing is written to the Library', async ({ page }) => {
    let workSaves = 0;
    const { saves } = await openPiece(page, 'As he has it [@meditations, 2.1].', {
      'works.save': () => (workSaves++, { ok: true, id: LIBRARY.works[0].id, key: 'meditations' }),
    });
    await chips(page).first().click();
    const sheet = page.locator('#cite-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('[data-cs-loc]')).toHaveValue('2.1');
    await sheet.locator('[data-cs-loc]').fill('4.3');
    await expect(sheet.locator('[data-cs-reads]')).toContainText('Meditations');
    await sheet.locator('[data-cs-apply]').click();
    await expect(sheet).toBeHidden();
    await expect(chips(page)).toHaveText(['Aurelius, 4.3']);
    await settle(page);
    expect(saves.at(-1)?.body).toBe('As he has it [@meditations, 4.3].');
    expect(workSaves).toBe(0); // the work's facts were not touched
  });

  test('a work the Library lacks is made in the citing sheet, saved to the Library on Cite, and cited', async ({
    page,
  }) => {
    const made: Record<string, string>[] = [];
    const { saves } = await openPiece(page, 'Seen once.', {
      'works.save': (req) => {
        made.push(formFields(req));
        return { ok: true, id: '00000000-0000-4000-8000-000000000009', key: 'a-film-never-made' };
      },
    });
    await doc(page).locator('p').click();
    await page.keyboard.press('End');
    await page.keyboard.type(' [@');
    const sheet = page.locator('#cite-sheet');
    await expect(sheet).toBeVisible();
    // The quote sheet's combo: nothing matches, so its last row adds what you typed.
    await page.keyboard.type('A Film Never Made');
    await expect(sheet.locator('.entity-combo__opt--create')).toHaveText(/Add work “A Film Never Made”/);
    await page.keyboard.press('Enter');
    // No second step: the work's facts open beneath, its title given, its kind asked.
    const work = sheet.locator('[data-cs-work]');
    await expect(work).toBeVisible();
    await expect(work.locator('[data-field="title"]')).toHaveValue('A Film Never Made');
    await expect(work.locator('[data-wf-kind]')).toBeFocused();
    await work.locator('[data-wf-kind]').selectOption({ label: 'Film' });
    // The main maker follows the kind: a film's is its director.
    await expect(work.locator('[data-wf="role"]').first()).toHaveValue('director');
    await work.locator('[data-wf-people] .entity-combo__field').first().fill('Denis Villeneuve');
    await work.locator('[data-field="publisher"]').fill('Paramount Pictures');
    await work.locator('[data-field="issued"]').fill('2016');
    await sheet.locator('[data-cs-loc]').fill('1:12:30');
    await sheet.locator('[data-cs-apply]').click();

    await expect(sheet).toBeHidden();
    expect(made).toHaveLength(1);
    expect(made[0].title).toBe('A Film Never Made');
    expect(JSON.parse(made[0].facts)).toMatchObject({
      type: 'motion_picture',
      director: [{ given: 'Denis', family: 'Villeneuve' }],
      publisher: 'Paramount Pictures',
    });
    await expect(chips(page)).toHaveText(['Villeneuve, 1:12:30']);
    await settle(page);
    expect(saves.at(-1)?.body).toBe('Seen once. [@a-film-never-made, 1:12:30]');
  });

  test('Sources: a title goes to its next citation; “missing” opens just the work, and fills it in', async ({
    page,
  }) => {
    const made: Record<string, string>[] = [];
    await openPiece(page, BODY, {
      'works.save': (req) => {
        made.push(formFields(req));
        return { ok: true, id: LIBRARY.works[1].id, key: 'walden' };
      },
    });
    const walden = sources(page).locator('.lf-src', { hasText: 'Walden' });
    await walden.locator('.lf-src-go').click();
    // Walden is cited inside the note, so the note's chip is what is selected.
    await expect(doc(page).locator('.ProseMirror-selectednode')).toHaveClass(/lf-chip--note/);

    await walden.locator('.lf-src-facts').click();
    const sheet = page.locator('#cite-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('[data-cs-citation]')).toBeHidden(); // just the work: no citation to place
    await expect(sheet.locator('[data-field="publisher"]')).toBeFocused();
    await page.keyboard.type('Ticknor and Fields');
    await sheet.locator('[data-field="issued"]').fill('1854');
    await sheet.locator('[data-cs-apply]').click();
    await expect(sheet).toBeHidden();
    expect(JSON.parse(made[0].facts)).toMatchObject({ publisher: 'Ticknor and Fields' });
    await expect(walden.locator('.lf-src-facts')).toHaveText('Facts');
  });

  test('a key no work has stops Publish — said before it is pressed', async ({ page }) => {
    const { saves } = await openPiece(page, 'As he has it [@meditations]. And [@ghost, 9].');
    await expect(doc(page).locator('.lf-chip--missing')).toHaveText(['@ghost?, 9']);
    await page.locator('#ws-open-publish').click();
    const alert = page.locator('#pf-cites');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('No work in the Library is keyed @ghost');
    await page.locator('#dialog-confirm').click();
    await expect(alert).toBeFocused();
    await settle(page);
    expect(saves.filter((s) => s.status === 'published')).toEqual([]);
    await expect(page.locator('#publish-dialog')).toBeVisible();
  });

  test('a thin work is said, and publishing goes ahead', async ({ page }) => {
    const { saves } = await openPiece(page, 'A walk [@walden, p. 4].');
    await page.locator('#ws-open-publish').click();
    await expect(page.locator('#pf-cites')).toBeHidden();
    await expect(page.locator('#pf-hint')).toContainText('the Sources will cite Walden without its publisher or year');
    await page.locator('#dialog-confirm').click();
    await expect(page.locator('#publish-dialog')).toBeHidden();
    expect(saves.filter((s) => s.status === 'published')).toHaveLength(1);
  });

  test('the proofreader is sent each note and citation as its mark, never a key', async ({ page }) => {
    let sent = '';
    await openPiece(page, BODY, {
      'fragments.proofread': (req) => {
        sent = (JSON.parse(req.postData() ?? '{}') as { text: string }).text;
        return { fixes: [] };
      },
    });
    await page.locator('#ws-more-btn').click();
    await page.locator('#ws-proofread').click();
    await expect.poll(() => sent).not.toBe('');
    // The space before a citation is the author's, and stays: the mark is the chip, no more.
    expect(sent).toBe('As he has it ¹. A walk.¹ Again ¹.');
  });
});
