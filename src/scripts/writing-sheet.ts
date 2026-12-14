// Client logic for the WritingSheet drawer (components/admin/WritingSheet.astro).
// TipTap (WYSIWYG → Markdown, ADR-0006), continuous autosave for drafts,
// explicit save for published pieces, the publish/details dialog, and the
// constellations tab. Kept out of the .astro file so the markup stays legible
// — the same split as admin-list.ts and fragment-panel.ts.
//
// ONLINE-FIRST, deliberately (ADR-0010). This sheet briefly had an IndexedDB
// outbox that queued edits offline and drained them later; it was removed on
// 2026-07-30. A save that can't reach the server is a save that didn't happen,
// and the UI says so plainly rather than implying a safety net that iOS can't
// honour (Safari has no Background Sync, so a queue could only ever drain
// while the app was open anyway).
//
// What survives from that work, because it is NOT offline machinery:
// `base_updated_at` optimistic concurrency. Two tabs — or a stale tab on one
// device against an edit made on another — used to overwrite each other
// silently. Now the second save is rejected as a CONFLICT and the human is
// offered "keep both".
//
// Crash safety for published pieces is now handled server-side by plan 07's
// draft versions: a published piece still never autosaves to the LIVE row, but
// its edits are written to `fragment_versions` on the same debounce a draft
// uses. So the words survive a crash without the public site changing under a
// reader — and every prompt below can finally say where they went.
//
// ════════════════════════════════════════════════════════════════════════════
// THE MAP. ~1,100 lines, twenty `// ---- ` markers, five concerns. Read this
// before deciding where a change goes; the markers are fine-grained enough to
// hide which of them belong together.
//
// ⚠ IT NAMES MARKERS RATHER THAN LINE NUMBERS, and that is not fussiness — the
// first draft of this header used line numbers and invalidated all five of them
// the moment it was inserted, by shifting the file down 52 lines. A line number
// in a comment is a fact with a very short half-life. `grep -n '^// ---- '` is
// the index; these are its groupings.
//
//   1. THE EDITOR         `TipTap editor` → `live signals`
//                         Mount, toolbar, link/alt dialogs, the status
//                         indicator, live word/minute counts.
//   2. THE FORM           `publish-state bar toggle` → `date override`
//                         Dirty tracking, the ⋯ menu, auto-slug, the
//                         local-time date round-trip.
//   3. ⚠ NEVER LOSE PROSE `edits: autosave…` → `second-tab guard`
//                         Autosave/debounce · `save`/`doSave`/`buildFields` ·
//                         conflict resolution (`saveAsCopy`, `handleConflict`)
//                         · the edit lock. THE HARD THIRD — see below.
//   4. THE TABS           `constellation membership` → `draft versions`
//                         Each delegates to its own module and is thin here.
//   5. THE LIFECYCLE      `opening` → end
//                         Opening, populating, closing, the publish dialog,
//                         note→draft, the published explicit-save path,
//                         proofreading, the outline, and the event triggers.
//
// ⚠ REGION 3 IS THE ONLY PART THAT IS ACTUALLY HARD, and it is one story told
// in three places rather than three features: a save must never silently lose
// words. Autosave decides WHEN to write, the conflict path decides what happens
// when someone else already did, and the edit lock decides who is allowed to.
// They share module-scoped mutable state (`dirty`, `baseUpdatedAt`, the debounce
// timer, the lock), which is exactly why the file has resisted being split —
// the state is the coupling, not the line count. A change to any one of the
// three wants the other two read first.
//
// ⚠ THIS FILE IS NOT GETTING SPLIT, AND THAT IS A DECISION (plan 31 §6,
// 2026-08-10) RATHER THAN AN OMISSION. Five plans in a row wrote some version
// of "writing-sheet.ts is too long and is nobody's piece" — 00 deferred it to
// "whichever of 15/16 lands second"; both landed and neither split it; 16 wrote
// "it is now nobody's piece, which is how a thing never gets done"; the tracks
// table then assigned it to Track D, which never started. `45944b1` did take it
// 1,268 → 954 by lifting out `writing-proofread.ts` and
// `writing-publish-dialog.ts`, and deliberately left the state machine.
//
// The pattern is the finding: every attempt attached the split to a sitting
// that was really about something else, and the something else won. So the
// choice was made explicitly — 953 lines with a stated internal order is not a
// defect, and a split of region 3 is genuine risk (module-scoped state behind a
// new interface) on the one file where GROUND-RULES' "compiling is not
// verifying" has already been paid for twice. **If a future session wants to
// split it, that is fine — but it must be that sitting's whole job, not a
// tidy-up inside another one.** What is not acceptable is a sixth plan writing
// the paragraph again.
// ════════════════════════════════════════════════════════════════════════════
import { mountRichEditor } from './rich-editor';
import { wireAltDialog } from './alt-dialog';
import { uploadImage } from './upload';
import { actions } from 'astro:actions';
import { slugify } from '../lib/slug';
import { countWords, minutesForWords } from '../lib/reading';
import { formatActionError, nowTime } from './action-error';
import { confirmDialog } from './confirm-dialog';
import { corpusDebt } from './fragments-changed';
import { wireConstellationPicker } from './constellation-picker';
import { readIntent } from './open-editor';
import { wireSheetTabs } from './sheet-tabs';
import { wireVersionsPanel } from './versions-panel';
import { wireMusicPanel, type PieceMusic } from './music-panel';
import { wireAddMenu } from './fragment-panel';
import { wireProofread } from './writing-proofread';
import { wireWritingOutline, type ReaderFormat } from './writing-outline';
import { wirePublishDialog } from './writing-publish-dialog';
import { setText } from './quiet-dom';
import { closeWithExit, openDialog } from './dialog-close';
import { wireSheetDismiss } from './sheet-dismiss';
import { onPage } from './page';
import { apparatusNodes, redrawChips } from './editor-apparatus';
import { citeStore, wireCiteSheet, type CiteSheet } from './cite-sheet';
import { wireNoteDialog, type NoteDialog } from './note-dialog';
import type { CiteLibrary } from '../lib/cite-works';
import { missingFacts, type LibraryWork } from '../lib/work-types';

/*
  ⚠ EVERY ARRIVAL, NOT ONCE (plan 24 · §9). Under `<ClientRouter />` a module
  runs once per DOCUMENT, and the first visit to a room hides that completely —
  Astro executes scripts that are new to the page, so walking in the first time
  works. Walk out and back and nothing re-runs, and every control below is bound
  to an element that was thrown away. `scripts/page.ts` has the full account,
  including why `document` listeners must go through `page.on`.
*/
onPage((page) => {
  const sheet = document.getElementById('wsheet') as HTMLDialogElement;
  const form = document.getElementById('ws-form') as HTMLFormElement;
  const idField = form.elements.namedItem('id') as HTMLInputElement;
  const bodyField = document.getElementById('ws-body-field') as HTMLInputElement;
  const titleField = form.elements.namedItem('title') as HTMLInputElement;
  const slugField = document.getElementById('slug-field') as HTMLInputElement;
  const excerptField = document.getElementById('excerpt-field') as HTMLTextAreaElement;
  const jsError = document.getElementById('ws-error') as HTMLParagraphElement;
  const spinner = document.getElementById('ws-spinner') as HTMLElement;
  const statusText = document.getElementById('ws-status-text') as HTMLElement;

  /**
   * A class, not `hidden` (docs/plans/16 · Piece 1). app.css hides the spinner
   * with `visibility`, so its box survives — `hidden` handed ~1rem of the command
   * row back and took it again on every autosave, which on a draft is every 1.2
   * seconds for as long as you keep writing. It was the worst of the five shifts
   * precisely because it was the one on a timer.
   */
  const setSpinner = (on: boolean) => spinner.classList.toggle('is-on', on);

  form.addEventListener('submit', (e) => e.preventDefault()); // no implicit submit

  // ---- TipTap editor (WYSIWYG → Markdown) + toolbar + link/alt dialogs ----
  const askAlt = wireAltDialog(document.getElementById('ws-alt-dialog') as HTMLDialogElement);

  /*
    Notes and citations (ADR 0048; plan 47 · C3). The Library came with the
    page (`WritingSheet.astro`); the chips read it by key, and the citing
    sheet keeps it current as it saves a work. The sheets are wired once the
    editor exists — the nodes call them through these two names.
  */
  const store = citeStore(
    JSON.parse(document.getElementById('ws-cite-library')?.textContent || '{}') as CiteLibrary & { failed: boolean },
  );
  let cite: CiteSheet | null = null;
  let notes: NoteDialog | null = null;

  const {
    editor,
    getMarkdown: editorMarkdown,
    proofread: marks,
  } = mountRichEditor({
    // The composer is the only editor that asks for this — the capture box, the
    // notes room and the About builder's two bodies all mount the same function and
    // get none of it (docs/plans/22 · Piece 4). *Said "the interest notes" until
    // 2026-08-07; that editor was removed with ADR-0020.*
    proofread: true,
    editorEl: document.getElementById('ws-editor')!,
    toolbarRoot: sheet.querySelector('[role="toolbar"]') as HTMLElement,
    linkDialog: document.getElementById('ws-link-dialog') as HTMLDialogElement,
    placeholder: 'Start writing…',
    content: '',
    ariaLabel: 'Article body',
    // `^[…]` and `[@…]` as chips: typed, from the toolbar, or opened by a click.
    extensions: apparatusNodes({
      works: store.byKey,
      onEdit: (kind, pos) => (kind === 'note' ? notes?.open(pos) : cite?.open(editor, pos)),
      onCite: () => cite?.open(editor, null),
      onNote: () => notes?.open(null),
    }),
    // Images (docs/plans/03). Files are keyed on the FRAGMENT ID, not the slug:
    // ids are minted client-side before the row exists, so this works on a piece
    // that has never been saved, and a later rename never moves the files.
    images: {
      upload: async (file) =>
        // `embedUrl`, not `url`: the markdown carries the image's own size so
        // the public page can reserve its box and offer a srcset (plan 43 §5).
        (await uploadImage(file, { pathFor: (hash, ext) => `essays/${idField.value}/${hash}.${ext}` })).embedUrl,
      askAlt,
      onStatus: (m) => (m ? setStatusNote(m) : restStatus()),
      onError: (m) => {
        jsError.textContent = m;
        jsError.hidden = false;
      },
    },
  });

  /*
    ⚠ THE WHOLE PIECE, WHATEVER THE EDITOR HOLDS. A long piece read a chapter
    at a time is held in the editor one chapter at a time (the outline below),
    and every save, version, conflict copy and publish preflight must still see
    the whole of it — a book is one piece. `outline.body()` joins the chapters
    back; it is null when the editor already holds everything. `outline` is
    wired further down; this only runs once a piece is open.
  */
  const getMarkdown = () => outline.body() ?? editorMarkdown();

  // ---- status indicator ----
  function setSaving() {
    setSpinner(true);
    statusText.textContent = 'Saving…';
    statusText.classList.remove('text-error', 'text-warning');
  }
  function setSaved(msg = 'Saved ' + nowTime()) {
    setSpinner(false);
    statusText.textContent = msg;
    statusText.classList.remove('text-error', 'text-warning');
  }
  function setStatusError(msg: string) {
    setSpinner(false);
    statusText.textContent = msg;
    statusText.classList.remove('text-warning');
    statusText.classList.add('text-error');
  }
  /** Off-band notices: saved-locally, second-tab, will-sync. Never red. */
  function setStatusNote(msg: string) {
    setSpinner(false);
    statusText.textContent = msg;
    statusText.classList.remove('text-error');
    statusText.classList.add('text-warning');
  }

  // ---- live signals: how long is this (docs/plans/06) ----
  // Counted from TipTap's own plain text, not from the serialized Markdown, so
  // typing doesn't pay for a Markdown round-trip 200ms at a time. The ARITHMETIC
  // is shared with the public read time (../lib/reading) — that module exists
  // precisely so these two can't drift into disagreeing about the same piece.
  const countEl = document.getElementById('ws-count') as HTMLElement;

  /** The whole piece's length — in the chapter view too (the publish preflight reads it). */
  function measure(): { words: number; minutes: number } {
    const words = countWords(outline.wholeText() ?? editor.getText({ blockSeparator: ' ' }));
    return { words, minutes: minutesForWords(words) };
  }

  function renderCount() {
    const { words, minutes } = measure();
    countEl.hidden = words === 0; // an empty sheet shouldn't announce "0 words · 1 min"
    // The trailing separator belongs to the count, so the status text beside it
    // stays a plain sentence: "1,240 words · 6 min · Saved 14:32".
    if (outline.page()) {
      // A chapter at a time: what is in front of you, then the whole. No
      // minutes — a chapter's read time is the reader's line (plan 47 D4),
      // and the work's would sit beside a count that is not the work's.
      const here = countWords(editor.getText({ blockSeparator: ' ' }));
      countEl.textContent = `${here.toLocaleString()} words in this chapter · ${words.toLocaleString()} in all ·`;
      return;
    }
    countEl.textContent = `${words === 1 ? '1 word' : `${words.toLocaleString()} words`} · ${minutes} min ·`;
  }

  let countTimer: number | undefined;
  function scheduleCount() {
    clearTimeout(countTimer);
    countTimer = window.setTimeout(renderCount, 250);
  }
  // Its own listener rather than a line inside onEdit(): length is not a save
  // concern, and it should keep updating in states where saving is paused.
  editor.on('update', scheduleCount);

  // ---- publish-state bar toggle ----
  const draftActions = document.getElementById('ws-actions-draft')!;
  const publishedActions = document.getElementById('ws-actions-published')!;
  const saveChangesBtn = document.getElementById('ws-save-changes') as HTMLButtonElement;
  const discardBtn = document.getElementById('ws-discard') as HTMLButtonElement;
  const viewLink = document.getElementById('ws-view-link') as HTMLAnchorElement;
  /** The WORD inside the link, so the ↗ beside it survives a relabel — and so a
   *  phone can drop the word and keep the arrow (see WritingSheet.astro). */
  const viewLabel = document.getElementById('ws-view-label') as HTMLElement;
  const deleteBtn = document.getElementById('ws-delete') as HTMLButtonElement;
  /** Delete's home since plan 16: the foot of the document, below a rule. */
  const deleteZone = document.getElementById('ws-delete-zone') as HTMLElement;
  const toDraftBtn = document.getElementById('ws-to-draft') as HTMLButtonElement;
  const detailsBtn = document.getElementById('ws-open-details') as HTMLButtonElement;
  const unpublishBtn = document.getElementById('ws-unpublish') as HTMLButtonElement;
  const moreBtn = document.getElementById('ws-more-btn') as HTMLButtonElement;
  const proofreadBtn = document.getElementById('ws-proofread') as HTMLButtonElement;
  /**
   * The ⋯ overflow (docs/plans/16 · Piece 1). `wireAddMenu` is reused rather than
   * a second dropdown invented: it already carries keyboard nav, outside-click
   * and Escape, and it is what the other two menus in the admin are. A second
   * implementation is how two menus start behaving differently.
   */
  const { close: closeMoreMenu } = wireAddMenu(moreBtn, document.getElementById('ws-more-menu')!);
  const headingLabel = document.getElementById('ws-heading-label') as HTMLElement;
  const versionsTab = sheet.querySelector('[data-tab="versions"]') as HTMLButtonElement;
  let savedStatus = 'draft';
  let dirty = false;
  // What this sheet owes the list behind it — every write that changes a row
  // reports here as it lands, so the list catches up while you are still in the
  // piece rather than when you leave it (fragments-changed.ts). It replaced an
  // `everSaved` flag that `populate` reset, which quietly forgot a copy or a
  // promoted version the moment the sheet reloaded the piece to show it.
  const debt = corpusDebt(sheet);
  let loadFailed = false; // fetch failed → sheet is inert (view-only shell)
  let prevHash = ''; // the hash to restore on close (e.g. the browser's #browse)
  /** The server row exists (vs. an id we minted that the server hasn't seen). */
  let serverHasRow = false;
  /** Opaque concurrency token: the server `updated_at` this copy is based on. */
  let baseUpdatedAt: string | null = null;
  /** A declined conflict: autosave stops re-asking; explicit saves re-surface it.
   *  (Kept post-ADR-0010 — conflicts are an ONLINE hazard too, and without this
   *  a declined dialog would return every time the autosave timer fires.) */
  let conflictParked = false;
  /**
   * A working draft version holds this session's edits on the server (plan 07).
   * Only set after a version save actually lands — the close prompt reads it, so
   * an optimistic value here would be a lie about where someone's words are.
   */
  let versionHeld = false;
  const isPublished = () => savedStatus === 'published';
  /** The scratch tier (docs/plans/09 Piece 2) — autosaves exactly like a draft. */
  const isNote = () => savedStatus === 'note';

  /**
   * What the bar says when nothing is happening. Extracted from `populate` so an
   * image upload can put it back: the upload borrows the line for "Uploading
   * image…", and on failure nothing else would ever reclaim it.
   */
  function restStatus() {
    setSpinner(false);
    statusText.classList.remove('text-error', 'text-warning');
    setText(
      statusText,
      isPublished() ? 'Up to date' : isNote() ? 'A note — autosaves, never public' : 'Autosaves as you write',
    );
    updateDirtyUI(); // a published piece mid-edit has more to say than "Up to date"
  }

  function reflectStatus() {
    draftActions.hidden = isPublished();
    publishedActions.hidden = !isPublished();
    toDraftBtn.hidden = !isNote();
    detailsBtn.hidden = !isPublished();
    unpublishBtn.hidden = !isPublished();
    // The word left the row; only the flip survives, as a chip (see the markup).
    headingLabel.hidden = !isNote();
    // Only a published piece has versions: a draft simply edits itself.
    versionsTab.hidden = !(isPublished() && serverHasRow);
    updateDirtyUI();
  }

  /**
   * The ⋯ button exists only when there is something behind it. A plain draft has
   * nothing — Publish… is in the row and Delete is at the foot of the document —
   * so the door would open onto an empty box. Hiding it is safe motion-wise: what
   * this piece IS only changes at open time, or on an explicit publish/unpublish
   * you just pressed, never mid-sentence.
   */
  function syncMoreMenu() {
    // ⚠ `proofreadBtn` IS IN THIS LIST AND IS NEVER HIDDEN, so the ⋯ button is now
    // permanent (docs/plans/22 · Piece 6). Before, a plain draft hid all four of
    // the others and the door went with them — a Proofread behind it would have
    // been unreachable in exactly the state you press it in. The comment above
    // still holds for the other four; what changed is that there is now always
    // something behind the door.
    const items = [proofreadBtn, toDraftBtn, detailsBtn, discardBtn, unpublishBtn];
    moreBtn.hidden = !items.some((el) => !el.hidden);
    if (moreBtn.hidden) closeMoreMenu();
  }
  /**
   * The permalink button. Published pieces get "View"; drafts and notes get
   * "Preview" pointing at the SAME url — plan 01 made /blog/[slug] render an
   * unpublished piece for an admin session, so there is no separate preview route
   * to send them to, and that is the point: what you check is what ships.
   *
   * Hidden until the row exists on the server. The slug is auto-filled from the
   * title as you type, so before the first save this would be a link to a piece
   * the database has never heard of — a 404 with your name on it.
   */
  function updateViewLink(slug: string) {
    const show = !!slug && serverHasRow;
    viewLink.hidden = !show;
    if (!show) return;
    viewLink.href = `/blog/${slug}`;
    // The label only — writing to the anchor's own `textContent` would replace the
    // ↗ along with the word, which is the half a phone keeps.
    setText(viewLabel, isPublished() ? 'View' : 'Preview');
    viewLink.title = isPublished() ? '' : 'Opens the real public page — only you can see it until it’s published';
  }

  /**
   * Published posts never autosave to the LIVE row — edits accumulate and go out
   * via an explicit "Save changes" (docs/admin.md §5), because republishing
   * without a human present is the one thing this editor must not do.
   *
   * They DO autosave into a draft version (plan 07), so the dirty state is
   * "not public yet", not "not saved anywhere". `versionHeld` tracks whether
   * that has actually landed this session, so the wording never claims a safety
   * net that isn't there yet — during the first debounce, it isn't.
   */
  function updateDirtyUI() {
    if (isPublished()) {
      saveChangesBtn.disabled = !dirty;
      // Discard used to be a BUTTON APPEARING IN THE ROW on your first keystroke,
      // shoving Save changes and everything beside it sideways mid-sentence — the
      // single worst of the shifts this piece was opened for. Inside the ⋯ menu it
      // can come and go for free, which is the whole argument for the menu.
      discardBtn.hidden = !dirty;
      syncMoreMenu();
      if (dirty) {
        setSpinner(false);
        // Every keystroke passes through here: `setText`, not `textContent` (quiet-dom.ts).
        setText(statusText, versionHeld ? `Kept as a draft version · not public yet` : 'Unsaved changes');
        statusText.classList.add('text-warning');
        return;
      }
    } else {
      discardBtn.hidden = true;
      syncMoreMenu();
    }
    statusText.classList.remove('text-warning');
  }

  // ---- auto-slug from title until slug is touched ----
  let slugTouched = false;
  slugField.addEventListener('input', () => (slugTouched = true));
  titleField.addEventListener('input', () => {
    if (!slugTouched) slugField.value = slugify(titleField.value);
    onEdit();
  });

  // ---- date override (local-time round-trip, not UTC) ----
  const dateToggle = document.getElementById('date-toggle') as HTMLInputElement;
  const occurredField = document.getElementById('occurred-field') as HTMLInputElement;
  const dateAutoNote = document.getElementById('date-auto-note') as HTMLElement;

  function toLocalInput(iso: string): string {
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  dateToggle.addEventListener('change', () => {
    occurredField.disabled = !dateToggle.checked;
    dateAutoNote.hidden = dateToggle.checked;
    if (dateToggle.checked && !occurredField.value) occurredField.value = toLocalInput(new Date().toISOString());
  });

  // ---- edits: autosave on a debounce (drafts to the row, published to a version) ----
  const NET_MS = 1200;
  let timer: number | undefined;
  let lock: Promise<unknown> = Promise.resolve();

  /**
   * A published piece's edits go to its working version, never to the live row
   * (plan 07). Failure is quiet on purpose: the visible state is already
   * "unsaved and not public", so a red banner every 1.2 seconds while a tunnel
   * eats the connection would add noise, not information — and "Save changes"
   * reports loudly when it can't reach the server.
   */
  async function saveWorkingVersion(): Promise<void> {
    if (!serverHasRow || !idField.value) return;
    const fd = new FormData();
    fd.set('fragment_id', idField.value);
    fd.set('title', titleField.value);
    fd.set('excerpt', excerptField.value);
    fd.set('body', getMarkdown());
    try {
      const { error } = await actions.versions.saveWorking(fd);
      if (error) return;
      versionHeld = true;
      versionsPanel.setFragment(idField.value, true);
      if (dirty) updateDirtyUI(); // upgrade the wording now that it's true
    } catch {
      // offline or server down — the piece is unchanged and the UI already says so
    }
  }

  function onEdit() {
    if (loadFailed || !sheet.open) return;
    dirty = true;
    if (isPublished()) {
      updateDirtyUI(); // the LIVE row waits for an explicit Save changes…
      clearTimeout(timer);
      timer = window.setTimeout(() => void saveWorkingVersion(), NET_MS); // …the words don't
      return;
    }
    if (conflictParked) return; // only explicit saves re-ask
    clearTimeout(timer);
    timer = window.setTimeout(() => save(savedStatus, { silentEmpty: true }), NET_MS);
  }
  editor.on('update', onEdit);
  // The constellations tab lives inside the form element, but membership is a
  // relationship that already persisted itself — never treat it as an edit
  // (it would arm "Unsaved changes" and kick off an autosave). The outline's
  // find field is inside it too, and a search is not writing.
  form.addEventListener('input', (e) => {
    if ((e.target as Element)?.closest?.('#ws-panel-cn, #ws-outline')) return;
    onEdit();
  });

  /** Serialize saves so a Publish click never races an in-flight autosave. */
  function save(status: string, opts: { silentEmpty?: boolean } = {}): Promise<boolean> {
    const result = lock.then(() => doSave(status, opts));
    lock = result.catch(() => {});
    return result;
  }

  const hasContent = () => titleField.value.trim() !== '' || getMarkdown().trim() !== '';

  /** One serialization of the form — also reused verbatim by the conflict copy. */
  function buildFields(status: string): Record<string, string> {
    bodyField.value = getMarkdown();
    const fd = new FormData(form);
    fd.set('body', bodyField.value);
    fd.set('status', status);
    if (!dateToggle.checked) fd.delete('occurred_at'); // absent = automatic date
    if (baseUpdatedAt) fd.set('base_updated_at', baseUpdatedAt);
    const fields: Record<string, string> = {};
    fd.forEach((v, k) => {
      if (typeof v === 'string') fields[k] = v;
    });
    return fields;
  }

  async function doSave(status: string, opts: { silentEmpty?: boolean }): Promise<boolean> {
    if (loadFailed) return false;
    if (!hasContent()) {
      if (!opts.silentEmpty) setStatusError('Add a title or some words first');
      return false;
    }
    setSaving();
    const fields = buildFields(status);
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    // astro:actions THROWS on a dead network (a bare fetch under the hood) — it
    // only *returns* { error } for failures the server sent back, so the offline
    // case has to be caught, not checked. Nothing stores these words but the
    // editor itself, so say that rather than implying a queue (ADR-0010).
    let result: Awaited<ReturnType<typeof actions.fragments.saveWriting>> | null = null;
    try {
      result = await actions.fragments.saveWriting(fd);
    } catch {
      setStatusError('Can’t reach the server — these words are unsaved');
      return false;
    }
    const { data, error } = result;

    if (error || !data) {
      if (error?.code === 'CONFLICT') return handleConflict();
      setStatusError('Save failed');
      jsError.textContent = error ? formatActionError(error) : 'The server returned no data.';
      jsError.hidden = false;
      return false;
    }
    jsError.hidden = true;
    conflictParked = false;
    baseUpdatedAt = data.updated_at;
    if (!serverHasRow) {
      serverHasRow = true;
      // Whatever was ticked before the piece existed (including the
      // composer's pre-tick) can only be written now that the row exists.
      await picker.flush(idField.value);
      // ⚠ AND THE MUSIC TAB OPENS NOW, not on the next visit. It said "save
      // this piece first" and then went on saying it after the save, until the
      // sheet was closed and reopened — the row existed, the panel was never
      // told. A brand-new piece has no music to carry over, hence null.
      musicPanel.setFragment(idField.value, null);
      setHash(`#edit=${idField.value}`);
      deleteZone.hidden = false;
    }
    if (!slugTouched && data.slug) slugField.value = data.slug;
    savedStatus = status;
    updateViewLink(data.slug ?? slugField.value); // after savedStatus: it picks View vs Preview from it
    debt.changed();
    dirty = false;
    reflectStatus();
    setSaved();
    return true;
  }

  // ---- conflicts: never silently lose prose ----

  /** Save the given state as a fresh draft ("keep both"). Never throws. */
  async function saveAsCopy(fields: Record<string, string>): Promise<boolean> {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    fd.set('id', crypto.randomUUID());
    fd.set('title', `${fields.title || 'Untitled'} (conflict copy ${nowTime()})`);
    fd.set('status', 'draft');
    fd.delete('slug'); // regenerate — the original keeps its slug
    fd.delete('base_updated_at');
    let error: unknown;
    try {
      ({ error } = await actions.fragments.saveWriting(fd));
    } catch (e) {
      error = e; // offline — the caller keeps the words local
    }
    if (error) {
      jsError.textContent = formatActionError(error);
      jsError.hidden = false;
    }
    return !error;
  }

  async function handleConflict(): Promise<false> {
    setStatusError('Conflict — this piece changed elsewhere');
    const ok = await confirmDialog({
      title: 'This piece changed on the server',
      message:
        'It was edited somewhere else after this copy loaded. Keep both? Your version here becomes a separate draft copy, and this editor reloads the server version. Cancel keeps everything as it is — you will be asked again on your next explicit save.',
      confirmLabel: 'Keep both',
    });
    if (ok) {
      const saved = await saveAsCopy(buildFields(savedStatus));
      if (saved) {
        conflictParked = false;
        dirty = false;
        debt.changed(); // the list underneath must refresh (a copy now exists)
        await openEdit(idField.value);
      } else {
        setStatusError('Could not save the copy — your words are still here');
        conflictParked = true; // stop autosave from re-asking while it can't resolve
      }
    } else {
      // Parked: the entry stays marked, drain skips it, autosave stops asking.
      // Any explicit save (publish, Save changes, close-flush) re-surfaces this.
      conflictParked = true;
    }
    return false;
  }

  page.on(window, 'beforeunload', (e) => {
    // Still warn on any dirty state. A published piece's words are usually held
    // in a draft version by now (plan 07), but "usually" is the whole point: the
    // debounce may not have fired, and this is the last chance to say so.
    if (sheet.open && dirty) {
      // `preventDefault()` is the whole trigger. The `e.returnValue = ''` that
      // used to sit here was the legacy spelling for Chrome/Edge before 119
      // (Oct 2023) and is deprecated; every browser that can sign into this
      // admin area honours the standard form. Removed 2026-08-07 — and only
      // here, in rooms one person uses, never on a public page.
      e.preventDefault();
    }
  });

  // ---- second-tab guard: one writer per fragment ----
  // Web Locks, not IndexedDB — this is the warning half of the same hazard
  // `base_updated_at` catches at save time, and it stays post-ADR-0010. It spans
  // tabs in one browser only; across devices, the concurrency token is the guard.
  //
  // ⚠ REOPENING THE PIECE THIS TAB ALREADY HOLDS KEEPS THE LOCK. It used to
  // release and re-request, and that raced itself: resolving the held promise
  // only queues the release, while the `ifAvailable` request was queued first
  // and found the lock still held — by this tab. So every in-place reload
  // ("Keep both" after a conflict, promoting a version) said "Also open in
  // another tab" with no other tab open. Seen 2026-12-14. Awaiting the release
  // before re-requesting was the alternative that lost: a window with no lock
  // at all, for a piece this tab never stopped editing.
  let editLock: { id: string; release: (() => void) | null } | null = null;
  function releaseEditLock() {
    editLock?.release?.();
    editLock = null;
  }
  function acquireEditLock(id: string) {
    if (editLock?.id === id) return; // held (or being granted) here already
    releaseEditLock();
    if (!navigator.locks) return; // pre-15.4 Safari: CAS still prevents silent loss
    const mine: { id: string; release: (() => void) | null } = { id, release: null };
    editLock = mine;
    void navigator.locks.request(`ioho-frag-${id}`, { ifAvailable: true }, (grant) => {
      if (editLock !== mine) return; // closed or moved on before the answer: let it go
      if (!grant) {
        // Not held, so the next open of this piece asks — and warns — again.
        editLock = null;
        setStatusNote('Also open in another tab — edits may collide');
        return;
      }
      // Hold until closed; the browser releases it if this tab dies.
      return new Promise<void>((resolve) => {
        mine.release = resolve;
      });
    });
  }

  // ---- constellation membership (its own tab) ----
  const cnPanel = document.getElementById('ws-panel-cn') as HTMLElement;
  const picker = wireConstellationPicker(cnPanel.querySelector('.cn-picker') as HTMLElement, {
    onWritten: debt.changed,
  });
  const cnCount = document.getElementById('ws-cn-count')!;
  const toolbar = document.getElementById('ws-toolbar') as HTMLElement;

  // ---- the piece's music (its own tab, ADR 0044) ----
  const musicPanel = wireMusicPanel({
    root: document.getElementById('ws-panel-music') as HTMLElement,
    markEl: document.getElementById('ws-music-mark')!,
    onWritten: debt.changed,
  });

  // The formatting toolbar belongs to the document; hide it on the other tabs.
  const tabs = wireSheetTabs(sheet, (key) => {
    toolbar.hidden = key !== 'doc';
  });

  // ---- draft versions (its own tab, published pieces only) ----
  const versionsPanel = wireVersionsPanel({
    listEl: document.getElementById('ws-ver-list') as HTMLElement,
    errorEl: document.getElementById('ws-ver-error') as HTMLElement,
    countEl: document.getElementById('ws-ver-count') as HTMLElement,
    // Promotion rewrote the live piece: reload it so the editor shows what is
    // actually published rather than whatever was on screen a moment ago.
    onPromoted() {
      dirty = false;
      versionHeld = false;
      debt.changed(); // the list underneath shows a new "edited" time
      void openEdit(idField.value);
    },
    /**
     * Put a version's words back in the editor. Nothing is published and the
     * fragment is untouched — this loads text, and from here on it's an ordinary
     * edit of a published piece, autosaving into the working version.
     *
     * The guard exists because editing always resumes into the ONE working
     * version, so loading a different set of words destroys whatever that version
     * held as soon as the debounce fires.
     *
     * TWO different things can be at stake, and a destructive prompt that names
     * the wrong one is worse than no prompt. Resuming the working version can
     * only cost the keystrokes the debounce hasn't written yet — the version
     * itself is where these words came from. Starting from a kept variant
     * overwrites the entire pending rewrite, including one recovered from a
     * crash, which is the case this whole feature exists for. `dirty` is
     * consulted separately from `hasWorking()` because edits typed inside the
     * last debounce exist only in the editor, where the panel's list can't see
     * them.
     */
    async onResume(words, fromWorking) {
      const risk = fromWorking
        ? dirty && {
            title: 'Go back to the saved rewrite?',
            message:
              'Your most recent typing hasn’t reached this version yet. Loading it replaces what’s in the editor with the last copy the server took.',
            confirmLabel: 'Load the saved rewrite',
          }
        : (dirty || versionsPanel.hasWorking()) && {
            title: 'Replace the pending rewrite?',
            message:
              'Editing always resumes into a single working version, so loading these words throws away the edits it holds now. Kept variants and the published piece are unaffected.',
            confirmLabel: 'Load these words',
          };
      if (risk && !(await confirmDialog({ ...risk, danger: true }))) return;
      titleField.value = words.title;
      excerptField.value = words.excerpt;
      editor.commands.setContent(words.body, { emitUpdate: false });
      outline.replaced(); // the whole piece is in the editor again: a chapter at a time, it is cut anew
      renderCount(); // setContent emits no update, so the signals need telling
      // Truthful the moment it's set, unlike the autosave path: these words were
      // just read back OFF the server, so "kept as a version" is already the case.
      versionHeld = true;
      tabs.select('doc'); // before focus — the editor is hidden on the other tab
      onEdit(); // marks dirty and arms the autosave into the working version
      editor.commands.focus('end');
    },
  });

  function setCnLabel(n: number) {
    cnCount.textContent = n ? String(n) : '';
  }
  cnPanel.addEventListener('change', () => {
    setCnLabel(cnPanel.querySelectorAll<HTMLInputElement>('.cn-check:checked').length);
  });

  // ---- opening ----
  const setHash = (h: string) => history.replaceState(null, '', location.pathname + location.search + h);
  const setSubjects = (v: string) =>
    (document.querySelector('#publish-dialog tag-input') as HTMLElement & { setTags?: (v: string) => void })?.setTags?.(
      v,
    );

  interface Loaded {
    id: string;
    title: string;
    slug: string;
    excerpt: string;
    body: string;
    status: string;
    occurredIso: string;
    updatedAt: string;
    subjects: string;
    constellationIds?: string[];
    /** The piece's music (ADR 0044), or null. Comes from `fragments.get`. */
    music?: PieceMusic | null;
    /** How readers get it, which is the view it opens in (`readerFormat.set`). */
    readerFormat?: ReaderFormat;
  }

  function populate(d: Loaded | null) {
    loadFailed = false;
    clearTimeout(timer);
    // Ids are minted client-side and the action upserts by id, so a new piece
    // has a stable identity before its first save — which is what lets the
    // constellation picker queue memberships for a row that doesn't exist yet.
    idField.value = d?.id ?? crypto.randomUUID();
    serverHasRow = !!d;
    baseUpdatedAt = d?.updatedAt ?? null;
    conflictParked = false;
    titleField.value = d?.title ?? '';
    // TipTap v3 emits `update` from setContent by default — that would arm the
    // save timer and mark unchanged content dirty.
    editor.commands.setContent(d?.body ?? '', { emitUpdate: false });
    slugField.value = d?.slug ?? '';
    slugTouched = !!d?.slug;
    excerptField.value = d?.excerpt ?? '';
    setSubjects(d?.subjects ?? '');
    savedStatus = d?.status ?? 'draft';
    /*
      ⚠ THE CUSTOM DATE IS NEVER ON BY DEFAULT (2026-11-13). It opened ticked
      on every existing piece — "existing pieces keep their stored date" — and
      the tick is what SENT that date. On a published piece that was harmless,
      but on a draft it meant the first publish posted the piece under the day
      the draft was CREATED, not the day it went live, which is the automatic
      date the dialog promises (admin.md §5). Michael noticed the box ticked.

      Unticked sends no date, and `persist` does the right thing for each
      case on its own: today on a first publish, and an already-published
      piece left exactly where it is. So "keep the stored date" never needed
      the tick. The field still holds that date, so ticking it starts from the
      current value rather than from now.
    */
    dateToggle.checked = false;
    occurredField.disabled = true;
    dateAutoNote.hidden = false;
    // The note has to be true for both cases: a published piece keeps its date
    // (it is not re-dated on re-publish), anything else gets today's.
    dateAutoNote.textContent =
      d?.status === 'published'
        ? 'Otherwise it keeps the date it was first posted.'
        : 'Otherwise the posted date is set automatically when you publish.';
    occurredField.value = d?.occurredIso ? toLocalInput(d.occurredIso) : '';
    dirty = false;
    versionHeld = false;
    jsError.hidden = true;
    deleteZone.hidden = !d;
    reflectStatus();
    // Versions are a published-piece concern; the panel fetches on its own and
    // reports back through the tab's count, including any working version left
    // behind by a crash.
    versionsPanel.setFragment(d?.id ?? null, !!d && d.status === 'published');
    restStatus();
    updateViewLink(d?.slug ?? '');
    const memberIds = d?.constellationIds ?? [];
    picker.setFragment(d?.id ?? null, memberIds);
    setCnLabel(memberIds.length);
    // A brand-new piece has no row yet, so there's nothing to write music to
    // until the first save — `music.set` updates by id, which must exist.
    musicPanel.setFragment(d?.id ?? null, d?.music ?? null);
    tabs.select('doc'); // always open on the writing, never mid-composition
    pfReset(); // a mark from the last piece must not linger (docs/plans/22 · Piece 7)
    // Nor a search, a fold or a peek — and the sheet's width follows the
    // headings. A piece read a chapter at a time opens on its first chapter.
    outline.reset(d?.readerFormat ?? 'whole');
    // setContent above emits no update, so measure it directly — here, after
    // the outline has the piece, because in the chapter view the count names
    // the chapter.
    renderCount();
    acquireEditLock(idField.value);
  }

  function openSheet(hash: string, fromHash: boolean) {
    prevHash = fromHash ? '' : location.hash;
    setHash(hash);
    openDialog(sheet);
    outline.opened();
  }

  function openNew(fromHash = false, asNote = false) {
    populate(null);
    if (asNote) {
      savedStatus = 'note';
      reflectStatus();
      statusText.textContent = 'A note — autosaves, never public';
    }
    // Composer context: pre-tick that constellation, so the implicit
    // data-place-in hook is now something you can see and untick.
    const placeIn = document.body.dataset.placeIn;
    if (placeIn) {
      picker.preselect(placeIn);
      setCnLabel(1);
    }
    openSheet(asNote ? '#new-note' : '#new-writing', fromHash);
    titleField.focus();
  }

  async function openEdit(id: string, fromHash = false, tab?: string) {
    let loaded: Loaded | null = null;
    let loadError: unknown = null;
    try {
      const { data, error } = await actions.fragments.get({ id });
      if (error || !data || data.type !== 'writing') loadError = error ?? null;
      else loaded = data as Loaded;
    } catch (e) {
      loadError = e; // the workshop needs a connection to open a piece (ADR-0010)
    }
    if (!loaded) {
      // open an inert shell with the error visible — nothing here can save
      populate(null);
      loadFailed = true;
      jsError.textContent = loadError ? formatActionError(loadError) : 'That piece could not be loaded.';
      jsError.hidden = false;
      openSheet('', fromHash);
      return;
    }
    populate(loaded);
    // AFTER populate, which resets to the document — a caller that named a tab
    // (the list's membership cell asks for 'constellations') is overruling that
    // default, so it has to land second. Only on the success path: the inert
    // error shell above has nothing to show on any other tab.
    if (tab) tabs.select(tab);
    openSheet(`#edit=${id}`, fromHash);
  }

  // ---- closing (every exit funnels through here) ----
  function closeNow() {
    dirty = false;
    releaseEditLock();
    setHash(prevHash); // restore the underlying context (e.g. #browse) first
    void closeWithExit(sheet);
    // This used to be `location.reload()` on the very next line, which meant the
    // 0.28s slide-out got a frame or two before the page started tearing down —
    // the "instantly disappears, and there's some bit of lag" of the report. The
    // close is real now, and the host refreshes in place around it.
    //
    // ⚠ THE REFRESH IS DELIBERATELY *NOT* AWAITED ON THE EXIT. Settling the debt
    // starts a fetch, and a fetch is off the main thread — starting it now means
    // the rows behind this sheet are already in flight while it slides. What must
    // not land mid-slide is the SWAP, and that is `afterDialogClose`'s job inside
    // the listener (see the header of scripts/dialog-close.ts), not this line's.
    debt.settle();
  }
  async function requestClose() {
    if (!loadFailed && dirty) {
      if (isPublished()) {
        // One last attempt to park the words in a draft version, then tell the
        // truth about where they are. Before plan 07 this branch could only warn
        // that closing lost them outright; now that's the exception, not the rule.
        clearTimeout(timer);
        await saveWorkingVersion();
        if (versionHeld) {
          const ok = await confirmDialog({
            title: 'Close without publishing?',
            message:
              'Your edits are kept as a draft version — the live piece is unchanged. Reopen this piece and they’ll be waiting under Versions.',
            confirmLabel: 'Close',
          });
          if (!ok) return;
        } else {
          const ok = await confirmDialog({
            title: 'Discard changes?',
            message:
              'These edits haven’t reached the server, so they aren’t stored anywhere else. Close without saving?',
            confirmLabel: 'Discard',
            danger: true,
          });
          if (!ok) return;
        }
      } else {
        // Drafts: one last save attempt. If it can't land, closing loses the
        // words, so ask rather than closing quietly.
        clearTimeout(timer);
        const ok = await save(savedStatus, { silentEmpty: true });
        if (!ok && hasContent()) {
          const discard = await confirmDialog({
            title: 'Couldn’t save',
            message: 'These words haven’t reached the server. Close anyway and lose them?',
            confirmLabel: 'Close and lose them',
            danger: true,
          });
          if (!discard) return;
        }
      }
    }
    closeNow();
  }
  // ✕, Escape and the backdrop — one call, so this sheet cannot answer some of
  // them and not others (ADR 0032). `requestClose` here is the most elaborate
  // policy in the codebase: it parks unsaved words in a draft version before it
  // even asks the question, which is precisely why the primitive owns the
  // plumbing and not the decision.
  wireSheetDismiss(sheet, requestClose, '[data-ws-close]');

  // ---- publish / details dialog ----
  // A surface of its own (src/scripts/writing-publish-dialog.ts): the preflight,
  // the subject suggester and the confirm that serves both modes. It looks up its
  // own DOM; what it borrows from here is behaviour.
  wirePublishDialog({
    form,
    measure,
    getMarkdown,
    setSubjects,
    save,
    setSaved,
    // ⚠ A GETTER. `savedStatus` moves while the dialog is open.
    currentStatus: () => savedStatus,
    selectTab: (key) => tabs.select(key),
    // Every chapter's citations, by the key their work files under now (a kept
    // key counts as its work), each work once.
    citations: () => {
      if (store.failed) return null;
      const unknown = new Set<string>();
      const works = new Map<string, LibraryWork>();
      for (const c of outline.citations()) {
        const w = store.byKey.get(c.key);
        if (w) works.set(w.key, w);
        else unknown.add(c.key);
      }
      const thin = [...works.values()]
        .map((w) => ({ title: w.item.title || w.key, lacks: missingFacts(w) }))
        .filter((w) => w.lacks.length);
      return { unknown: [...unknown], thin };
    },
  });

  // ---- notes: one step up the pipeline (note → draft) ----
  // No confirmation: nothing is destroyed, nothing goes public, and the reverse
  // move is one click away in the manager's bulk bar.
  toDraftBtn.addEventListener('click', async () => {
    toDraftBtn.disabled = true;
    const saved = await save('draft');
    toDraftBtn.disabled = false;
    if (!saved) return;
    reflectStatus(); // save() has already advanced savedStatus
    setSaved('Now a draft ' + nowTime());
    debt.changed(); // the list underneath moves it out of Notes
  });

  document.getElementById('ws-unpublish')?.addEventListener('click', async () => {
    const btn = document.getElementById('ws-unpublish') as HTMLButtonElement;
    const ok = await confirmDialog({
      title: 'Unpublish',
      message: 'Move this back to drafts? It will no longer be public.',
      confirmLabel: 'Unpublish',
    });
    if (!ok) return;
    btn.disabled = true;
    const saved = await save('draft');
    btn.disabled = false;
    if (saved) setSaved('Moved to drafts ' + nowTime());
  });

  // ---- published: explicit Save changes / Discard (the live row waits for you) ----

  /** No pending rewrite any more — for either reason. Never throws. */
  async function dropWorkingVersion(): Promise<void> {
    if (!idField.value) return;
    const fd = new FormData();
    fd.set('fragment_id', idField.value);
    try {
      await actions.versions.discardWorking(fd);
    } catch {
      // A stale working version is untidy, not dangerous: it shows in the panel
      // as "identical to what's live" and is one click from being deleted.
    }
    versionHeld = false;
  }

  /*
  ⌘/Ctrl+S PUSHES A PUBLISHED PIECE'S EDITS (plan 42 · §4.C.3).

  ⚠ PUBLISHED ONLY, AND THAT IS THE WHOLE RULE. A draft autosaves 1.2s after you
  stop typing, so ⌘S on one is a keystroke that reports success for work already
  done — which teaches you to press it for reassurance and then to trust it. The
  live row of a published piece is the one document in this building that waits
  for a deliberate press, and it is also the one where the button can be a
  scroll away behind the command row.

  ⚠ SCOPED TO THIS DIALOG being open. `constellation-composer.ts` binds ⌘S on
  the page underneath and explicitly refuses to fire while any `dialog[open]` is
  up — *"the right feedback for the wrong document"*. This is the other half of
  that handshake: the composer stands down when this sheet is open, and this one
  only acts when it is.

  The button owns "is there anything to save": `updateDirtyUI` disables it while
  clean, so reading it keeps one answer rather than two that can disagree.
*/
  page.on(document, 'keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 's' || e.altKey) return;
    if (!sheet.open) return;
    e.preventDefault();
    if (isPublished() && !saveChangesBtn.disabled) saveChangesBtn.click();
  });

  saveChangesBtn.addEventListener('click', async () => {
    saveChangesBtn.disabled = true;
    const ok = await save('published');
    if (!ok) return void (saveChangesBtn.disabled = false); // still dirty
    clearTimeout(timer); // an autosave in flight would re-create what we just cleared
    await dropWorkingVersion(); // these words ARE the piece now
    versionsPanel.setFragment(idField.value, true);
  });

  discardBtn.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Discard changes',
      message:
        'Throw away your edits to this published piece? The live version is unaffected — and if you might want them later, close instead: they’re kept as a draft version.',
      confirmLabel: 'Discard',
      danger: true,
    });
    if (!ok) return;
    clearTimeout(timer);
    await dropWorkingVersion();
    // reload the saved version in place — the sheet stays open
    dirty = false;
    await openEdit(idField.value);
  });

  deleteBtn.addEventListener('click', async () => {
    if (!idField.value || !serverHasRow) return;
    const ok = await confirmDialog({
      title: 'Move to trash',
      message: 'Move this piece to trash? You can restore it later.',
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    deleteBtn.disabled = true;
    const fd = new FormData();
    fd.set('id', idField.value);
    let error: unknown;
    try {
      ({ error } = await actions.fragments.trash(fd));
    } catch (e) {
      error = e; // no connection — keep the piece as it is
    }
    deleteBtn.disabled = false;
    if (error) return setStatusError(formatActionError(error));
    dirty = false;
    debt.changed(); // the list underneath must refresh
    closeNow();
  });

  // ---- proofreading (docs/plans/22) ----
  // Explicit press, never automatic: it is a paid call, and the composer's whole
  // contract is instruments that never act on their own.
  const { reset: pfReset } = wireProofread({
    editor,
    marks,
    titleField,
    jsError,
    proofreadBtn,
    sheet,
    closeMenu: closeMoreMenu,
    // A book is proofread a chapter at a time (plan 47 D6): the chapter in
    // the editor is what it reads, and an answer that comes back after the
    // page has turned is for a page no longer there.
    scope: () => outline.page(),
    canChapter: () => !outline.page() && outline.canChapter(),
  });

  // ---- the outline (docs/plans/47) ----
  // A long piece's headings in a column beside it: jump, find, move a
  // section, focus on one. It edits only through the editor, so a move
  // autosaves like any keystroke.
  const outline = wireWritingOutline({
    page,
    sheet,
    editor,
    scroller: document.getElementById('ws-scroll') as HTMLElement,
    // A chapter moving among chapters changes the piece without a
    // transaction (the editor's text is untouched), so it is an edit by hand.
    onEdit,
    onFormat: writeFormat,
    onTurn() {
      pfReset(); // a mark from the last chapter must not sit on this one
      renderCount();
    },
    sources: { works: store.byKey, openFacts: (key) => cite?.openFacts(key, editor) },
  });

  // ---- notes and citations (ADR 0048; plan 47 · C3) ----
  cite = wireCiteSheet({
    store,
    counts() {
      const counts = new Map<string, number>();
      for (const c of outline.citations()) {
        const key = store.byKey.get(c.key)?.key ?? c.key;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      return counts;
    },
    citedBefore(key, ed, pos) {
      // A citation in a note is placed where its note is.
      const there = ed === editor ? (pos ?? editor.state.selection.from) : (notes?.at() ?? editor.state.selection.from);
      const part = outline.here();
      return outline
        .citations()
        .some(
          (c) =>
            (store.byKey.get(c.key)?.key ?? c.key) === key && (c.part < part || (c.part === part && c.pos < there)),
        );
    },
    onSaved() {
      // The chips say what the work now says, in the essay and in an open note.
      redrawChips(editor.view, store.byKey);
      const noteEd = notes?.editor();
      if (noteEd) redrawChips(noteEd.view, store.byKey);
      outline.drawSources();
    },
  });
  if (cite) notes = wireNoteDialog({ page, editor, store, cite });
  // The two toolbar buttons — the sheet's own, beside the shared toolbar's.
  sheet
    .querySelectorAll<HTMLButtonElement>('[data-ws-cmd]')
    .forEach((b) =>
      b.addEventListener('click', () => (b.dataset.wsCmd === 'note' ? notes?.open(null) : cite?.open(editor, null))),
    );
  // A chip pressed opens it — the image's alt-text pattern: the position is
  // read from the chip before any dialog moves focus.
  document.getElementById('ws-editor')!.addEventListener('click', (e) => {
    const chip = (e.target as HTMLElement).closest<HTMLElement>('[data-cite], [data-note]');
    if (!chip) return;
    const pos = editor.view.posAtDOM(chip, 0);
    if (pos < 0) return;
    if (chip.hasAttribute('data-note')) notes?.open(pos);
    else cite?.open(editor, pos);
  });

  /*
    The Whole / One-chapter switch is how readers get the piece, so it is
    written the moment it is pressed — `readerFormat.set`, straight to the row
    like the music link, never with the words. A piece that has never been
    saved has no row to write to yet, so it is saved first (it has two
    chapters, so it has words). False sends the switch back.
  */
  async function writeFormat(format: ReaderFormat): Promise<boolean> {
    if (loadFailed) return false;
    jsError.hidden = true;
    if (!serverHasRow && !((await save(savedStatus)) && serverHasRow)) return false;
    try {
      const { error } = await actions.readerFormat.set({ fragment_id: idField.value, format });
      if (!error) return true;
      jsError.textContent = `Couldn’t change how readers get it — ${formatActionError(error)}`;
    } catch (e) {
      jsError.textContent = `Couldn’t change how readers get it — ${formatActionError(e)}`;
    }
    jsError.hidden = false;
    return false;
  }

  // ---- triggers: events, buttons, deep links ----
  page.on(document, 'writing:edit', (e) => {
    // Either shape: a bare id, or `{ id, tab }` (src/scripts/open-editor.ts).
    const intent = readIntent((e as CustomEvent).detail, 'id');
    if (intent) void openEdit(intent.value, false, intent.tab);
  });
  document
    .querySelectorAll<HTMLElement>('[data-new-writing]')
    .forEach((btn) => btn.addEventListener('click', () => openNew()));
  document
    .querySelectorAll<HTMLElement>('[data-new-note]')
    .forEach((btn) => btn.addEventListener('click', () => openNew(false, true)));

  const m = location.hash.match(/^#edit=([0-9a-f][0-9a-f-]{30,40})$/i);
  if (m) void openEdit(m[1], true);
  else if (location.hash === '#new-writing') openNew(true);
  else if (location.hash === '#new-note') openNew(true, true);
});
