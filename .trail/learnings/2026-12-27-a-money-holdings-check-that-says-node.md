---
title: "A Money holdings check that says it matches proves nothing for a security with no tax lots, and an open short is a lot with only its sale filled in"
author: Node
date: 2026-12-27
branch: claude/issue-3351
cost: { minutes: 7, tokens: 139216 }
id: l-1a063dcf
scope: repo
status: active
src: agent
touches:
  - backend/src/import/mny/mny-import.service.spec.ts
  - backend/src/import/mny/mny-import.service.ts
  - backend/src/import/mny/__fixtures__/mny-row-builders.ts
  - backend/src/import/mny/map/check-holdings.spec.ts
  - backend/src/import/mny/map/check-holdings.ts
  - backend/src/import/mny/mny-regression-fixture.spec.ts
  - backend/src/import/mny/model/mny-import-model.ts
  - backend/src/import/mny/model/mny-rows.ts
  - docs/ms-money-data-model.md
---

## Decided
Issue #3351: a Money lot is open while either side is empty. Only the sale filled in means an open short, counted negative. The import result keeps only the check of what Monize ended up holding; the preview keeps the parse's check. Listing both counted each wrong holding twice.

## Tried and ruled out
Currency as the cause. The reporter's four flagged shorts were BRL securities in a USD account and the one that matched was BRL in BRL, which looked like a pattern. The matching one simply has no lot in the file, so it was compared with its own replay.

## Watch out
A security the file keeps no lot for always reports a match, because the replay is compared with itself. Do not use such a line as evidence that a mapping is right; compare with Money's own report instead.
Every committed fixture has both lot columns. A file version without the purchase column would make every closed lot look like an open short; none has been seen.

In the code: crossCheckHoldings and openLotQuantity in backend/src/import/mny/map/check-holdings.ts; LOT.htrnBuy / LOT.htrnSell; TSTO* in sample-moneyplus-regression.mny is the lot-less short.
