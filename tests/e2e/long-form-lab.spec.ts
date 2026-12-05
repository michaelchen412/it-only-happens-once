// The long-form lab (docs/plans/47 · step 1, round two) — the bench, driven.
//
// ⚠ THE FIRST TEST IS THE ONE THAT MATTERS. Michael's one condition on this
// bench: *"as long as its not ACTUALLY editing and saving the data in the db."*
// The fixture already ABORTS every `/_actions/` request; this spec goes further
// and asserts none is ever ATTEMPTED — an aborted save is still a lab that
// tried to write, and that is the bug.
//
// Deleted with the lab.

import { test, expect } from './fixtures';
import type { Locator, Page } from '@playwright/test';

const LAB = '/admin/lab/long-form';
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

async function open(page: Page, query = '') {
  await page.goto(`${LAB}${query}`);
  const sheet = page.locator('#wsheet.lf');
  await expect(sheet).toHaveAttribute('open', '');
  await expect(sheet.locator('#ws-editor .tiptap-doc')).toBeVisible();
  return sheet;
}

/** How far below the scroller's top edge `el` sits, in px. */
async function offsetInScroller(sheet: Locator, el: Locator) {
  const [h, s] = await Promise.all([el.boundingBox(), sheet.locator('#ws-scroll').boundingBox()]);
  return h && s ? Math.round(h.y - s.y) : 9999;
}

test.describe('the long-form lab', () => {
  test('never attempts a write — typing, finding, expanding, jumping', async ({ page }) => {
    const writes: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/_actions/')) writes.push(r.url());
    });
    const sheet = await open(page, '?piece=book');

    await sheet.locator('#ws-editor .tiptap-doc').click();
    await page.keyboard.press('End');
    await page.keyboard.type(' A lab edit.');
    await sheet.locator('[data-lf-all]').click();
    await sheet.locator('.lf-rail .lf-item').nth(5).click();
    await sheet.locator('[data-lf-find]').fill('upstream');
    await page.keyboard.press('Enter');
    await sheet.locator('.lf-hit').first().click();
    await sheet.locator('[data-lf-clear]').click();
    await sheet.locator('[data-view="chapter"]').click();
    await sheet.locator('[data-lf-turn-to="next"]').click();
    await sheet.locator('[data-view="whole"]').click();
    // Longer than the shipped sheet's 1.2s autosave debounce, so a stray
    // autosave would have fired by now.
    await page.waitForTimeout(2000);

    await expect(sheet.locator('[data-lf-status]')).toHaveText('Lab · edited here, not saved');
    expect(writes, 'the lab must not even TRY to call an action').toEqual([]);
  });

  test('the outline is headings only, starting at the level the piece actually uses', async ({ page }) => {
    const sheet = await open(page);
    const items = sheet.locator('.lf-rail .lf-item');
    await expect(items.first()).toBeVisible();
    // Relative depth: the shallowest heading present is depth 0, whatever its number.
    await expect(sheet.locator('.lf-row').first()).toHaveAttribute('style', /--depth:\s*0/);
    // Exactly one row per heading in the document — no bold leads.
    const headings = await sheet.locator('#ws-editor .tiptap-doc > :is(h1,h2,h3,h4,h5,h6)').count();
    await expect(sheet.locator('.lf-row')).toHaveCount(headings);
  });

  test('the book opens collapsed to its chapters, with the one you are in opened for you', async ({ page }) => {
    const sheet = await open(page, '?piece=book');
    const visible = sheet.locator('.lf-row:not([hidden])');
    // The 12 chapters and the notes (13 rows), and at most the sections of the one at the top of the
    // page — never a chapter you are not in (the first build opened chapter
    // 12 on load; see the re-measure after `openDialog`).
    await expect(sheet.locator('.lf-row[style*="--depth: 0"]:not([hidden])')).toHaveCount(13);
    const first = await visible.count();
    expect(first).toBeLessThan(20);
    for (const n of [4, 11]) {
      await expect(sheet.locator('.lf-row[style*="--depth: 0"]').nth(n).locator('.lf-twist')).toHaveAttribute(
        'aria-expanded',
        'false',
      );
    }

    // Open chapter 5 by hand: its sections appear; nothing scrolls.
    const ch5 = sheet.locator('.lf-row[style*="--depth: 0"]').nth(4);
    const before = await sheet.locator('#ws-scroll').evaluate((s) => s.scrollTop);
    await ch5.locator('.lf-twist').click();
    await expect(ch5.locator('.lf-twist')).toHaveAttribute('aria-expanded', 'true');
    expect(await visible.count()).toBeGreaterThan(first);
    expect(await sheet.locator('#ws-scroll').evaluate((s) => s.scrollTop)).toBe(before);

    // Expand all reaches the third level; Collapse all puts it back.
    await sheet.locator('[data-lf-all]').click();
    await expect(sheet.locator('.lf-row[style*="--depth: 2"]:not([hidden])').first()).toBeVisible();
    await expect(sheet.locator('[data-lf-all]')).toHaveText('Collapse all');
    await sheet.locator('[data-lf-all]').click();
    await expect(visible).toHaveCount(13);
  });

  test('clicking a chapter folds the one you were in and opens one level of the new one', async ({ page }) => {
    // Michael: "clicking a higher level should collapse that old one and open
    // the children of the new one clicked."
    const sheet = await open(page, '?piece=book');
    const chapters = sheet.locator('.lf-row[style*="--depth: 0"]');
    const twist = (n: number) => chapters.nth(n).locator('.lf-twist');

    await chapters.nth(0).locator('.lf-item').click();
    await expect(twist(0)).toHaveAttribute('aria-expanded', 'true');
    await chapters.nth(6).locator('.lf-item').click();
    await expect(twist(6)).toHaveAttribute('aria-expanded', 'true');
    await expect(twist(0)).toHaveAttribute('aria-expanded', 'false');
    // One level: chapter 7's sections show, nothing below them does.
    await expect(sheet.locator('.lf-row[style*="--depth: 1"]:not([hidden])').first()).toBeVisible();
    await expect(sheet.locator('.lf-row[style*="--depth: 2"]:not([hidden])')).toHaveCount(0);

    // Clicking the chapter you are already in does not close it.
    await chapters.nth(6).locator('.lf-item').click();
    await page.waitForTimeout(400);
    await expect(twist(6)).toHaveAttribute('aria-expanded', 'true');

    // A triangle is a peek: it holds while you stay, and the next jump ends it.
    await twist(2).click();
    await expect(twist(2)).toHaveAttribute('aria-expanded', 'true');
    await chapters.nth(9).locator('.lf-item').click();
    await expect(twist(9)).toHaveAttribute('aria-expanded', 'true');
    await expect(twist(2)).toHaveAttribute('aria-expanded', 'false');

    // Expand all is not a peek: a jump keeps it.
    await sheet.locator('[data-lf-all]').click();
    await chapters.nth(3).locator('.lf-item').click();
    await page.waitForTimeout(400);
    await expect(twist(0)).toHaveAttribute('aria-expanded', 'true');
    await expect(sheet.locator('[data-lf-all]')).toHaveText('Collapse all');
  });

  test('a jump brings the heading to the top and puts the caret in it', async ({ page }) => {
    const sheet = await open(page);
    const target = sheet.locator('.lf-rail .lf-item').nth(2);
    const text = (await target.textContent())!.trim();
    await target.click();
    await expect(target).toHaveAttribute('aria-current', 'location');

    const heading = sheet.locator('#ws-editor .tiptap-doc > :is(h1,h2,h3,h4)', { hasText: text }).first();
    await expect.poll(() => offsetInScroller(sheet, heading)).toBeLessThan(80);
    // Polled too: the caret lands on the glide's LAST frame, which can be a
    // frame after the heading is already within 80px of the top.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const n = window.getSelection()?.anchorNode;
          const el = n instanceof Element ? n : n?.parentElement;
          return el?.closest('h1,h2,h3,h4')?.textContent?.trim() ?? null;
        }),
      )
      .toBe(text);
  });

  test('the notes are set apart in the writing outline too, as readers see them', async ({ page }) => {
    const sheet = await open(page, '?piece=book');
    const end = sheet.locator('.lf-row-end');
    await expect(end).toHaveCount(1);
    await expect(end).toHaveText('Notes');
    await expect(sheet.locator('[data-lf-tree] .lf-row').last()).toHaveClass(/lf-row-end/);
  });

  test('a jump across the whole book takes no longer than a short one', async ({ page }) => {
    // Michael: "even if I click the button on the outline to move from chapter
    // to chapter, I have to wait a few seconds because it's gradually
    // scrolling all the way." The glide is capped at 280ms; 900 leaves room
    // for a slow CI box without letting the old seconds-long scroll pass.
    const sheet = await open(page, '?piece=book');
    const last = sheet.locator('.lf-row[style*="--depth: 0"] .lf-item').last();
    const text = (await last.textContent())!.trim();
    const heading = sheet.locator('#ws-editor .tiptap-doc > h2', { hasText: text });

    const t0 = Date.now();
    await last.click();
    await expect.poll(() => offsetInScroller(sheet, heading), { intervals: [25] }).toBeLessThan(80);
    const ms = Date.now() - t0;
    test.info().annotations.push({ type: 'chapter 1 → the notes, ms', description: String(ms) });
    expect(ms).toBeLessThan(900);
  });

  test('the highlight follows where you are reading', async ({ page }) => {
    const sheet = await open(page, '?piece=book');
    const ch7 = sheet.locator('#ws-editor .tiptap-doc > h2').nth(6);
    await ch7.evaluate((el) => {
      const s = el.closest<HTMLElement>('#ws-scroll')!;
      s.scrollTop += el.getBoundingClientRect().top - s.getBoundingClientRect().top - 40;
    });
    const text = (await ch7.textContent())!.trim();
    await expect(sheet.locator('.lf-item[aria-current]')).toHaveText(text);
    // …and the branch it is in has opened.
    await expect(sheet.locator('.lf-row[style*="--depth: 0"]').nth(6).locator('.lf-twist')).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  test('find lists every match with its sentence; Enter walks them, a click selects one', async ({ page }) => {
    const sheet = await open(page, '?piece=book');
    await sheet.locator('#ws-editor .tiptap-doc').click();
    await page.keyboard.press(`${mod}+KeyF`);
    const find = sheet.locator('[data-lf-find]');
    await expect(find).toBeFocused();

    await page.keyboard.type('Grief');
    // The tree gives way to results; one heading in the book says "Grief".
    await expect(sheet.locator('.lf-list')).toBeHidden();
    await expect(sheet.locator('[data-lf-hits-count]')).toHaveText('1 match in 1 section');
    await expect(sheet.locator('.lf-hit mark')).toHaveText('Grief');

    await find.fill('upstream');
    const hits = sheet.locator('.lf-hit');
    await expect(sheet.locator('[data-lf-hits-count]')).toHaveText(/^\d+ matches in \d+ sections$/);
    expect(await hits.count()).toBeGreaterThan(1);
    // Results sit under their chapter and section, as headings, because
    // headings repeat — and each chapter is named once, not on every group.
    await expect(sheet.locator('.lf-hit-chapter').first()).toBeVisible();
    await expect(sheet.locator('.lf-hit-section').first()).toBeVisible();
    const chapterNames = await sheet.locator('.lf-hit-chapter').allTextContents();
    expect(new Set(chapterNames).size).toBe(chapterNames.length);

    await page.keyboard.press('Enter');
    await expect(sheet.locator('[data-lf-hits-count]')).toHaveText(/^1 of \d+$/);
    await expect(find).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(sheet.locator('[data-lf-hits-count]')).toHaveText(/^2 of \d+$/);

    await hits.nth(3).click();
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('upstream');
  });

  test('the × clears the search and keeps you in the field', async ({ page }) => {
    const sheet = await open(page, '?piece=book');
    const find = sheet.locator('[data-lf-find]');
    const x = sheet.locator('[data-lf-clear]');
    await expect(x).toBeHidden();
    await find.fill('upstream');
    await expect(x).toBeVisible();
    await expect(sheet.locator('[data-lf-kbd]')).toBeHidden();
    await x.click();
    await expect(find).toHaveValue('');
    await expect(find).toBeFocused();
    await expect(sheet.locator('.lf-list')).toBeVisible();
    await expect(sheet.locator('[data-lf-kbd]')).toBeVisible();
  });

  test('Escape in find goes back to writing, and leaves the sheet open', async ({ page }) => {
    const sheet = await open(page, '?piece=book');
    const find = sheet.locator('[data-lf-find]');
    await find.fill('upstream');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveAttribute('open', '');
    await expect(find).toHaveValue('');
    await expect(sheet.locator('.lf-list')).toBeVisible();
    // The match you were on is the editor's selection now.
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('upstream');
  });

  test.describe('one chapter at a time', () => {
    const h2 = (sheet: Locator) => sheet.locator('#ws-editor .tiptap-doc > h2');
    async function openInChapters(page: Page) {
      const sheet = await open(page, '?piece=book');
      await sheet.locator('[data-view="chapter"]').click();
      await expect(h2(sheet)).toHaveCount(1);
      return sheet;
    }

    test('is offered only to a piece with chapters', async ({ page }) => {
      let sheet = await open(page, '?piece=book');
      await expect(sheet.locator('[data-lf-view]')).toBeVisible();
      sheet = await open(page, '?piece=blank');
      await sheet.locator('#ws-editor .tiptap-doc').click();
      await page.keyboard.type('## Only one');
      await expect(sheet.locator('.lf-rail')).toBeVisible();
      await expect(sheet.locator('[data-lf-view]')).toBeHidden();
    });

    test('is remembered per piece', async ({ page }) => {
      // Michael: "Ideally its saved per [piece] because its unlikely to be
      // frequently changed."
      let sheet = await openInChapters(page);
      await expect(sheet.locator('[data-view="chapter"]')).toHaveAttribute('aria-pressed', 'true');
      sheet = await open(page, '?piece=book');
      await expect(h2(sheet)).toHaveCount(1);
      // Another piece is not affected.
      sheet = await open(page);
      await expect(sheet.locator('[data-view="whole"]')).toHaveAttribute('aria-pressed', 'true');
      // And back to the whole piece is remembered too.
      sheet = await open(page, '?piece=book');
      await sheet.locator('[data-view="whole"]').click();
      sheet = await open(page, '?piece=book');
      await page.waitForTimeout(300);
      await expect(h2(sheet)).toHaveCount(13);
    });

    test('holds one chapter; the outline still lists the book; the foot turns the page', async ({ page }) => {
      const sheet = await open(page, '?piece=book');
      await sheet.locator('[data-view="chapter"]').click();
      await expect(h2(sheet)).toHaveCount(1);
      await expect(h2(sheet)).toHaveText(/^1\. /);
      await expect(sheet.locator('.lf-row[style*="--depth: 0"]')).toHaveCount(13);
      await expect(sheet.locator('[data-lf-words]')).toContainText('in this chapter');

      const ch5 = sheet.locator('.lf-row[style*="--depth: 0"]').nth(4).locator('.lf-item');
      await ch5.click();
      await expect(h2(sheet)).toHaveText((await ch5.textContent())!.trim());
      await expect(ch5).toHaveAttribute('aria-current', 'location');
      expect(await sheet.locator('#ws-scroll').evaluate((s) => s.scrollTop)).toBe(0);

      const next = sheet.locator('[data-lf-turn-to="next"]');
      await expect(next).toContainText('6.');
      await next.click();
      await expect(h2(sheet)).toHaveText(/^6\. /);
      await sheet.locator('[data-lf-turn-to="prev"]').click();
      await expect(h2(sheet)).toHaveText(/^5\. /);
    });

    test('each chapter keeps its own edits and its own undo', async ({ page }) => {
      const sheet = await openInChapters(page);
      const doc = sheet.locator('#ws-editor .tiptap-doc');
      await doc.locator('p').first().click();
      await page.keyboard.press('End');
      await page.keyboard.type(' MARKER-ONE');
      await sheet.locator('[data-lf-turn-to="next"]').click();
      await expect(h2(sheet)).toHaveText(/^2\. /);
      await doc.locator('p').first().click();
      await page.keyboard.press('End');
      await page.keyboard.type(' MARKER-TWO');

      await sheet.locator('[data-lf-turn-to="prev"]').click();
      await expect(doc).toContainText('MARKER-ONE');
      await expect(doc).not.toContainText('MARKER-TWO');
      // ⌘Z here reaches chapter 1's typing — never chapter 2's.
      await doc.locator('p').first().click();
      await page.keyboard.press(`${mod}+KeyZ`);
      await expect(doc).not.toContainText('MARKER-ONE');
      await sheet.locator('[data-lf-turn-to="next"]').click();
      await expect(doc).toContainText('MARKER-TWO');

      // And the whole piece is the chapters joined, edits and all.
      await sheet.locator('[data-view="whole"]').click();
      await expect(h2(sheet)).toHaveCount(13);
      await expect(doc).toContainText('MARKER-TWO');
      await expect(doc).not.toContainText('MARKER-ONE');
    });

    test('find searches the whole book and turns to the chapter a match is in', async ({ page }) => {
      const sheet = await openInChapters(page);
      await expect(h2(sheet)).toHaveText(/^1\. /);
      await sheet.locator('[data-lf-find]').fill('Grief');
      await expect(sheet.locator('[data-lf-hits-count]')).toHaveText('1 match in 1 section');
      await sheet.locator('.lf-hit').first().click();
      await expect(h2(sheet)).toHaveText('10. Grief at work');
      await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('Grief');
    });

    test('switching view keeps your place', async ({ page }) => {
      const sheet = await open(page, '?piece=book');
      const section = sheet.locator('.lf-row[style*="--depth: 0"]').nth(6).locator('.lf-item');
      await section.click();
      const heading = h2(sheet).filter({ hasText: (await section.textContent())!.trim() });
      await expect.poll(() => offsetInScroller(sheet, heading)).toBeLessThan(80);
      await page.waitForTimeout(300);
      const before = await offsetInScroller(sheet, heading);
      await sheet.locator('[data-view="chapter"]').click();
      await expect(h2(sheet)).toHaveCount(1);
      expect(Math.abs((await offsetInScroller(sheet, h2(sheet))) - before)).toBeLessThan(3);
      await sheet.locator('[data-view="whole"]').click();
      await expect(h2(sheet)).toHaveCount(13);
      expect(Math.abs((await offsetInScroller(sheet, heading)) - before)).toBeLessThan(3);
    });

    test('a new top-level heading typed inside a chapter becomes a chapter of its own', async ({ page }) => {
      const sheet = await openInChapters(page);
      const doc = sheet.locator('#ws-editor .tiptap-doc');
      // The end of the chapter, through the editor itself. ⚠ NOT Ctrl+End:
      // that moves the browser's caret, which ProseMirror only reads back on
      // the next `selectionchange` — and an Enter sent in the same breath
      // (faster than any hand) split the paragraph at the CLICK point.
      await doc.evaluate((el) => {
        (el as HTMLElement & { editor: { commands: { focus: (p: string) => void } } }).editor.commands.focus('end');
      });
      // TipTap's `focus` lands a frame later; keys sent before it go to the sheet.
      await expect(doc).toBeFocused();
      await page.keyboard.press('Enter');
      await page.keyboard.type('## Interlude');
      await expect(sheet.locator('.lf-row[style*="--depth: 0"]')).toHaveCount(14);
      // Turning on re-cuts the book: "next" from chapter 1 is now the
      // interlude's neighbour, and chapter 2 is still chapter 2.
      await sheet.locator('.lf-row[style*="--depth: 0"]').nth(2).locator('.lf-item').click();
      await expect(h2(sheet)).toHaveText(/^2\. /);
      await sheet.locator('[data-lf-turn-to="prev"]').click();
      await expect(h2(sheet)).toHaveText('Interlude');
    });
  });

  test('Publish… sets how readers get the piece, and Read it carries it to the reading side', async ({
    page,
    context,
  }) => {
    // Michael: "from the backend, choose for the public frontend whether it's
    // chapter view or whole scroll."
    let sheet = await open(page, '?piece=blank');
    await sheet.locator('[data-lf-publish]').click();
    await expect(sheet.locator('input[name="lf-format"][value="chapters"]')).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(sheet.locator('#lf-publish-pop')).toBeHidden();
    await expect(sheet).toHaveAttribute('open', '');

    sheet = await open(page, '?piece=book');
    await sheet.locator('[data-lf-publish]').click();
    await sheet.locator('input[name="lf-format"][value="chapters"]').check();
    const [read] = await Promise.all([context.waitForEvent('page'), sheet.locator('[data-lf-read]').click()]);
    await read.waitForLoadState();
    // A chapter per page: the first chapter's heading is the page's title.
    await expect(read.locator('[data-lfr-page] article > h1')).toHaveText(/^1\. /);
    await expect(read.locator('select[name="book"]')).toHaveValue('chapters');
    // Remembered for the piece (in this browser, standing in for a column).
    sheet = await open(page, '?piece=book');
    await sheet.locator('[data-lf-publish]').click();
    await expect(sheet.locator('input[name="lf-format"][value="chapters"]')).toBeChecked();
  });

  test('a heading typed into a blank piece brings the column in', async ({ page }) => {
    const sheet = await open(page, '?piece=blank');
    await expect(sheet.locator('.lf-rail')).toBeHidden();
    await sheet.locator('#ws-editor .tiptap-doc').click();
    await page.keyboard.type('## Where it starts');
    await expect(sheet.locator('.lf-rail .lf-item')).toHaveText(['Where it starts']);
    await expect(sheet.locator('.lf-rail')).toBeVisible();
  });

  test('an essay with no headings is the shipped sheet — no column, no find', async ({ page }) => {
    const sheet = await open(page, '?piece=control');
    await expect(sheet.locator('.lf-rail')).toBeHidden();
    const w = await sheet.evaluate((d) => d.getBoundingClientRect().width);
    expect(w).toBeLessThanOrEqual(64 * 16 + 1);
  });
});
