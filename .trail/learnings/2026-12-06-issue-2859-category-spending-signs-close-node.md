---
title: "Issue #2859: category spending signs, close-out of the last pre-push task"
author: Node
date: 2026-12-06
branch: claude/issue-2859
cost: { minutes: 8, tokens: 30487 }
touches:
  - docs/future-plans/category-spending-signs-tasks.md
---

## Decided
The work was already on origin/main (git merge-base --is-ancestor on the four commits), so the issue only needed the focused gates run and the final task ticked. No code change.

## Tried and ruled out
Running jest or tsc straight away: the worktree has no node_modules. `npm ci --ignore-scripts` in backend/ and frontend/ takes about 30s each. Not running the DB-backed integration spec, since there is no local PostgreSQL.

## Watch out
Backend `tsc --noEmit` aborts with out-of-heap unless NODE_OPTIONS=--max-old-space-size=4096. Use `jest --runInBand` and `vitest --maxWorkers=1` for the focused files.
