---
title: "Bills & Deposits puts due bills with a Post button above the chart, its forecast warns about any account going below zero and counts cash only, and edited date…"
author: Ken
date: 2026-12-28
branch: main
cost: { minutes: 12, tokens: 254373 }
id: l-be1f1784
scope: repo
status: active
src: agent
touches:
  - frontend/src/app/bills/page.tsx
  - frontend/src/lib/forecast.ts
  - backend/src/action-history/action-history.service.ts
  - website/docs/bills-and-deposits.md
---

## Decided
Ken (2026-12-27) chose these after a design critique of the Bills & Deposits page (22/40).
- Only the nine serious findings are to be fixed. The other 76 are recorded, not approved, so do not start on them without asking.
- A short list of overdue and due-soon bills, each with a Post button, goes above the forecast chart. The chart keeps its full size.
- The forecast names any account that goes below zero and when, and the All Accounts total counts only spendable accounts. In the demo a $2,900 chequing shortfall was invisible in a $330K total that included the house and vehicle.
- Opening a schedule that has edited occurrences goes straight to the form. Saving lists the affected occurrences and asks, and deletes them in that same save, so cancelling loses nothing.

In the code: the nine are F1 to F8 and F68 in `.impeccable/critique/2026-12-28T00-09-57Z__frontend-src-app-bills-page-tsx.md` (git-ignored, on Ken's machine). The early delete is `handleOverrideConfirmDelete` in `frontend/src/app/bills/page.tsx`; the forecast total is `targetAccounts` in `frontend/src/lib/forecast.ts`.

## Tried and ruled out
Offered and not chosen: moving the whole list above the chart; keeping the page order; keeping the total of every account beside the warning; asking about edited occurrences first and deleting on save. Ken picked from options and gave no reasons.

## Watch out
- Undoing the delete of a schedule restores only its own row. Tested live: a split schedule came back marked as split with no lines, and an edited occurrence was gone. `undoSimpleEntity` in `backend/src/action-history/action-history.service.ts` re-inserts the parent only.
- "Spendable" is not defined yet. The forecast's own account picker leaves out assets and brokerages but still offers mortgages, loans and credit cards.
- `website/docs/bills-and-deposits.md` says all accounts are drawn as one line and describes the Keep / Delete All Modifications question, so it changes with the code.
- With no category chosen a typed amount stays positive; choosing an expense category flips it. That is why the missing Bill / Deposit switch was rated minor.
