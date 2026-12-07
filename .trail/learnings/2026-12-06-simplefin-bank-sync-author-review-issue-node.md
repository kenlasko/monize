---
title: SimpleFIN bank sync author review (issue 2857)
author: Node
date: 2026-12-06
branch: claude/issue-2857
cost: { minutes: 1, tokens: 42198 }
touches:
  - docs/future-plans/simplefin-bank-sync-tasks.md
  - backend/src/bank-sync/simplefin-credentials.service.ts
  - scripts/check-docs-manifests.mjs
---

## Decided
- The SimpleFIN feature merged to main as PR #1840 (discussion #1796). The last open task in docs/future-plans/simplefin-bank-sync-tasks.md was closed by reading the code against the plan, with an "Author review" section added to the task list.
- Where to look for the three review points: encrypted credentials in backend/src/bank-sync/simplefin-credentials.service.ts, the 24 per 24h request budget in simplefin-request-budget.service.ts, and the reviewed import path in bank-sync.service.ts (fetchAndPlan plus the needsPreview refusal).

## Tried and ruled out
- Running the SimpleFIN specs: not needed for a docs-only close-out, and the code read showed no gap. If a later change touches these services, run their focused specs.

## Watch out
- `git log --all --grep=simplefin` finds the merge quickly; there are several follow-up fix commits (cache key, lock order, fixture secrets) after #1840.
- The only check needed for a docs edit is node scripts/check-docs-manifests.mjs.
