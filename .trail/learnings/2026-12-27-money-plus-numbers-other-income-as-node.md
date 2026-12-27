---
title: "Money Plus numbers Other Income as act 6 and Other Expense as act 7, and both stay reported until a file here measures them"
author: Node
date: 2026-12-27
branch: claude/issue-3323
cost: { minutes: 9, tokens: 128375 }
id: l-b72f148c
scope: repo
status: active
replaces: l-2dd8db63
src: agent
touches:
  - backend/src/import/mny/model/mny-actions.ts
  - docs/ms-money-data-model.md
---

## Decided
- Issue #3323: act 6 is Other Income and maps to MISC_INCOME. The name is not a guess from its neighbour 7: the money-redux project entered every Money Plus activity once under its own name and read the codes back, and found one act 6 on a second, real file (negative amount, no shares moved). Its table also agrees with issue #3297 on act 7.
- Issue #3297's reporter named act 7 in Money's own register (Other Expense, 778 rows). It maps to MISC_EXPENSE like the older versions' code 13.
- Both stay in the unconfirmed set, so each row is imported and also listed for checking: no file available here carries either code, so whether they have a detail row is inferred from Money 2000's equivalents, which have none.

## Tried and ruled out
- Searching the web for a published code table: no search result has one, and page summaries of the open-source readers miss it. Downloading the money-redux source and searching it is what found the table.

## Watch out
- The same table names act 8 Return of Capital, 25 a taper-relief gain and 28 its reinvestment. They are still unmapped here, so their rows are skipped and named. That is reported on issue #3323, not decided.
- When the investment side is skipped, Money's cash side still imports, as a plain cash row with no security. That is what "imported but not linked" in a report means.
- The sign of the amount is discarded, as for every action, so a refund recorded as a negative Other Expense would import as an expense. No such row is known.

In the code: backend/src/import/mny/model/mny-actions.ts, docs/ms-money-data-model.md ("The act field"); money-redux's table is in its importer's Money notes under "Investments".
