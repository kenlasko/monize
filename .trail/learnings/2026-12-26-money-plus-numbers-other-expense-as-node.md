---
title: "Money Plus numbers Other Expense as act 7, and its rows stay reported until a file measures them"
author: Node
date: 2026-12-26
branch: claude/issue-3297
cost: { minutes: 8, tokens: 161784 }
id: l-2dd8db63
scope: repo
status: active
src: agent
touches:
  - backend/src/import/mny/map/map-investments.spec.ts
  - backend/src/import/mny/map/trade-cash-legs.spec.ts
  - backend/src/import/mny/model/mny-actions.ts
  - backend/src/import/mny/model/mny-model.spec.ts
  - docs/ms-money-data-model.md
---

## Decided
- Issue #3297's reporter named act 7 in Money's own register (Other Expense, 778 rows in one Money Plus file, cash paid from a bank account). It maps to MISC_EXPENSE like Money 99's and Money 2000's code 13.
- It stays in the unconfirmed set, so each row is imported and also listed for checking: the name is known, but no file available here carries the code, so whether it has a detail row is inferred from Money 2000's equivalent, which has none. This is the rule already applied to codes 10, 24, 26 and 30.

## Tried and ruled out
- Mapping code 6 to Other Income because it sits beside 7: nobody has named it and no file shows it, and the older versions' order does not carry over to Money Plus.

## Watch out
- The sign of the amount is discarded, as for every action, so a refund recorded as a negative Other Expense would import as an expense. No such row is known.

In the code: backend/src/import/mny/model/mny-actions.ts, docs/ms-money-data-model.md ("The act field").
