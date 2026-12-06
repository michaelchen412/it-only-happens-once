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

/**
 * Put the caret in `block` by clicking its first character.
 *
 * ⚠ NOT ITS MIDDLE, since step 5: the book's paragraphs carry note chips, and
 * a chip pressed opens its note — so a click at a block's centre opened the
 * note editor about one run in five (depending on where the fonts had laid
 * the lines out) and the keys after it went into the note. A chip is never a
 * block's first character.
 */
const intoText = (block: Locator) => block.click({ position: { x: 4, y: 6 } });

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

    await intoText(sheet.locator('#ws-editor .tiptap-doc'));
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
    // The 12 chapters (12 rows — the book's notes are in its lines since step 5,
    // and its Notes section is made for the reader), and at most the sections of the one at the top of the
    // page — never a chapter you are not in (the first build opened chapter
    // 12 on load; see the re-measure after `openDialog`).
    await expect(sheet.locator('.lf-row[style*="--depth: 0"]:not([hidden])')).toHaveCount(12);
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
    await expect(visible).toHaveCount(12);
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

  test('a Notes section written by hand is set apart in the writing outline too, as readers see it', async ({
    page,
  }) => {
    // The book's notes are in its lines now (step 5), and its Notes section is
    // made for the reader; a piece written the old way still has one of its own.
    const sheet = await open(page, '?piece=blank');
    await sheet.locator('#ws-editor .tiptap-doc').click();
    for (const line of ['## One', 'Text.', '## Two', 'More.', '## Notes', 'A note.']) {
      await page.keyboard.type(line);
      await page.keyboard.press('Enter');
    }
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
    await intoText(sheet.locator('#ws-editor .tiptap-doc'));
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
      // frequently changed." And it is how readers get the piece too.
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
      await expect(h2(sheet)).toHaveCount(12);
    });

    test('holds one chapter; the outline still lists the book; the foot turns the page', async ({ page }) => {
      const sheet = await open(page, '?piece=book');
      await sheet.locator('[data-view="chapter"]').click();
      await expect(h2(sheet)).toHaveCount(1);
      await expect(h2(sheet)).toHaveText(/^1\. /);
      await expect(sheet.locator('.lf-row[style*="--depth: 0"]')).toHaveCount(12);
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
      await intoText(doc.locator('p').first());
      await page.keyboard.press('End');
      await page.keyboard.type(' MARKER-ONE');
      await sheet.locator('[data-lf-turn-to="next"]').click();
      await expect(h2(sheet)).toHaveText(/^2\. /);
      await intoText(doc.locator('p').first());
      await page.keyboard.press('End');
      await page.keyboard.type(' MARKER-TWO');

      await sheet.locator('[data-lf-turn-to="prev"]').click();
      await expect(doc).toContainText('MARKER-ONE');
      await expect(doc).not.toContainText('MARKER-TWO');
      // ⌘Z here reaches chapter 1's typing — never chapter 2's.
      await intoText(doc.locator('p').first());
      await page.keyboard.press(`${mod}+KeyZ`);
      await expect(doc).not.toContainText('MARKER-ONE');
      await sheet.locator('[data-lf-turn-to="next"]').click();
      await expect(doc).toContainText('MARKER-TWO');

      // And the whole piece is the chapters joined, edits and all.
      await sheet.locator('[data-view="whole"]').click();
      await expect(h2(sheet)).toHaveCount(12);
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
      await expect(h2(sheet)).toHaveCount(12);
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
      await expect(sheet.locator('.lf-row[style*="--depth: 0"]')).toHaveCount(13);
      // Turning on re-cuts the book: "next" from chapter 1 is now the
      // interlude's neighbour, and chapter 2 is still chapter 2.
      await sheet.locator('.lf-row[style*="--depth: 0"]').nth(2).locator('.lf-item').click();
      await expect(h2(sheet)).toHaveText(/^2\. /);
      await sheet.locator('[data-lf-turn-to="prev"]').click();
      await expect(h2(sheet)).toHaveText('Interlude');
    });
  });

  test('the view you write in is how readers get it — one setting, carried by Read it', async ({ page, context }) => {
    // Michael: "I think it should be one and the same … I dont see any
    // practical case where if I select one way for the reader, I wouldnt want
    // to work on it in the same way."
    let sheet = await open(page, '?piece=book');
    await expect(sheet.locator('[data-lf-publish], #lf-publish-pop')).toHaveCount(0); // no second control
    await expect(sheet.locator('[data-view="chapter"]')).toHaveAttribute('title', /readers get a chapter per page/);
    await sheet.locator('[data-view="chapter"]').click();
    let [read] = await Promise.all([context.waitForEvent('page'), sheet.locator('[data-lf-read]').click()]);
    await read.waitForLoadState();
    await expect(read.locator('select[name="book"]')).toHaveValue('chapters');
    await expect(read.locator('[data-lfr-page] article > h1')).toHaveText(/^1\. /);
    await read.close();

    sheet = await open(page, '?piece=book');
    await sheet.locator('[data-view="whole"]').click();
    [read] = await Promise.all([context.waitForEvent('page'), sheet.locator('[data-lf-read]').click()]);
    await read.waitForLoadState();
    await expect(read.locator('[data-lfr-page] .reading > h2')).toHaveCount(13);
  });

  test.describe('shaping a long piece (step 3)', () => {
    /**
     * The piece's headings in order, each with the start of the block after
     * it — so a moved section is checked to have taken its BODY along, not
     * just its title.
     */
    const outline = (sheet: Locator) =>
      sheet
        .locator('#ws-editor .tiptap-doc')
        .evaluate((doc) =>
          [...doc.children]
            .filter((c) => /^H[1-6]$/.test(c.tagName))
            .map(
              (c) =>
                `${c.tagName.toLowerCase()} ${c.textContent?.trim()} | ${c.nextElementSibling?.textContent?.slice(0, 40)}`,
            ),
        );
    /** [start, end) of the section at `i` in such a list: the heading and everything deeper after it. */
    function sectionAt(list: string[], i: number): [number, number] {
      const lvl = (s: string) => Number(s[1]);
      let j = i + 1;
      while (j < list.length && lvl(list[j]) > lvl(list[i])) j++;
      return [i, j];
    }
    /** `list` with the section at `i` and the one after it swapped. */
    function swapped(list: string[], i: number) {
      const [a0, a1] = sectionAt(list, i);
      const [, b1] = sectionAt(list, a1);
      return [...list.slice(0, a0), ...list.slice(a1, b1), ...list.slice(a0, a1), ...list.slice(b1)];
    }
    const headings = (sheet: Locator) => sheet.locator('#ws-editor .tiptap-doc > :is(h2,h3,h4)');
    const next = (el: Locator) => el.locator('xpath=following-sibling::*[1]');

    test('Alt+↓ on a row moves its section past the next, sub-sections and all; ⌘Z puts it back', async ({ page }) => {
      const writes: string[] = [];
      page.on('request', (r) => {
        if (r.url().includes('/_actions/')) writes.push(r.url());
      });
      const sheet = await open(page, '?piece=book');
      const before = await outline(sheet);
      const row = sheet.locator('.lf-item[data-i="1"]'); // chapter 1's first section
      const name = (await row.textContent())!.trim();
      await row.focus();
      await page.keyboard.press('Alt+ArrowDown');
      await expect.poll(() => outline(sheet)).toEqual(swapped(before, 1));
      await expect(sheet.locator('[data-lf-status]')).toHaveText(`Moved “${name}”`);
      // Focus travelled with the row, so Alt+↓ can keep walking it.
      await expect(page.locator(':focus')).toHaveText(name);
      // ⌘Z from the outline, where the move was made.
      await page.keyboard.press(`${mod}+KeyZ`);
      await expect.poll(() => outline(sheet)).toEqual(before);
      expect(writes, 'moving is an edit in the tab, never a write').toEqual([]);
    });

    test('a row dragged in the outline lands where the line shows, keeping its level', async ({ page }) => {
      const sheet = await open(page, '?piece=book');
      const before = await outline(sheet);
      const [a0, a1] = sectionAt(before, 1);
      const ch3 = sheet.locator('.lf-row[style*="--depth: 0"]').nth(2);
      await sheet.locator('.lf-row[data-i="1"]').dragTo(ch3, { targetPosition: { x: 60, y: 2 } });
      await expect.poll(() => outline(sheet)).not.toEqual(before);
      const after = await outline(sheet);
      // In front of chapter 3 = the LAST section of chapter 2, still an H3.
      const at3 = after.findIndex((s) => s.startsWith('h2 3. '));
      expect(after.slice(at3 - (a1 - a0), at3)).toEqual(before.slice(a0, a1));
      expect(after).toHaveLength(before.length);
      await expect(sheet.locator('[data-lf-drop]')).toBeHidden();
    });

    test('Alt+↑ in a heading moves its section and keeps the heading under your eyes', async ({ page }) => {
      const sheet = await open(page, '?piece=book');
      const before = await outline(sheet);
      const [, second] = sectionAt(before, 1); // chapter 1's second section
      await sheet.locator(`.lf-item[data-i="${second}"]`).click(); // jump there: the caret lands in it
      const h = headings(sheet).nth(second);
      const name = (await h.textContent())!.trim();
      const caretIn = () =>
        page.evaluate(() => {
          const n = window.getSelection()?.anchorNode;
          return (n instanceof Element ? n : n?.parentElement)?.closest('h3')?.textContent?.trim();
        });
      // The caret is placed when the glide ends — so this waits for the landing.
      await expect.poll(caretIn).toBe(name);
      const y = await offsetInScroller(sheet, h);
      expect(y).toBeLessThan(80);
      await page.keyboard.press('Alt+ArrowUp');
      await expect.poll(() => outline(sheet)).toEqual(swapped(before, 1));
      const moved = headings(sheet).nth(1);
      await expect(moved).toHaveText(name);
      expect(Math.abs((await offsetInScroller(sheet, moved)) - y)).toBeLessThanOrEqual(2);
      expect(await caretIn()).toBe(name);
    });

    test('Alt+↑ in a paragraph moves the paragraph — across a heading too — and keeps it under your eyes', async ({
      page,
    }) => {
      // Michael, 2026-12-05: one key, "move what the caret is in".
      const sheet = await open(page, '?piece=book');
      const h3 = headings(sheet).nth(1); // chapter 1's first section
      const name = (await h3.textContent())!.trim();
      await sheet.locator('.lf-item[data-i="1"]').click();
      await expect.poll(() => offsetInScroller(sheet, h3)).toBeLessThan(80);
      /*
        ⚠ WAIT FOR THE LANDING, NOT ONLY THE SCROLL. The jump puts the caret on
        the heading when its glide ends, and TipTap's `focus()` writes that
        selection to the page a frame later — so a click in the ~15ms between
        the page settling and that frame is overwritten, the caret is in the
        heading, and Alt+↑ moves the whole section (3 runs in 10, 2026-12-06).
        Playwright clicks the moment the page stops moving; a hand does not.
      */
      await expect
        .poll(() =>
          page.evaluate(() => {
            const n = window.getSelection()?.anchorNode;
            return (n instanceof Element ? n : n?.parentElement)?.closest('h3')?.textContent?.trim();
          }),
        )
        .toBe(name);
      const para = next(h3);
      const text = (await para.textContent())!;
      await para.click();
      const y = await offsetInScroller(sheet, para);
      await page.keyboard.press('Alt+ArrowUp');
      // Up past its heading: the last paragraph of the chapter's introduction.
      const moved = h3.locator('xpath=preceding-sibling::*[1]');
      await expect(moved).toHaveText(text);
      await expect(h3).toHaveText(name); // the heading stays put
      await expect(sheet.locator('[data-lf-status]')).toHaveText('Moved the paragraph up');
      expect(Math.abs((await offsetInScroller(sheet, moved)) - y)).toBeLessThanOrEqual(2);
      const caretIn = await page.evaluate(() => {
        const n = window.getSelection()?.anchorNode;
        return (n instanceof Element ? n : n?.parentElement)?.closest('p')?.textContent;
      });
      expect(caretIn).toBe(text);
      await page.keyboard.press(`${mod}+KeyZ`);
      await expect(next(h3)).toHaveText(text);
    });

    test('one chapter at a time: nothing goes above the chapter’s own heading', async ({ page }) => {
      const sheet = await open(page, '?piece=book');
      await sheet.locator('[data-view="chapter"]').click();
      const h2 = sheet.locator('#ws-editor .tiptap-doc > h2');
      const intro = next(h2);
      const text = (await intro.textContent())!;
      await intro.click();
      await page.keyboard.press('Alt+ArrowUp');
      await expect(sheet.locator('[data-lf-status]')).toHaveText('Already first');
      await expect(next(h2)).toHaveText(text);
    });

    test('one chapter at a time: chapters trade places as chapters, and ⌘Z puts them back', async ({ page }) => {
      const sheet = await open(page, '?piece=book');
      await sheet.locator('[data-view="chapter"]').click();
      const chapters = sheet.locator('.lf-row[style*="--depth: 0"] .lf-item');
      const before = (await chapters.allTextContents()).map((s) => s.trim());
      await chapters.nth(1).focus();
      await page.keyboard.press('Alt+ArrowDown');
      await expect(chapters).toHaveText([before[0], before[2], before[1], ...before.slice(3)]);
      // The chapter in the editor is untouched; the page after it is not.
      await expect(sheet.locator('#ws-editor .tiptap-doc > h2')).toHaveText(before[0]);
      await expect(sheet.locator('[data-lf-turn-to="next"] [data-lf-turn-title]')).toHaveText(before[2]);
      await page.keyboard.press(`${mod}+KeyZ`);
      await expect(chapters).toHaveText(before);
    });

    test('one chapter at a time: only the chapter in front of you lends out its sections', async ({ page }) => {
      const sheet = await open(page, '?piece=book');
      await sheet.locator('[data-view="chapter"]').click();
      await sheet.locator('[data-lf-all]').click();
      const firstSection = (ch: number) =>
        sheet.locator('.lf-row[style*="--depth: 0"]').nth(ch).locator('xpath=following-sibling::li[1]');
      await expect(firstSection(0)).toHaveAttribute('draggable', 'true');
      await expect(firstSection(2)).not.toHaveAttribute('draggable', 'true');
      // Every chapter row can move, as a chapter.
      await expect(sheet.locator('.lf-row[style*="--depth: 0"]').nth(2)).toHaveAttribute('draggable', 'true');
    });

    test('Focus folds every other section to its heading, follows you, and gives back your place', async ({ page }) => {
      const sheet = await open(page, '?piece=book');
      const h2s = sheet.locator('#ws-editor .tiptap-doc > h2');
      const focus = sheet.locator('[data-lf-focus]');
      await focus.click();
      await expect(focus).toHaveAttribute('aria-pressed', 'true');
      // It starts at the top level: on the book, the whole chapter you are in.
      const h3s = sheet.locator('#ws-editor .tiptap-doc > h3');
      await expect(next(h2s.nth(0))).toBeVisible();
      await expect(next(h3s.nth(1))).toBeVisible(); // a later section of chapter 1, not folded
      await expect(next(h2s.nth(1))).toBeHidden();
      // A row clicked in focus is the section in focus, at its own level.
      await sheet.locator('.lf-row[style*="--depth: 0"]').nth(2).locator('.lf-item').click();
      await expect(next(h2s.nth(2))).toBeVisible();
      await expect(next(h2s.nth(1))).toBeHidden();
      await expect(next(h2s.nth(3))).toBeHidden();
      await expect(h2s.nth(3)).toBeVisible(); // folded to its heading, not gone
      expect(await h2s.nth(3).evaluate((el) => getComputedStyle(el).opacity)).toBe('0.5');

      // ⌘A selects the section in focus — never text folded out of sight.
      await intoText(next(h2s.nth(2)));
      await page.keyboard.press(`${mod}+KeyA`);
      const picked = await page.evaluate(() => window.getSelection()!.toString());
      expect(picked.startsWith((await h2s.nth(2).textContent())!.trim())).toBe(true);
      expect(picked).not.toContain((await h2s.nth(3).textContent())!.trim());

      // Step onto another chapter's heading, and that chapter is in focus.
      await h2s.nth(4).click();
      await expect(next(h2s.nth(4))).toBeVisible();
      await expect(next(h2s.nth(2))).toBeHidden();

      // Off: everything back, and the heading you were at has not moved on screen.
      const y = await offsetInScroller(sheet, h2s.nth(4));
      await focus.click();
      await expect(focus).toHaveAttribute('aria-pressed', 'false');
      await expect(next(h2s.nth(2))).toBeVisible();
      expect(Math.abs((await offsetInScroller(sheet, h2s.nth(4))) - y)).toBeLessThanOrEqual(2);
    });

    test('Focus in one chapter works a level down — the chapter is already all there is', async ({ page }) => {
      const sheet = await open(page, '?piece=book');
      await sheet.locator('[data-view="chapter"]').click();
      const h2 = sheet.locator('#ws-editor .tiptap-doc > h2');
      const h3s = sheet.locator('#ws-editor .tiptap-doc > h3');
      await sheet.locator('[data-lf-focus]').click();
      // A step into a section narrows to it — the introduction folds too.
      await h3s.nth(1).click();
      await expect(next(h3s.nth(1))).toBeVisible();
      await expect(next(h3s.nth(0))).toBeHidden();
      await expect(next(h2)).toBeHidden();
      await expect(h2).toBeVisible();
      // Turn the page: the next chapter arrives whole, and narrows on the first step in.
      await sheet.locator('[data-lf-turn-to="next"]').click();
      await expect(h2).toHaveText(/^2\. /);
      await expect(next(h2)).toBeVisible();
      await h3s.nth(2).click();
      await expect(next(h2)).toBeHidden();
      await expect(next(h3s.nth(2))).toBeVisible();
    });

    test('H4 is a button, nests under H3 in the outline, and does not read as body text', async ({ page }) => {
      const sheet = await open(page, '?piece=blank');
      await sheet.locator('#ws-editor .tiptap-doc').click();
      await page.keyboard.type('### A section');
      await page.keyboard.press('Enter');
      await page.keyboard.type('A smaller part');
      const h4 = sheet.locator('#ws-toolbar [data-cmd="h4"]');
      await expect(h4).toHaveAttribute('aria-pressed', 'false');
      await h4.click();
      const el = sheet.locator('#ws-editor .tiptap-doc > h4');
      await expect(el).toHaveText('A smaller part');
      await expect(h4).toHaveAttribute('aria-pressed', 'true');
      await expect(sheet.locator('.lf-row')).toHaveCount(2);
      await expect(sheet.locator('.lf-row').nth(1)).toHaveAttribute('style', /--depth:\s*1/);
      expect(await el.evaluate((n) => getComputedStyle(n).fontStyle)).toBe('italic');
    });
  });

  test.describe('notes and citations (step 5)', () => {
    const doc = (sheet: Locator) => sheet.locator('#ws-editor .tiptap-doc');
    /** The Markdown "Read it ↗" would send — the bench's text as it stands. */
    async function markdown(page: Page) {
      return page.evaluate(() => {
        const form = document.querySelector<HTMLFormElement>('[data-lf-readform]')!;
        // `submit()` fires no submit event to cancel; held on this one form, so
        // the button fills the fields and no reading tab opens.
        form.submit = () => {};
        (document.querySelector('[data-lf-read]') as HTMLButtonElement).click();
        return (form.querySelector('[name="body"]') as HTMLInputElement).value;
      });
    }

    test('the syntax opens as chips: a note by its words, a citation by its author', async ({ page }) => {
      const sheet = await open(page, '?piece=notes');
      const notes = doc(sheet).locator('.lf-chip--note');
      await expect(notes.first()).toContainText('The Chicago manual');
      // Numbered by CSS, so the number is the order on the page.
      expect(await notes.first().evaluate((el) => getComputedStyle(el, '::before').content)).toBe('counter(lf-note)');
      await expect(doc(sheet).locator('.lf-chip--cite').first()).toHaveText(/^Orr, p\. 41$/);
      await expect(doc(sheet).locator('.lf-chip--missing')).toHaveText('@no-such-work-in-the-library?');
      // …and it goes back out as it came in.
      const md = await markdown(page);
      expect(md).toContain('[@no-such-work-in-the-library]');
      expect(md).toMatch(/\^\[The Chicago manual calls these \*discursive notes\*/);
    });

    test('a citation is chosen from the Library, and the caret comes back to the text', async ({ page }) => {
      const writes: string[] = [];
      page.on('request', (r) => {
        if (r.url().includes('/_actions/')) writes.push(r.url());
      });
      const sheet = await open(page, '?piece=notes');
      await intoText(doc(sheet).locator('p').first());
      await page.keyboard.press('End');
      await page.keyboard.type(' As Seneca put it ');
      await page.keyboard.type('[@'); // typed, as in Markdown — opens the picker
      const picker = page.locator('#lf-cite-dialog');
      await expect(picker).toHaveAttribute('open', '');
      await page.keyboard.type('stoic');
      await page.keyboard.press('Enter'); // the work → "where in it"
      await page.keyboard.type('ch. 9');
      await page.keyboard.press('Enter'); // → cited
      await expect(doc(sheet).locator('[data-locator="ch. 9"]')).toHaveText('Seneca, ch. 9');
      await expect(picker).not.toHaveAttribute('open', '');
      // ⚠ The regression `closeToEditor` exists for: the next words go into
      // the text, not into a picker reopened by a space on a focused button.
      await page.keyboard.type(' and so on.');
      await expect(doc(sheet).locator('p').first()).toContainText('ch. 9 and so on.');
      await expect(picker).not.toHaveAttribute('open', '');
      expect(await markdown(page)).toMatch(/As Seneca put it \[@[\w-]+, ch\. 9\] and so on\./);
      expect(writes).toEqual([]);
    });

    test('the sheet keeps its size; a search that finds nothing makes the work, and comes back to cite it', async ({
      page,
    }) => {
      const writes: string[] = [];
      page.on('request', (r) => {
        if (r.url().includes('/_actions/')) writes.push(r.url());
      });
      const sheet = await open(page, '?piece=notes');
      await intoText(doc(sheet).locator('p').first());
      await page.keyboard.press('End');
      await page.keyboard.type(' Seen [@');
      const cite = page.locator('#lf-cite-dialog');
      await expect(cite).toHaveAttribute('open', '');
      // Measured once it has finished opening (it scales up from 0.97).
      await cite.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
      const before = await cite.boundingBox();
      // Round one's box was as tall as its results, so its buttons moved as you typed.
      await page.keyboard.type('A Film Never Made');
      const add = cite.locator('[role="option"].lf-w-add');
      await expect(add).toHaveText(/Add “A Film Never Made” to the Library/);
      await expect(add).toHaveAttribute('aria-selected', 'true'); // nothing else matched
      expect(await cite.boundingBox()).toEqual(before);

      await page.keyboard.press('Enter'); // → its facts, in the same sheet
      const facts = cite.locator('[data-lf-step="work"]');
      await expect(facts).toBeVisible();
      await expect(facts.locator('[data-field="title"]')).toHaveValue('A Film Never Made');
      await facts.locator('.lf-wf-kind', { hasText: 'Film' }).click();
      // The main maker follows the kind: a film's is its director.
      await expect(facts.locator('[data-wf="role"]').first()).toHaveValue('director');
      await facts.locator('[data-wf="name"]').first().fill('Denis Villeneuve');
      await facts.locator('[data-field="publisher"]').fill('Paramount Pictures');
      await facts.locator('[data-field="issued"]').fill('2016');
      await expect(facts.locator('[data-lf-wf-first]')).toContainText(
        'A Film Never Made, directed by Denis Villeneuve (Paramount Pictures, 2016)',
      );
      await expect(facts.locator('[data-lf-wf-missing]')).toHaveText('Everything a full citation needs.');
      await page.keyboard.press('Enter'); // Add and cite → back, the work picked, the caret in "where in it"

      await expect(facts).toBeHidden();
      await expect(cite.locator('[data-lf-cite-loc-label]')).toHaveText('Time');
      await expect(cite.locator('[data-lf-cite-loc]')).toBeFocused();
      await page.keyboard.type('1:12:30');
      await expect(cite.locator('[data-lf-cite-reads]')).toContainText('at 1:12:30.');
      await page.keyboard.press('Enter');
      await expect(cite).not.toHaveAttribute('open', '');
      await expect(doc(sheet).locator('[data-cite="a-film-never-made"]')).toHaveText('Villeneuve, 1:12:30');
      expect(await markdown(page)).toContain('Seen [@a-film-never-made, 1:12:30]');
      // Kept in the tab, and sent with "Read it ↗"; written nowhere.
      expect(await page.locator('[data-lf-readform] [name="works"]').inputValue()).toContain('"a-film-never-made"');
      expect(writes).toEqual([]);
    });

    test('Sources: what the piece cites; a title goes to its next citation, “missing” to the first gap', async ({
      page,
    }) => {
      const sheet = await open(page, '?piece=notes');
      const rows = sheet.locator('.lf-src');
      // The sample cites three works and one key no work has.
      await expect(rows).toHaveCount(4);
      await expect(rows.first().locator('.lf-src-by')).toContainText('cited 2 times');
      await expect(sheet.locator('.lf-src--missing')).toContainText('@no-such-work-in-the-library?');

      const key = await doc(sheet).locator('.lf-chip--cite').first().getAttribute('data-cite');
      await rows.first().locator('.lf-src-go').click();
      await expect(doc(sheet).locator(`.ProseMirror-selectednode[data-cite="${key}"]`)).toHaveCount(1);

      // The Library holds no publisher for any work, so the first gap is that.
      const gaps = rows.first().locator('.lf-src-facts');
      await expect(gaps).toHaveText(/missing$/);
      await gaps.click();
      const facts = page.locator('#lf-cite-dialog [data-lf-step="work"]');
      await expect(facts).toBeVisible();
      await expect(facts.locator('[data-field="publisher"]')).toBeFocused();
      await page.keyboard.type('Oxford University Press');
      await facts.locator('[data-field="issued"]').fill('1992');
      await page.keyboard.press('Enter');
      await expect(page.locator('#lf-cite-dialog')).not.toHaveAttribute('open', '');
      await expect(gaps).toHaveText('Facts');
    });

    test('a note is written in its own small editor; Enter is Done; a chip opens to change it', async ({ page }) => {
      const sheet = await open(page, '?piece=notes');
      await intoText(doc(sheet).locator('p').first());
      await page.keyboard.press('Home');
      await page.keyboard.type('First^[');
      const note = page.locator('#lf-note-dialog');
      await expect(note).toHaveAttribute('open', '');
      await expect(note.locator('[data-lf-note-h]')).toHaveText('Note 1'); // before every other note
      await page.keyboard.type('An aside with ');
      await page.keyboard.press(`${mod}+i`);
      await page.keyboard.type('weight');
      await page.keyboard.press(`${mod}+i`);
      await page.keyboard.press('Enter');
      await expect(note).not.toHaveAttribute('open', '');
      const chip = doc(sheet).locator('.lf-chip--note').first();
      await expect(chip).toHaveAttribute('data-note', 'An aside with *weight*');
      expect(await markdown(page)).toContain('First^[An aside with *weight*]');

      await chip.click();
      await expect(note).toHaveAttribute('open', '');
      await expect(note.locator('[data-lf-note-remove]')).toBeVisible();
      await note.locator('[data-lf-note-remove]').click();
      await expect(doc(sheet).locator('.lf-chip--note').first()).not.toHaveAttribute('data-note', /An aside/);
    });
  });

  test('after a link, the caret is back in the text — the shipped link dialog (`closeToEditor`)', async ({ page }) => {
    // Every editor's link dialog, mounted here because this bench cannot save.
    // It used to hand focus back to the 🔗 button, so the next space pressed
    // it and opened the dialog again.
    const sheet = await open(page, '?piece=blank');
    const doc = sheet.locator('#ws-editor .tiptap-doc');
    await doc.click();
    await page.keyboard.type('Read this');
    await page.keyboard.press('Shift+Home');
    // ProseMirror reads a keyboard selection on the next `selectionchange`; a
    // click on the toolbar in the same few milliseconds (faster than any hand)
    // would link an empty selection.
    await expect
      .poll(() =>
        doc.evaluate(
          (el) =>
            (el as HTMLElement & { editor: { state: { selection: { empty: boolean } } } }).editor.state.selection.empty,
        ),
      )
      .toBe(false);
    await sheet.locator('#ws-toolbar [data-cmd="link"]').click();
    const dialog = page.locator('#lf-link-dialog');
    await dialog.locator('.link-url').fill('https://example.com');
    await page.keyboard.press('Enter');
    await expect(dialog).not.toHaveAttribute('open', '');
    await expect(doc).toBeFocused();
    await page.keyboard.press('End');
    await page.keyboard.type(' now.');
    await expect(doc.locator('p')).toHaveText('Read this now.');
    await expect(doc.locator('a[href="https://example.com"]')).toHaveText(/^Read this/);
    await expect(dialog).not.toHaveAttribute('open', '');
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
