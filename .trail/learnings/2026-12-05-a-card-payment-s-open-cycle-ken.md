---
title: "A card payment's open-cycle estimate is a run-rate, and a statement reconciled on its settlement date is read from the reconciliation"
author: Ken
date: 2026-12-05
branch: feat/transfer-estimate-run-rate
cost: { minutes: 20, tokens: 219924 }
id: l-c0092861
scope: repo
status: active
src: agent
touches:
  - backend/src/scheduled-transactions/transfer-estimate-floor.ts
  - docs/specs/scheduled-amount-estimate.md
---

## Decided
- The payment of a card's open statement cycle is max(baseline, charged so far this cycle + baseline x share of the cycle's days still to run). Ken chose this over "the debt so far" (assumes the card is not used again before the close) and over "debt + a whole baseline" (double-counts a normal month by the close).
- A statement counts as closed once the person reconciled it with a statement date equal to the card's settlement date, even on the settlement day itself. It then holds the reconciled rows only; anything entered afterwards belongs to the open cycle whatever its date. Ken's case: reconcile on the 5th (settlement day), then enter a large charge dated the 5th; it must land on the following payment.
- A raised figure that includes expected spending is labelled "projected", not "what the account owes".

## Tried and ruled out
- Treating any reconciliation dated on or after the settlement as closing it: a weekly reconciler's later date would pull open-cycle rows onto the closed statement. Only an exact settlement-date match counts; anything else falls back to the calendar.

## Watch out
- Known limit: a big charge that recurs early every cycle is in both the accrued figure and the baseline, so the estimate runs high until the close.
- A register row marked reconciled on the settlement day is stamped with that date too and reads as a reconciled statement.
- The frontend has no prettier; running it reformats whole files.

In the code: backend/src/scheduled-transactions/transfer-estimate-floor.ts (applyBalanceFloor, cycleRemaining, statementClosedToday), transfer-estimate-ledger.ts (loadTransferDestinations), docs/specs/scheduled-amount-estimate.md section 10.2.
