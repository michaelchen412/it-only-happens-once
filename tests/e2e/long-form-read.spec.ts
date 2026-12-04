// The long-form lab, reading side (docs/plans/47 · step 2) — the bench, driven.
//
// ⚠ THE FIRST TEST IS THE ONE THAT MATTERS, as on the writing side: Michael's
// condition is *"as long as its not ACTUALLY editing and saving the data in the
// db"*, so the round trip writing bench → "Read it ↗" → reading bench must not
// ATTEMPT a single action, and must render the text it was sent.
//
// The design under test (R1 in the page's header): ONE icon beside the read
// time, nowhere else; on a desktop it opens a rail that stays and folds away,
// on a phone a sheet from the left. The contents end with the notes.
//
// Runs as the admin so drafts render (the manifesto is one). Deleted with the lab.

import { test, expect } from './fixtures';
import type { Locator, Page } from '@playwright/test';

const READ = '/lab/long-form';

async function open(page: Page, query = '') {
  await page.goto(`${READ}${query}`);
  await expect(page.locator('[data-lfr-page] .reading')).toBeVisible();
}

/** How far below the site bar `el` sits — the only chrome over the page now. */
async function belowChrome(el: Locator) {
  return el.evaluate((h) =>
    Math.round(h.getBoundingClientRect().top - document.querySelector('.site-bar')!.getBoundingClientRect().bottom),
  );
}

const mark = (page: Page) => page.locator('[data-lfr-page] article > h1 + div .lfr-contents');
const rail = (page: Page) => page.locator('.lfr-rail--page');
const railItems = (page: Page) => rail(page).locator('.lf-item');

test.describe('the long-form lab · reading', () => {
  test('the writing bench sends its text here, and nothing is ever written', async ({ page, context }) => {
    const writes: string[] = [];
    context.on('request', (r) => {
      if (r.url().includes('/_actions/')) writes.push(r.url());
    });
    await page.goto('/admin/lab/long-form?piece=blank');
    const sheet = page.locator('#wsheet.lf');
    await sheet.locator('#ws-editor .tiptap-doc').click();
    await page.keyboard.type('## A heading typed in the lab');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Some words under it.');

    const [read] = await Promise.all([context.waitForEvent('page'), sheet.locator('[data-lf-read]').click()]);
    await read.waitForLoadState();
    await expect(read.locator('[data-lfr-page] .reading h2')).toContainText('A heading typed in the lab');
    await mark(read).click();
    await expect(read.locator('.lfr-rail--page .lf-item')).toHaveText(['A heading typed in the lab']);
    // A setting changed on the reading side re-sends the same text.
    await read.locator('select[name="surface"]').selectOption('sheet');
    await expect(read.locator('#site-reader .reading h2')).toContainText('A heading typed in the lab');

    await read.waitForTimeout(1500);
    expect(writes, 'the lab must not even TRY to call an action').toEqual([]);
  });

  test('arrives with nothing but an icon beside the read time', async ({ page }) => {
    // Michael: "we probably dont want the outline shown by default" — and then
    // "that contents thing should only live in the header that's not sticky."
    await open(page);
    await expect(mark(page)).toBeVisible();
    await expect(mark(page)).toHaveAttribute('aria-label', 'Contents');
    await expect(rail(page)).toBeHidden();
    await expect(page.locator('[data-lfr-drawer="page"]')).not.toHaveAttribute('open', '');
    // Nothing of the lab's stays on screen once the header has scrolled away.
    await page.mouse.move(700, 500);
    await page.mouse.wheel(0, 2400);
    await expect(mark(page)).not.toBeInViewport();
    const lingering = await page.evaluate(
      () =>
        [...document.querySelectorAll<HTMLElement>('[class*="lfr-"]')].filter((n) => {
          const cs = getComputedStyle(n);
          return (cs.position === 'fixed' || cs.position === 'sticky') && n.offsetParent !== null;
        }).length,
    );
    expect(lingering).toBe(0);
  });

  test('a piece with no headings is today’s page: no icon, no rail, no sheet', async ({ page }) => {
    await open(page, '?piece=control');
    await expect(page.locator('.lfr-contents, .lfr-rail, .lfr-drawer')).toHaveCount(0);
  });

  test.describe('on a desktop: the rail', () => {
    test('the icon opens it, it stays with you, and it folds away from its own corner', async ({ page }) => {
      await open(page);
      await mark(page).click();
      await expect(rail(page)).toBeVisible();
      await expect(mark(page)).toHaveAttribute('aria-expanded', 'true');
      await page.mouse.move(700, 500);
      await page.mouse.wheel(0, 3000);
      await expect(railItems(page).first()).toBeInViewport();

      await rail(page).locator('[data-lfr-fold]').click();
      await expect(rail(page)).toBeHidden();
      await expect(mark(page)).toHaveAttribute('aria-expanded', 'false');
      await expect(mark(page)).toBeFocused();
    });

    test('it takes the margin first: the text moves only when the margin is too narrow', async ({ page }) => {
      const textLeft = () => page.locator('[data-lfr-page] .reading').evaluate((n) => n.getBoundingClientRect().left);
      for (const [width, moves] of [
        [1440, false],
        [1100, true],
      ] as const) {
        await page.setViewportSize({ width, height: 800 });
        await open(page);
        const before = await textLeft();
        await mark(page).click();
        await expect(rail(page)).toBeVisible();
        await expect.poll(async () => (await textLeft()) !== before).toBe(moves);
        // …and never under the rail, once it has finished gliding (0.25s):
        // checked straight after the move STARTED, it caught the text mid-way.
        const railRight = await rail(page).evaluate((n) => n.getBoundingClientRect().right);
        await expect.poll(textLeft).toBeGreaterThan(railRight);
        await rail(page).locator('[data-lfr-fold]').click();
      }
    });

    test('a row lands its heading just under the site bar, and focuses it', async ({ page }) => {
      await open(page);
      await mark(page).click();
      const item = railItems(page).nth(3);
      const text = (await item.textContent())!.trim();
      await item.click();
      const heading = page.locator('[data-lfr-page] .reading > :is(h2,h3,h4)', { hasText: text }).first();
      await expect.poll(() => belowChrome(heading)).toBeLessThan(40);
      await expect(heading).toBeFocused();
      await expect(item).toHaveAttribute('aria-current', 'location');
    });

    test('the contents end with the notes, set apart, and reach them', async ({ page }) => {
      await open(page, '?piece=book');
      await mark(page).click();
      const end = rail(page).locator('.lf-row').last();
      await expect(end).toHaveClass(/lfr-row-end/);
      await expect(end).toHaveText('Notes');
      await expect(rail(page).locator('.lfr-row-end')).toHaveCount(1);
      await end.locator('.lf-item').click();
      const notes = page.locator('[data-lfr-page] .reading > h2', { hasText: 'Notes' });
      await expect.poll(() => belowChrome(notes)).toBeLessThan(40);
    });

    test('a book read a chapter per page: the chapter is the title, the work its subtitle; the rail stays as you turn', async ({
      page,
    }) => {
      // Michael: "have the primary title not be the work but the chapter
      // itself, and have a small subtitle to show what work it's part of."
      await open(page, '?piece=book&book=chapters&ch=2');
      const art = page.locator('[data-lfr-page]');
      const title = art.locator('article > h1');
      await expect(title).toHaveText(/^3\. /);
      await expect(art.locator('.lfr-of-work')).toHaveText('A Book in Twelve Chapters');
      await expect(art.locator('.reading > h2')).toHaveCount(0); // not said twice
      await expect(page).toHaveTitle(/^Reading · 3\. .+ · A Book in Twelve Chapters/);

      await mark(page).click();
      // The contents say which work they are the contents of.
      await expect(rail(page).locator('.lfr-work')).toHaveText('A Book in Twelve Chapters');
      const chapters = rail(page).locator('.lf-row[style*="--depth: 0"]');
      await expect(chapters).toHaveCount(13); // twelve chapters and the notes
      await expect(chapters.first()).toContainText('1.');
      // This chapter's row is the page's title.
      await expect(chapters.nth(2).locator('.lf-item')).toHaveAttribute('aria-current', 'location');
      await page.mouse.move(700, 500);
      await page.mouse.wheel(0, 1500);
      await chapters.nth(2).locator('.lf-item').click();
      await expect(title).toBeFocused();
      await expect.poll(() => belowChrome(title)).toBeLessThan(40);

      await page.locator('.lfr-turn [data-lfr-ch="3"]').click();
      await expect(title).toHaveText(/^4\. /);
      await expect(rail(page)).toBeVisible(); // remembered across the turn
      await chapters.nth(9).locator('.lf-item').click();
      await expect(title).toHaveText(/^10\. /);
    });
  });

  test('a section link lands its heading under the site bar', async ({ page }) => {
    await open(page);
    await mark(page).click();
    const second = railItems(page).nth(2);
    const text = (await second.textContent())!.trim();
    const heading = page.locator('[data-lfr-page] .reading > :is(h2,h3,h4)', { hasText: text }).first();
    const slug = await heading.evaluate((h) => {
      const t = h.firstChild?.textContent ?? '';
      return t
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    });
    // A query of its own: a bare hash change would be an in-page move, not
    // the fresh arrival a shared link is.
    await page.goto(`${READ}?surface=page#${slug}`);
    await expect.poll(() => belowChrome(heading)).toBeLessThan(40);
    await expect.poll(() => belowChrome(heading)).toBeGreaterThan(-5);
  });

  test.describe('in the reader sheet', () => {
    test('the icon is in the article’s header, not the sheet’s top bar; the rail jumps inside the sheet', async ({
      page,
    }) => {
      await open(page, '?surface=sheet');
      const sheet = page.locator('#site-reader');
      await expect(sheet).toHaveAttribute('open', '');
      await expect(page).toHaveURL(/#read=lab-piece$/);
      await expect(sheet.locator('.reader-top .lfr-contents')).toHaveCount(0);
      await sheet.locator('article > h1 + div .lfr-contents').click();
      const items = sheet.locator('.lfr-rail--sheet .lf-item');
      await expect(items.first()).toBeVisible();
      const target = items.nth(3);
      const text = (await target.textContent())!.trim();
      await target.click();
      const heading = sheet.locator('.reading > :is(h2,h3,h4)', { hasText: text }).first();
      await expect
        .poll(async () => {
          const [h, top] = await Promise.all([heading.boundingBox(), sheet.locator('.reader-top').boundingBox()]);
          return h && top ? Math.round(h.y - (top.y + top.height)) : 9999;
        })
        .toBeLessThan(40);
      await expect(sheet).toHaveAttribute('open', '');
      await expect(page).toHaveURL(/#read=lab-piece$/);
    });

    test('Next turns the page without leaving the sheet', async ({ page }) => {
      await open(page, '?piece=book&book=chapters&surface=sheet');
      const sheet = page.locator('#site-reader');
      await expect(sheet.locator('article > h1')).toHaveText(/^1\. /);
      await expect(sheet.locator('.lfr-of-work')).toHaveText('A Book in Twelve Chapters');
      await sheet.locator('.lfr-turn-next').click();
      await expect(sheet.locator('article > h1')).toHaveText(/^2\. /);
      await expect(sheet).toHaveAttribute('open', '');
      await expect(page).toHaveURL(/#read=lab-piece~1$/);
    });
  });

  test.describe('at phone width', () => {
    test.use({ viewport: { width: 390, height: 844 } });
    const drawer = (page: Page, s = 'page') => page.locator(`[data-lfr-drawer="${s}"]`);

    test('the icon opens a sheet from the left; a row closes it and lands the heading', async ({ page }) => {
      await open(page, '?frame=1');
      await expect(page.locator('[data-lfr-form]')).toBeHidden();
      await mark(page).click();
      await expect(drawer(page)).toHaveAttribute('open', '');
      await expect(rail(page)).toBeHidden();
      await expect.poll(async () => Math.round((await drawer(page).boundingBox())?.x ?? -1)).toBe(0);

      await page.keyboard.press('Escape');
      await expect(drawer(page)).not.toHaveAttribute('open', '');

      await mark(page).click();
      const item = drawer(page).locator('.lf-item').last();
      const text = (await item.textContent())!.trim();
      await item.click();
      await expect(drawer(page)).not.toHaveAttribute('open', '');
      const heading = page.locator('[data-lfr-page] .reading > :is(h2,h3,h4)', { hasText: text }).first();
      await expect(heading).toBeFocused();
      await expect.poll(() => belowChrome(heading)).toBeLessThan(40);
    });

    test('over the reader sheet, Escape closes the contents and leaves the reading open', async ({ page }) => {
      await open(page, '?frame=1&surface=sheet');
      const sheet = page.locator('#site-reader');
      await expect(sheet).toHaveAttribute('open', '');
      await sheet.locator('article > h1 + div .lfr-contents').click();
      await expect(drawer(page, 'sheet')).toHaveAttribute('open', '');
      await page.keyboard.press('Escape');
      await expect(drawer(page, 'sheet')).not.toHaveAttribute('open', '');
      await expect(sheet).toHaveAttribute('open', '');
      await expect(page).toHaveURL(/#read=lab-piece$/);
    });
  });
});
