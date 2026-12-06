// The writing sheet's outline, shipped (docs/plans/47, phase A) — the lab's
// bench, mounted on the real sheet: the column, jumps, find, moving a section,
// Focus, the H4.
//
// FULLY STUBBED at `/_actions/**`, the way version-resume.spec.ts is. The
// piece is invented here, and so is the answer to its autosave — which
// matters more than usual, because half of what is under test (moving a
// section) IS an edit, and the sheet autosaves edits 1.2s later. Nothing
// reaches the live project; the saves are recorded so the spec can say which
// gestures wrote and which did not.
import type { Page } from '@playwright/test';
import type { actions } from 'astro:actions';
import { test, expect, stubActions } from './fixtures';

type Returns<T> = T extends (...a: never[]) => Promise<infer R>
  ? R extends { data: infer D }
    ? NonNullable<D>
    : never
  : never;
type FragmentGet = Returns<typeof actions.fragments.get>;
type SaveWriting = Returns<typeof actions.fragments.saveWriting>;

const ID = '44444444-4444-4444-8444-444444444444';
const ISO = '2026-12-05T12:00:00.000Z';

/** Long enough to scroll: every section several screens of paragraphs. */
const para = (tag: string, n: number) =>
  Array.from(
    { length: n },
    (_, i) =>
      `${tag} paragraph ${i + 1}. A sentence long enough to wrap across the measure of the column, so that a section is a real height on the page and a jump has somewhere to go.`,
  ).join('\n\n');

const LONG = [
  'An opening, before any heading.',
  '## First part',
  para('First', 6),
  '### A detail',
  `${para('Detail', 2)}\n\nA lantern in the first part.`,
  '### Another detail',
  para('Another', 2),
  '## Second part',
  `Second lead.\n\nSecond follow.\n\n${para('Second', 5)}`,
  '## Third part',
  `${para('Third', 5)}\n\nA lantern in the third part.`,
  '## Notes',
  'A note.',
].join('\n\n');

const PLAIN = 'Just a paragraph.\n\nAnd another, with no headings anywhere.';

async function openPiece(page: Page, body: string) {
  const saves: string[] = [];
  const seen = await stubActions(page, {
    'fragments.get': (): FragmentGet => ({
      readerFormat: 'whole',
      id: ID,
      type: 'writing',
      title: 'A long piece',
      slug: 'a-long-piece',
      excerpt: '',
      body,
      status: 'draft',
      occurredIso: ISO,
      updatedAt: ISO,
      subjects: '',
      constellationIds: [],
      music: null,
    }),
    'fragments.saveWriting': (req): SaveWriting => {
      saves.push(req.postData() ?? '');
      return { id: ID, slug: 'a-long-piece', updated_at: ISO } as SaveWriting;
    },
  });
  await page.goto(`/admin/fragments#edit=${ID}`);
  await expect(page.locator('#wsheet')).toBeVisible();
  await expect(page.locator('#ws-editor .tiptap-doc')).toContainText(
    body === PLAIN ? 'Just a paragraph' : 'An opening',
  );
  // The slide-in is 0.28s; measure the settled sheet.
  await page.waitForTimeout(400);
  return { saves, seen };
}

const sheet = (page: Page) => page.locator('#wsheet');
const rail = (page: Page) => page.locator('#ws-outline');
const row = (page: Page, text: string) => rail(page).locator('.lf-item', { hasText: text });
const doc = (page: Page) => page.locator('#ws-editor .tiptap-doc');
const headings = (page: Page) => doc(page).locator('h2').allTextContents();
const width = (page: Page) => sheet(page).evaluate((d) => d.getBoundingClientRect().width);
/** Where the text column sits, measured from the window's right edge (the sheet is pinned there). */
const textRight = (page: Page) =>
  page.locator('#ws-panel-doc').evaluate((n) => window.innerWidth - n.getBoundingClientRect().right);

test.describe('the writing outline · on a desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('a piece with no headings is the sheet it always was: no column, the same width', async ({ page }) => {
    await openPiece(page, PLAIN);
    await expect(sheet(page)).toHaveAttribute('data-outline', 'none');
    await expect(rail(page)).toBeHidden();
    expect(await width(page)).toBe(1024); // max-w-5xl
  });

  test('a piece with headings opens wide, with the column — and the text where it always is', async ({ page }) => {
    await openPiece(page, PLAIN);
    const plainRight = await textRight(page);

    const other = await page.context().newPage();
    await openPiece(other, LONG);
    await expect(rail(other)).toBeVisible();
    expect(await width(other)).toBe(1312); // 64rem + the 18rem column
    expect(await textRight(other)).toBeCloseTo(plainRight, 0);
    // The tree, collapsed to the path: the top level, and nothing under a
    // section you are not in.
    await expect(rail(other).locator('.lf-row:not([hidden]) .lf-item')).toHaveText([
      'First part',
      'Second part',
      'Third part',
      'Notes',
    ]);
    await other.close();
  });

  test('the first heading sweeps the column in, and the text never moves', async ({ page }) => {
    const { saves } = await openPiece(page, PLAIN);
    const before = await textRight(page);
    await doc(page).locator('p').first().click();
    // Sampled every frame from the click on: the sheet must pass through
    // widths in between (a sweep, not a snap), and the text must not stir.
    const samples = page.evaluate(
      () =>
        new Promise<{ w: number; right: number }[]>((resolve) => {
          const out: { w: number; right: number }[] = [];
          const t0 = performance.now();
          const tick = () => {
            out.push({
              w: document.getElementById('wsheet')!.getBoundingClientRect().width,
              right: window.innerWidth - document.getElementById('ws-panel-doc')!.getBoundingClientRect().right,
            });
            if (performance.now() - t0 < 500) requestAnimationFrame(tick);
            else resolve(out);
          };
          requestAnimationFrame(tick);
        }),
    );
    await page.locator('#ws-toolbar [data-cmd="h2"]').click();
    const frames = await samples;
    await expect(sheet(page)).toHaveAttribute('data-outline', 'some');
    expect(
      frames.some((f) => f.w > 1030 && f.w < 1306),
      'the sheet should sweep, not snap',
    ).toBe(true);
    for (const f of frames) expect(f.right).toBeCloseTo(before, 0);
    expect(await width(page)).toBe(1312);
    // A heading is an edit, and it saves like one.
    await expect.poll(() => saves.length, { timeout: 4000 }).toBeGreaterThan(0);
  });

  test('a row jumps: the heading lands under the top, the caret in it — and nothing is written', async ({ page }) => {
    const { seen } = await openPiece(page, LONG);
    await row(page, 'Third part').click();
    const h = doc(page).locator('h2', { hasText: 'Third part' });
    await expect
      .poll(() =>
        h.evaluate(
          (el) => el.getBoundingClientRect().top - document.getElementById('ws-scroll')!.getBoundingClientRect().top,
        ),
      )
      .toBeCloseTo(56, -1); // `scroll-margin-top: 3.5rem`
    // The caret follows the glide (`jumpTo`), so it is polled for, not read once.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const n = getSelection()?.anchorNode;
          return (n instanceof Element ? n : n?.parentElement)?.closest('h2')?.textContent;
        }),
      )
      .toBe('Third part');
    await expect(row(page, 'Third part')).toHaveAttribute('aria-current', /.+/);
    await page.waitForTimeout(1500); // past the autosave's debounce
    expect(seen()).not.toContain('fragments.saveWriting');
  });

  test('the title heads the outline and goes back to the beginning', async ({ page }) => {
    await openPiece(page, LONG);
    const start = rail(page).locator('[data-lf-start]');
    await expect(start).toHaveText('A long piece');
    await row(page, 'Third part').click();
    await expect.poll(() => page.locator('#ws-scroll').evaluate((s) => s.scrollTop)).toBeGreaterThan(500);
    await start.click();
    await expect.poll(() => page.locator('#ws-scroll').evaluate((s) => s.scrollTop)).toBe(0);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const n = getSelection()?.anchorNode;
          return (n instanceof Element ? n : n?.parentElement)?.closest('p')?.textContent;
        }),
      )
      .toBe('An opening, before any heading.');
    // It is the title field's, live.
    await page.locator('#wsheet input[name="title"]').fill('A retitled piece');
    await expect(start).toHaveText('A retitled piece');
  });

  test('pressing into the text of a piece just opened stays where you pressed', async ({ page }) => {
    // A loaded piece's caret starts at its END. The press focuses the editor
    // before its own caret is read, and `keepCaretClear` used to reveal the old
    // one in between — the sheet jumped to the last page while the button was
    // down (scripts/caret-reveal.ts). A human press, not an instant one.
    await openPiece(page, LONG);
    await page.evaluate(() => {
      const el = document.getElementById('ws-scroll')!;
      (window as unknown as { maxTop: number }).maxTop = 0;
      el.addEventListener('scroll', () => {
        const w = window as unknown as { maxTop: number };
        w.maxTop = Math.max(w.maxTop, el.scrollTop);
      });
    });
    await doc(page).locator('p', { hasText: 'First paragraph 1.' }).click({ delay: 150 });
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => (window as unknown as { maxTop: number }).maxTop)).toBeLessThan(300);
  });

  test('find lists every match; Enter walks them; Escape goes back to writing and keeps the sheet', async ({
    page,
  }) => {
    const { seen } = await openPiece(page, LONG);
    await doc(page).locator('p').first().click();
    await page.keyboard.press('Control+f');
    const find = rail(page).locator('[data-lf-find]');
    await expect(find).toBeFocused();
    await find.pressSequentially('lantern');
    await expect(rail(page).locator('.lf-hit')).toHaveCount(2);
    await expect(rail(page).locator('[data-lf-hits-count]')).toHaveText('2 matches in 2 sections');
    await find.press('Enter');
    await expect(rail(page).locator('[data-lf-hits-count]')).toHaveText('1 of 2');
    await find.press('Escape');
    await page.waitForTimeout(400);
    await expect(sheet(page)).toBeVisible();
    await expect(find).toHaveValue('');
    expect(await page.evaluate(() => getSelection()?.toString())).toBe('lantern');
    await page.waitForTimeout(1500);
    expect(seen(), 'a search is not writing').not.toContain('fragments.saveWriting');
    // …and the next close request is the sheet's again: the swallow must not
    // outlive the Escape it was for. (Dispatched, because an Escape typed in
    // the TEXT never becomes one — ProseMirror takes Esc for itself.)
    await sheet(page).evaluate((d) => d.dispatchEvent(new Event('cancel', { cancelable: true })));
    await expect(sheet(page)).toBeHidden();
  });

  test('Alt+↓ on a row moves the section, it saves, and ⌘Z on the row puts it back', async ({ page }) => {
    const { saves } = await openPiece(page, LONG);
    await row(page, 'First part').focus();
    await page.keyboard.press('Alt+ArrowDown');
    expect(await headings(page)).toEqual(['Second part', 'First part', 'Third part', 'Notes']);
    await expect(rail(page).locator('[data-lf-say]')).toHaveText('Moved “First part”');
    // Its sub-sections went with it.
    expect(await doc(page).locator('h2, h3').allTextContents()).toEqual([
      'Second part',
      'First part',
      'A detail',
      'Another detail',
      'Third part',
      'Notes',
    ]);
    await expect.poll(() => saves.length, { timeout: 4000 }).toBeGreaterThan(0);
    expect(saves.at(-1)!.indexOf('## Second part')).toBeLessThan(saves.at(-1)!.indexOf('## First part'));

    await expect(row(page, 'First part')).toBeFocused();
    await page.keyboard.press('Control+z');
    expect(await headings(page)).toEqual(['First part', 'Second part', 'Third part', 'Notes']);
  });

  test('a row drags to a new place, carrying its sub-sections', async ({ page }) => {
    await openPiece(page, LONG);
    await row(page, 'First part').dragTo(row(page, 'Notes'), { targetPosition: { x: 30, y: 2 } });
    expect(await headings(page)).toEqual(['Second part', 'Third part', 'First part', 'Notes']);
    expect(await doc(page).locator('h3').allTextContents()).toEqual(['A detail', 'Another detail']);
  });

  test('Alt+↑ in a paragraph moves the paragraph', async ({ page }) => {
    await openPiece(page, LONG);
    await doc(page).locator('p', { hasText: 'Second follow.' }).click();
    await page.keyboard.press('Alt+ArrowUp');
    const after = doc(page).locator('h2:has-text("Second part") ~ p');
    await expect(after.nth(0)).toHaveText('Second follow.');
    await expect(after.nth(1)).toHaveText('Second lead.');
  });

  test('Focus folds every other section to its heading, and unfolds it again', async ({ page }) => {
    await openPiece(page, LONG);
    await row(page, 'Second part').click();
    await page.waitForTimeout(400);
    const shown = () => doc(page).locator('p:visible').count();
    const all = await shown();
    await rail(page).locator('[data-lf-focus]').click();
    await expect(rail(page).locator('[data-lf-focus]')).toHaveAttribute('aria-pressed', 'true');
    await expect(doc(page).locator('p', { hasText: 'Second lead.' })).toBeVisible();
    await expect(doc(page).locator('p', { hasText: 'First paragraph 1.' })).toBeHidden();
    // Every heading stays: the piece reads as its outline around the section.
    await expect(doc(page).locator('h2:visible')).toHaveCount(4);
    expect(await shown()).toBeLessThan(all);
    await rail(page).locator('[data-lf-focus]').click();
    await expect.poll(shown).toBe(all);
  });

  test('the toolbar has an H4, and an H4 is a row in the outline', async ({ page }) => {
    await openPiece(page, LONG);
    await doc(page).locator('p', { hasText: 'Second lead.' }).click();
    await page.locator('#ws-toolbar [data-cmd="h4"]').click();
    await expect(doc(page).locator('h4')).toHaveText('Second lead.');
    await expect(page.locator('#ws-toolbar [data-cmd="h4"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(rail(page).locator('.lf-item', { hasText: 'Second lead.' })).toHaveCount(1);
  });

  test('another tab hides the column, and the sheet keeps its width', async ({ page }) => {
    await openPiece(page, LONG);
    await page.locator('#wsheet [data-tab="music"]').click();
    await expect(rail(page)).toBeHidden();
    expect(await width(page)).toBe(1312);
    await page.locator('#wsheet [data-tab="doc"]').click();
    await expect(rail(page)).toBeVisible();
  });
});

test.describe('the writing outline · on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('a phone keeps the sheet it has: no column', async ({ page }) => {
    await openPiece(page, LONG);
    await expect(sheet(page)).toHaveAttribute('data-outline', 'some');
    await expect(rail(page)).toBeHidden();
    expect(await width(page)).toBe(390);
  });
});
