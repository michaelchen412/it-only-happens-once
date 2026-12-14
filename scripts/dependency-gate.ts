// The two questions CI asks of a dependency pull request, answered from what
// the pull request CHANGES rather than from what it is labelled.
//
//   node scripts/dependency-gate.ts audit <base-audit.json> <head-audit.json>
//     Fails if the head tree carries an advisory the base tree does not.
//
//   node scripts/dependency-gate.ts merge <base-sha> <head-sha>
//     Writes `merge=true|false` to $GITHUB_OUTPUT: may this Dependabot pull
//     request land on `main` — which deploys — without a person looking?
//
// Runs as TypeScript with no build step (Node ≥ 22.18 strips types natively;
// CI runs `engines.node`, 24.x), so it can be imported by the unit tests as it stands.
//
// ⚠ WHY THIS EXISTS. Between 2026-08-11 and 2026-12-07 Dependabot opened 28
// pull requests here and NONE were merged: this repo commits straight to
// `main`, so nobody's habit includes merging a PR. Every one was superseded a
// week later and closed. Meanwhile the advisories those bumps would have fixed
// kept the Monday audit red for thirteen consecutive weeks, a red check became
// background, and real breaks hid behind it. A dependency process that needs a
// human click every week is one that, on the evidence, does not happen.
//
// ⚠ THE AUDIT COMPARISON IS HALF OF THE FIX. A pull request used to fail the
// audit for advisories already on `main` — so a bump that fixed nine of eleven
// went red for the other two and could not land. Red on a pull request now
// means THIS PULL REQUEST made the tree worse. The Monday sweep and the
// lockfile-push audit still report the tree's standing state, absolutely.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// ── audit ────────────────────────────────────────────────────────────────────

type AuditVia = string | { url?: string; source?: number };
type AuditReport = { vulnerabilities?: Record<string, { via: AuditVia[] }>; error?: unknown };

/**
 * Every (package, advisory) pair in an `npm audit --json` report. A `via` that
 * is a bare string is a package that is vulnerable only THROUGH another, which
 * carries the advisory itself — counting it would double-count.
 *
 * ⚠ THROWS ON A REPORT WITH NO `vulnerabilities`. That is what `npm audit`
 * prints when it could not reach the registry, and reading it as "no
 * advisories" would turn an outage into a pass.
 */
export function advisories(report: AuditReport): Set<string> {
  if (!report || typeof report.vulnerabilities !== 'object') {
    throw new Error(`not an audit report: ${JSON.stringify(report).slice(0, 300)}`);
  }
  const out = new Set<string>();
  for (const [name, v] of Object.entries(report.vulnerabilities)) {
    for (const via of v.via) {
      if (typeof via !== 'string') out.add(`${name} ${via.url ?? via.source}`);
    }
  }
  return out;
}

/** Advisories in `head` that `base` did not have — what the pull request added. */
export function newAdvisories(base: AuditReport, head: AuditReport): string[] {
  const before = advisories(base);
  return [...advisories(head)].filter((a) => !before.has(a)).sort();
}

// ── merge ────────────────────────────────────────────────────────────────────

/**
 * Packages whose bumps wait for a person, however green the build. Not a list
 * of risky packages — a list of surfaces where this repo has already learned
 * that compiling is not verifying:
 *   · TipTap and ProseMirror are the composer. A behaviour change there is not
 *     a broken page, it is an essay saved differently, and that is written to
 *     the database the next time anything is saved.
 *   · daisyUI owns every colour token on the site; the check for it is "look at
 *     both themes at two widths", which no CI here can do.
 * Matched against EVERY package whose resolved version moves, not only direct
 * dependencies: ProseMirror arrives through `@tiptap/pm`, and a lockfile
 * refresh can move it with TipTap's own version untouched.
 */
export const LOOK_FIRST: RegExp[] = [/^@tiptap\//, /^prosemirror-/, /^daisyui$/];

/** The only files a dependency bump has any reason to touch. */
const DEPENDENCY_FILES = new Set(['package.json', 'package-lock.json']);

type Lock = { packages: Record<string, { version?: string; dependencies?: Record<string, string> }> };
type Manifest = Record<string, unknown> & {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

/** `node_modules/a/node_modules/@s/b` → `@s/b`. */
const nameOf = (key: string) => key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
const majorOf = (version: string) => Number(version.split('.')[0]);

/** Every package name whose installed version differs between two lockfiles. */
export function movedPackages(base: Lock, head: Lock): string[] {
  const moved = new Set<string>();
  for (const key of new Set([...Object.keys(base.packages), ...Object.keys(head.packages)])) {
    if (key === '' || base.packages[key]?.version === head.packages[key]?.version) continue;
    moved.add(nameOf(key));
  }
  return [...moved].sort();
}

/** The manifest with every dependency's version blanked: what is left must not move. */
const shapeOf = (m: Manifest) =>
  JSON.stringify({
    ...m,
    dependencies: Object.keys(m.dependencies ?? {}),
    devDependencies: Object.keys(m.devDependencies ?? {}),
  });

export type MergeInput = {
  files: string[];
  base: { manifest: Manifest; lock: Lock };
  head: { manifest: Manifest; lock: Lock };
};

/**
 * May this bump land unattended? Every reason it may not, or none.
 *
 * ⚠ DECIDED FROM THE DIFF, NOT FROM DEPENDABOT'S LABELS. Group names, branch
 * names and `fetch-metadata`'s `update-type` all describe what Dependabot
 * MEANT to do; a grouped PR's update type is not even documented. The diff is
 * what would deploy.
 *
 * ⚠ THE BUILD IS NOT RE-ASKED HERE. The workflow only runs this after `verify`,
 * `build` (the full `npm run build`, server-bundle check included) and the
 * audit comparison have passed — this adds the questions a build cannot answer.
 */
export function mergeDecision({ files, base, head }: MergeInput): string[] {
  const reasons: string[] = [];

  const stray = files.filter((f) => !DEPENDENCY_FILES.has(f));
  if (stray.length) reasons.push(`touches files a dependency bump has no reason to: ${stray.join(', ')}`);

  // Scripts, overrides, engines — anything but a version string — is a change
  // of a different kind, whoever made it.
  if (shapeOf(base.manifest) !== shapeOf(head.manifest)) {
    reasons.push('package.json changes more than dependency versions');
  }

  const held = movedPackages(base.lock, head.lock).filter((n) => LOOK_FIRST.some((re) => re.test(n)));
  if (held.length) reasons.push(`moves look-first packages: ${held.join(', ')}`);

  // A major is a decision (dependabot.yml never groups one, but a SECURITY
  // update may need one). Read from the resolved versions, not the ranges.
  const direct = Object.keys({ ...head.manifest.dependencies, ...head.manifest.devDependencies });
  const majors = direct.filter((n) => {
    const from = base.lock.packages[`node_modules/${n}`]?.version;
    const to = head.lock.packages[`node_modules/${n}`]?.version;
    return from && to && majorOf(to) !== majorOf(from);
  });
  if (majors.length) reasons.push(`crosses a major version: ${majors.join(', ')}`);

  return reasons;
}

// ── CLI ──────────────────────────────────────────────────────────────────────

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });
const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const summary = (text: string) =>
  process.env.GITHUB_STEP_SUMMARY && appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n');

function cliAudit(basePath: string, headPath: string) {
  const added = newAdvisories(readJson(basePath), readJson(headPath));
  if (!added.length) {
    console.log('No advisory that the base tree does not already carry.');
    return;
  }
  const list = added.map((a) => `- ${a}`).join('\n');
  console.error(`This pull request ADDS ${added.length} advisor${added.length === 1 ? 'y' : 'ies'}:\n${list}`);
  summary(`### Advisories this pull request adds\n\n${list}`);
  process.exit(1);
}

function cliMerge(baseSha: string, headSha: string) {
  // Against the merge base, so a `main` that moved on since the branch was cut
  // does not read as this pull request's change.
  const mb = git('merge-base', baseSha, headSha).trim();
  const at = (sha: string) => ({
    manifest: JSON.parse(git('show', `${sha}:package.json`)),
    lock: JSON.parse(git('show', `${sha}:package-lock.json`)),
  });
  const files = git('diff', '--name-only', mb, headSha).split('\n').filter(Boolean);
  const reasons = mergeDecision({ files, base: at(mb), head: at(headSha) });
  const merge = reasons.length === 0;
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `merge=${merge}\n`);
  if (merge) {
    console.log('Green, and nothing here needs a look: merging.');
    summary('Merged unattended: green build, no look-first package, no major, nothing but versions.');
  } else {
    const list = reasons.map((r) => `- ${r}`).join('\n');
    // A notice, not a failure: holding is the gate working, and a red run
    // would teach the same thing the thirteen red Mondays did.
    console.log(`::notice title=Held for a look::${reasons.join('; ')}`);
    summary(`### Held for a look — merge it by hand once checked\n\n${list}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === 'audit' && a && b) cliAudit(a, b);
  else if (cmd === 'merge' && a && b) cliMerge(a, b);
  else {
    console.error('usage: dependency-gate.ts audit <base.json> <head.json> | merge <base-sha> <head-sha>');
    process.exit(2);
  }
}
