---
title: "CI test shards are split by recorded duration, not file count, with unit tests sharded behind one coverage gate"
author: Ken
date: 2026-12-08
branch: ci/duration-sharding
cost: { minutes: 1, tokens: 1439 }
id: l-52b35a90
scope: repo
status: active
replaces: l-09d7230a
src: agent
touches:
  - backend/scripts/merge-coverage.cjs
  - scripts/update-test-timings.mjs
  - backend/src/common/test-sharding.guard.spec.ts
  - ".github/workflows/ci.yml"
---

## Decided
- Jest and Vitest shards are split by recorded per-file duration (longest file first onto the lightest shard) from timing tables committed beside each layer's sequencer, not by the runners' own hash-and-count split. The hash split left integration shards at 651s, 786s and 871s on average and one frontend run with 1382s of work on one shard against ~990s on the others. Every shard computes the same partition only because the inputs are the commit's discovered files and the committed table; never read Jest's or Vitest's cache for it.
- Shard counts follow the critical path: E2E waits on the backend and frontend unit gates, so backend unit tests run as 2 shards behind a merge job and frontend as 4; integration is 4. Each shard runs with coverage thresholds off and one merge job applies them (backend: scripts/merge-coverage.cjs using the istanbul libraries Jest itself reports with, resolved through @jest/reporters, so no new dependency).
- The Jest transform cache is still written only by a main dispatch, so a pull request can read it but never write what main runs.

## Tried and ruled out
- Running the DOM-free `.ts` frontend tests in Vitest's node environment: only 249 of 591 `.ts` test files are DOM-free together with their direct imports, worth ~160s CPU (~15s wall per shard), against editing 249 files and making the shared setup environment-aware. Not done.
- Replacing the 48 guards' `import.meta.glob('/src/**')` raw loads with one fs-based reader: the 48 files total ~250s CPU including their real parsing (~12s wall per shard at best), against touching every guard's file set. Not done.
- From Nov 4, still true: replacing cleanTables' TRUNCATE ... CASCADE with DELETEs under session_replication_role=replica (DELETE does not cascade, so a missed dependent table leaves rows behind); restricting module-graph's runtime cases to modules on a require cycle (a cycle can be entered through a service file); deleting the integration job's nest build (it is the only production build a PR runs; it lives in Backend Lint).

## Watch out
- A sharded job's matrix must run every index up to its `--shard` denominator, or a slice of the suite silently never runs with every job green; the backend sharding guard checks this for every sharded job, E2E included.
- Integration shards run one file at a time, so the gap between consecutive `PASS` timestamps in the job log is each file's duration; frontend shard wall time tracked summed per-file time / 2.66 on every shard.
- bcryptjs 3's require entry is a UMD bundle whose module.exports is a plain object; a spec that jest.spyOn's it must use `import bcrypt from "bcryptjs"`.

In the code: backend/test/sharding/ (duration-shard.cjs, sequencer.cjs, timings-reporter.cjs, shard-timings.json), frontend/test-sharding/, backend/scripts/merge-coverage.cjs, scripts/update-test-timings.mjs (refresh: `node scripts/update-test-timings.mjs`), backend/src/common/test-sharding.guard.spec.ts, .github/workflows/ci.yml backend-unit-tests / backend-coverage / backend-integration-tests / frontend-unit-tests.
