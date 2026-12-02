---
title: "Investment charges phase 7 (issue 2661): merging main after phase 3 landed"
author: Node
date: 2026-12-02
branch: claude/issue-2661
cost: { minutes: 35, tokens: 84982 }
touches:
  - backend/src/import/mny/writers/write-investments.ts
  - backend/test/integration/kmy-import-rows.integration.spec.ts
---

## Decided
- Merged origin/main into claude/issue-2661 instead of rebasing (the branch was already pushed as draft PR #2680). The only conflict was the KMyMoney dividend case in `backend/test/integration/kmy-import-rows.integration.spec.ts`; both sides read the income category off `income_category_id` and left the cash row with none, so main's version was kept.
- Phase 3 had added a `move_investment_cash_row_income_categories` call to `backend/src/import/mny/writers/write-investments.ts` as a stopgap "until phase 7". The call was kept: the writer now stores the income category on the investment row, so the call finds nothing from the current import and only moves what an import from an earlier release left. The comment and the task-list line were reworded.

## Tried and ruled out
- Removing the move call: it would leave categories from imports made between the phase 3 and phase 7 releases on cash rows, where no category report counts them.

## Watch out
- Running integration specs locally in a postgres:18 container: `backup-restore.integration.spec.ts` "restores a scanned attachment" fails on filename order because the container's en_US collation differs from CI's. It is not a regression.
- The first batch of import integration specs had 19 failures, all in `mny-import.integration.spec.ts`; the error wasn't captured. That file then passed alone, and the same batch passed twice, once with a fresh `--cacheDirectory`. A slow first run is a guess, not a confirmed cause, so check whether it reproduces before chasing it.
