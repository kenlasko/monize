"use strict";

const assert = require("node:assert/strict");
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { test } = require("node:test");

const {
  findCoverageFiles,
  mergeCoverageFiles,
  thresholdFailures,
} = require("./merge-coverage.cjs");

/** One file with two statements; `hits` is the count each statement ran. */
function fileCoverage(path, hits) {
  const loc = (line) => ({
    start: { line, column: 0 },
    end: { line, column: 10 },
  });
  return {
    [path]: {
      path,
      statementMap: { 0: loc(1), 1: loc(2) },
      fnMap: {},
      branchMap: {},
      s: { 0: hits[0], 1: hits[1] },
      f: {},
      b: {},
    },
  };
}

test("merges the shards so a statement either one ran counts as covered", () => {
  const dir = mkdtempSync(join(tmpdir(), "merge-coverage-"));
  try {
    mkdirSync(join(dir, "shard-1"));
    mkdirSync(join(dir, "shard-2"));
    // Each shard ran one of the two statements: alone each is 50%.
    writeFileSync(
      join(dir, "shard-1", "coverage-final.json"),
      JSON.stringify(fileCoverage("/src/a.ts", [3, 0])),
    );
    writeFileSync(
      join(dir, "shard-2", "coverage-final.json"),
      JSON.stringify(fileCoverage("/src/a.ts", [0, 1])),
    );
    const files = findCoverageFiles(dir);
    assert.equal(files.length, 2);
    const summary = mergeCoverageFiles(files).getCoverageSummary().toJSON();
    assert.equal(summary.statements.covered, 2);
    assert.equal(summary.statements.pct, 100);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("reads thresholds the way Jest does", () => {
  const summary = {
    branches: { total: 10, covered: 8, pct: 80 },
    functions: { total: 10, covered: 10, pct: 100 },
    lines: { total: 100, covered: 95, pct: 95 },
    statements: { total: 100, covered: 93, pct: 93 },
  };
  assert.deepEqual(
    thresholdFailures(summary, { functions: 95, lines: 95 }),
    [],
    "a percentage equal to the threshold passes",
  );
  assert.deepEqual(
    thresholdFailures(summary, { branches: 85, statements: 94 }),
    [
      "branches: 80% is below the 85% threshold",
      "statements: 93% is below the 94% threshold",
    ],
  );
  assert.deepEqual(thresholdFailures(summary, { lines: -5 }), []);
  assert.deepEqual(thresholdFailures(summary, { lines: -4 }), [
    "lines: 5 uncovered exceeds the 4 allowed",
  ]);
});
