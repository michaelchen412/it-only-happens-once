// bindOnce — "install these document-level listeners exactly once per tab".
//
// ⚠ NOT A FLAG ON <html>, WHICH IS WHERE THIS USED TO LIVE AND WHY IT BROKE.
// reveal, share-mark, reading-notes and feed-return each guarded themselves
// with `document.documentElement.dataset.<x>Bound`, on the reasoning that
// <html> survives a view-transition swap. The ELEMENT survives; its ATTRIBUTES
// do not. The ClientRouter's `swapRootAttributes` strips every attribute on
// <html> that is not `data-astro-transition*` and copies the incoming page's
// over — so after one client-side navigation all four flags were gone
// (measured in production, 2026-12-07). Any of those modules first imported
// by a LATER page then installed its document listeners a second time: the
// "‹ The blog" link started two navigations (measured), and by the same trace
// a phone's share sheet would be asked for twice.
//
// `globalThis` is the one thing a swap cannot touch, and a registry keyed by
// name — rather than a module-scope `let` — also holds if a bundler ever emits
// one of these modules into two chunks, since both copies see the same set.
const KEY = Symbol.for('iohoo.bound');
const bound: Set<string> =
  ((globalThis as Record<symbol, unknown>)[KEY] as Set<string>) ??
  ((globalThis as Record<symbol, unknown>)[KEY] = new Set<string>());

/** True the first time it is called with `name` in this document's lifetime; false ever after. */
export function bindOnce(name: string): boolean {
  if (bound.has(name)) return false;
  bound.add(name);
  return true;
}
