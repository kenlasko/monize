"use strict";

/**
 * Merges the unit-test shards' coverage and applies the coverage gate once,
 * over the whole suite.
 *
 *   node scripts/merge-coverage.cjs <dir> [<output-dir>]
 *
 * Every `coverage-final.json` under <dir> (one per shard) is merged into one
 * map; the text summary is printed, `coverage-final.json` and `lcov.info` are
 * written to <output-dir> (default `coverage`), and the process exits 1 when
 * the merged figures fall below `jest.coverageThreshold.global` in
 * package.json. Each shard runs with its own thresholds switched off, because
 * half the suite covers half the code; this is where they apply.
 *
 * The istanbul libraries are the ones Jest itself reports with, resolved
 * through `@jest/reporters`, so the merge reads exactly the format the shards
 * wrote and the numbers match what an unsharded `jest --coverage` would print.
 */

const { existsSync, readdirSync, readFileSync } = require("fs");
const { createRequire } = require("module");
const { join, resolve } = require("path");

const jestRequire = createRequire(require.resolve("@jest/reporters"));
const libCoverage = jestRequire("istanbul-lib-coverage");
const libReport = jestRequire("istanbul-lib-report");
const reports = jestRequire("istanbul-reports");

const BACKEND_DIR = resolve(__dirname, "..");
const KEYS = ["branches", "functions", "lines", "statements"];

/**
 * Every `coverage-final.json` under `dir`, at any depth, in a stable order.
 * Each path comes from the directory entry itself (`parentPath`), so nothing
 * here joins a name onto the argument.
 *
 * @param {string} dir @returns {string[]}
 */
function findCoverageFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name === "coverage-final.json")
    .map((entry) => `${entry.parentPath}/${entry.name}`)
    .sort();
}

/**
 * Jest's reading of a global threshold: a non-negative number is the lowest
 * acceptable percentage, a negative one the most uncovered entities allowed.
 *
 * @param {Record<string, {total: number, covered: number, pct: number}>} summary
 * @param {Partial<Record<string, number>>} thresholds
 * @returns {string[]} one message per threshold missed
 */
function thresholdFailures(summary, thresholds) {
  return KEYS.flatMap((key) => {
    const threshold = thresholds[key];
    if (typeof threshold !== "number") return [];
    const { total, covered, pct } = summary[key];
    if (threshold >= 0) {
      return pct < threshold
        ? [`${key}: ${pct}% is below the ${threshold}% threshold`]
        : [];
    }
    const uncovered = total - covered;
    return uncovered > -threshold
      ? [`${key}: ${uncovered} uncovered exceeds the ${-threshold} allowed`]
      : [];
  });
}

/** @param {string[]} files */
function mergeCoverageFiles(files) {
  const map = libCoverage.createCoverageMap({});
  for (const file of files) {
    map.merge(JSON.parse(readFileSync(file, "utf8")));
  }
  return map;
}

function main(argv) {
  const [input, output = join(BACKEND_DIR, "coverage")] = argv;
  if (!input || !existsSync(input)) {
    console.error(
      "usage: node scripts/merge-coverage.cjs <dir> [<output-dir>]",
    );
    return 2;
  }
  const files = findCoverageFiles(resolve(input));
  if (files.length === 0) {
    console.error(`no coverage-final.json under ${input}`);
    return 1;
  }
  const map = mergeCoverageFiles(files);
  const context = libReport.createContext({
    dir: resolve(output),
    coverageMap: map,
  });
  for (const reporter of ["json", "lcovonly", "text-summary"]) {
    reports.create(reporter).execute(context);
  }

  const thresholds =
    JSON.parse(readFileSync(join(BACKEND_DIR, "package.json"), "utf8")).jest
      ?.coverageThreshold?.global ?? {};
  const failures = thresholdFailures(
    map.getCoverageSummary().toJSON(),
    thresholds,
  );
  console.log(`merged ${files.length} shard report(s)`);
  for (const failure of failures)
    console.error(`coverage threshold: ${failure}`);
  return failures.length === 0 ? 0 : 1;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = { findCoverageFiles, mergeCoverageFiles, thresholdFailures };
