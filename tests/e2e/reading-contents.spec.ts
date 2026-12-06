// A reader's contents, shipped (docs/plans/47, phase A) — on the real permalink
// and in the real reading sheet, where the lab settled them.
//
// The design under test, Michael's (2026-12-04): ONE icon beside the read
// time, from five headings up; on a desktop it opens a rail that stays and
// folds away, on a phone a sheet from the left. Nothing is shown unasked.
//
// ⚠ IT NEEDS A LONG PIECE, AND TODAY THERE IS ONE: the manifesto, a DRAFT with
// six headings, which is why this runs as the admin (a draft's permalink
// renders for an admin only). If it is renamed or loses its headings this
// fails at the first `expect` — on purpose, rather than skipping into green.
// A Case for Grace is the control: published, no headings.

import { test, expect } from './fixtures';
import type { Locator, Page } from '@playwright/test';

const LONG = 'a-manifesto-for-practical-empathy';
const SHORT = 'a-case-for-grace';

const article = (page: Page) => page.locator('[data-contents-host] article.post-article');
const mark = (page: Page) => page.locator('article.post-article > h1 + div [data-contents]');
const rail = (page: Page) => page.locator('#lfr-rail-page');
const rows = (page: Page) => rail(page).locator('.lf-item');

/** How far below the site bar `el` sits. */
const belowBar = (el: Locator) =>
  el.evaluate((h) =>
    Math.round(h.getBoundingClientRect().top - document.querySelector('.site-bar')!.getBoundingClientRect().bottom),
  );

async function open(page: Page, slug = LONG, hash = '') {
  await page.goto(`/blog/${slug}${hash}`);
  await expect(page.locator('article.post-article .reading')).toBeVisible();
}

test.describe('the contents · on the permalink', () => {
  test('a short piece is the page it always was: no icon, no rail, the same column', async ({ page }) => {
    await open(page, SHORT);
    await expect(mark(page)).toHaveCount(0);
    await expect(page.locator('[data-contents-host]')).toHaveCount(0);
    await expect(page.locator('.lfr-rail, .lfr-drawer')).toHaveCount(0);
    // Centred, as before: `.lfr-col` at 64rem+ is the same 42rem column.
    const [left, right] = await page
      .locator('.lfr-col')
      .evaluate((n) => [n.getBoundingClientRect().left, window.innerWidth - n.getBoundingClientRect().right]);
    expect(Math.abs(left - right)).toBeLessThan(20);
  });

  test('a long piece: every heading has its name, and one icon beside the read time', async ({ page }) => {
    await open(page);
    const ids = await article(page)
      .locator('.reading > :is(h1,h2,h3,h4,h5,h6)')
      .evaluateAll((hs) => hs.map((h) => h.id));
    expect(ids.length).toBeGreaterThanOrEqual(5);
    expect(ids.every((id) => /^[a-z0-9-]+$/.test(id))).toBe(true);
    await expect(mark(page)).toHaveCount(1);
    await expect(rail(page)).toBeHidden(); // nothing unasked
  });

  test.describe('on a desktop', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the icon opens the rail in the margin — the text does not move — and it folds away', async ({ page }) => {
      await open(page);
      const textLeft = () =>
        article(page)
          .locator('.reading')
          .evaluate((n) => n.getBoundingClientRect().left);
      const before = await textLeft();
      await mark(page).click();
      await expect(rail(page)).toBeVisible();
      await expect(mark(page)).toHaveAttribute('aria-expanded', 'true');
      // Within half a pixel: the column's margin transitions between two
      // expressions that are equal here (`max(20rem, …)` vs `…`), and caught
      // mid-way the interpolation reads 403.984 for 404 — no movement anyone
      // can see, but not `toBe`.
      expect(await textLeft()).toBeCloseTo(before, 0);
      await expect(rail(page).locator('[data-lfr-start]')).toHaveText('A Manifesto for Practical Empathy');

      // The fold points the way the fold goes: back into the left margin.
      await expect(rail(page).locator('[data-lfr-fold] svg')).toHaveAttribute('data-icon', 'ph:caret-line-left');
      await rail(page).locator('[data-lfr-fold]').click();
      await expect(rail(page)).toBeHidden();
      await expect(mark(page)).toHaveAttribute('aria-expanded', 'false');
      await expect(mark(page)).toBeFocused();
    });

    test('a row lands its heading under the site bar and focuses it; the rail follows the reading', async ({
      page,
    }) => {
      await open(page);
      await mark(page).click();
      const row = rows(page).nth(3);
      const text = (await row.textContent())!.trim();
      await row.click();
      const heading = article(page).locator('.reading > :is(h2,h3,h4)', { hasText: text }).first();
      await expect.poll(() => belowBar(heading)).toBeLessThan(40);
      await expect(heading).toBeFocused();
      await expect(row).toHaveAttribute('aria-current', 'location');
      // Scrolled by hand to the top: the mark goes with it.
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await expect(row).not.toHaveAttribute('aria-current');
    });

    test('opened from the keyboard, focus goes into the rail', async ({ page }) => {
      await open(page);
      await mark(page).focus();
      await page.keyboard.press('Enter');
      await expect(rows(page).first()).toBeFocused();
    });

    test('remembered for this visit to this piece — and only this piece', async ({ page }) => {
      await open(page);
      await mark(page).click();
      await expect(rail(page)).toBeVisible();
      await page.reload();
      await expect(rail(page)).toBeVisible();
      expect(await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('lfr-rail:')))).toEqual([
        `lfr-rail:${LONG}`,
      ]);
      await rail(page).locator('[data-lfr-fold]').click();
      await page.reload();
      await expect(rail(page)).toBeHidden();
    });

    test('`#` on a heading copies its permalink; that link lands it under the bar', async ({ page, context }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await open(page);
      const heading = article(page).locator('.reading > :is(h2,h3,h4)').nth(2);
      const id = await heading.getAttribute('id');
      await heading.hover();
      await heading.locator('.lfr-anchor').click();
      await expect(page.locator('.lfr-toast')).toHaveText('Link copied');
      const link = await page.evaluate(() => navigator.clipboard.readText());
      expect(new URL(link).pathname + new URL(link).hash).toBe(`/blog/${LONG}#${id}`);

      await page.goto('about:blank');
      await page.goto(link);
      await expect.poll(() => belowBar(heading)).toBeLessThan(40);
      await expect.poll(() => belowBar(heading)).toBeGreaterThan(-5);
    });
  });

  test.describe('at phone width', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('the icon opens a sheet from the left; a row closes it and lands the heading', async ({ page }) => {
      await open(page);
      const drawer = page.locator('#lfr-drawer-page');
      await mark(page).click();
      await expect(drawer).toHaveAttribute('open', '');
      await expect(rail(page)).toBeHidden();
      await expect.poll(async () => Math.round((await drawer.boundingBox())?.x ?? -1)).toBe(0);
      const row = drawer.locator('.lf-item').last();
      const text = (await row.textContent())!.trim();
      await row.click();
      await expect(drawer).not.toHaveAttribute('open', '');
      const heading = article(page).locator('.reading > :is(h2,h3,h4)', { hasText: text }).first();
      await expect(heading).toBeFocused();
      await expect.poll(() => belowBar(heading)).toBeLessThan(40);
    });
  });
});

test.describe('the contents · in the reading sheet', () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  const sheet = (page: Page) => page.locator('#site-reader');

  test('the rail sweeps the sheet open, and the text beside it never moves', async ({ page }) => {
    /*
      Michael, 2026-12-05: opening the rail here was *"not smooth at all"* and
      *"causes a shift in the width of the right side content part"* — the
      sheet swapped widths in one frame, and the reading area came out 16px
      wider, the text 8px left. Sampled on every frame, in the page, through
      the opening and the closing: the sheet's width passes through values
      between its two sizes (it moves rather than jumps), and the text's left
      edge and the reading area's width are the same number throughout.
    */
    await page.goto(`/blog#read=${LONG}`);
    await expect(sheet(page).locator('article.post-article .reading')).toBeVisible();
    // Settled first: the sheet's own slide-in is a transition too.
    await page.waitForFunction(() =>
      ['0px', 'none', '0px 0px'].includes(getComputedStyle(document.getElementById('site-reader')!).translate),
    );
    const trace = (sel: string) =>
      page.evaluate(
        (sel) =>
          new Promise<{ widths: number[]; lefts: number[]; areas: number[] }>((done) => {
            const d = document.getElementById('site-reader')!;
            const text = d.querySelector('.reading')!;
            const area = d.querySelector('.reader-scroll')!;
            const out = { widths: [] as number[], lefts: [] as number[], areas: [] as number[] };
            (document.querySelector(sel) as HTMLElement).click();
            const t0 = performance.now();
            const frame = () => {
              out.widths.push(Math.round(d.getBoundingClientRect().width));
              out.lefts.push(Math.round(text.getBoundingClientRect().left));
              out.areas.push(Math.round(area.getBoundingClientRect().width));
              if (performance.now() - t0 < 500) requestAnimationFrame(frame);
              else done(out);
            };
            requestAnimationFrame(frame);
          }),
        sel,
      );
    for (const sel of ['#site-reader article > h1 + div [data-contents]', '#lfr-rail-sheet [data-lfr-fold]']) {
      const t = await trace(sel);
      const [a, b] = [t.widths[0], t.widths.at(-1)!];
      expect(a, sel).not.toBe(b);
      expect(
        t.widths.some((w) => w > Math.min(a, b) + 20 && w < Math.max(a, b) - 20),
        `${sel}: the sheet should pass through sizes between ${a} and ${b}, got ${t.widths.join(',')}`,
      ).toBe(true);
      expect(new Set(t.lefts), `${sel}: the text moved`).toEqual(new Set([t.lefts[0]]));
      expect(new Set(t.areas), `${sel}: the reading area changed width`).toEqual(new Set([t.areas[0]]));
    }
  });

  test('a long piece opened over the feed: the rail widens the sheet and jumps inside it', async ({ page }) => {
    await page.goto(`/blog#read=${LONG}`);
    await expect(sheet(page).locator('article.post-article .reading')).toBeVisible();
    await expect(sheet(page).locator('.reader-top [data-contents]')).toHaveCount(0);
    const width = async () => (await sheet(page).boundingBox())!.width;
    const narrow = await width();
    await sheet(page).locator('article > h1 + div [data-contents]').click();
    const railRows = page.locator('#lfr-rail-sheet .lf-item');
    await expect(railRows.first()).toBeVisible();
    await expect(page.locator('#lfr-rail-sheet [data-lfr-start]')).toHaveText('A Manifesto for Practical Empathy');
    // …and here, where the sheet's edge sweeps right over the rail: right.
    await expect(page.locator('#lfr-rail-sheet [data-lfr-fold] svg')).toHaveAttribute(
      'data-icon',
      'ph:caret-line-right',
    );
    await expect.poll(width).toBeGreaterThan(narrow);

    const row = railRows.nth(3);
    const text = (await row.textContent())!.trim();
    await row.click();
    const heading = sheet(page).locator('.reading > :is(h2,h3,h4)', { hasText: text }).first();
    await expect
      .poll(async () => {
        const [h, top] = await Promise.all([heading.boundingBox(), sheet(page).locator('.reader-top').boundingBox()]);
        return h && top ? Math.round(h.y - (top.y + top.height)) : 9999;
      })
      .toBeLessThan(40);
    // The sheet's hash is the sheet: a jump never touches it.
    await expect(page).toHaveURL(new RegExp(`#read=${LONG}$`));
  });

  test('a short piece opened next folds the rail away, and the long one still remembers it', async ({ page }) => {
    await page.goto(`/blog#read=${LONG}`);
    await sheet(page).locator('article > h1 + div [data-contents]').click();
    await expect(page.locator('#lfr-rail-sheet')).toBeVisible();

    await page.goto(`/blog#read=${SHORT}`);
    await expect(sheet(page).locator('article.post-article h1')).toContainText('A Case for Grace');
    await expect(page.locator('#lfr-rail-sheet')).toBeHidden();
    await expect(sheet(page)).not.toHaveAttribute('data-rail-open');

    await page.goto(`/blog#read=${LONG}`);
    await expect(sheet(page).locator('article.post-article h1')).toContainText('Manifesto');
    await expect(page.locator('#lfr-rail-sheet')).toBeVisible();
  });
});
