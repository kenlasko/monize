---
title: "A Money import is checked against the file's raw rows, never against its own mapped rows"
author: Node
date: 2026-12-28
branch: claude/issue-3350
cost: { minutes: 53, tokens: 619143 }
id: l-c7646eb9
scope: repo
status: active
src: agent
touches:
  - backend/src/import/mny/map/investment-cash.spec.ts
  - backend/src/import/mny/map/investment-cash.ts
  - backend/src/import/mny/map/money-file-figures.spec.ts
  - backend/src/import/mny/map/money-file-figures.ts
  - backend/src/import/mny/map/map-transactions.spec.ts
  - backend/src/import/mny/map/map-transactions.ts
  - backend/src/import/mny/mny-import.service.spec.ts
  - backend/src/import/mny/mny-import.service.ts
  - backend/src/import/mny/mny-verification-independence.spec.ts
  - docs/system-invariants.md
---

## Decided
The report used to compare Monize with a total of the rows the importer itself had made, so a skipped transaction was missing from both sides and every account "matched" (issue #3350). The file side is now worked out from Money's raw register, lots and trade rows. A share count the file cannot settle is shown as unknown and never as a match. A trade paid through an account the user left out still puts its cash in the investment account; that really differs from Money, so it is flagged and the reason is named instead of the difference being hidden.

In the code: backend/src/import/mny/map/money-file-figures.ts, its import guard, and mny-verification-independence.spec.ts.

## Tried and ruled out
Only rewording the report: the wrong balance would still have read as matching. Comparing securities that have no tax lots with the import's own replay: that is the same self-comparison, and it hid a skipped reinvestment.

## Watch out
The file side must still agree with Monize's storage rules, or correct imports are flagged: an option expiry closes what is held rather than Money's own quantity, units round per row to 8 places, a Money 99 CD bought by amount is counted in the security's currency, and an open short is a lot with a sale and no purchase. Dangling transfer sides are not shown by Money either, so they are named but do not count as left out.
