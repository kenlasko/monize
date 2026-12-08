"use strict";

const { readFileSync } = require("fs");
const { join } = require("path");
const Sequencer = require("@jest/test-sequencer").default;
const { partitionByDuration, toShardKey } = require("./duration-shard.cjs");

const TIMINGS_FILE = join(__dirname, "shard-timings.json");

/**
 * Jest's default sequencer with `--shard` replaced by a duration-balanced
 * split (duration-shard.cjs). Ordering within a shard is unchanged: Jest's
 * own sort (failed first, then slowest first from its cache).
 *
 * The timings come only from the committed file, never from Jest's cache
 * directory: each shard restores its own cache, so reading it would let two
 * shards disagree about the partition.
 */
class DurationSequencer extends Sequencer {
  shard(tests, { shardIndex, shardCount }) {
    const timings = JSON.parse(readFileSync(TIMINGS_FILE, "utf8"));
    const byKey = new Map(
      tests.map((test) => [
        toShardKey(test.context.config.rootDir, test.path),
        test,
      ]),
    );
    const shards = partitionByDuration([...byKey.keys()], timings, shardCount);
    return shards[shardIndex - 1].map((key) => byKey.get(key));
  }
}

module.exports = DurationSequencer;
