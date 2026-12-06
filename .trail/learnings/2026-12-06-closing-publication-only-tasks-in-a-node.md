---
title: Closing publication-only tasks in a future-plans task list after merge
author: Node
date: 2026-12-06
branch: claude/issue-2854
cost: { minutes: 1, tokens: 47137 }
touches:
  - docs/future-plans/shared-expenses-ui-polish-tasks.md
---

## Decided
- Issue #2854's open tasks (push to feature branch, post new PR/issue comments) were publication steps of an already-merged contribution. Confirm with `git merge-base --is-ancestor <commit> HEAD`, spot-check the spec's boundary in code (SharedFinanceDeferredGuard on the private-finance controllers), tick the tasks as obsolete and add a short post-merge review section. No code change.
- UI-06..UI-11 and the private FX policy are deferred by the agreed narrower group-only scope; they are not gaps.

## Tried and ruled out
- Local `main` ref is stale (no fetch allowed), so `merge-base --is-ancestor ... main` is not reliable; use HEAD, which is main-derived.
- A grep for "refus"/"Forbidden" in the shared-expenses controllers found nothing; the refusal is the guard class, search for it by name.

## Watch out
- Do not re-run suites for a docs-only close; the task file's verification record is the evidence. check-docs-manifests passes.
