import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// ⚠ EVERY COPY OF `@napi-rs/wasm-runtime` MUST SEE ONE `@emnapi` PAIR.
//
// The runtime takes `@emnapi/core` and `@emnapi/runtime` as PEERS, with ranges
// that each allow 1.x or 2.0 betas independently — but the two halves only
// work as a matched pair. npm resolves a hoisted package's peers from wherever
// that package landed, not from the package that asked for it, so a lockfile
// refresh can hand one runtime core 2.0-beta and runtime 1.11. Nothing fails
// to install; the WASM module just comes up with NO EXPORTS.
//
// That happened on 2026-12-14: Dependabot's Astro 7.5 bump reshuffled hoisting
// under `@astrojs/astro2tsx` (the language server's .astro → TSX converter),
// and `astro check` died with "convertToTsx is not a function" — an error that
// names neither package. The `overrides` entry for `@astrojs/astro2tsx` in
// package.json pins that runtime's pair; this test is what says so in plain
// words the next time ANY runtime in the tree is split, before a 30-second
// trip through `astro check` produces something cryptic instead.

type Lock = { packages: Record<string, { version?: string }> };
const lock: Lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));

/** Where Node finds `dep` from the package installed at `key`: its own node_modules, then each ancestor's. */
function resolveFrom(key: string, dep: string): string | undefined {
  let at = key;
  for (;;) {
    const candidate = `${at ? `${at}/` : ''}node_modules/${dep}`;
    if (lock.packages[candidate]) return candidate;
    if (!at) return undefined;
    const up = at.lastIndexOf('/node_modules/');
    at = up === -1 ? '' : at.slice(0, up);
  }
}

const runtimes = Object.keys(lock.packages).filter((k) => k.endsWith('node_modules/@napi-rs/wasm-runtime'));

describe('@napi-rs/wasm-runtime sees a matched @emnapi pair', () => {
  it('the lockfile has runtimes to check', () => {
    expect(runtimes.length).toBeGreaterThan(0);
  });

  it.each(runtimes)('%s', (key) => {
    const core = resolveFrom(key, '@emnapi/core');
    const runtime = resolveFrom(key, '@emnapi/runtime');
    const pair = {
      core: core && lock.packages[core].version,
      runtime: runtime && lock.packages[runtime].version,
    };
    expect(pair.core, `${key} resolves no @emnapi/core`).toBeDefined();
    expect(
      pair.runtime,
      `${key} resolves @emnapi/core ${pair.core} but @emnapi/runtime ${pair.runtime}. ` +
        `Pin both to one version with a scoped \`overrides\` entry in package.json (see the one for @astrojs/astro2tsx).`,
    ).toBe(pair.core);
  });
});
