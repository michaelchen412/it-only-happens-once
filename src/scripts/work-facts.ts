// The facts editor's behaviour — `WorkFacts.astro`'s fields, driven (ADR 0048).
//
// It holds a DRAFT of one work and nothing else: it saves nothing and knows no
// sheet. Its two hosts — the Library's "Cited as" sheet and the writing
// sheet's citing sheet — load a work into it, listen for `onChange` to redraw
// their preview, and on their own Save or Cite ask it for the work as it now
// stands (`work(key)`), after `check()` has passed.
//
// Lifted whole from the long-form lab's citing sheet (plan 47 · step 5, round
// three), where every rule below was found in the browser; the comments that
// say what each one fixed came with it.
import './entity-combo';
import {
  WORK_TYPES,
  creatorsOf,
  dateText,
  looksLikeOneName,
  missingFacts,
  nameText,
  parseDate,
  parseName,
  typeOf,
  workType,
  type CslItem,
  type CslRole,
  type LibraryWork,
} from '../lib/work-types';

type Combo = HTMLElement & {
  setValue(id?: string | null, name?: string | null): void;
  getId(): string;
  getName(): string;
};

interface Draft {
  typeId: string;
  typed: boolean;
  /** `id`: the Library person picked for this name, if one was — what a new work is filed under. */
  people: { role: CslRole; text: string; one: boolean; id?: string }[];
  /** Every fact typed, by CSL field — kept across a change of kind, so changing back loses nothing. */
  facts: Record<string, string>;
}

export interface FactsEditor {
  /** Load a work, or a new one titled `newTitle`. */
  load(w: LibraryWork | null, newTitle?: string): void;
  /** The draft, as the work under `key` — what a preview reads and what a save stores. */
  work(key: string): LibraryWork;
  /** Has anything changed since `load`? */
  changed(): boolean;
  /** The title as typed. */
  title(): string;
  /** What a full citation still needs, in words — the title first when there is none. */
  missing(): string[];
  /** Every date a date and a title present; the first failure focused. True when all pass. */
  check(): boolean;
  /** The first thing a full citation still needs: the kind, then the first missing fact, else the title. */
  firstGap(): HTMLElement | null;
  /**
   * The Library person a NEW work is filed under (`works.author_id`): the
   * first maker picked from the Library's people, or null when every name was
   * typed. Decision 4: filing is the Library's link, set from the first maker
   * when that maker is someone the Library knows.
   */
  filedUnder(): string | null;
  /** The kind dropdown — the next question when a new work is named. */
  readonly kind: HTMLSelectElement;
}

/**
 * Drive the `WorkFacts` inside `root`. `onChange` runs after every edit;
 * `onEnter` when Enter is pressed in a text box (the host's Save or Cite).
 */
export function factsEditor(root: HTMLElement, opts: { onChange: () => void; onEnter?: () => void }): FactsEditor {
  const at = <T extends Element>(sel: string) => root.querySelector<T>(sel)!;
  const kindSel = at<HTMLSelectElement>('[data-wf-kind]');
  const unknownOpt = at<HTMLOptionElement>('[data-wf-unknown]');
  const people = at<HTMLOListElement>('[data-wf-people]');
  const fieldsBox = at<HTMLElement>('[data-wf-fields]');
  const personTpl = at<HTMLTemplateElement>('[data-wf-person-tpl]');
  const peopleOptions = root.dataset.people || '[]';

  let draft: Draft = blank('');
  let was = '';

  function blank(title: string): Draft {
    const t = workType('book');
    return { typeId: t.id, typed: false, people: [{ role: t.roles[0].role, text: '', one: false }], facts: { title } };
  }
  function draftOf(w: LibraryWork): Draft {
    const facts: Record<string, string> = {};
    for (const f of WORK_TYPES.flatMap((x) => x.fields)) {
      const v = w.item[f.key];
      if (v) facts[f.key] = f.date ? dateText(v as CslItem['issued']) : String(v);
    }
    const t = typeOf(w.item);
    const ps = creatorsOf(w.item).map((c) => ({ role: c.role, ...nameText(c.name) }));
    return {
      typeId: t.id,
      // A new work's kind is CHOSEN, never assumed: it decides the shape of
      // the citation, and a film filed as a book cites as a book.
      typed: w.typed,
      people: ps.length ? ps : [{ role: t.roles[0].role, text: '', one: false }],
      facts,
    };
  }
  function work(key: string): LibraryWork {
    const t = workType(draft.typeId);
    const item: CslItem = { id: key, type: t.csl };
    if (t.genre) item.genre = t.genre;
    if (t.medium) item.medium = t.medium;
    const facts = item as unknown as Record<string, unknown>;
    for (const f of t.fields) {
      const v = (draft.facts[f.key] ?? '').trim();
      if (!v) continue;
      if (f.date) {
        const date = parseDate(v);
        if (date) item.issued = date;
      } else facts[f.key] = v;
    }
    for (const p of draft.people) {
      const n = parseName(p.text, p.one);
      if (n) (item[p.role] ??= []).push(n);
    }
    // ⚠ AN UNKNOWN KIND STAYS UNKNOWN. The draft cites as a book while nobody
    // has said otherwise, but that is a stand-in, not a fact — so `typed`
    // travels with the work, and `storedFacts` stores no kind for it.
    return { key, item, typed: draft.typed, origin: 'library' };
  }
  const sig = () => JSON.stringify([work('k').item, draft.typed]);

  function drawPeople() {
    const t = workType(draft.typeId);
    people.replaceChildren(
      ...draft.people.map((p, i) => {
        const li = personTpl.content.firstElementChild!.cloneNode(true) as HTMLLIElement;
        li.dataset.i = String(i);
        const role = li.querySelector<HTMLSelectElement>('[data-wf="role"]')!;
        for (const r of t.roles) role.add(new Option(r.label, r.role, false, r.role === p.role));
        const name = li.querySelector<Combo>('entity-combo')!;
        name.dataset.name = `wf-person-${i}`;
        name.dataset.idName = `wf-person-${i}-id`;
        name.dataset.options = peopleOptions;
        li.querySelector<HTMLInputElement>('[data-wf="one"]')!.checked = p.one;
        return li;
      }),
    );
    // A combo builds itself on being connected, so it takes its name after.
    people.querySelectorAll<Combo>('entity-combo').forEach((c, i) => c.setValue('', draft.people[i].text));
  }

  function drawFields() {
    fieldsBox.replaceChildren();
    for (const f of workType(draft.typeId).fields) {
      const label = document.createElement('label');
      label.className = 'f';
      const k = document.createElement('span');
      k.className = 'f__k';
      k.textContent = f.label;
      const input = document.createElement('input');
      input.autocomplete = 'off';
      input.dataset.field = String(f.key);
      input.value = draft.facts[f.key] ?? '';
      if (f.placeholder) input.placeholder = f.placeholder;
      if (f.date) input.inputMode = 'numeric';
      label.append(k, input);
      if (f.date) {
        const bad = document.createElement('span');
        bad.className = 'wf-bad';
        bad.id = `${root.id || 'wf'}-bad-${String(f.key)}`;
        bad.hidden = true;
        bad.textContent = 'A year — or year-month-day, “2016-03-04”.';
        input.setAttribute('aria-describedby', bad.id);
        label.append(bad);
      }
      fieldsBox.append(label);
    }
  }

  /** A date field that is not a date says so — on leaving it, not on every key. */
  function checkDate(el: HTMLInputElement): boolean {
    const bad = el.parentElement?.querySelector<HTMLElement>('.wf-bad');
    if (!bad) return true;
    const ok = !el.value.trim() || !!parseDate(el.value);
    bad.hidden = ok;
    if (ok) el.removeAttribute('aria-invalid');
    else el.setAttribute('aria-invalid', 'true');
    return ok;
  }

  kindSel.addEventListener('change', () => {
    // THE MAIN MAKER FOLLOWS THE KIND: a book's author is a film's director, a
    // song's artist, a podcast's host. (Found in round two: a new work starts
    // as a book, so a name typed after choosing Film was filed as its writer —
    // and cited without "directed by".)
    const was = workType(draft.typeId).roles[0].role;
    const t = workType(kindSel.value);
    const now = t.roles[0].role;
    for (const p of draft.people) {
      if (p.role === was || !t.roles.some((r) => r.role === p.role)) p.role = now;
    }
    draft.typeId = kindSel.value;
    draft.typed = true;
    unknownOpt.hidden = true;
    drawPeople();
    drawFields();
    opts.onChange();
  });
  const personAt = (el: Element) => draft.people[Number(el.closest<HTMLElement>('[data-i]')?.dataset.i)];
  people.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    const p = personAt(el);
    if (!p) return;
    if (el.dataset.wf === 'role') p.role = el.value as CslRole;
    else if (el.dataset.wf === 'one') p.one = (el as HTMLInputElement).checked;
    else return;
    opts.onChange();
  });
  // ⚠ A NAME TYPED AND NOT PICKED ANNOUNCES NOTHING. The combo takes typed
  // text as its value at once (a create-by-name) and fires `combo:change` only
  // for a pick or a clear — so a new person typed and tabbed past was never
  // seen (found in the lab: the chip named the title, not the director). The
  // quote sheet reads names at save; this reads them as typed.
  people.addEventListener('input', (e) => {
    const combo = (e.target as HTMLElement).closest<Combo>('entity-combo');
    const p = combo && personAt(combo);
    if (!combo || !p) return;
    p.text = combo.getName();
    p.id = undefined; // typed, so no longer the person who was picked
    opts.onChange();
  });
  people.addEventListener('combo:change', (e) => {
    const combo = e.target as Combo;
    const p = personAt(combo);
    if (!p) return;
    p.text = combo.getName();
    p.id = combo.getId() || undefined;
    // A person the Library knows arrives with the one-name guess the Library's
    // own works get; a tick corrects it.
    if (combo.getId()) {
      p.one = looksLikeOneName(p.text);
      combo.closest('li')!.querySelector<HTMLInputElement>('[data-wf="one"]')!.checked = p.one;
    }
    opts.onChange();
  });
  people.addEventListener('click', (e) => {
    const x = (e.target as HTMLElement).closest<HTMLElement>('[data-wf="remove"]');
    if (!x) return;
    const i = Number(x.closest<HTMLElement>('[data-i]')!.dataset.i);
    draft.people.splice(i, 1);
    if (!draft.people.length) draft.people.push({ role: workType(draft.typeId).roles[0].role, text: '', one: false });
    drawPeople();
    opts.onChange();
    people.querySelectorAll<HTMLInputElement>('.entity-combo__field')[Math.max(0, i - 1)]?.focus();
  });
  at('[data-wf-add-person]').addEventListener('click', () => {
    const t = workType(draft.typeId);
    // The next role along: a book's second person is more often its translator than a second author.
    const used = new Set(draft.people.map((p) => p.role));
    draft.people.push({ role: t.roles.find((r) => !used.has(r.role))?.role ?? t.roles[0].role, text: '', one: false });
    drawPeople();
    people
      .querySelectorAll<HTMLInputElement>('.entity-combo__field')
      .item(draft.people.length - 1)
      ?.focus();
  });
  fieldsBox.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    if (!el.dataset.field) return;
    draft.facts[el.dataset.field] = el.value;
    if (el.getAttribute('aria-invalid')) {
      if (el.dataset.field === 'title') el.removeAttribute('aria-invalid');
      else checkDate(el);
    }
    opts.onChange();
  });
  fieldsBox.addEventListener('focusout', (e) => checkDate(e.target as HTMLInputElement));
  // Enter in any box saves, as in any form — not on a select, a tick, or a
  // name (Enter there picks from the combo's menu).
  root.addEventListener('keydown', (e) => {
    const el = e.target as HTMLElement;
    if (!opts.onEnter || e.key !== 'Enter' || e.isComposing || !(el instanceof HTMLInputElement)) return;
    if (el.type === 'checkbox' || el.closest('entity-combo')) return;
    e.preventDefault();
    opts.onEnter();
  });

  return {
    load(w, newTitle = '') {
      draft = w ? draftOf(w) : blank(newTitle);
      kindSel.value = draft.typed ? draft.typeId : '';
      unknownOpt.hidden = draft.typed;
      drawPeople();
      drawFields();
      was = sig();
    },
    work,
    changed: () => sig() !== was,
    title: () => (draft.facts.title ?? '').trim(),
    missing() {
      const m = missingFacts(work('k'));
      if (!draft.facts.title?.trim()) m.unshift('a title');
      return [...new Set(m)];
    },
    check() {
      const dates = [...fieldsBox.querySelectorAll<HTMLInputElement>('input')].filter((el) => !checkDate(el));
      if (dates.length) {
        dates[0].focus();
        return false;
      }
      if (!draft.facts.title?.trim()) {
        const t = fieldsBox.querySelector<HTMLInputElement>('[data-field="title"]');
        t?.setAttribute('aria-invalid', 'true');
        t?.focus();
        return false;
      }
      return true;
    },
    firstGap() {
      if (!draft.typed) return kindSel;
      for (const need of workType(draft.typeId).needs) {
        if (need === 'creator') {
          if (!draft.people.some((p) => p.text.trim())) return people.querySelector('.entity-combo__field');
        } else if (!draft.facts[need]?.trim()) return fieldsBox.querySelector(`[data-field="${need}"]`);
      }
      return fieldsBox.querySelector('input');
    },
    filedUnder: () => draft.people.find((p) => p.id && p.text.trim())?.id ?? null,
    kind: kindSel,
  };
}
