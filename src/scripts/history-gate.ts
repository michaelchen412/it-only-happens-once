// history-gate — let a room claim a Back/Forward move before the ClientRouter
// turns it into a page navigation.
//
// ⚠ WHY THIS EXISTS. The router answers every `popstate` whose entry carries
// state, and it decides "same page" by pathname AND query. A room that keeps
// its state in the query — `/listening?set=<slug>`, a URL people are SENT, and
// the no-JS floor — therefore cannot move through its own history without the
// router refetching the page and swapping the whole body. Measured in
// production 2026-12-07: tap a set on /listening, press Back, and the router
// fetched /listening, swapped the body, ran the fade and reloaded the Spotify
// embed — on the gesture a phone reader uses to close the sheet. `navigate()`
// cannot help: the router only short-circuits HASH moves.
//
// ⚠ WHY A GATE IN <head>, AND NOT A CAPTURE LISTENER. The obvious fix is a
// capture-phase `popstate` listener that stops propagation. It does not work:
// at the `window` target Chromium runs listeners in REGISTRATION order whatever
// their phase (checked 2026-12-07 — a bubble listener registered first ran
// before a capture listener registered second), and the router registers when
// its module runs, before any room's script. The only way to be first is to be
// registered first, so Base.astro installs ONE listener from a classic inline
// script in <head>, which runs during parsing — before any module script. It
// asks each claimant in turn; the first to say "mine" stops the event there.
//
// A claimant must answer narrowly: true only for a move it handles in place,
// false for everything else — every other move is the router's.

type Gate = (e: PopStateEvent) => boolean;

/** Ask to be consulted on every Back/Forward, before the router. Once per tab per claimant. */
export function claimHistoryMoves(gate: Gate): void {
  const gates = (window as unknown as { __popGates?: Gate[] }).__popGates;
  // No gate installed (a layout that does not use Base): the router keeps
  // every move, which is the behaviour this replaced — degraded, not broken.
  gates?.push(gate);
}
