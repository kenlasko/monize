import { readFileSync } from "fs";
import { load } from "js-yaml";
import { join } from "path";

import {
  median,
  partitionByDuration,
  toShardKey,
} from "../../test/sharding/duration-shard.cjs";
import { findRepoRoot, gitListFiles, requireRepoRoot } from "./repo-tree.util";

/**
 * The CI test shards are balanced by recorded duration
 * (`test/sharding/duration-shard.cjs`), and that split is only safe while
 * every shard computes the same partition and the workflow asks for every
 * shard it partitions into. A matrix of `[1, 2, 3]` over `--shard=N/4` drops a
 * quarter of the suite and every job is green, so the wiring is checked here
 * rather than trusted:
 *
 *  1. the partition covers every file exactly once, for every shard count,
 *     and does not depend on the order the files were discovered in;
 *  2. both backend Jest configs that CI shards use the duration sequencer,
 *     and the sequencer hands Jest back exactly its own tests;
 *  3. every sharded job in ci.yml runs each shard index from 1 to the
 *     denominator it passes to `--shard`, and every shard of the real suite
 *     gets at least one file;
 *  4. the timings table is well formed.
 */

const REPO_ROOT = findRepoRoot(__dirname);
const describeTree = REPO_ROOT || process.env.CI ? describe : describe.skip;
const BACKEND_DIR = join(__dirname, "..", "..");

// eslint-disable-next-line @typescript-eslint/no-require-imports
const DurationSequencer = require("../../test/sharding/sequencer.cjs") as new (
  options: unknown,
) => {
  shard(
    tests: FakeTest[],
    options: { shardIndex: number; shardCount: number },
  ): FakeTest[];
};

type FakeTest = { path: string; context: { config: { rootDir: string } } };

const flatSorted = (shards: string[][]): string[] =>
  shards.flat().sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

describe("partitionByDuration", () => {
  const paths = Array.from({ length: 23 }, (_, i) => `test/f${i}.spec.ts`);
  const timings = Object.fromEntries(
    paths.map((path, i) => [path, ((i * 37) % 11) + 1]),
  );

  it.each([1, 2, 3, 4, 7, 30])(
    "puts every file in exactly one of %i shards",
    (count) => {
      const shards = partitionByDuration(paths, timings, count);
      expect(shards).toHaveLength(count);
      expect(flatSorted(shards)).toEqual([...paths].sort());
    },
  );

  it("gives the same partition whatever order the files were discovered in", () => {
    const reversed = [...paths].reverse();
    expect(partitionByDuration(reversed, timings, 4)).toEqual(
      partitionByDuration(paths, timings, 4),
    );
  });

  it("balances by duration, not by file count", () => {
    const shards = partitionByDuration(
      ["a", "b", "c", "d", "e"],
      { a: 10, b: 1, c: 1, d: 1, e: 1 },
      2,
    );
    expect(shards).toEqual([["a"], ["b", "c", "d", "e"]]);
  });

  it("weighs a file with no recorded duration at the median", () => {
    expect(median([1, 9, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    const shards = partitionByDuration(
      ["new", "x", "y", "z"],
      { x: 4, y: 4, z: 1 },
      2,
    );
    // new weighs the median, 4, so it ties x and y and sorts first by path;
    // z, the only light file, goes to whichever shard holds one heavy file.
    expect(shards).toEqual([
      ["new", "y"],
      ["x", "z"],
    ]);
  });

  it("splits by count when nothing has a recorded duration", () => {
    const shards = partitionByDuration(["d", "c", "b", "a"], {}, 2);
    expect(shards).toEqual([
      ["a", "c"],
      ["b", "d"],
    ]);
  });

  it("refuses a duplicate path and a non-positive shard count", () => {
    expect(() => partitionByDuration(["a", "a"], {}, 2)).toThrow(/twice/);
    expect(() => partitionByDuration(["a"], {}, 0)).toThrow(/positive/);
  });

  it("keys a path by its place under the root, in POSIX form", () => {
    expect(toShardKey("/r/backend", "/r/backend/test/a.spec.ts")).toBe(
      "test/a.spec.ts",
    );
    expect(toShardKey("C:\\r\\backend", "C:\\r\\backend\\src\\a.spec.ts")).toBe(
      "src/a.spec.ts",
    );
    expect(() => toShardKey("/r/backend", "/r/frontend/a.spec.ts")).toThrow();
  });
});

describe("DurationSequencer", () => {
  const rootDir = "/repo/backend";
  const tests: FakeTest[] = Array.from({ length: 10 }, (_, i) => ({
    path: `${rootDir}/test/integration/s${i}.integration.spec.ts`,
    context: { config: { rootDir } },
  }));

  it("hands back every test exactly once across the shards", () => {
    const sequencer = new DurationSequencer({ contexts: [], globalConfig: {} });
    const shardCount = 4;
    const seen = Array.from({ length: shardCount }, (_, i) =>
      sequencer.shard(tests, { shardIndex: i + 1, shardCount }),
    ).flat();
    expect(seen).toHaveLength(tests.length);
    expect(new Set(seen)).toEqual(new Set(tests));
  });
});

describe("backend jest configs", () => {
  const SEQUENCER = "<rootDir>/test/sharding/sequencer.cjs";

  it("shard the unit and integration suites with the duration sequencer", () => {
    const packageJson = JSON.parse(
      readFileSync(join(BACKEND_DIR, "package.json"), "utf8"),
    ) as { jest: { testSequencer?: string } };
    const integration = JSON.parse(
      readFileSync(join(BACKEND_DIR, "test", "jest-integration.json"), "utf8"),
    ) as { testSequencer?: string };
    expect(packageJson.jest.testSequencer).toBe(SEQUENCER);
    expect(integration.testSequencer).toBe(SEQUENCER);
  });

  it("keeps a well-formed timings table", () => {
    const timings = JSON.parse(
      readFileSync(
        join(BACKEND_DIR, "test", "sharding", "shard-timings.json"),
        "utf8",
      ),
    ) as Record<string, unknown>;
    const malformed = Object.entries(timings).filter(
      ([path, seconds]) =>
        !/^(src|test)\/.+[.-]spec\.ts$/.test(path) ||
        typeof seconds !== "number" ||
        !(seconds > 0),
    );
    expect(malformed).toEqual([]);
  });
});

type Workflow = {
  jobs: Record<
    string,
    {
      strategy?: { matrix?: { shard?: unknown } };
      steps?: { run?: string }[];
    }
  >;
};

/** Every `--shard=<anything>/<N>` the job's steps pass, as N. */
function shardDenominators(job: Workflow["jobs"][string]): number[] {
  return (job.steps ?? []).flatMap((step) =>
    [...(step.run ?? "").matchAll(/--shard[= ]"?[^"\s/]+\/(\d+)/g)].map(
      (match) => Number(match[1]),
    ),
  );
}

describeTree("sharded CI jobs", () => {
  const root = (): string => requireRepoRoot(REPO_ROOT);
  const workflow = (): Workflow =>
    load(
      readFileSync(join(root(), ".github", "workflows", "ci.yml"), "utf8"),
    ) as Workflow;

  /** The Jest suites this layer shards, by job id, and the files each one discovers. */
  const SUITES: Record<string, () => string[]> = {
    "backend-unit-tests": () =>
      gitListFiles(root(), '-- "backend/src"')
        .filter((file) => file.endsWith(".spec.ts"))
        .map((file) => file.slice("backend/".length)),
    "backend-integration-tests": () =>
      gitListFiles(root(), '-- "backend/test/integration"')
        .filter((file) => file.endsWith(".spec.ts"))
        .map((file) => file.slice("backend/".length)),
  };

  it("run every shard index up to the count they partition into", () => {
    const jobs = workflow().jobs;
    const sharded = Object.entries(jobs).filter(
      ([, job]) => shardDenominators(job).length > 0,
    );
    expect(sharded.map(([id]) => id)).toEqual(
      expect.arrayContaining([
        "backend-unit-tests",
        "backend-integration-tests",
        "frontend-unit-tests",
        "e2e-tests",
      ]),
    );
    const mismatched = sharded.flatMap(([id, job]) => {
      const counts = [...new Set(shardDenominators(job))];
      const matrix = job.strategy?.matrix?.shard;
      if (counts.length !== 1) {
        return [`${id} passes more than one shard count: ${counts.join(", ")}`];
      }
      const expected = Array.from({ length: counts[0] }, (_, i) => i + 1);
      return JSON.stringify(matrix) === JSON.stringify(expected)
        ? []
        : [
            `${id} partitions into ${counts[0]} but its matrix runs ${JSON.stringify(matrix)}`,
          ];
    });
    expect(mismatched).toEqual([]);
  });

  it("give every shard of the real suite at least one file", () => {
    const jobs = workflow().jobs;
    const timings = JSON.parse(
      readFileSync(
        join(BACKEND_DIR, "test", "sharding", "shard-timings.json"),
        "utf8",
      ),
    ) as Record<string, number>;
    const empty = Object.entries(SUITES).flatMap(([id, files]) => {
      const [count] = shardDenominators(jobs[id]);
      const paths = files();
      expect(paths.length).toBeGreaterThan(count);
      return partitionByDuration(paths, timings, count)
        .map((shard, i) => (shard.length === 0 ? `${id} shard ${i + 1}` : null))
        .filter((entry): entry is string => entry !== null);
    });
    expect(empty).toEqual([]);
  });
});
