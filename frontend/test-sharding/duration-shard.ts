/**
 * Splits test files into shards of near-equal expected duration.
 *
 * Vitest's own `--shard` sorts files by a hash of their path and deals out
 * equal counts, so a shard's length is whatever the hash gave it: on one run
 * the three shards held 1382s, 1001s and 984s of work. This packs by the
 * recorded per-file duration instead (longest first, each file onto the shard
 * with the least time so far).
 *
 * Every shard runs this independently and must arrive at the same partition,
 * or a file would run twice or not at all. That holds because the inputs are
 * the same on every shard (the discovered paths of one commit and a timings
 * file committed with it) and every step is ordered: ties on duration break on
 * the path, ties on load on the lowest shard index. Nothing here may read the
 * clock, the environment or a cache.
 *
 * A file with no recorded duration is weighed at the median of those that have
 * one. The backend has the same algorithm in
 * `backend/test/sharding/duration-shard.cjs`.
 */

const DEFAULT_WEIGHT = 1;

export function median(values: readonly number[]): number {
  if (values.length === 0) return DEFAULT_WEIGHT;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const isDuration = (value: unknown): value is number => typeof value === 'number' && value > 0;

export function partitionByDuration(
  paths: readonly string[],
  timings: Readonly<Record<string, number>>,
  shardCount: number,
): string[][] {
  if (!Number.isInteger(shardCount) || shardCount < 1) {
    throw new Error(`shardCount must be a positive integer, got ${shardCount}`);
  }
  const unique = [...new Set(paths)];
  if (unique.length !== paths.length) {
    throw new Error('partitionByDuration was given the same path twice');
  }
  const fallback = median(unique.map((path) => timings[path]).filter(isDuration));
  const weighted = unique
    .map((path) => ({ path, weight: isDuration(timings[path]) ? timings[path] : fallback }))
    .sort((a, b) =>
      b.weight !== a.weight ? b.weight - a.weight : a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
    );

  const loads = new Array<number>(shardCount).fill(0);
  const shards: string[][] = Array.from({ length: shardCount }, () => []);
  for (const { path, weight } of weighted) {
    let lightest = 0;
    for (let index = 1; index < shardCount; index += 1) {
      if (loads[index] < loads[lightest]) lightest = index;
    }
    loads[lightest] += weight;
    shards[lightest].push(path);
  }
  return shards;
}

export function toShardKey(root: string, absolute: string): string {
  const normalize = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '');
  const base = normalize(root);
  const path = normalize(absolute);
  if (!path.startsWith(`${base}/`)) {
    throw new Error(`${absolute} is not under ${root}`);
  }
  return path.slice(base.length + 1);
}
