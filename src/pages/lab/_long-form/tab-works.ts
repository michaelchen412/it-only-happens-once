// The long-form lab's stand-in for saving a work (plan 47 · step 5, round two).
// Client and server both, so no dependencies but the work model.
//
// ⚠ LAB-ONLY. The shipped citing sheet saves a work to the Library on Cite
// (`works.save`; phase C, decision 5); the lab never writes, so a work made or
// corrected on its bench lives in the tab and rides along with "Read it ↗".
import type { LibraryWork } from '../../../lib/work-types';

/**
 * The Library as the tab sees it: the works the writing bench made or changed
 * in its tab (kept in `sessionStorage`, sent with "Read it ↗", saved nowhere)
 * laid over the stored ones. Both benches use it, so they agree.
 */
export function withTabWorks(works: LibraryWork[], posted: unknown): LibraryWork[] {
  let tab: unknown = posted;
  if (typeof posted === 'string') {
    try {
      tab = JSON.parse(posted);
    } catch {
      return works;
    }
  }
  if (!Array.isArray(tab)) return works;
  const byKey = new Map(works.map((w) => [w.key, w]));
  for (const w of tab) {
    if (w && typeof w.key === 'string' && w.item && typeof w.item === 'object') {
      byKey.set(w.key, { key: w.key, item: { ...w.item, id: w.key }, typed: !!w.typed, origin: 'tab' });
    }
  }
  return [...byKey.values()];
}
