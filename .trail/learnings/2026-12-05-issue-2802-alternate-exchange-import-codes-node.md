---
title: "Issue #2802: alternate exchange import codes"
author: Node
date: 2026-12-05
branch: claude/issue-2802
cost: { minutes: 1, tokens: 28776 }
touches:
  - backend/src/securities/exchange-table.ts
  - frontend/src/app/import/import-utils.ts
---

## Decided
Added importCodes in backend/src/securities/exchange-table.ts (SIX: SWX/VTX/EBS, BRU: EBR, LIS: ELI, NZX: NZE, SET: BKK, BUE: BCBA) and mirrored them in frontend EXCHANGE_CURRENCY_MAP (import-utils.ts).
## Tried and ruled out
Running jest/vitest: worktree has no node_modules, so neither starts. Tests were not run.
## Watch out
Codes were taken from the issue text, not confirmed against real import files. No new test cases were added.
