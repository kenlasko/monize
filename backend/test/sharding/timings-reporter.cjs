"use strict";

const { mkdirSync, writeFileSync } = require("fs");
const { dirname } = require("path");
const { toShardKey } = require("./duration-shard.cjs");

/**
 * Records how long each test file took, for shard-timings.json. Writes only
 * when SHARD_TIMINGS_FILE names an output path (CI sets it), so adding the
 * reporter to a local run changes nothing. The file is one shard's
 * measurements; scripts/update-test-timings.mjs takes the median of several
 * runs' worth.
 */
class TimingsReporter {
  constructor(globalConfig) {
    this.rootDir = globalConfig.rootDir;
  }

  onRunComplete(_contexts, results) {
    const output = process.env.SHARD_TIMINGS_FILE;
    if (!output) return;
    const timings = {};
    for (const result of results.testResults) {
      const { start, end } = result.perfStats;
      if (!start || !end) continue;
      let key;
      try {
        key = toShardKey(this.rootDir, result.testFilePath);
      } catch {
        continue; // outside the root: not a file the sequencer shards
      }
      timings[key] = Math.round((end - start) / 100) / 10;
    }
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, `${JSON.stringify(timings, null, 2)}\n`);
  }
}

module.exports = TimingsReporter;
