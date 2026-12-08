import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mergeTimings } from './update-test-timings.mjs';

const live = new Set(['src/a.spec.ts', 'src/b.spec.ts', 'src/c.spec.ts']);

test('takes the median of each file across runs, so one slow runner does not move it', () => {
  const merged = mergeTimings(
    [{ 'src/a.spec.ts': 10 }, { 'src/a.spec.ts': 11 }, { 'src/a.spec.ts': 90 }],
    live,
  );
  assert.deepEqual(merged, { 'src/a.spec.ts': 11 });
});

test('averages the middle pair for an even number of runs', () => {
  assert.deepEqual(mergeTimings([{ 'src/a.spec.ts': 2 }, { 'src/a.spec.ts': 3 }], live), {
    'src/a.spec.ts': 2.5,
  });
});

test('drops files that are no longer tracked', () => {
  const merged = mergeTimings([{ 'src/a.spec.ts': 1, 'src/deleted.spec.ts': 50 }], live);
  assert.deepEqual(Object.keys(merged), ['src/a.spec.ts']);
});

test('ignores non-positive and non-numeric measurements', () => {
  const merged = mergeTimings(
    [{ 'src/a.spec.ts': 0, 'src/b.spec.ts': -1, 'src/c.spec.ts': 'x' }, { 'src/a.spec.ts': 4 }],
    live,
  );
  assert.deepEqual(merged, { 'src/a.spec.ts': 4 });
});

test('sorts keys and rounds to a tenth of a second, never to zero', () => {
  const merged = mergeTimings([{ 'src/c.spec.ts': 1.26, 'src/a.spec.ts': 0.01 }], live);
  assert.deepEqual(Object.keys(merged), ['src/a.spec.ts', 'src/c.spec.ts']);
  assert.equal(merged['src/a.spec.ts'], 0.1);
  assert.equal(merged['src/c.spec.ts'], 1.3);
});
