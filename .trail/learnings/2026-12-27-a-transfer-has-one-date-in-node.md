---
title: "A transfer has one date in Monize, so importing legs with their own dates also needs the transfer edit changed"
author: Node
date: 2026-12-27
branch: claude/issue-3336
cost: { minutes: 3, tokens: 216463 }
id: l-f526ebde
scope: repo
status: active
src: agent
touches:
  - backend/src/import/import-transfer-dedupe.ts
  - backend/src/import/import-investment-processor.service.ts
  - backend/src/import/import-regular-processor.service.ts
  - backend/src/transactions/transaction-transfer.service.ts
  - frontend/src/components/transactions/useTransactionFormModel.ts
  - backend/src/import-preview/possible-duplicates.ts
---

## Decided
- Nothing is settled yet on issue 3336 (QIF transfers counted twice when the two sides have different dates). Which date each leg keeps and how many days apart the sides may be were asked on the issue; read the answer there first.
- Whichever dates are chosen, the pairing has to happen over the whole multi-account file before the first row is written. If each leg then carries its own account's date, the existing exact-date duplicate checks recognise the second side, and a repeated import, without being changed.

## Tried and ruled out
- Pairing exact dates first and then the nearest date, as the issue suggests: with weekly transfers of one amount that post 4 days late, nearest-first pairs a payment with the previous week's receipt and strands two sides, which are then counted twice. Pair as many as possible first, then prefer the smallest gaps. This was reasoned through, not run.

## Watch out
- The transfer form always resends the date and the server writes it to both legs. A transfer whose legs hold different dates loses one of them on any edit, even a payee change.
- A date change on a single leg through the ordinary transaction update is refused, so the app otherwise assumes one date per transfer.
- The same double counting exists for transfers between currencies with different dates, and for accounts imported from separate files.

In the code: backend/src/import/import-transfer-dedupe.ts (isDuplicateTransfer, isQuickenMergedSplitTransfer), backend/src/import/import-investment-processor.service.ts (processCashTransfer), backend/src/import/import-regular-processor.service.ts (matchPendingTransfer), backend/src/transactions/transaction-transfer.service.ts (buildFromUpdateData, buildToUpdateData), frontend/src/components/transactions/useTransactionFormModel.ts (transferData), backend/src/import-preview/possible-duplicates.ts (DUPLICATE_WINDOW_DAYS is 3).
