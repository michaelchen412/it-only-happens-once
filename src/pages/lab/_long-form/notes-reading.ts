// Notes and citations on the READING bench — the browser's half (plan 47 ·
// step 5). The server's half (`apparatus.ts`) left marks the shipped sanitizer
// allows — `<sup><a href="#lfn-3">3</a></sup>`, `(<a href="#lfc-2">Godin
// n.d.</a>)` — and an end matter section; this makes them open, one of three
// ways, so the three can be compared on the same text:
//
//   POPOVER · the mark opens the note where it is, in the site's `Reveal`
//             register (the words — here the numeral — are the control; the
//             box opens in the top layer). Nothing is added to the margin.
//   MARGIN  · the notes sit beside their lines, where there is room for them
//             (the Tufte page); where there is not, a phone or a narrow
//             window, they are popovers.
//   END     · the mark is a link to the Notes at the back, which link back.
//             ⚠ Where the notes are on another page — a book read a chapter
//             per page keeps them on its last — a jump would be a page turn
//             per note, so those marks open as popovers instead. That is a
//             finding about END, not a bug in it.
//
// Whatever the style, the Notes list is the end matter, and its entries carry
// ids and a way back to their marks.
//
// AND IT MAY BE FOLDED. ADR 0023 kept the end of a read quiet — it rejected
// *"long, extended sections at the bottom"* for the related list — and a
// book's forty notes are exactly that. So the bench compares the notes written
// out with the notes folded behind one line. Folded is CSS on the end matter's
// siblings, never a wrapper: the outline pairs its rows with the `.reading`'s
// own child headings, and the Notes heading has to stay one of them.

export type NoteStyle = 'popover' | 'margin' | 'end';

export interface NotesData {
  style: NoteStyle;
  /** Notes and Sources written out at the foot, or folded behind one line. */
  foot: 'open' | 'folded';
  /** Note n's HTML at [n - 1]. */
  notes: string[];
  /** Author–date citation i's full reference, HTML, at [i - 1]. */
  cites: string[];
  /** Author–date citation i's entry in Sources (1-based, 0 = none), at [i - 1]. */
  citeSources: number[];
}

const NOTE = /^#lfn-(\d+)$/;
const CITE = /^#lfc-(\d+)$/;

/** A `Reveal` host (Reveal.astro's markup, paired by `initReveal`) around `trigger`'s words. */
function reveal(cls: string, label: string, words: string, html: string, attrs: Record<string, string>) {
  const host = document.createElement('span');
  host.className = `rv ${cls}`;
  host.setAttribute('data-rv', '');
  for (const [k, v] of Object.entries(attrs)) host.setAttribute(k, v);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'rv__trigger';
  button.setAttribute('aria-label', label);
  button.textContent = words;
  const pop = document.createElement('span');
  pop.className = 'rv__pop rv__pop--wide lfn-pop';
  pop.setAttribute('popover', 'auto');
  pop.innerHTML = html;
  host.append(button, pop);
  return host;
}

/** The Notes list (and Sources) at the back of `root`, by the headings `apparatus.ts` wrote. */
function endLists(root: ParentNode) {
  const heads = [...root.querySelectorAll<HTMLElement>('.reading :is(h1,h2,h3,h4,h5,h6)')];
  const after = (h: HTMLElement | undefined, tag: string) => {
    const next = h?.nextElementSibling;
    return next?.tagName === tag ? (next as HTMLElement) : null;
  };
  const notesHead = heads.findLast((h) => /^Notes\b/.test(h.textContent?.trim() ?? ''));
  const sourcesHead = heads.findLast((h) => /^Sources\b/.test(h.textContent?.trim() ?? ''));
  return { notesHead, notes: after(notesHead, 'OL'), sources: after(sourcesHead, 'UL') };
}

/**
 * Make every mark in `root` open as `data.style` asks. `root` is the page's
 * article, or a Reader `<template>`'s content — converted once, before any
 * clone, so the sheet's copies arrive converted and `Reveal` pairs them as
 * they land.
 */
export function enhanceNotes(root: ParentNode, data: NotesData) {
  const { notes, sources } = endLists(root);
  notes?.querySelectorAll(':scope > li').forEach((li, k) => {
    li.id = `lfn-${k + 1}`;
    const back = document.createElement('a');
    back.href = `#lfn-ref-${k + 1}`;
    back.className = 'lfn-back';
    back.setAttribute('aria-label', `Back to note ${k + 1} in the text`);
    back.textContent = '↩';
    li.append(' ', back);
  });
  sources?.querySelectorAll(':scope > li').forEach((li, k) => (li.id = `lfs-${k + 1}`));
  if (data.foot === 'folded') fold(root);

  root.querySelectorAll<HTMLAnchorElement>('.reading a[href^="#lfn-"], .reading a[href^="#lfc-"]').forEach((a) => {
    const href = a.getAttribute('href') ?? '';
    const n = NOTE.exec(href);
    const c = CITE.exec(href);
    if (!n && !c) return;
    const k = Number((n ?? c)![1]);
    // The mark is IN the text, never in the end list's own back-links.
    if (a.closest('li[id^="lfn-"], li[id^="lfs-"]')) return;

    const target = n ? `lfn-${k}` : `lfs-${data.citeSources[k - 1] ?? 0}`;
    const reachable = !!root.querySelector(`#${target}`);
    if (data.style === 'end' && reachable) {
      a.id = n ? `lfn-ref-${k}` : `lfc-ref-${k}`;
      a.href = `#${target}`;
      a.classList.add('lfn-jump');
      return;
    }
    const html = n ? notes_(data, k) : (data.cites[k - 1] ?? '');
    if (n) {
      const sup = a.parentElement?.tagName === 'SUP' ? a.parentElement : a;
      const host = reveal('lfn', `Note ${k}`, String(k), `<span class="lfn-pop-n">${k}</span> ${html}`, {
        'data-lfn': String(k),
        id: `lfn-ref-${k}`,
      });
      sup.replaceWith(host);
    } else {
      const host = reveal('lfc', `Source: ${a.textContent}`, a.textContent ?? '', html, { 'data-lfc': String(k) });
      a.replaceWith(host);
      embrace(host);
    }
  });
}
const notes_ = (data: NotesData, n: number) => data.notes[n - 1] ?? '';

/**
 * An author–date citation's brackets belong to it. The server writes them
 * outside the link — `(<a>Orr n.d., p. 41</a>)` — and once the link is an
 * inline-block button the line may break between "(" and the button, leaving
 * a bracket hanging at a line's end (measured: "came from (" / "Orr n.d.,
 * p. 41)."). So the brackets move into the host, outside the button (only the
 * words are the control), and the host does not wrap.
 */
function embrace(host: HTMLElement) {
  const before = host.previousSibling;
  const after = host.nextSibling;
  if (before?.nodeType !== Node.TEXT_NODE || !before.textContent?.endsWith('(')) return;
  if (after?.nodeType !== Node.TEXT_NODE || !after.textContent?.startsWith(')')) return;
  before.textContent = before.textContent.slice(0, -1);
  after.textContent = after.textContent.slice(1);
  host.prepend('(');
  host.querySelector('.rv__pop')!.before(')');
}

/**
 * FOLDED: the end matter's heading stays, with a button that says what is
 * behind it; everything after it is hidden until pressed. A jump to a note
 * (END) or a row in the contents unfolds it first. The button is wired by
 * delegation (`wireFolds`), because the sheet shows clones of a template and
 * a clone keeps no listeners.
 */
function fold(root: ParentNode) {
  const { notesHead, notes, sources } = endLists(root);
  const head =
    notesHead ??
    [...root.querySelectorAll<HTMLElement>('.reading > :is(h1,h2,h3,h4,h5,h6)')].findLast((h) =>
      /^Sources\b/.test(h.textContent?.trim() ?? ''),
    );
  const reading = head?.parentElement;
  if (!head || !reading?.classList.contains('reading')) return;
  const count = (n: number, one: string) => (n ? `${n} ${one}${n === 1 ? '' : 's'}` : '');
  const what = [count(notes?.children.length ?? 0, 'note'), count(sources?.children.length ?? 0, 'source')]
    .filter(Boolean)
    .join(' and ');
  head.classList.add('lfn-end-head');
  reading.classList.add('lfn-folded');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'lfn-fold-btn';
  btn.setAttribute('aria-expanded', 'false');
  btn.textContent = `Show the ${what}`;
  head.after(btn);
}

/** Unfold the end matter that holds `el`, if it is folded. */
export function unfold(el: Element | null) {
  const reading = el?.closest('.reading.lfn-folded');
  if (!reading || reading.classList.contains('lfn-open')) return;
  reading.classList.add('lfn-open');
  reading.querySelector('.lfn-fold-btn')?.setAttribute('aria-expanded', 'true');
}

/** The fold buttons and END's jumps, for this document and every clone in it. */
export function wireFolds(): () => void {
  const onClick = (e: Event) => {
    const t = e.target as HTMLElement;
    const btn = t.closest<HTMLButtonElement>('.lfn-fold-btn');
    if (btn) {
      const open = btn.closest('.reading')?.classList.toggle('lfn-open') ?? false;
      btn.setAttribute('aria-expanded', String(open));
      return;
    }
    // A jump to a note: unfold its list before the browser scrolls to it.
    const jump = t.closest<HTMLAnchorElement>('a.lfn-jump, a[href^="#lfn-"], a[href^="#lfs-"]');
    const id = jump?.getAttribute('href')?.slice(1);
    if (id) unfold(jump!.ownerDocument.getElementById(id));
  };
  document.addEventListener('click', onClick, true);
  return () => document.removeEventListener('click', onClick, true);
}

/**
 * MARGIN: each note beside the line its mark is on, stacked so none overlaps
 * the one above. Only where the column has room on its right; otherwise the
 * marks stay popovers (they already are — margin is popover plus this).
 * Re-laid on any resize of the column or the window (the contents rail
 * opening moves the column), and when the sheet swaps its content.
 */
export function mountMargin(host: HTMLElement, data: NotesData): () => void {
  const ROOM = 17 * 16; // a 15rem note and its gutter
  let frame = 0;
  const layer = document.createElement('div');
  layer.className = 'lfn-margin';
  layer.setAttribute('aria-hidden', 'true'); // the popover is the accessible path; this is its view
  host.append(layer);

  const lay = () => {
    frame = 0;
    layer.replaceChildren();
    const box = host.getBoundingClientRect();
    const scroller = host.closest('.reader-scroll') ?? document.documentElement;
    const room = scroller.getBoundingClientRect().right - box.right;
    const on = room >= ROOM;
    host.classList.toggle('lfn-margin-on', on);
    if (!on) return;
    let floor = -Infinity;
    host.querySelectorAll<HTMLElement>('.lfn[data-lfn]').forEach((mark) => {
      const n = Number(mark.dataset.lfn);
      const side = document.createElement('aside');
      side.className = 'lfn-side';
      side.dataset.lfnSide = String(n);
      side.innerHTML = `<span class="lfn-side-n">${n}</span> ${notes_(data, n)}`;
      layer.append(side);
      const top = Math.max(mark.getBoundingClientRect().top - box.top, floor);
      side.style.top = `${top}px`;
      floor = top + side.offsetHeight + 12;
    });
  };
  const queue = () => {
    if (!frame) frame = requestAnimationFrame(lay);
  };
  const ro = new ResizeObserver(queue);
  ro.observe(host);
  window.addEventListener('resize', queue, { passive: true });
  void document.fonts?.ready.then(queue);

  // A mark beside its note: pressing it points at the note instead of opening
  // a second copy of it, and the two light together on hover.
  const sideOf = (t: EventTarget | null) => {
    const mark = (t as HTMLElement | null)?.closest<HTMLElement>('.lfn[data-lfn]');
    return mark ? layer.querySelector<HTMLElement>(`[data-lfn-side="${mark.dataset.lfn}"]`) : null;
  };
  const onClick = (e: Event) => {
    if (!host.classList.contains('lfn-margin-on')) return;
    const side = sideOf(e.target);
    if (!side) return;
    e.preventDefault(); // cancels the trigger's popover toggle
    side.classList.remove('lfn-flash');
    void side.offsetWidth;
    side.classList.add('lfn-flash');
  };
  const onOver = (e: Event) => {
    layer.querySelectorAll('.lfn-lit').forEach((s) => s.classList.remove('lfn-lit'));
    sideOf(e.target)?.classList.add('lfn-lit');
  };
  host.addEventListener('click', onClick, true);
  host.addEventListener('pointerover', onOver);
  queue();
  return () => {
    cancelAnimationFrame(frame);
    ro.disconnect();
    window.removeEventListener('resize', queue);
    host.removeEventListener('click', onClick, true);
    host.removeEventListener('pointerover', onOver);
    host.classList.remove('lfn-margin-on');
    layer.remove();
  };
}
