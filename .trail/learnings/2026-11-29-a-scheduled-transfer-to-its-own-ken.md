---
title: A scheduled transfer to its own account is refused only when the request moves the pair
author: Ken
date: 2026-11-29
branch: fix/scheduled-update-self-transfer
cost: { minutes: 1, tokens: 3505 }
id: l-e761fd53
scope: repo
status: active
src: agent
touches:
  - backend/src/scheduled-transactions/scheduled-transactions.service.ts
  - backend/src/import/mny/map/map-bills.ts
---

## Decided
- Update judges the pair the row will hold (request values completed from the stored row) and refuses source == destination only when the request changes the account, the destination or the transfer flag by value, because refusing every edit left rows already stored as A -> A unable to be paused or renamed.
- Destination ownership is checked whenever a destination is supplied and also whenever the pair moves, because otherwise a destination stored while the row was not a transfer goes live unchecked when the flag is switched on.

## Tried and ruled out
- Skipping self-transfer bills in the MNY importer. In the writer the skip was silent, so the user lost a bill they selected with no reason given. In the mapper it reused the "unusable bill" warning, whose copy (no account, date or recurrence) gives the wrong reason, counted a paired transfer twice because it ran before the transfer-pair dedupe, and compared file account keys, which misses two file accounts resolving to one Monize account. An import-side refusal needs its own translated warning code and has to run after the dedupe on resolved account ids.

## Watch out
- A split leg whose transfer account equals the schedule's own account is a separate case: the pair check covers only the schedule's own transfer pair, and regular transactions have no equivalent split rule to align with.

In the code:
- backend/src/scheduled-transactions/scheduled-transactions.service.ts: assertDistinctTransferAccounts, update() pairMoved gate
- backend/src/import/mny/map/map-bills.ts (dedupeTransferPairs), import/kmy/map/kmy-map-schedules.ts
