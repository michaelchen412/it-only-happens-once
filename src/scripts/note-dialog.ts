// The note dialog's behaviour (`NoteDialog.astro`; ADR 0048, plan 47 · C3) —
// one note, written in its own small editor. Lifted from the long-form lab
// (step 5), where its rules were found in the browser.
import type { Editor } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import { openDialog } from './dialog-close';
import { apparatusNodes } from './editor-apparatus';
import { closeToEditor, mountMiniEditor, type RichEditorHandle } from './rich-editor';
import type { CiteSheet, CiteStore } from './cite-sheet';
import type { PageScope } from './page';

export interface NoteDialog {
  /** Write a new note at the caret (pos null), or the note at `pos`. */
  open(pos: number | null): void;
  /** The note's own editor, once it exists — its citation chips are redrawn with the essay's. */
  editor(): Editor | null;
  /** Where the note being written is in the essay (null: a new one, or none open) — a citation in it is placed there. */
  at(): number | null;
}

export function wireNoteDialog(opts: {
  page: PageScope;
  /** The essay's editor: where the note goes. */
  editor: Editor;
  store: CiteStore;
  cite: CiteSheet;
}): NoteDialog | null {
  const found = document.getElementById('note-dialog') as HTMLDialogElement | null;
  if (!found) return null;
  const dlg: HTMLDialogElement = found;
  const { editor } = opts;
  const at = <T extends Element>(sel: string) => dlg.querySelector<T>(sel)!;
  const field = at<HTMLElement>('[data-nd-editor]');
  const apply = at<HTMLButtonElement>('[data-nd-apply]');
  const remove = at<HTMLButtonElement>('[data-nd-remove]');

  /** The note being written, while the dialog is open (null: a new one). */
  let notePos: number | null = null;
  let handle: RichEditorHandle | null = null;

  // Mounted once, on first use: most pieces never have a note.
  const noteEditor = (): Editor => {
    if (handle) return handle.editor;
    handle = mountMiniEditor({
      editorEl: field,
      toolbarRoot: at<HTMLElement>('[data-nd-tools]'),
      placeholder: 'The aside…',
      ariaLabel: 'Note',
      docClass: 'f-prose',
      // ⚠ `breaks: false`, AS THE PAGE READS A NOTE: the reader's page renders
      // a note's Markdown with the shipped renderer's defaults.
      breaks: false,
      // A note in a note is not a thing: only citations.
      extensions: apparatusNodes(
        {
          works: opts.store.byKey,
          onEdit: (_kind, pos) => opts.cite.open(handle!.editor, pos),
          onCite: () => opts.cite.open(handle!.editor, null),
          onNote: () => {},
        },
        false,
      ),
    });
    const ed = handle.editor;
    opts.page.cleanup(() => ed.destroy());
    // ENTER IS DONE — caught before ProseMirror sees it (capture, on the host),
    // because a second paragraph would end the note: `^[…]` never crosses a
    // blank line. Shift+Enter is a line break inside it. A selected citation
    // chip keeps Enter, which opens it.
    field.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
        if (ed.state.selection instanceof NodeSelection) return;
        e.preventDefault();
        e.stopPropagation();
        done();
      },
      true,
    );
    // A citation chip pressed opens it — the position read before any dialog moves focus.
    field.addEventListener('click', (e) => {
      const chip = (e.target as HTMLElement).closest<HTMLElement>('[data-cite]');
      if (!chip) return;
      const pos = ed.view.posAtDOM(chip, 0);
      if (pos >= 0) opts.cite.open(ed, pos);
    });
    return ed;
  };

  /** Note n: the notes before `pos` in the essay, plus one — the number its chip shows. */
  const noteNumber = (pos: number | null) => {
    let n = 1;
    const before = pos ?? editor.state.selection.from;
    editor.state.doc.descendants((node, p) => {
      if (node.type.name === 'note' && p < before) n++;
    });
    return n;
  };

  function done() {
    const ed = noteEditor();
    // One paragraph, whatever was pasted: two would end the note early.
    const text = ed
      .getMarkdown()
      .trim()
      .replace(/\n{2,}/g, ' ');
    if (notePos == null) {
      if (text) editor.chain().insertContent({ type: 'note', attrs: { text } }).run();
    } else if (!text) {
      // Emptied is removed: a note with nothing in it is a stray numeral.
      editor.chain().setNodeSelection(notePos).deleteSelection().run();
    } else {
      editor.chain().setNodeSelection(notePos).updateAttributes('note', { text }).run();
    }
    closeToEditor(dlg, editor);
  }
  apply.addEventListener('click', done);
  remove.addEventListener('click', () => {
    if (notePos == null) return;
    editor.chain().setNodeSelection(notePos).deleteSelection().run();
    closeToEditor(dlg, editor);
  });
  at('[data-nd-cite]').addEventListener('click', () => opts.cite.open(noteEditor(), null));

  // Cancel, a click on the backdrop and Escape: each leaves with the exit
  // animation and changes nothing — the link dialog's three exits. A note is
  // a sentence or two, written in a breath; asking before discarding one
  // would be the louder mistake.
  const leave = () => closeToEditor(dlg, editor);
  at('[data-nd-cancel]').addEventListener('click', leave);
  dlg.addEventListener('click', (e) => e.target === dlg && leave());
  dlg.addEventListener('cancel', (e) => {
    e.preventDefault();
    leave();
  });

  return {
    open(pos) {
      const ed = noteEditor();
      notePos = pos;
      const node = pos == null ? null : editor.state.doc.nodeAt(pos);
      const text = node?.type.name === 'note' ? (node.attrs.text as string) : '';
      ed.commands.setContent(text, { emitUpdate: false });
      remove.hidden = pos == null;
      apply.textContent = pos == null ? 'Add the note' : 'Done';
      at('[data-nd-h]').textContent = `Note ${noteNumber(pos)}`;
      openDialog(dlg);
      ed.commands.focus('end');
    },
    editor: () => handle?.editor ?? null,
    at: () => (dlg.open ? notePos : null),
  };
}
