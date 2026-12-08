"use strict";

/**
 * Splits test files into shards of near-equal expected duration.
 *
 * Jest's own `--shard` hashes each path and deals out equal file counts, so a
 * shard's length is whatever the hash happened to give it: the three
 * integration shards ran 651s, 786s and 871s on average over the same suite.
 * This packs by the recorded per-file duration instead (longest first, each
 * file onto the shard with the least time so far), which is within a few
 * seconds of an even split for this suite.
 *
 * Every shard runs this independently and must arrive at the same partition,
 * or a file would run twice or not at all. That holds because the inputs are
 * the same on every shard (the discovered paths of one commit and a timings
 * file committed with it) and every step is ordered: ties on duration break
 * on the path, and ties on load break on the lowest shard index. Nothing here
 * may read the clock, the environment or a cache.
 *
 * A file with no recorded duration (a spec added since the timings were last
 * refreshed) is weighed at the median of the files that have one, so a new
 * file costs balance in proportion to how unusual it is, never correctness.
 */

const DEFAULT_WEIGHT = 1;

/** @param {number[]} values */
function median(values) {
  if (values.length === 0) return DEFAULT_WEIGHT;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * @param {readonly string[]} paths repo-layer-relative POSIX paths
 * @param {Readonly<Record<string, number>>} timings seconds per path
 * @param {number} shardCount
 * @returns {string[][]} one list of paths per shard, shard 1 first
 */
function partitionByDuration(paths, timings, shardCount) {
  if (!Number.isInteger(shardCount) || shardCount < 1) {
    throw new Error(`shardCount must be a positive integer, got ${shardCount}`);
  }
  const unique = [...new Set(paths)];
  if (unique.length !== paths.length) {
    throw new Error("partitionByDuration was given the same path twice");
  }
  const known = unique
    .map((path) => timings[path])
    .filter((value) => typeof value === "number" && value > 0);
  const fallback = median(known);
  const weighted = unique
    .map((path) => {
      const recorded = timings[path];
      const weight =
        typeof recorded === "number" && recorded > 0 ? recorded : fallback;
      return { path, weight };
    })
    .sort((a, b) =>
      b.weight !== a.weight
        ? b.weight - a.weight
        : a.path < b.path
          ? -1
          : a.path > b.path
            ? 1
            : 0,
    );

  const shards = Array.from({ length: shardCount }, () => ({
    load: 0,
    paths: /** @type {string[]} */ ([]),
  }));
  for (const { path, weight } of weighted) {
    let lightest = 0;
    for (let index = 1; index < shards.length; index += 1) {
      if (shards[index].load < shards[lightest].load) lightest = index;
    }
    shards[lightest].load += weight;
    shards[lightest].paths.push(path);
  }
  return shards.map((shard) => shard.paths);
}

/** @param {string} root @param {string} absolute */
function toShardKey(root, absolute) {
  const normalize = (value) => value.replace(/\\/g, "/").replace(/\/+$/, "");
  const base = normalize(root);
  const path = normalize(absolute);
  if (!path.startsWith(`${base}/`)) {
    throw new Error(`${absolute} is not under ${root}`);
  }
  return path.slice(base.length + 1);
}

module.exports = { partitionByDuration, toShardKey, median };
