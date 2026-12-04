// The long-form lab (docs/plans/47 · step 1) — the bench, driven.
//
// ⚠ THE FIRST TEST IS THE ONE THAT MATTERS. Michael's one condition on this
// bench: *"as long as its not ACTUALLY editing and saving the data in the db."*
// The fixture already ABORTS every `/_actions/` request; this spec goes further
// and asserts none is ever ATTEMPTED — an aborted save is still a lab that
// tried to write, and that is the bug.
//
// Deleted with the lab.

import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';

const LAB = '/admin/lab/long-form';

async function open(page: Page, query = '') {
  await page.goto(`${LAB}${query}`);
  const sheet = page.locator('#wsheet.lf');
  await expect(sheet).toHaveAttribute('open', '');
  await expect(sheet.locator('#ws-editor .tiptap-doc')).toBeVisible();
  return sheet;
}

test.describe('the long-form lab', () => {
  test('never attempts a write — typing, jumping, switching variants', async ({ page }) => {
    const writes: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/_actions/')) writes.push(r.url());
    });
    const sheet = await open(page);

    await sheet.locator('#ws-editor .tiptap-doc').click();
    await page.keyboard.press('End');
    await page.keyboard.type(' A lab edit.');
    await sheet.locator('[data-lf-group="v"] button[data-val="demand"]').click();
    await sheet.locator('[data-lf-group="v"] button[data-val="wide"]').click();
    await sheet.locator('.lf-rail .lf-item').first().click();
    // Longer than the shipped sheet's 1.2s autosave debounce, so a stray
    // autosave would have fired by now.
    await page.waitForTimeout(2000);

    await expect(sheet.locator('[data-lf-status]')).toHaveText('Lab · edited here, not saved');
    expect(writes, 'the lab must not even TRY to call an action').toEqual([]);
  });

  test('the margin rail outlines the piece, starting at the level it actually uses', async ({ page }) => {
    const sheet = await open(page, '?v=margin&levels=headings');
    const items = sheet.locator('.lf-rail .lf-item');
    await expect(items.first()).toBeVisible();
    // Relative depth: the shallowest heading present is depth 0, whatever its number.
    await expect(items.first()).toHaveAttribute('style', /--depth:\s*0/);
    expect(await items.count()).toBeGreaterThan(2);
  });

  test('bold leads join the outline under their heading', async ({ page }) => {
    const sheet = await open(page, '?levels=headings');
    const headingsOnly = await sheet.locator('.lf-rail .lf-item').count();
    await sheet.locator('[data-lf-group="levels"] button[data-val="leads"]').click();
    await expect(sheet.locator('.lf-rail .lf-item[data-kind="lead"]').first()).toBeVisible();
    expect(await sheet.locator('.lf-rail .lf-item').count()).toBeGreaterThan(headingsOnly);
  });

  test('a jump brings the section to the top and puts the caret in it', async ({ page }) => {
    const sheet = await open(page, '?levels=headings');
    const target = sheet.locator('.lf-rail .lf-item').nth(2);
    const text = (await target.textContent())!.trim();
    await target.click();
    await expect(target).toHaveAttribute('aria-current', 'location');

    const heading = sheet.locator('#ws-editor .tiptap-doc > :is(h1,h2,h3,h4)', { hasText: text }).first();
    await expect
      .poll(async () => {
        const [h, s] = await Promise.all([heading.boundingBox(), sheet.locator('#ws-scroll').boundingBox()]);
        return h && s ? Math.round(h.y - s.y) : 9999;
      })
      .toBeLessThan(80);
    const caretIn = await page.evaluate(() => {
      const n = window.getSelection()?.anchorNode;
      const el = n instanceof Element ? n : n?.parentElement;
      return el?.closest('h1,h2,h3,h4')?.textContent?.trim() ?? null;
    });
    expect(caretIn).toBe(text);
  });

  test('a heading typed into a blank piece appears in the outline as you write it', async ({ page }) => {
    const sheet = await open(page, '?piece=blank&v=margin');
    await expect(sheet.locator('.lf-rail')).toBeHidden();
    await sheet.locator('#ws-editor .tiptap-doc').click();
    await page.keyboard.type('## Where it starts');
    await expect(sheet.locator('.lf-rail .lf-item')).toHaveText(['Where it starts']);
    await expect(sheet.locator('.lf-rail')).toBeVisible();
  });

  test('an essay with no headings gets no rail at all — not even a hint', async ({ page }) => {
    const sheet = await open(page, '?piece=control&v=margin&levels=leads');
    await expect(sheet.locator('.lf-rail')).toBeHidden();
  });

  test('on demand: the shortcut opens a filterable panel; Escape closes the panel, not the sheet', async ({ page }) => {
    const sheet = await open(page, '?v=demand&levels=headings');
    await expect(sheet.locator('.lf-rail')).toBeHidden();
    await expect(sheet.locator('[data-lf-pop-toggle]')).toBeVisible();

    await sheet.locator('#ws-editor .tiptap-doc').click();
    await page.keyboard.press('Control+Alt+KeyO');
    const pop = sheet.locator('#lf-pop');
    await expect(pop).toBeVisible();
    await expect(sheet.locator('[data-lf-filter]')).toBeFocused();

    const all = await pop.locator('.lf-item').count();
    const last = (await pop.locator('.lf-item').last().textContent())!.trim();
    await page.keyboard.type(last.slice(0, 6));
    expect(await pop.locator('.lf-item').count()).toBeLessThanOrEqual(all);

    await page.keyboard.press('Escape');
    await expect(pop).toBeHidden();
    await expect(sheet).toHaveAttribute('open', '');
  });

  test('Today is the control: no rail, no button', async ({ page }) => {
    const sheet = await open(page, '?v=today');
    await expect(sheet.locator('.lf-rail')).toBeHidden();
    await expect(sheet.locator('[data-lf-pop-toggle]')).toBeHidden();
  });

  test('the generated book mounts, and its outline nests three levels deep', async ({ page }) => {
    const t0 = Date.now();
    const sheet = await open(page, '?piece=book&levels=headings');
    const ms = Date.now() - t0;
    test.info().annotations.push({ type: 'book load ms', description: String(ms) });
    await expect(sheet.locator('.lf-rail .lf-item[style*="--depth: 2"]').first()).toBeAttached();
  });
});
