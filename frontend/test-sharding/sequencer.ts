import { readFileSync } from 'fs';
import { join } from 'path';
import { BaseSequencer, type TestSpecification } from 'vitest/node';

import { partitionByDuration, toShardKey } from './duration-shard';

const TIMINGS_FILE = join(__dirname, 'shard-timings.json');

/**
 * Vitest's default sequencer with `--shard` replaced by a duration-balanced
 * split (`duration-shard.ts`); ordering within a shard is Vitest's own.
 *
 * The timings come only from the committed file, never from Vitest's results
 * cache: each runner has its own, and reading it would let two shards disagree
 * about the partition.
 */
export class DurationSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard!;
    const timings = JSON.parse(readFileSync(TIMINGS_FILE, 'utf8')) as Record<string, number>;
    const byKey = new Map<string, TestSpecification[]>();
    for (const spec of files) {
      // A file can be specified once per project; keep a file's specifications
      // together so the partition is over files.
      const key = toShardKey(this.ctx.config.root, spec.moduleId);
      byKey.set(key, [...(byKey.get(key) ?? []), spec]);
    }
    const shards = partitionByDuration([...byKey.keys()], timings, count);
    return shards[index - 1].flatMap((key) => byKey.get(key) ?? []);
  }
}
