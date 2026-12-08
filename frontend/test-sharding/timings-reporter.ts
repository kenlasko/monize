import { mkdirSync, writeFileSync } from 'fs';
import { dirname } from 'path';
import type { Reporter, TestModule, Vitest } from 'vitest/node';

import { toShardKey } from './duration-shard';

/**
 * Records how long each test file took, for `shard-timings.json`: the
 * environment, setup, import and test time together, which is what a worker
 * spends on the file. Writes only when SHARD_TIMINGS_FILE names an output path
 * (CI sets it). `scripts/update-test-timings.mjs` takes the median over runs.
 */
export default class TimingsReporter implements Reporter {
  private root = '';

  onInit(vitest: Vitest): void {
    this.root = vitest.config.root;
  }

  onTestRunEnd(testModules: ReadonlyArray<TestModule>): void {
    const output = process.env.SHARD_TIMINGS_FILE;
    if (!output) return;
    const timings: Record<string, number> = {};
    for (const testModule of testModules) {
      const d = testModule.diagnostic();
      const ms =
        d.environmentSetupDuration + d.prepareDuration + d.collectDuration + d.setupDuration + d.duration;
      if (!(ms > 0)) continue;
      let key: string;
      try {
        key = toShardKey(this.root, testModule.moduleId);
      } catch {
        continue; // outside the root: not a file the sequencer shards
      }
      timings[key] = Math.round(ms / 100) / 10;
    }
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, `${JSON.stringify(timings, null, 2)}\n`);
  }
}
