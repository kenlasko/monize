---
title: "A position's cost basis can be reset without moving cash by removing every unit and adding them back at a stated cost"
author: Ken
date: 2026-12-28
branch: claude/issue-3352
cost: { minutes: 1, tokens: 2473 }
id: l-9e0ac5c0
scope: repo
status: active
src: agent
---

## Decided
- To match a statement's book cost with no cash movement, remove the whole position, then on the same date add the same units back at the statement's cost per share. The position closes to zero in between, which clears both the old basis and the "basis unknown" mark, so the new basis is clean.
- For a dedicated cost-only action (asked for in issue 3344), Claude's suggestion, not Ken's decision: zero quantity and zero total, carrying a signed difference, because a zero total keeps it out of cash and net invested without touching those sums.

In the code:
- Checked by running `replayPositionBasis` on the issue's example: BUY 1000 @ 10.50, REMOVE_SHARES 1000, ADD_SHARES 1000 @ 10 gives basis 10,000 and no gap; a later sale at 12,000 realizes 2,000. Not tried through the app.
- `investment_transactions.basis_adjustment` could hold the signed amount; the folds read it only on exercise stock legs (`isExerciseStockLeg`).

## Tried and ruled out
- Return of capital as the way to do it: it reaches the same basis but always moves cash, and can only lower the basis.
- Storing the statement's basis as a target instead of the difference: it hides later import mistakes and does not convert cleanly in the account-currency and reporting-currency replays. The cost of a difference is that back-filling the missing history later double counts.

## Watch out
- Order matters: adding before removing gave a basis of 20,500 marked unknown. Same-date rows replay in the order they were saved.
- Removing shares leaves that security's gain blank for the period in the capital gains by period report.
- A new basis-only action is skipped without an error by four folds, each needing its own test: `computeHoldingsMap` and `getHoldingAt` (holdings.service.ts), `replayPositionBasis` (position-basis-replay.ts) and `applyToState` (investment-report-data.service.ts).
- Monize is average cost only. A mismatch with a FIFO or specific-lot broker after a partial sale is a method difference, and adjusting for it misstates lifetime gain.
