// The long-form lab, reading side (docs/plans/47 · step 2) — the bench, driven.
//
// ⚠ THE FIRST TEST IS THE ONE THAT MATTERS, as on the writing side: Michael's
// condition is *"as long as its not ACTUALLY editing and saving the data in the
// db"*, so the round trip writing bench → "Read it ↗" → reading bench must not
// ATTEMPT a single action, and must render the text it was sent.
//
// Runs as the admin so drafts render (the manifesto is one). Deleted with the lab.

import { test, expect } from './fixtures';
import type { Locator, Page } from '@playwright/test';

const READ = '/lab/long-form';

async function open(page: Page, query = '') {
  await page.goto(`${READ}${query}`);
  await expect(page.locator('[data-lfr-page] .reading')).toBeVisible();
}

/**
 * How far below the visible top `el` sits, on the page: under the site bar, and
 * under the contents bar only when it is IN the page (sticky) — Quiet's is laid
 * over the page and hidden after a jump, exactly as the page's own `viewTop` says.
 */
async function belowChrome(el: Locator) {
  return el.evaluate((h) => {
    const site = document.querySelector('.site-bar')!.getBoundingClientRect().bottom;
    const bar = document.querySelector<HTMLElement>('.lfr-bar--page');
    const cs = bar ? getComputedStyle(bar) : null;
    const barH = bar && cs && cs.display !== 'none' && cs.position === 'sticky' ? bar.offsetHeight : 0;
    return Math.round(h.getBoundingClientRect().top - site - barH);
  });
}

const railItems = (page: Page) => page.locator('.lfr-rail--page .lf-item');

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
    await expect(read.locator('.lfr-rail--page .lf-item')).toHaveText(['A heading typed in the lab']);
    // A setting changed on the reading side re-sends the same text.
    await read.locator('select[name="v"]').selectOption('head');
    await expect(read.locator('.lfr-head .lf-item')).toHaveText(['A heading typed in the lab']);

    await read.waitForTimeout(1500);
    expect(writes, 'the lab must not even TRY to call an action').toEqual([]);
  });

  test.describe('quiet — the default: nothing on screen until you look for it', () => {
    // Michael: "we probably dont want the outline shown by default, we want
    // some subtle way to show it only if theyre looking for it."
    const bar = (page: Page) => page.locator('.lfr-bar--page');

    test('arrives with nothing but a “Contents” link beside the read time', async ({ page }) => {
      await open(page);
      await expect(page.locator('.lfr-rail--page')).toBeHidden();
      await expect(page.locator('.lfr-head')).toHaveCount(0);
      await expect(bar(page)).toBeHidden();
      const link = page.locator('[data-lfr-page] article > h1 + div .lfr-meta-contents');
      await expect(link).toHaveText('Contents');
      await link.click();
      await expect(bar(page)).toBeVisible();
      await expect(bar(page).locator('[data-lfr-panel]')).toBeVisible();
    });

    test('scrolling back up brings the bar; reading on sends it away', async ({ page }) => {
      await open(page);
      await page.mouse.move(700, 500);
      await page.mouse.wheel(0, 2400);
      await page.waitForTimeout(300);
      await expect(bar(page)).toBeHidden();
      await page.mouse.wheel(0, -300);
      await expect(bar(page)).toBeVisible();
      await page.mouse.wheel(0, 400);
      await expect(bar(page)).toBeHidden();
    });

    test('a jump from the contents does not leave the bar over the heading it landed', async ({ page }) => {
      await open(page);
      await page.locator('.lfr-meta-contents').click();
      const last = bar(page).locator('[data-lfr-panel] .lf-item').last();
      const text = (await last.textContent())!.trim();
      await last.click();
      const heading = page.locator('[data-lfr-page] .reading > :is(h2,h3,h4)', { hasText: text }).first();
      await expect(heading).toBeFocused();
      await expect(bar(page)).toBeHidden();
      await expect.poll(() => belowChrome(heading)).toBeLessThan(40);
    });

    test('in the sheet: one small icon in the sheet’s own top bar', async ({ page }) => {
      await open(page, '?surface=sheet');
      const sheet = page.locator('#site-reader');
      const toggle = sheet.locator('.reader-top .lfr-bar--sheet [data-lfr-toggle]');
      await expect(toggle).toBeVisible();
      await expect(toggle.locator('[data-lfr-where]')).toBeHidden();
      await expect(sheet.locator('.lfr-rail--sheet')).toBeHidden();
      await sheet.locator('.lfr-meta-contents').click();
      await expect(sheet.locator('[data-lfr-panel]')).toBeVisible();
    });
  });

  test('a piece with no headings is today’s page: no rail, no bar, no contents', async ({ page }) => {
    for (const v of ['quiet', 'rail', 'bar', 'head']) {
      await open(page, `?piece=control&v=${v}`);
      await expect(page.locator('.lfr-rail--page, .lfr-bar--page, .lfr-head, .lfr-meta-contents')).toHaveCount(0);
    }
  });

  test('side rail: a click lands the heading just under the site bar, and focuses it', async ({ page }) => {
    await open(page, '?v=rail');
    const item = railItems(page).nth(3);
    const text = (await item.textContent())!.trim();
    await item.click();
    const heading = page.locator('[data-lfr-page] .reading > :is(h2,h3,h4)', { hasText: text }).first();
    await expect.poll(() => belowChrome(heading)).toBeLessThan(40);
    await expect(heading).toBeFocused();
    await expect(item).toHaveAttribute('aria-current', 'location');
  });

  test('sticky bar: says where you are, opens the contents, and Escape closes them', async ({ page }) => {
    await open(page, '?v=bar');
    await expect(page.locator('.lfr-rail--page')).toBeHidden();
    const bar = page.locator('.lfr-bar--page');
    await page.locator('[data-lfr-page] .reading > :is(h2,h3)').nth(2).scrollIntoViewIfNeeded();
    await page.mouse.wheel(0, 200);
    await expect(bar.locator('[data-lfr-count]')).toHaveText(/^\d+ \/ \d+$/);

    await bar.locator('[data-lfr-toggle]').click();
    const panel = bar.locator('[data-lfr-panel]');
    await expect(panel).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();

    await bar.locator('[data-lfr-toggle]').click();
    const last = panel.locator('.lf-item').last();
    const text = (await last.textContent())!.trim();
    await last.click();
    await expect(panel).toBeHidden();
    await expect(bar.locator('[data-lfr-where]')).toContainText(text);
  });

  test('contents at the head: a list before the first paragraph, and nothing while you read', async ({ page }) => {
    await open(page, '?v=head');
    const head = page.locator('[data-lfr-page] .lfr-head');
    await expect(head.locator('.lf-item').first()).toBeVisible();
    // Between the title block and the text.
    expect(await head.evaluate((n) => n.nextElementSibling?.classList.contains('reading'))).toBe(true);
    await expect(page.locator('.lfr-rail--page')).toBeHidden();
    await expect(page.locator('.lfr-bar--page')).toBeHidden();
  });

  test('a section link lands its heading under the bars', async ({ page }) => {
    await open(page, '?v=rail');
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
    await page.goto(`${READ}?v=bar#${slug}`);
    await expect.poll(() => belowChrome(heading)).toBeLessThan(40);
    await expect.poll(() => belowChrome(heading)).toBeGreaterThan(-5);
  });

  test('in the reader sheet: the outline jumps inside the sheet and never closes it', async ({ page }) => {
    await open(page, '?v=rail&surface=sheet');
    const sheet = page.locator('#site-reader');
    await expect(sheet).toHaveAttribute('open', '');
    await expect(page).toHaveURL(/#read=lab-piece$/);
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

  test('a book read a chapter per page: one chapter, the whole outline, and the apparatus only at the end', async ({
    page,
  }) => {
    await open(page, '?v=rail&piece=book&book=chapters&ch=2');
    const reading = page.locator('[data-lfr-page] .reading');
    await expect(reading.locator('> h2')).toHaveCount(1);
    await expect(reading.locator('> h2')).toHaveText(/^3\. /);
    await expect(page.locator('.lfr-rail--page .lf-row[style*="--depth: 0"]')).toHaveCount(12);
    await expect(page.locator('.lfr-rail--page .lf-row[style*="--depth: 0"]').first()).toContainText('1.');

    await page.locator('.lfr-turn [data-lfr-ch="3"]').click();
    await expect(reading.locator('> h2')).toHaveText(/^4\. /);
    // Another chapter from the outline.
    await page.locator('.lfr-rail--page .lf-row[style*="--depth: 0"]').nth(9).locator('.lf-item').click();
    await expect(reading.locator('> h2')).toHaveText(/^10\. /);
  });

  test('in the sheet, Next turns the page without leaving the sheet', async ({ page }) => {
    await open(page, '?piece=book&book=chapters&surface=sheet');
    const sheet = page.locator('#site-reader');
    await expect(sheet.locator('.reading > h2')).toHaveText(/^1\. /);
    await sheet.locator('.lfr-turn-next').click();
    await expect(sheet.locator('.reading > h2')).toHaveText(/^2\. /);
    await expect(sheet).toHaveAttribute('open', '');
    await expect(page).toHaveURL(/#read=lab-piece~1$/);
  });

  test.describe('at phone width', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('the rail gives way to the bar, whose contents open as a bottom sheet', async ({ page }) => {
      await open(page, '?v=rail&frame=1');
      await expect(page.locator('[data-lfr-form]')).toBeHidden();
      await expect(page.locator('.lfr-rail--page')).toBeHidden();
      const bar = page.locator('.lfr-bar--page');
      await expect(bar).toBeVisible();
      await bar.locator('[data-lfr-toggle]').click();
      const panel = bar.locator('[data-lfr-panel]');
      await expect(panel).toBeVisible();
      const box = (await panel.boundingBox())!;
      expect(Math.round(box.y + box.height)).toBeGreaterThanOrEqual(843); // pinned to the bottom
      expect(Math.round(box.width)).toBe(390);
      // Nothing floats over it — the back-to-top button sat on it once.
      const onTop = await page.evaluate(() => {
        const p = document.querySelector('.lfr-bar--page [data-lfr-panel]')!.getBoundingClientRect();
        const hit = document.elementFromPoint(p.right - 30, p.bottom - 30);
        return !!hit?.closest('[data-lfr-panel]');
      });
      expect(onTop).toBe(true);
      await page
        .locator('[data-lfr-scrim]')
        .first()
        .click({ position: { x: 20, y: 20 } });
      await expect(panel).toBeHidden();
    });

    test('in the sheet, the contents live in the sheet’s own top bar', async ({ page }) => {
      await open(page, '?v=rail&frame=1&surface=sheet');
      const sheet = page.locator('#site-reader');
      await expect(sheet).toHaveAttribute('open', '');
      await expect(sheet.locator('.reader-top .lfr-bar--sheet [data-lfr-toggle]')).toBeVisible();
      await expect(sheet.locator('.lfr-rail--sheet')).toBeHidden();
    });
  });
});
