---
title: "A Microsoft Money stock split becomes an entry in the security's split history, which changes no share count"
author: Node
date: 2026-12-27
branch: claude/issue-3324
cost: { minutes: 89, tokens: 769535 }
id: l-5309897b
scope: repo
status: active
src: agent
touches:
  - backend/src/backup/export-driver-values.spec.ts
  - backend/src/backup/export-table-queries.security-records.ts
  - backend/src/backup/export-table-queries.ts
  - backend/src/securities/security-splits.guard.spec.ts
  - frontend/src/lib/balance-cache.guard.test.ts
  - backend/src/action-history/action-history.service.spec.ts
  - backend/src/action-history/action-history.service.ts
  - backend/src/action-history/plan-link-redo.ts
  - backend/src/import/mny/writers/write-security-splits.ts
  - backend/src/securities/security-split-undo.spec.ts
---

## Decided
- Issue #3324, approved by Ken: Money writes no transaction for a stock split, and the imported share counts already include it. The import now records the split's date and ratio as history on the security, and nothing computes from that history. Turning it into a Stock Split transaction would multiply the shares a second time.
- The register shows every stored split ratio. Whole ratios above 4 used to show a dash because of an old QIF import defect that stored tenths; that filter also hid real 5:1 and 10:1 splits.
- A support backup carries the split history only when prices are included. The dates and ratios of a company's splits identify a masked security as surely as its prices do.
- Undoing a deleted security, and redoing its creation, brings the split history back from the undo record.

## Tried and ruled out
- Advising people to import the same file again to get the splits: into a profile that already has data it can add a second copy of other records. Existing profiles add their splits by hand, or re-import with Start fresh.
- Bonus shares in the same change: how their cost basis is treated differs between India and the US, so they get their own issue and a short spec.

## Watch out
- If the reader moves an imported split to another date, importing the same file again adds the file's split back, because entries are matched on the security and the date.

In the code: table `security_splits`, `docs/specs/security-split-history.md`, INV-HOLDING-004, `frontend/src/lib/split-ratio.ts`, `backend/src/securities/security-split-undo.ts`, and the guard `security-splits.guard.spec.ts`, which lists the only files that may name the table.
