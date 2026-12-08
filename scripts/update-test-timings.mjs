#!/usr/bin/env node
/**
 * Refreshes the per-file durations the test shards are balanced by:
 *
 *   backend/test/sharding/shard-timings.json   (unit + integration specs)
 *   frontend/test-sharding/shard-timings.json  (vitest files)
 *
 * Every test shard in `.github/workflows/ci.yml` uploads what it measured as a
 * `shard-timings-<suite>-<shard>` artifact. This downloads those artifacts
 * from the most recent successful CI runs, takes each file's median across
 * them (one slow runner does not move it), drops files that no longer exist,
 * and rewrites the two JSON files. Commit the result in its own PR.
 *
 *   node scripts/update-test-timings.mjs            # last 5 successful runs
 *   node scripts/update-test-timings.mjs --runs 10
 *
 * Needs an authenticated `gh`. Stale timings cost balance, never correctness:
 * a file missing from the table is weighed at the median, and every shard
 * computes the same partition from the same committed table.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Which committed table each suite's measurements feed, and the layer its paths are relative to. */
export const SUITES = {
  'backend-unit': { layer: 'backend', table: 'backend/test/sharding/shard-timings.json' },
  'backend-integration': { layer: 'backend', table: 'backend/test/sharding/shard-timings.json' },
  'frontend-unit': { layer: 'frontend', table: 'frontend/test-sharding/shard-timings.json' },
};

const ARTIFACT = /^shard-timings-(backend-unit|backend-integration|frontend-unit)-\d+$/;

/** @param {number[]} values */
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Folds several runs' measurements into one table: the median per file, to a
 * tenth of a second, keys sorted so a refresh diffs cleanly, and only for the
 * files in `livePaths`, so a deleted or renamed spec leaves the table with it.
 *
 * @param {ReadonlyArray<Readonly<Record<string, number>>>} samples
 * @param {ReadonlySet<string>} livePaths
 * @returns {Record<string, number>}
 */
export function mergeTimings(samples, livePaths) {
  /** @type {Map<string, number[]>} */
  const byPath = new Map();
  for (const sample of samples) {
    for (const [path, seconds] of Object.entries(sample)) {
      if (!livePaths.has(path) || typeof seconds !== 'number' || !(seconds > 0)) continue;
      const list = byPath.get(path) ?? [];
      list.push(seconds);
      byPath.set(path, list);
    }
  }
  return Object.fromEntries(
    [...byPath.keys()]
      .sort()
      .map((path) => [path, Math.max(0.1, Math.round(median(byPath.get(path)) * 10) / 10)]),
  );
}

/** @param {string} layer */
function trackedFiles(layer) {
  return new Set(
    execFileSync('git', ['ls-files', '--', layer], { cwd: REPO_ROOT, encoding: 'utf8' })
      .split('\n')
      .filter(Boolean)
      .map((path) => path.slice(layer.length + 1)),
  );
}

function parseRuns(argv) {
  const index = argv.indexOf('--runs');
  if (index === -1) return 5;
  const value = Number(argv[index + 1]);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`--runs takes a positive integer, got ${argv[index + 1]}`);
  }
  return value;
}

function main() {
  const runs = parseRuns(process.argv.slice(2));
  const ids = JSON.parse(
    execFileSync(
      'gh',
      ['run', 'list', '--workflow', 'ci.yml', '--status', 'success', '--limit', String(runs * 3), '--json', 'databaseId'],
      { cwd: REPO_ROOT, encoding: 'utf8' },
    ),
  ).map((run) => String(run.databaseId));

  /** @type {Map<string, Record<string, number>[]>} table path -> samples */
  const samples = new Map();
  const scratch = mkdtempSync(join(tmpdir(), 'shard-timings-'));
  let used = 0;
  try {
    for (const id of ids) {
      if (used === runs) break;
      const target = join(scratch, id);
      try {
        execFileSync('gh', ['run', 'download', id, '--pattern', 'shard-timings-*', '--dir', target], {
          cwd: REPO_ROOT,
          stdio: ['ignore', 'ignore', 'pipe'],
        });
      } catch {
        continue; // a run from before the timings artifacts existed, or expired
      }
      const artifacts = readdirSync(target).filter((name) => ARTIFACT.test(name));
      if (artifacts.length === 0) continue;
      used += 1;
      for (const artifact of artifacts) {
        const suite = ARTIFACT.exec(artifact)[1];
        const { table } = SUITES[suite];
        for (const file of readdirSync(join(target, artifact))) {
          const list = samples.get(table) ?? [];
          list.push(JSON.parse(readFileSync(join(target, artifact, file), 'utf8')));
          samples.set(table, list);
        }
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }

  if (used === 0) {
    console.error('No successful CI run carried shard-timings artifacts; nothing written.');
    process.exit(1);
  }
  for (const [table, tableSamples] of samples) {
    const layer = table.split('/')[0];
    const merged = mergeTimings(tableSamples, trackedFiles(layer));
    writeFileSync(join(REPO_ROOT, table), `${JSON.stringify(merged, null, 2)}\n`);
    console.log(`${table}: ${Object.keys(merged).length} files from ${used} run(s)`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
