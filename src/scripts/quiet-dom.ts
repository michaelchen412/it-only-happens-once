// Writing to the page only when it changes what the page says.
//
// ⚠ IN THE ADMIN, A TEXT WRITE COSTS A RESTYLE OF THE WHOLE DOCUMENT.
// Measured 2026-12-06 (Chromium's invalidation tracking, typing in a published
// piece): `el.textContent = …` replaces the element's text node, even with the
// same words — a node removed and a node inserted — and with DaisyUI's
// `:has()` rules on the page (`.btn:has(:focus-visible)`,
// `.input:has(> input[disabled])`, ~140 of them in all) an insertion anywhere
// under `<body>` schedules an invalidation of body's whole subtree: ~5,500
// elements, 35–45 ms, for a status line that said what it already said. The
// writing sheet did that four times a keystroke, and typing in a live piece
// ran at ~140 ms a character (a draft, which writes nothing on a keystroke,
// at ~7). Deleting every `:has()` rule brought it to ~4 ms; so does not
// writing what is already there — and only one of those is ours to choose.
//
// So anything that runs on every keystroke or every frame writes through
// here, and the cost is paid only when the words actually change.

/** Set `el`'s text — only if it differs. A no-op write is not free (see above). */
export function setText(el: Element, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}
