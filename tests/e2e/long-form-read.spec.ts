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
    // One heading: below the threshold, so no contents at all.
    await expect(mark(read)).toHaveCount(0);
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

  test('contents from five headings up; below that, today’s page', async ({ page }) => {
    // Michael: "I think 5 headings up should get it."
    await open(page, '?piece=control');
    await expect(page.locator('.lfr-contents, .lfr-rail, .lfr-drawer')).toHaveCount(0);
    const body = (n: number) => Array.from({ length: n }, (_, i) => `## Section ${i + 1}\n\nWords.`).join('\n\n');
    for (const [n, has] of [
      [4, false],
      [5, true],
    ] as const) {
      const html = await (
        await page.request.post(READ, { form: { piece: 'blank', title: 'T', body: body(n) } })
      ).text();
      expect(/<template data-lfr-mark/.test(html), `${n} headings`).toBe(has);
    }
  });

  test('“Read it ↗” opens where you were writing', async ({ page, context }) => {
    await page.goto('/admin/lab/long-form?piece=book');
    const sheet = page.locator('#wsheet.lf');
    // A section of chapter 9, by the writing bench's own outline.
    const ch9 = sheet.locator('.lf-row[style*="--depth: 0"]').nth(8);
    await ch9.locator('.lf-item').click();
    const section = sheet.locator('.lf-row[style*="--depth: 1"]:not([hidden])').nth(1);
    const text = (await section.textContent())!.trim();
    await section.locator('.lf-item').click();
    await page.waitForTimeout(500);

    // One page: the reading page opens on that section.
    let [read] = await Promise.all([context.waitForEvent('page'), sheet.locator('[data-lf-read]').click()]);
    await read.waitForLoadState();
    // ⚠ THE FOCUSED heading, not the first with this text: the book reuses
    // section names in every chapter, and the arrival focuses where it lands.
    let heading = read.locator('[data-lfr-page] .reading > h3:focus');
    await expect(heading).toContainText(text);
    await expect.poll(() => belowChrome(heading)).toBeLessThan(40);
    await expect.poll(() => belowChrome(heading)).toBeGreaterThan(-5);
    await read.close();

    // A chapter per page: on chapter 9's page, at that section.
    // The view you write in is how readers get it: one chapter at a time.
    await sheet.locator('[data-view="chapter"]').click();
    await page.waitForTimeout(300);
    [read] = await Promise.all([context.waitForEvent('page'), sheet.locator('[data-lf-read]').click()]);
    await read.waitForLoadState();
    await expect(read.locator('[data-lfr-page] article > h1')).toHaveText(/^9\. /);
    heading = read.locator('[data-lfr-page] .reading > h3:focus');
    await expect(heading).toContainText(text);
    await expect.poll(() => belowChrome(heading)).toBeLessThan(40);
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

    test('opened from the keyboard, focus goes into the rail, onto where you are', async ({ page }) => {
      await open(page);
      await mark(page).focus();
      await page.keyboard.press('Enter');
      await expect(rail(page)).toBeVisible();
      await expect(rail(page).locator('.lf-item').first()).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(rail(page).locator('.lf-item').nth(1)).toBeFocused();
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
      // The last TOP-LEVEL row: Notes now has Sources beneath it (step 5).
      const end = rail(page).locator('.lf-row[style*="--depth: 0"]').last();
      await expect(end).toHaveClass(/lf-row-end/);
      await expect(end).toHaveText('Notes');
      await expect(rail(page).locator('.lf-row-end')).toHaveCount(1);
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
      // …and says how far in: "3 of 12", counting chapters (not the notes).
      await expect(art.locator('.lfr-of-work')).toContainText('A Book in Twelve Chapters');
      await expect(art.locator('.lfr-of-n')).toHaveText('3 of 12');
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

  test.describe('a chapter per page: the edges', () => {
    test('the notes are not numbered, and the work’s name leads back to the beginning', async ({ page }) => {
      await open(page, '?piece=book&book=chapters&ch=12');
      // (The title carries its section link's `#`, as every heading does.)
      await expect(page.locator('[data-lfr-page] article > h1')).toHaveText(/^Notes/);
      await expect(page.locator('.lfr-of-n')).toHaveCount(0);
      await mark(page).click();
      await rail(page).locator('[data-lfr-start]').click();
      await expect(page.locator('[data-lfr-page] article > h1')).toHaveText(/^1\. /);
    });

    test('an opening with no heading of its own is reachable, and Previous names it by the work', async ({ page }) => {
      // The manifesto: four paragraphs before its first section, so page 1 of 7
      // is the opening — which no outline row can lead to.
      await open(page, '?book=chapters&ch=3');
      await mark(page).click();
      const name = (await rail(page).locator('.lfr-work').textContent())!.trim();
      expect(name.length).toBeGreaterThan(0);
      await rail(page).locator('[data-lfr-start]').click();
      const title = page.locator('[data-lfr-page] article > h1');
      await expect(title).toHaveText(name);
      await expect(page.locator('.lfr-of-work')).toHaveCount(0); // the work's own title needs no subtitle
      await expect(mark(page)).toBeVisible(); // the page's script has wired the buttons
      await page.locator('[data-lfr-page] ~ .lfr-turn .lfr-turn-next').click();
      await expect(page.locator('[data-lfr-page] article > h1')).toHaveText(/^Your life/);
      await expect(page.locator('[data-lfr-page] ~ .lfr-turn .lfr-turn-btn').first()).toContainText(name);
    });

    test('find searches the whole book, and a result in another chapter turns the page to it', async ({ page }) => {
      // Michael, of the writing bench's find in the reader: "yeah lets try it."
      await open(page, '?piece=book&book=chapters&ch=2');
      await mark(page).click();
      const field = rail(page).locator('[data-lfr-find]');
      await field.fill('the boring one');
      const count = rail(page).locator('[data-lfr-find-count]');
      await expect(count).toHaveText(/^\d+ matches in \d+ sections$/);
      await expect(rail(page).locator('.lf-list')).toBeHidden();
      // The groups are chapters — more than this one.
      expect(await rail(page).locator('.lf-hit-chapter').count()).toBeGreaterThan(3);

      // Enter: the first match from where you are, on this page — marked on the text.
      await field.press('Enter');
      await expect(count).toHaveText(/^\d+ of \d+$/);
      const painted = () => page.evaluate(() => CSS.highlights.get('lf-current')?.size ?? 0);
      await expect.poll(painted).toBe(1);
      await expect(page.locator('[data-lfr-page] article > h1')).toHaveText(/^3\. /);

      // A result in chapter 1: the page turns, the match is marked and in view.
      await rail(page).locator('.lf-hit').first().click();
      await expect(page.locator('[data-lfr-page] article > h1')).toHaveText(/^1\. /);
      await expect(rail(page).locator('[data-lfr-find]')).toHaveValue('the boring one');
      await expect.poll(painted).toBe(1);
      const inView = () =>
        page.evaluate(() => {
          const r = [...CSS.highlights.get('lf-current')!][0] as Range;
          const b = r.getBoundingClientRect();
          return b.top > 0 && b.bottom < innerHeight;
        });
      await expect.poll(inView).toBe(true);
      await expect(rail(page).locator('.lf-hit').first()).toHaveAttribute('data-active', '');

      // Escape clears the term, and the outline comes back.
      await rail(page).locator('[data-lfr-find]').press('Escape');
      await expect(rail(page).locator('[data-lfr-find]')).toHaveValue('');
      await expect(rail(page).locator('.lf-list')).toBeVisible();
      await expect.poll(() => page.evaluate(() => CSS.highlights.get('lf-match')?.size ?? 0)).toBe(0);
    });

    test('find is only offered a chapter per page — on one page, the browser’s own find sees it all', async ({
      page,
    }) => {
      await open(page, '?piece=book');
      await mark(page).click();
      await expect(rail(page).locator('[data-lfr-find]')).toHaveCount(0);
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
      await expect(sheet.locator('.lfr-of-work')).toContainText('A Book in Twelve Chapters');
      await expect(sheet.locator('.lfr-of-n')).toHaveText('1 of 12');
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

    test('find in the phone’s sheet: Escape clears the term and keeps the sheet; a result closes it and turns the page', async ({
      page,
    }) => {
      await open(page, '?frame=1&piece=book&book=chapters&ch=2');
      await mark(page).click();
      const d = drawer(page);
      await expect(d).toHaveAttribute('open', '');
      const field = d.locator('[data-lfr-find]');
      await field.fill('the boring one');
      await expect(d.locator('.lf-hit').first()).toBeVisible();
      await field.press('Escape');
      await expect(field).toHaveValue('');
      await expect(d).toHaveAttribute('open', '');

      await field.fill('the boring one');
      await d.locator('.lf-hit').first().click();
      await expect(page.locator('[data-lfr-page] article > h1')).toHaveText(/^1\. /);
      await expect(drawer(page)).not.toHaveAttribute('open', '');
      await expect.poll(() => page.evaluate(() => CSS.highlights.get('lf-current')?.size ?? 0)).toBe(1);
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
  test.describe('notes and citations (step 5)', () => {
    const page_ = (page: Page) => page.locator('[data-lfr-page]');

    test('a mark opens its note where it is; a citation’s mark hangs after the stop', async ({ page }) => {
      const writes: string[] = [];
      page.on('request', (r) => {
        if (r.url().includes('/_actions/')) writes.push(r.url());
      });
      await open(page, '?piece=notes');
      const marks = page_(page).locator('.lfn[data-rv-live]');
      await expect(marks).toHaveCount(8);
      // "came from.²", never "came from ²."
      await expect(page_(page).locator('p', { hasText: 'came from' })).toContainText('came from.2');
      const trigger = marks.nth(1).locator('.rv__trigger');
      const box = await trigger.boundingBox();
      expect(box!.height, 'a mark is something a finger can press').toBeGreaterThan(6);
      await trigger.click();
      await expect(marks.nth(1).locator('.rv__pop')).toBeVisible();
      await expect(marks.nth(1).locator('.rv__pop')).toContainText('David W. Orr, Ecological Literacy');
      // The second time a work is cited, the short form: Chicago's, by its
      // main title (the house style, `_long-form/csl.ts`).
      await expect(page_(page).locator('li#lfn-3')).toContainText(/^3\.\s*Orr, Ecological Literacy, 112\./);
      // Sources: once each, by surname, one stop after an initial.
      await expect(page_(page).locator('li[id^="lfs-"]')).toContainText(['Aurelius', 'Orr, David W. Ecological']);
      await expect(page.locator('.lfr-warn')).toContainText('no-such-work-in-the-library');
      expect(writes).toEqual([]);
    });

    // The shipped path (ADR 0048 · C2): the popover is drawn by `readingHtml`
    // and the way back is `scripts/reading-notes.ts` — a scroll, never a hash.
    test('a number in the Notes list leads back to its mark — on the page, and in the sheet without closing it', async ({
      page,
    }) => {
      await open(page, '?piece=notes');
      const num = page_(page).locator('li#lfn-3 .lfn-num');
      await expect(num).toHaveText('3.');
      await num.click();
      const mark = page_(page).locator('.lfn[data-lfn="3"]');
      await expect(mark).toBeInViewport();
      await expect(mark.locator('.rv__trigger')).toBeFocused();
      expect(new URL(page.url()).hash).toBe('');

      await open(page, '?piece=notes&surface=sheet');
      const sheet = page.locator('#site-reader');
      await expect(sheet).toHaveAttribute('open', '');
      await sheet.locator('li#lfn-3 .lfn-num').click();
      await expect(sheet.locator('.lfn[data-lfn="3"]')).toBeInViewport();
      await expect(sheet).toHaveAttribute('open', '');
      await expect(page).toHaveURL(/#read=lab-piece$/);
    });

    test('in the margin where there is room; popovers where there is not', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, '?piece=notes&notes=margin');
      const sides = page.locator('.lfn-margin-on .lfn-side');
      await expect(sides).toHaveCount(8);
      // Each beside its own line, none over the one above.
      const [m, s] = await Promise.all([
        page_(page).locator('.lfn[data-lfn="1"]').boundingBox(),
        sides.first().boundingBox(),
      ]);
      expect(Math.abs(m!.y - s!.y)).toBeLessThan(12);
      expect(s!.x).toBeGreaterThan(m!.x);

      await page.setViewportSize({ width: 1000, height: 900 });
      await expect(page.locator('.lfn-margin-on')).toHaveCount(0);
      await page_(page).locator('.lfn .rv__trigger').first().click();
      await expect(page_(page).locator('.lfn .rv__pop').first()).toBeVisible();
    });

    test('at the end: a mark jumps to its note, and the note leads back', async ({ page }) => {
      await open(page, '?piece=notes&notes=end');
      await page_(page).locator('a.lfn-jump[href="#lfn-2"]').click();
      await expect(page).toHaveURL(/#lfn-2$/);
      await expect(page.locator('li#lfn-2')).toBeInViewport();
      // The note's own number is the way back (no "↩").
      await expect(page.locator('li#lfn-2 .lfn-num')).toHaveText('2.');
      await page.locator('li#lfn-2 .lfn-num').click();
      await expect(page).toHaveURL(/#lfn-ref-2$/);
    });

    test('folded: one line at the foot says what is behind it, and the contents still reach it', async ({ page }) => {
      await open(page, '?piece=notes&foot=folded');
      const btn = page_(page).locator('.lfn-fold-btn');
      await expect(btn).toHaveText('Show the 8 notes and 3 sources');
      await expect(page.locator('li#lfn-1')).toBeHidden();
      await btn.click();
      await expect(page.locator('li#lfn-1')).toBeVisible();
      await expect(btn).toHaveAttribute('aria-expanded', 'true');
    });

    test('a work made in the writing tab is cited in the house style: a film by its director, a time a place in it', async ({
      page,
    }) => {
      // As "Read it ↗" sends it: the text, and the tab's works beside it.
      const works = JSON.stringify([
        {
          key: 'arrival',
          typed: true,
          item: {
            id: 'arrival',
            type: 'motion_picture',
            title: 'Arrival',
            director: [{ given: 'Denis', family: 'Villeneuve' }],
            publisher: 'Paramount Pictures',
            issued: { 'date-parts': [[2016]] },
          },
        },
      ]);
      await open(page, '?piece=notes');
      await page.evaluate((works) => {
        const f = document.createElement('form');
        f.method = 'post';
        f.action = '/lab/long-form';
        const fields = {
          piece: 'blank',
          title: 'Seen',
          body: 'Seen once [@arrival, 1:12:30]. Seen again [@arrival, 1:40:02].',
          book: 'whole',
          works,
        };
        for (const [name, value] of Object.entries(fields)) {
          const i = document.createElement('input');
          i.type = 'hidden';
          i.name = name;
          i.value = value;
          f.append(i);
        }
        document.body.append(f);
        f.submit();
      }, works);
      await expect(page.locator('li#lfn-1')).toContainText(
        /^1\.\s*Arrival, directed by Denis Villeneuve \(Paramount Pictures, 2016\), at 1:12:30\./,
      );
      await expect(page.locator('li#lfn-2')).toContainText(/^2\.\s*Arrival, at 1:40:02\./);
      await expect(page.locator('li#lfs-1')).toHaveText('Villeneuve, Denis, dir. Arrival. Paramount Pictures, 2016.');
      // Kept for the page's own re-posts (a setting changed re-renders the same citations).
      await expect(page.locator('input[name="works"][data-lfr-posted]')).toHaveValue(works);
    });
  });
});
