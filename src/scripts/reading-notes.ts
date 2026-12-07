// A piece's notes, for a reader — the browser's half (ADR 0048; plan 47 · C2).
//
// The server already did the rest (`lib/apparatus.ts` · `dressReading`): each
// mark in the text is a `Reveal` whose popover holds its note, and each
// number in the Notes list is a link back to its mark. What is left here:
//
//   · PAIRING THE MARKS — `initReveal`, which pairs every Reveal on the page
//     and every one that arrives later (a template cloned into the reading
//     sheet, a fetched page). Called here as well as by the sheet, because a
//     permalink whose strip has no Reveal of its own would otherwise never
//     pair its notes.
//   · THE WAY BACK, WITHOUT THE URL. A number in the Notes list is
//     `<a href="#lfn-ref-3">` — right for a reader without script, and wrong
//     in the reading sheet, whose open state IS the URL's hash (`#read=…`,
//     Reader.astro): a same-page hash link there would close it. So the jump
//     is a scroll, inside whichever scroller holds the article, and the hash
//     is never touched. It also finds the mark IN THE SAME ARTICLE, so the
//     sheet open over a permalink never jumps to the page behind it, which
//     has the same ids.
//   · ACROSS PAGES. In a book read a chapter per page the Notes are on the
//     last page and the marks are not; such a number carries `data-read` (the
//     sheet turns to that page itself — Reader.astro) and an href (the
//     permalink goes there, and the browser lands on the mark's id). In the
//     sheet the page arrives as a new article, and the mark is found and
//     shown once it is in.
import { bindOnce } from './bind-once';
import { initReveal } from './reveal';

/** Show mark `n` of `article`: scrolled to the middle of the view, its button focused, briefly lit. */
function showMark(article: ParentNode, n: string): boolean {
  const mark = article.querySelector<HTMLElement>(`.lfn[data-lfn="${CSS.escape(n)}"]`);
  if (!mark) return false;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  mark.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
  mark.querySelector<HTMLButtonElement>('.rv__trigger')?.focus({ preventScroll: true });
  mark.classList.remove('lfn-lit');
  void mark.offsetWidth; // restart the animation on a second press
  mark.classList.add('lfn-lit');
  return true;
}

/** Idempotent per tab — see `bind-once.ts` for why the guard is not on <html>. */
export function initReadingNotes(): void {
  initReveal();
  if (!bindOnce('reading-notes')) return;

  /** A mark to show once the sheet's next page is in (a number on the Notes page, pressed in the sheet). */
  let pending: string | null = null;

  document.addEventListener(
    'click',
    (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (e as MouseEvent).button !== 0) return;
      const back = (e.target as Element | null)?.closest?.<HTMLAnchorElement>('a[data-lfn-back]');
      if (!back) return;
      const n = back.dataset.lfnBack!;
      if (back.hasAttribute('data-read')) {
        // Another page. In the sheet, the Reader turns it (its own capture
        // listener, registered first, has the click); remember what to show.
        // On the permalink nothing intercepts, and the href goes there.
        if (back.closest('#site-reader')) pending = n;
        return;
      }
      const article = back.closest('article') ?? document;
      if (showMark(article, n)) e.preventDefault();
    },
    // Capture, like the Reader's: before the ClientRouter can make it a navigation.
    { capture: true },
  );

  // The sheet's next page, arrived: show the mark the reader asked for.
  // <html>, not <body>: a navigation replaces the body (see reveal.ts).
  new MutationObserver(() => {
    if (!pending) return;
    const inner = document.querySelector('#site-reader .reader-inner');
    const article = inner?.querySelector('article');
    if (article && showMark(article, pending)) pending = null;
  }).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('astro:page-load', () => (pending = null));
}
