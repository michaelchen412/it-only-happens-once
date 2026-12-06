// A reader's contents, wired (docs/plans/47, phase A). Client-side.
//
// Two surfaces, one set of rules, settled in the lab (`/lab/long-form`):
//
//   · THE PERMALINK — the page scrolls under the site bar; the rail sits in the
//     margin (ContentsRail surface="page"), the phone's sheet slides from the
//     left (ContentsDrawer surface="page").
//   · THE READING SHEET — Reader.astro's dialog, whose content is replaced on
//     every open; the rail widens the sheet rather than squeezing the text.
//
// ⚠ THE ONE WAY IN IS THE ICON BESIDE THE READ TIME (PostArticle, from five
// headings up). Nothing here shows the contents unasked, and a rail opened is
// remembered for this visit to this piece only (sessionStorage) — a new visit
// starts quiet, which is the default Michael asked for (2026-12-04).
//
// The rows are read off the rendered headings, whose ids the renderer gave
// them (`lib/book.ts` · `headingIds`): the outline a reader sees is the
// headings the page has, by construction.
//
// ⚠ EXCEPT A BOOK READ A CHAPTER PER PAGE (plan 47, phase B), whose other
// chapters are not on the page. There the ARTICLE carries the whole outline
// and every page's address (`data-book`, PostArticle — so it arrives in the
// sheet with the article), a row in another chapter goes to its page, and the
// contents offer find across the book (`reader-find.ts`).

import { navigate } from 'astro:transitions/client';
import type { OutlineRow } from '../lib/book';
import type { BookData } from '../lib/chapter-page';
import { closeWithExit, openDialog } from './dialog-close';
import { glide } from './outline-tree';
import type { PageScope } from './page';
import { ReaderFind, type FindUI } from './reader-find';
import { ReadingOutline, type Surface } from './reading-outline';
import { wireSheetDismiss } from './sheet-dismiss';

/** Room for the rail beside the column; narrower, the contents are a sheet. Matches styles/contents.css. */
const WIDE = '(min-width: 64rem)';

const HEADINGS = ':scope > :is(h1, h2, h3, h4, h5, h6)';

/** The outline of a rendered piece: `.reading`'s own headings, in order. */
function rowsOf(reading: HTMLElement): OutlineRow[] {
  return [...reading.querySelectorAll<HTMLElement>(HEADINGS)].map((h) => {
    // Without the `#` this file adds — a heading read twice must not grow one.
    const bare = h.cloneNode(true) as HTMLElement;
    bare.querySelectorAll('.lfr-anchor').forEach((a) => a.remove());
    return {
      level: Number(h.tagName.slice(1)),
      text: (bare.textContent ?? '').replace(/\s+/g, ' ').trim(),
      ch: 0,
      slug: h.id,
    };
  });
}

// ── The rail, remembered for this visit to this piece ─────────────────────────
const railKey = (slug: string) => `lfr-rail:${slug}`;
function remembered(slug: string): boolean {
  try {
    return sessionStorage.getItem(railKey(slug)) === '1';
  } catch {
    return false;
  }
}
function remember(slug: string, on: boolean): void {
  try {
    if (on) sessionStorage.setItem(railKey(slug), '1');
    else sessionStorage.removeItem(railKey(slug));
  } catch {
    /* private mode: the rail is simply not remembered */
  }
}

/**
 * `#` on each heading: copies a link that lands there.
 *
 * ⚠ ALWAYS THE PERMALINK, even from inside the sheet. The sheet's open state IS
 * its hash (`#read=<slug>`, Reader.astro), so a section hash there would need
 * the Reader to parse a compound hash; and a link someone shares should be the
 * piece's own URL anyway. A button that copies, not an `<a href="#…">`: a
 * click on a same-page hash link in the sheet would close it.
 */
function anchors(ctl: ReadingOutline, toastHost: HTMLElement, path: string): void {
  ctl.els.forEach((el, i) => {
    // Not on a chapter's title: a link to the chapter is its page's address.
    if (!el || !el.id || el.tagName === 'H1' || el.querySelector(':scope > .lfr-anchor')) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'lfr-anchor';
    b.textContent = '#';
    b.setAttribute('aria-label', `Copy a link to “${ctl.entries[i].text}”`);
    b.addEventListener('click', async (e) => {
      e.stopPropagation();
      const u = new URL(path, location.origin);
      u.hash = el.id;
      let said = 'Link copied';
      try {
        await navigator.clipboard.writeText(u.href);
      } catch {
        said = 'Could not copy the link';
      }
      const t = document.createElement('div');
      t.className = 'lfr-toast';
      t.setAttribute('role', 'status');
      t.textContent = said;
      toastHost.append(t);
      setTimeout(() => t.remove(), 1800);
    });
    el.append(b);
  });
}

interface Contents {
  /** The icon under a title — the page's once, the sheet's on every open. */
  add(mark: HTMLButtonElement): void;
  /** Show or hide the rail to match what this piece remembers, without remembering anything. */
  restore(on: boolean): void;
}

/**
 * One surface's contents: the rail where there is room for it, the sheet from
 * the left where there is not — decided at the press, so a window resized
 * between presses gets whichever now fits.
 *
 * `host` carries `[data-rail-open]`: the permalink's frame, or the Reader's
 * dialog. `ctl` and `slug` are getters because the sheet's outline is rebuilt
 * on every open, while the rail and the drawer stay.
 */
function wireContents(
  page: PageScope,
  host: HTMLElement,
  rail: HTMLElement,
  drawer: HTMLDialogElement,
  ctl: () => ReadingOutline | null,
  slug: () => string,
  start: () => void,
  find: () => ReaderFind | null,
): Contents {
  const wide = window.matchMedia(WIDE);
  const marks = new Set<HTMLButtonElement>();
  const sync = () => {
    const on = host.hasAttribute('data-rail-open') && wide.matches;
    for (const m of marks) {
      if (!m.isConnected) marks.delete(m);
      else {
        m.setAttribute('aria-expanded', String(on));
        m.setAttribute('aria-controls', wide.matches ? rail.id : drawer.id);
      }
    }
  };
  const setRail = (on: boolean) => {
    host.toggleAttribute('data-rail-open', on);
    remember(slug(), on);
    sync();
    // The rail was `display: none` until now, so its box could not be
    // scrolled to where you are; it can now.
    if (on) ctl()?.paint(false);
  };
  page.on(wide, 'change', sync);

  rail.querySelector('[data-lfr-fold]')?.addEventListener('click', () => {
    setRail(false);
    // Focus was on the fold, which has just gone; send it to the icon that
    // opened the rail rather than letting it fall to the page.
    [...marks].find((m) => m.isConnected)?.focus({ preventScroll: true });
  });
  rail.querySelector('[data-lfr-start]')?.addEventListener('click', start);

  wireSheetDismiss(drawer, () => void closeWithExit(drawer));
  /*
    Escape in the find field with a term in it clears the term and leaves the
    sheet open — the same two halves as the writing sheet's field. The field's
    keydown has already cleared it (`ReaderFind`); this stops the dialog's own
    `cancel` from also closing it. Capture phase at the target, so it runs
    before `wireSheetDismiss`'s listener.
  */
  drawer.addEventListener(
    'cancel',
    (e) => {
      if (!find()?.swallowedEscape) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    { capture: true },
  );
  /*
    A row, a result or the work's name in the phone's sheet: the sheet goes,
    THEN the move. ⚠ NOT BOTH AT ONCE. Closing a dialog returns focus to what opened it
    — the icon under the title — and a jump that had already focused its
    heading would lose that focus, and could be scrolled back toward the icon.
    In the CAPTURE phase on the dialog, so the list's own handler never hears
    it; a triangle still only opens a branch.
  */
  drawer.addEventListener(
    'click',
    async (e) => {
      const t = e.target as Element;
      const item = t.closest<HTMLElement>('.lf-item');
      const hit = t.closest<HTMLElement>('.lf-hit');
      const begin = t.closest('[data-lfr-start]');
      if (!item && !hit && !begin) return;
      e.stopPropagation();
      await closeWithExit(drawer);
      if (item) void ctl()?.go(Number(item.dataset.i));
      else if (hit) find()?.go(Number(hit.dataset.n));
      else start();
    },
    { capture: true },
  );

  const press = () => {
    if (wide.matches) {
      const on = !host.hasAttribute('data-rail-open');
      setRail(on);
      /*
        ⚠ FOCUS GOES INTO THE RAIL, ONTO WHERE YOU ARE. Found in the lab's
        2026-12-05 review: the rail comes BEFORE the text in the page, so with
        focus left on the icon, Tab walked on into the article and the rail was
        reachable only backwards. The phone's sheet takes focus because a
        dialog does; the rail does too. From a mouse click this draws no ring —
        `:focus-visible` follows the last input, and that was a pointer.
      */
      if (on) {
        const row =
          rail.querySelector<HTMLElement>('.lf-row:not([hidden]) .lf-item[aria-current]') ??
          rail.querySelector<HTMLElement>('.lf-row:not([hidden]) .lf-item');
        row?.focus({ preventScroll: true });
      }
      return;
    }
    openDialog(drawer);
    ctl()?.paint(false);
  };

  return {
    add(mark) {
      if (marks.has(mark)) return;
      marks.add(mark);
      mark.addEventListener('click', press);
      sync();
    },
    restore(on) {
      host.toggleAttribute('data-rail-open', on);
      sync();
    },
  };
}

/**
 * The work's name at the head of the contents — the way to its beginning. The
 * article's h1 for a piece read whole; a book's own title on any of its pages,
 * whose h1 is the chapter.
 */
function nameWork(roots: HTMLElement[], title: string): void {
  const name = title.replace(/\s+/g, ' ').trim();
  for (const r of roots) {
    const b = r.querySelector('[data-lfr-start]');
    if (b) b.textContent = name;
  }
}

/**
 * The article's text — `.reading`. ⚠ A PAGE CAN HAVE NONE: a chapter whose
 * heading is followed straight by the next one is a title and nothing else
 * (PostArticle renders no `.reading` for an empty body), and its contents are
 * then the only way on, so they must still work. An empty stand-in has no
 * headings to pair, which is exactly what that page has.
 */
const textOf = (article: Element | null | undefined): HTMLElement | null =>
  article ? (article.querySelector<HTMLElement>(':scope > .reading') ?? document.createElement('div')) : null;

/** The icon PostArticle rendered, when this piece has contents. */
const markOf = (article: Element | null | undefined) =>
  article?.querySelector<HTMLButtonElement>(':scope > h1 + div [data-contents]') ?? null;

// ── A book read a chapter per page ───────────────────────────────────────────

/** What the article carries for its contents (`data-book`, PostArticle), or null for a piece read whole. */
function bookOf(article: Element): BookData | null {
  const raw = (article as HTMLElement).dataset.book;
  if (!raw) return null;
  try {
    return JSON.parse(raw) as BookData;
  } catch {
    return null;
  }
}

/** A book's top-level row for page `ch` — the chapter's own heading, which is its page's title. */
function chapterRow(book: BookData, ch: number): OutlineRow | undefined {
  return book.rows.find((r) => r.ch === ch && r.level === book.top);
}

/**
 * Every page's text, for find (`/blog/<work>/pages.json`): fetched once per
 * work and visit — on the first search, or the first focus of the field — and
 * asked again if it failed. Parsed inert; only its text is ever read.
 */
const pagesOf = new Map<string, Promise<Element[]>>();
function pages(work: string): Promise<Element[]> {
  let p = pagesOf.get(work);
  if (!p) {
    p = fetch(`/blog/${encodeURIComponent(work)}/pages.json`, { headers: { Accept: 'application/json' } })
      .then((res) => {
        if (!res.ok) throw new Error(`pages.json: ${res.status}`);
        return res.json() as Promise<{ pages: string[] }>;
      })
      .then(({ pages }) => pages.map((html) => new DOMParser().parseFromString(html, 'text/html').body));
    pagesOf.set(work, p);
    p.catch(() => pagesOf.delete(work));
  }
  return p;
}

/** The find field, count and results in a rail or a phone's sheet of contents. */
function findUIs(...roots: HTMLElement[]): FindUI[] {
  return roots.flatMap((root) => {
    const field = root.querySelector<HTMLInputElement>('[data-lfr-find]');
    const clear = root.querySelector<HTMLButtonElement>('[data-lfr-find-clear]');
    const count = root.querySelector<HTMLElement>('[data-lfr-find-count]');
    const hits = root.querySelector<HTMLElement>('[data-lfr-hits]');
    return field && clear && count && hits ? [{ root, field, clear, count, hits }] : [];
  });
}

/**
 * Find carried across a turn of the PAGE: the term and which of the new
 * page's matches to show. In the history entry the turn makes (`navigate`'s
 * `state`), not the address — a link someone copies should not carry
 * another reader's search — and taken off it once read, so a reload or a
 * later Back does not search again.
 */
interface FindArrival {
  q: string;
  qi: number;
}
function takeFindArrival(): FindArrival | null {
  const st = history.state as { lfrFind?: FindArrival } | null;
  const f = st?.lfrFind;
  if (!f) return null;
  history.replaceState({ ...st, lfrFind: undefined }, '');
  return typeof f.q === 'string' ? f : null;
}

// ── The permalink ────────────────────────────────────────────────────────────
export function bootPageContents(page: PageScope): void {
  const host = document.querySelector<HTMLElement>('[data-contents-host]');
  const rail = document.getElementById('lfr-rail-page');
  const drawer = document.getElementById('lfr-drawer-page') as HTMLDialogElement | null;
  const article = host?.querySelector('article.post-article');
  const reading = textOf(article);
  const mark = markOf(article);
  const slug = host?.dataset.contentsHost ?? '';
  if (!host || !rail || !drawer || !article || !reading || !mark || !slug) return;

  const siteBar = document.querySelector<HTMLElement>('.site-bar');
  const surface: Surface = {
    scroller: document.scrollingElement as HTMLElement,
    events: window,
    viewTop: () => siteBar?.getBoundingClientRect().bottom ?? 0,
    viewBottom: () => window.innerHeight,
  };
  const lists = [rail, drawer].map((r) => r.querySelector<HTMLElement>('[data-lfr-list]')!);
  const book = bookOf(article);
  /*
    A row on another page of the book: that page, at that heading — or at its
    top, for the chapter's own row. A section link someone ARRIVED with that
    names another page (shared when the work was read whole, or from its
    first page) replaces this history entry rather than adding one, so Back
    leaves the book instead of returning to a page they never saw.
  */
  let arriving = false;
  const elsewhere = (row: OutlineRow) => {
    if (!book) return;
    // By slug: the outline hands back its own copy of the row.
    const own = chapterRow(book, row.ch)?.slug === row.slug;
    void navigate(`${book.paths[row.ch]}${own ? '' : `#${row.slug}`}`, { history: arriving ? 'replace' : 'auto' });
  };
  const ctl = book
    ? new ReadingOutline(
        surface,
        reading,
        book.rows,
        book.ch,
        lists,
        elsewhere,
        article.querySelector<HTMLElement>(':scope > h1'),
      )
    : new ReadingOutline(surface, reading, rowsOf(reading), -1, lists, () => {});
  page.cleanup(() => ctl.destroy());
  anchors(ctl, document.body, book ? book.paths[book.ch] : `/blog/${encodeURIComponent(slug)}`);

  // Find across the book — a chapter per page only (ContentsFind).
  const uis = book ? findUIs(rail, drawer) : [];
  const finder =
    book && uis.length
      ? new ReaderFind(uis, {
          rows: book.rows,
          top: book.top,
          index: () => pages(slug),
          ch: () => book.ch,
          outline: () => ctl,
          surface,
          turn: (k, q, qi) => void navigate(book.paths[k], { state: { lfrFind: { q, qi } satisfies FindArrival } }),
        })
      : null;
  if (finder) page.cleanup(() => finder.destroy());

  const contents = wireContents(
    page,
    host,
    rail,
    drawer,
    () => ctl,
    () => slug,
    // The beginning: the book's first page, from any other.
    () => (book && book.ch > 0 ? void navigate(book.paths[0]) : void glide(surface.scroller, 0)),
    () => finder,
  );
  contents.restore(remembered(slug));
  contents.add(mark);
  // Two frames: past the first paint, so a remembered rail is not animated in.
  requestAnimationFrame(() => requestAnimationFrame(() => host.setAttribute('data-settled', '')));

  /*
    Where to land, once the fonts have settled the layout: a match found from
    another page of the book (the find that turned here), or a section link
    someone ARRIVED with. For the second the browser has already scrolled to
    the id (and `scroll-margin-top` cleared the bar); this lands it again,
    marks the row and focuses the heading.
  */
  const found = finder ? takeFindArrival() : null;
  const h = decodeURIComponent(location.hash.slice(1));
  if (found || h)
    void document.fonts.ready.then(() => {
      if (found) return finder?.arrive(found.q, found.qi);
      arriving = true;
      ctl.goToSlug(h, true);
      arriving = false;
    });
}

// ── The reading sheet ────────────────────────────────────────────────────────
export function bootSheetContents(page: PageScope): void {
  const dialog = document.getElementById('site-reader') as HTMLDialogElement | null;
  const inner = dialog?.querySelector<HTMLElement>('.reader-inner');
  const scroller = dialog?.querySelector<HTMLElement>('.reader-scroll');
  const readerTop = dialog?.querySelector<HTMLElement>('.reader-top');
  const rail = document.getElementById('lfr-rail-sheet');
  const drawer = document.getElementById('lfr-drawer-sheet') as HTMLDialogElement | null;
  if (!dialog || !inner || !scroller || !readerTop || !rail || !drawer) return;

  const surface: Surface = {
    scroller,
    events: scroller,
    viewTop: () => readerTop.getBoundingClientRect().bottom,
    viewBottom: () => scroller.getBoundingClientRect().bottom,
  };
  const lists = [rail, drawer].map((r) => r.querySelector<HTMLElement>('[data-lfr-list]')!);
  const uis = findUIs(rail, drawer);
  /*
    What the sheet is showing. `data-reader-slug` names the PAGE — a book read
    a chapter per page is `work` on its first page and `work/chapter` on the
    rest (Reader.astro) — while the rail is remembered, and find's index
    fetched, once per WORK.
  */
  let book: BookData | null = null;
  let work = '';
  let ctl: ReadingOutline | null = null;
  let finder: ReaderFind | null = null;
  /** After a turn from the contents: the heading to land on once the page is in. */
  let pendingHeading: string | null = null;
  /** After a turn from find: the match to show once the page is in. */
  let pendingFind: FindArrival | null = null;

  /*
    Turn the sheet to page `k`. The Reader does it (`reader:turn`), as it does
    every move inside an open sheet; the page arrives as a new article, and
    `rebuild` below picks up what this left pending.
  */
  const turn = (k: number) => {
    if (!book) return;
    document.dispatchEvent(new CustomEvent('reader:turn', { detail: book.reads[k] }));
  };
  const contents = wireContents(
    page,
    dialog,
    rail,
    drawer,
    () => ctl,
    () => work,
    () => (book && book.ch > 0 ? turn(0) : void glide(scroller, 0)),
    () => finder,
  );

  /*
    The sheet's content is replaced on every open, hop and turn
    (`inner.replaceChildren`), so the outline is rebuilt whenever it is — and
    torn down when the new content has no contents (a quote, a short essay),
    which also folds the rail away without forgetting it: the next long piece
    remembers its own. Observing `childList` on `.reader-inner` only: the `#`
    anchors go in DEEPER than that, so adding them cannot retrigger this.

    The observer fires as a microtask, after `open()` has finished its
    synchronous work — so `data-reader-slug` already names the new page.
  */
  const rebuild = () => {
    ctl?.destroy();
    ctl = null;
    const article = inner.querySelector('article.post-article');
    const reading = textOf(article);
    const mark = markOf(article);
    const was = work;
    book = article ? bookOf(article) : null;
    work = book ? book.reads[0] : (dialog.dataset.readerSlug ?? '');
    // Find lives as long as the book does: a turn keeps the results; another
    // piece (or none) ends them.
    if (finder && (!book || work !== was)) {
      finder.destroy();
      finder = null;
    }
    showBookParts(book);
    if (!article || !reading || !mark) {
      contents.restore(false);
      return;
    }
    nameWork([rail, drawer], book?.title ?? article.querySelector(':scope > h1')?.textContent ?? '');
    inner.setAttribute('data-lf-flashhost', '');
    // The rail first, so the outline's first paint can scroll its box.
    contents.restore(remembered(work));
    const b = book;
    ctl = b
      ? new ReadingOutline(
          surface,
          reading,
          b.rows,
          b.ch,
          lists,
          (row) => {
            // Another page: turn to it — then the section, once it is in.
            pendingHeading = chapterRow(b, row.ch)?.slug === row.slug ? null : row.slug;
            turn(row.ch);
          },
          article.querySelector<HTMLElement>(':scope > h1'),
        )
      : new ReadingOutline(surface, reading, rowsOf(reading), -1, lists, () => {});
    // A link that is the page's own address, never the sheet's (`anchors`).
    anchors(ctl, dialog, b ? b.paths[b.ch] : `/blog/${encodeURIComponent(work)}`);
    contents.add(mark);

    if (b && !finder && uis.length) {
      finder = new ReaderFind(uis, {
        rows: b.rows,
        top: b.top,
        index: () => pages(work),
        ch: () => book?.ch ?? 0,
        outline: () => ctl,
        surface,
        turn: (k, q, qi) => {
          pendingFind = { q, qi };
          turn(k);
        },
      });
    }
    const here = ctl;
    if (pendingHeading) {
      const s = pendingHeading;
      pendingHeading = null;
      requestAnimationFrame(() => here.goToSlug(s, true));
    }
    // Find: a match on this new page, or — after a turn of any other kind —
    // the same results, with this page's marks painted.
    if (pendingFind && finder) {
      const f = pendingFind;
      pendingFind = null;
      const fd = finder;
      requestAnimationFrame(() => fd.arrive(f.q, f.qi));
    } else finder?.refresh();
  };

  /** The total and the find are a book's (ContentsRail · `sheet`): shown for one, hidden otherwise. */
  function showBookParts(b: BookData | null): void {
    for (const root of [rail, drawer]) {
      if (!root) continue;
      const total = root.querySelector<HTMLElement>('.lfr-total');
      if (total) {
        total.textContent = b?.total ?? '';
        total.hidden = !b;
      }
      const box = root.querySelector<HTMLElement>('[data-lfr-findbox]');
      if (box) box.hidden = !b;
    }
  }

  const mo = new MutationObserver(rebuild);
  mo.observe(inner, { childList: true });
  page.cleanup(() => {
    mo.disconnect();
    ctl?.destroy();
    finder?.destroy();
  });
  if (inner.querySelector('article.post-article')) rebuild();
}
