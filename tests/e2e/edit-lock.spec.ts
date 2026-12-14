// The writing sheet's second-tab warning — a Web Lock per piece (writing-sheet.ts).
//
// ⚠ IT ONCE WARNED ABOUT A TAB THAT DID NOT EXIST. Reloading the open piece in
// place — "Keep both" after a conflict, or promoting a version — released this
// tab's lock and asked for it again, and the release lands a beat after the
// request: so the tab found its own lock held and said "Also open in another
// tab" (2026-12-14). `writing:edit` with the open piece's id is that same
// in-place reload, without staging a conflict to reach it.
//
// STUBBED like music-tab.spec.ts: the lock lives in the browser, so nothing here
// needs the row, and these specs run against the LIVE project.
import type { actions } from 'astro:actions';
import { expect, test, fixtures, stubActions } from './fixtures';

type FragmentGet = Awaited<ReturnType<typeof actions.fragments.get.orThrow>>;

const FRAGMENT = '22222222-3333-4444-5555-666666666666';
const ISO = '2023-07-20T12:00:00.000Z';

test('reloading the open piece in place keeps its lock, and warns of no other tab', async ({ page }) => {
  const { constellationId } = fixtures();
  test.skip(!constellationId, 'no constellation to reach the composer from');
  const seen = await stubActions(page, {
    'fragments.get': (): FragmentGet => ({
      readerFormat: 'whole',
      id: FRAGMENT,
      type: 'writing',
      title: 'A piece held in one tab',
      slug: 'a-piece-held-in-one-tab',
      excerpt: '',
      body: 'Some words.',
      status: 'draft',
      occurredIso: ISO,
      updatedAt: ISO,
      subjects: '',
      constellationIds: [],
      music: null,
    }),
    'versions.list': () => ({ canonical: null, versions: [] }),
  });

  await page.goto(`/admin/constellations/${constellationId}#edit=${FRAGMENT}`);
  await expect(page.locator('#wsheet')).toBeVisible();
  // The lock is granted asynchronously; wait until this tab holds it.
  await expect
    .poll(() => page.evaluate(async () => (await navigator.locks.query()).held?.map((l) => l.name)))
    .toContain(`ioho-frag-${FRAGMENT}`);

  await page.evaluate((id) => document.dispatchEvent(new CustomEvent('writing:edit', { detail: id })), FRAGMENT);
  await expect.poll(() => seen().filter((n) => n === 'fragments.get').length).toBe(2);

  // Still this tab's, and no warning — give a false one time to appear.
  await page.waitForTimeout(300);
  await expect(page.locator('#ws-status-text')).not.toHaveText(/another tab/);
  const held = await page.evaluate(async () => (await navigator.locks.query()).held?.map((l) => l.name));
  expect(held).toContain(`ioho-frag-${FRAGMENT}`);
});
