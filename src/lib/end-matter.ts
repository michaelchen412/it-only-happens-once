// A piece's notes, as its contents recognise them (docs/plans/47).
// Shared by the server (`book.ts`) and every outline drawn in the browser, so
// the writing outline and the reader's contents set the same row apart. No
// imports: it is loaded on both sides.
//
// ⚠ A STAND-IN FOR STEP 5, NOT ITS ANSWER. Michael wants the contents to reach
// the citations as well as the sections (2026-12-04), and the site renders no
// citations at all yet — how they are written and shown is step 5's question.
// Until then, the one shape that already works in plain Markdown counts: a
// piece whose LAST top-level section is called Notes (or Sources,
// References…) has notes, and the contents set that row apart as the way to
// them.

export const END_MATTER = /^(notes|endnotes|sources|references|bibliography|works cited|citations)$/i;

export const isEndMatter = (text: string): boolean => END_MATTER.test(text.trim());
