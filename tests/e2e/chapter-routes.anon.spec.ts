// `/blog/<work>/<chapter>` for a reader with no session (plan 47, phase B).
//
// ⚠ ONLY THE WAYS A CHAPTER LINK NEVER DIES ARE TESTABLE HERE. The suite is
// read-only against the live project, and no published piece is read a
// chapter per page — so the chapter pages themselves are covered by
// `src/tests/chapter-page.test.ts` and `book.test.ts` (what a page shows, its
// address, its ids), and were checked in a browser on a draft set to chapters
// for the purpose. What every published essay CAN show is D1 and D5: a chapter
// address on a piece read whole lands on the whole page — at the heading, if
// it names one — and never on a 404.
import { test, expect, fixtures } from './fixtures';

test.describe('a chapter address on a piece read whole', () => {
  test('a name that is no heading lands on the work', async ({ page }) => {
    const { publishedSlug } = fixtures();
    test.skip(!publishedSlug, 'no published essay');
    const response = await page.goto(`/blog/${publishedSlug}/no-such-chapter-anywhere`);
    expect(response?.status()).toBe(200);
    expect(new URL(page.url()).pathname).toBe(`/blog/${publishedSlug}`);
    await expect(page.locator('article.post-article h1')).toBeVisible();
  });

  test('find’s index is a book’s alone: a piece read whole has none', async ({ request }) => {
    // `/blog/<work>/pages.json` (plan 47 D2) answers only for a book read a
    // chapter per page — read whole, the browser's own find sees the page.
    const { publishedSlug } = fixtures();
    test.skip(!publishedSlug, 'no published essay');
    const res = await request.get(`/blog/${publishedSlug}/pages.json`);
    expect(res.status()).toBe(404);
  });

  test('a work that does not exist is the permalink’s own “not here”', async ({ page }) => {
    const response = await page.goto('/blog/no-such-work-at-all-zz/some-chapter');
    expect(response?.status()).toBe(404);
    await expect(page.getByText('This piece isn’t here.')).toBeVisible();
  });
});
