// A long piece held ONE CHAPTER AT A TIME in the writing sheet (docs/plans/47,
// phase B) — the lab's chapter view on the real sheet, and the switch that is
// also how readers get the piece (`readerFormat.set`).
//
// FULLY STUBBED at `/_actions/**`, like writing-outline.spec.ts. The e2e suite
// is read-only against the live project, so it could never flip a real piece
// to chapters anyway — the piece is invented here, the format write and the
// autosave are answered here, and both are recorded so the spec can say what
// each gesture wrote. ⚠ What matters most is WHAT A SAVE CARRIES: a book is one
// piece, so a save from inside chapter 2 must still be the whole body.
import type { Page, Request } from '@playwright/test';
import type { actions } from 'astro:actions';
import { test, expect, stubActions } from './fixtures';

type Returns<T> = T extends (...a: never[]) => Promise<infer R>
  ? R extends { data: infer D }
    ? NonNullable<D>
    : never
  : never;
type FragmentGet = Returns<typeof actions.fragments.get>;
type SaveWriting = Returns<typeof actions.fragments.saveWriting>;
type VersionsList = Returns<typeof actions.versions.list>;
type VersionsGet = Returns<typeof actions.versions.get>;

const ID = '55555555-5555-4555-8555-555555555555';
const WORKING = '66666666-6666-4666-8666-666666666666';
const ISO = '2026-12-05T12:00:00.000Z';

const para = (tag: string, n: number) =>
  Array.from(
    { length: n },
    (_, i) =>
      `${tag} paragraph ${i + 1}. A sentence long enough to wrap across the measure of the column, so that a chapter is a real height on the page.`,
  ).join('\n\n');

const BOOK = [
  'An opening, before any heading.',
  '## First part',
  `${para('First', 4)}\n\nA lantern in the first part.`,
  '### A detail',
  para('Detail', 2),
  '## Second part',
  para('Second', 4),
  '## Third part',
  `${para('Third', 4)}\n\nA lantern in the third part.`,
].join('\n\n');

interface Opened {
  /** Every autosave's body, in order. */
  bodies: string[];
  /** Every format written, in order. */
  formats: string[];
}

/** The `body` field of a saveWriting form post. */
function bodyOf(req: Request): string {
  const raw = req.postData() ?? '';
  const type = req.headers()['content-type'] ?? '';
  const boundary = /boundary=(.+)$/.exec(type)?.[1];
  if (!boundary) return '';
  for (const part of raw.split(`--${boundary}`)) {
    const m = /name="body"\r\n\r\n([\s\S]*?)\r\n$/.exec(part);
    if (m) return m[1];
  }
  return '';
}

async function openBook(
  page: Page,
  format: 'whole' | 'chapters',
  opts: { formatFails?: boolean; working?: string } = {},
) {
  const got: Opened = { bodies: [], formats: [] };
  const handlers: Record<string, (req: Request) => unknown> = {
    'fragments.get': (): FragmentGet => ({
      readerFormat: format,
      id: ID,
      type: 'writing',
      title: 'A small book',
      slug: 'a-small-book',
      excerpt: '',
      body: BOOK,
      status: opts.working ? 'published' : 'draft',
      occurredIso: ISO,
      updatedAt: ISO,
      subjects: '',
      constellationIds: [],
      music: null,
    }),
    'fragments.saveWriting': (req): SaveWriting => {
      got.bodies.push(bodyOf(req));
      return { id: ID, slug: 'a-small-book', updated_at: ISO } as SaveWriting;
    },
  };
  if (opts.working) {
    // A published piece with a pending rewrite in its working version.
    const working = opts.working;
    handlers['versions.list'] = (): VersionsList => ({
      canonical: { title: 'A small book', preview: BOOK, updatedAt: ISO },
      versions: [
        {
          id: WORKING,
          kind: 'working',
          label: '',
          title: 'A small book',
          preview: working,
          createdAt: ISO,
          updatedAt: ISO,
          matchesCanonical: false,
        },
      ],
    });
    handlers['versions.get'] = (): VersionsGet => ({
      id: WORKING,
      fragmentId: ID,
      kind: 'working',
      label: '',
      title: 'A small book',
      excerpt: '',
      body: working,
      createdAt: ISO,
      updatedAt: ISO,
    });
    handlers['versions.saveWorking'] = (req) => {
      got.bodies.push(bodyOf(req));
      return { id: WORKING, updatedAt: ISO };
    };
  }
  // Left unstubbed to fail: a name with no handler is aborted (fixtures.ts).
  if (!opts.formatFails)
    handlers['readerFormat.set'] = (req) => {
      const { format: f } = req.postDataJSON() as { format: string };
      got.formats.push(f);
      return { format: f };
    };
  await stubActions(page, handlers);
  await page.goto(`/admin/fragments#edit=${ID}`);
  await expect(page.locator('#wsheet')).toBeVisible();
  await expect(doc(page)).toContainText('An opening');
  await page.waitForTimeout(400); // the slide-in
  return got;
}

const rail = (page: Page) => page.locator('#ws-outline');
const row = (page: Page, text: string) => rail(page).locator('.lf-item', { hasText: text });
const doc = (page: Page) => page.locator('#ws-editor .tiptap-doc');
const viewBtn = (page: Page, v: 'whole' | 'chapter') => rail(page).locator(`[data-lf-view] [data-view="${v}"]`);
const turn = (page: Page, dir: 'prev' | 'next') => page.locator(`[data-lf-turn] [data-lf-turn-to="${dir}"]`);

test.describe('one chapter at a time · on a desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('the switch appears from two chapters, and writes how readers get it — without saving the words', async ({
    page,
  }) => {
    const got = await openBook(page, 'whole');
    await expect(viewBtn(page, 'whole')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-lf-turn]')).toBeHidden();

    await viewBtn(page, 'chapter').click();
    await expect(viewBtn(page, 'chapter')).toHaveAttribute('aria-pressed', 'true');
    // The switch keeps your place: the reading line (a fifth of the way down)
    // was past the one-line opening, in the first part — so that chapter,
    // alone, is the page.
    await expect(doc(page).locator('h2')).toHaveText(['First part']);
    await expect(doc(page)).not.toContainText('An opening');
    await expect(turn(page, 'prev')).toContainText('A small book');
    await expect(turn(page, 'next')).toContainText('Second part');
    await expect.poll(() => got.formats).toEqual(['chapters']);
    await expect(page.locator('#ws-count')).toContainText('in this chapter');

    await viewBtn(page, 'whole').click();
    await expect(doc(page)).toContainText('Third paragraph 1');
    await expect.poll(() => got.formats).toEqual(['chapters', 'whole']);
    // A change of view is not a change of words.
    await page.waitForTimeout(1600);
    expect(got.bodies).toEqual([]);
  });

  test('a piece read a chapter at a time opens on its first page; the foot and the outline turn it', async ({
    page,
  }) => {
    await openBook(page, 'chapters');
    await expect(viewBtn(page, 'chapter')).toHaveAttribute('aria-pressed', 'true');
    await expect(doc(page).locator('h2')).toHaveCount(0); // the opening has no heading
    // …and no row of its own: the title row above the chapters is the way to
    // it (Michael, 2026-12-06), so the tree's top level is the chapters alone.
    await expect(rail(page).locator('.lf-row[style*="--depth: 0"] .lf-item')).toHaveText([
      'First part',
      'Second part',
      'Third part',
    ]);
    // The opening is named by the work on the page-turn, as the reader's is.
    await turn(page, 'next').click();
    await expect(doc(page).locator('h2')).toHaveText(['First part']);
    await expect(turn(page, 'prev')).toContainText('A small book');
    await expect(turn(page, 'next')).toContainText('Second part');

    await row(page, 'Third part').click();
    await expect(doc(page).locator('h2')).toHaveText(['Third part']);
    await expect(turn(page, 'next')).toBeHidden();
    // The work's title in the rail goes back to the beginning: the first page.
    await rail(page).locator('[data-lf-start]').click();
    await expect(doc(page)).toContainText('An opening');
    await expect(doc(page).locator('h2')).toHaveCount(0);
  });

  test('typing in a chapter saves the WHOLE piece', async ({ page }) => {
    const got = await openBook(page, 'chapters');
    await row(page, 'Second part').click();
    await expect(doc(page).locator('h2')).toHaveText(['Second part']);
    await doc(page).locator('p').first().click();
    await page.keyboard.press('End');
    await page.keyboard.type(' Typed in two.');
    await expect.poll(() => got.bodies.length, { timeout: 5000 }).toBeGreaterThan(0);
    const body = got.bodies.at(-1)!;
    expect(body).toContain('An opening');
    expect(body).toContain('## First part');
    expect(body).toContain('Typed in two.');
    expect(body).toContain('## Third part');
    // In order, and nothing doubled.
    expect(body.indexOf('## First part')).toBeLessThan(body.indexOf('## Second part'));
    expect(body.indexOf('## Second part')).toBeLessThan(body.indexOf('## Third part'));
    expect(body.split('## Second part').length).toBe(2);
  });

  test('find searches every chapter, and a match in another turns the page to it', async ({ page }) => {
    await openBook(page, 'chapters');
    await rail(page).locator('[data-lf-find]').fill('lantern');
    await expect(rail(page).locator('.lf-hit')).toHaveCount(2);
    await rail(page).locator('.lf-hit').nth(1).click();
    await expect(doc(page).locator('h2')).toHaveText(['Third part']);
    await expect(rail(page).locator('[data-lf-hits-count]')).toHaveText('2 of 2');
  });

  test('a chapter moves as a chapter, autosaves in its new place, and ⌘Z takes it back', async ({ page }) => {
    const got = await openBook(page, 'chapters');
    await row(page, 'First part').focus();
    await page.keyboard.press('Alt+ArrowDown');
    await expect(rail(page).locator('[data-lf-say]')).toHaveText('Moved “First part”');
    await expect.poll(() => got.bodies.length, { timeout: 5000 }).toBe(1);
    const moved = got.bodies[0];
    expect(moved.indexOf('## Second part')).toBeLessThan(moved.indexOf('## First part'));
    expect(moved.indexOf('## First part')).toBeLessThan(moved.indexOf('## Third part'));
    // The section under it went with it.
    expect(moved.indexOf('## First part')).toBeLessThan(moved.indexOf('### A detail'));

    await page.keyboard.press('ControlOrMeta+z');
    await expect(rail(page).locator('[data-lf-say]')).toHaveText('Move undone');
    await expect.poll(() => got.bodies.length, { timeout: 5000 }).toBe(2);
    const back = got.bodies[1];
    expect(back.indexOf('## First part')).toBeLessThan(back.indexOf('## Second part'));
  });

  test('a version put back while a chapter is in the editor is cut anew — and saved whole', async ({ page }) => {
    const rewrite = BOOK.replace('## Second part', '## Second part, rewritten');
    const got = await openBook(page, 'chapters', { working: rewrite });
    await row(page, 'Second part').click();
    await expect(doc(page).locator('h2')).toHaveText(['Second part']);
    await page.locator('#wsheet [data-tab="versions"]').click();
    await page.locator(`#ws-ver-list [data-ver="${WORKING}"] [data-act="resume"]`).click();
    // Back on the writing, on the same page, holding the rewrite's chapter —
    // not the whole rewrite dumped into the one chapter's place.
    await expect(doc(page).locator('h2')).toHaveText(['Second part, rewritten']);
    await expect(doc(page)).not.toContainText('Third paragraph 1');
    await expect(rail(page).locator('.lf-row:not([hidden]) .lf-item')).toContainText([
      'First part',
      'Second part, rewritten',
      'Third part',
    ]);
    await expect.poll(() => got.bodies.length, { timeout: 5000 }).toBeGreaterThan(0);
    const body = got.bodies.at(-1)!;
    expect(body).toContain('An opening');
    expect(body).toContain('## Second part, rewritten');
    expect(body.split('## Third part').length).toBe(2);
  });

  test('if the format cannot be written, the view goes back and says so', async ({ page }) => {
    await openBook(page, 'whole', { formatFails: true });
    await viewBtn(page, 'chapter').click();
    await expect(page.locator('#ws-error')).toContainText('Couldn’t change how readers get it');
    await expect(viewBtn(page, 'whole')).toHaveAttribute('aria-pressed', 'true');
    await expect(doc(page)).toContainText('Third paragraph 1');
  });
});
