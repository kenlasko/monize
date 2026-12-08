import { createRequire } from 'module';
import path from 'path';
import { describe, expect, it } from 'vitest';
import type { TestSpecification, Vitest } from 'vitest/node';

import { median, partitionByDuration, toShardKey } from '../../test-sharding/duration-shard';
import { DurationSequencer } from '../../test-sharding/sequencer';
import timings from '../../test-sharding/shard-timings.json';
import config from '../../vitest.config';

/**
 * The CI shards are balanced by recorded duration
 * (`test-sharding/duration-shard.ts`), which is only safe while every shard
 * computes the same partition and hands Vitest back exactly its own files. The
 * CI side (each matrix running every shard index it partitions into) is held by
 * `backend/src/common/test-sharding.guard.spec.ts`.
 */

const backendCopy = createRequire(import.meta.url)(
  path.resolve(__dirname, '../../../backend/test/sharding/duration-shard.cjs'),
) as { partitionByDuration: typeof partitionByDuration };

const sortPaths = (paths: string[]) => [...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

describe('partitionByDuration', () => {
  const paths = Array.from({ length: 23 }, (_, i) => `src/f${i}.test.ts`);
  const weights = Object.fromEntries(paths.map((p, i) => [p, ((i * 37) % 11) + 1]));

  it.each([1, 2, 3, 4, 7, 30])('puts every file in exactly one of %i shards', (count) => {
    const shards = partitionByDuration(paths, weights, count);
    expect(shards).toHaveLength(count);
    expect(sortPaths(shards.flat())).toEqual(sortPaths(paths));
  });

  it('gives the same partition whatever order the files were discovered in', () => {
    expect(partitionByDuration([...paths].reverse(), weights, 4)).toEqual(
      partitionByDuration(paths, weights, 4),
    );
  });

  it('balances by duration, not by file count', () => {
    expect(partitionByDuration(['a', 'b', 'c', 'd', 'e'], { a: 10, b: 1, c: 1, d: 1, e: 1 }, 2)).toEqual([
      ['a'],
      ['b', 'c', 'd', 'e'],
    ]);
  });

  it('weighs a file with no recorded duration at the median', () => {
    expect(median([1, 9, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(partitionByDuration(['new', 'x', 'y', 'z'], { x: 4, y: 4, z: 1 }, 2)).toEqual([
      ['new', 'y'],
      ['x', 'z'],
    ]);
  });

  it('refuses a duplicate path and a non-positive shard count', () => {
    expect(() => partitionByDuration(['a', 'a'], {}, 2)).toThrow(/twice/);
    expect(() => partitionByDuration(['a'], {}, 0)).toThrow(/positive/);
  });

  it('keys a path by its place under the root, in POSIX form', () => {
    expect(toShardKey('/r/frontend', '/r/frontend/src/a.test.ts')).toBe('src/a.test.ts');
    expect(toShardKey('C:\\r\\frontend', 'C:\\r\\frontend\\src\\a.test.ts')).toBe('src/a.test.ts');
    expect(() => toShardKey('/r/frontend', '/r/backend/a.spec.ts')).toThrow();
  });

  it('agrees with the backend copy on the real table', () => {
    const table = timings as Record<string, number>;
    const files = [...Object.keys(table), 'src/not-yet-timed.test.ts'];
    for (const count of [2, 3, 4, 5]) {
      expect(partitionByDuration(files, table, count)).toEqual(
        backendCopy.partitionByDuration(files, table, count),
      );
    }
  });
});

describe('DurationSequencer', () => {
  const root = '/repo/frontend';
  const specs = Array.from(
    { length: 10 },
    (_, i) => ({ moduleId: `${root}/src/s${i}.test.ts` }) as unknown as TestSpecification,
  );
  const sequencerFor = (index: number, count: number) =>
    new DurationSequencer({ config: { root, shard: { index, count } } } as unknown as Vitest);

  it('hands back every file exactly once across the shards', async () => {
    const count = 4;
    const seen = (
      await Promise.all(Array.from({ length: count }, (_, i) => sequencerFor(i + 1, count).shard(specs)))
    ).flat();
    expect(seen).toHaveLength(specs.length);
    expect(new Set(seen)).toEqual(new Set(specs));
  });
});

describe('vitest config', () => {
  it('shards with the duration sequencer', () => {
    expect(config.test?.sequence?.sequencer).toBe(DurationSequencer);
  });

  it('keeps a well-formed timings table', () => {
    const malformed = Object.entries(timings as Record<string, unknown>).filter(
      ([file, seconds]) =>
        !/^src\/.+\.(test|spec)\.tsx?$/.test(file) || typeof seconds !== 'number' || !(seconds > 0),
    );
    expect(malformed).toEqual([]);
  });
});
