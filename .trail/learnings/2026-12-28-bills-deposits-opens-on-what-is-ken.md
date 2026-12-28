---
title: "Bills & Deposits opens on what is due, its forecast totals only money that can pay a bill and names each account going below zero, and edited dates are asked a…"
author: Ken
date: 2026-12-28
branch: fix/bills-critique
cost: { minutes: 34, tokens: 113846 }
id: l-9e7c6422
scope: repo
status: active
replaces: l-be1f1784
src: agent
touches:
  - frontend/src/app/bills/page.tsx
  - frontend/src/lib/forecast.ts
  - frontend/src/lib/forecast-below-zero.ts
  - frontend/src/lib/spendable-accounts.ts
  - frontend/src/lib/schedule-edit-impact.ts
  - frontend/src/components/scheduled-transactions/useEditedOccurrencesQuestion.ts
  - frontend/src/components/scheduled-transactions/ScheduledTransactionListHead.tsx
  - backend/src/action-history/schedule-delete-undo.ts
  - website/docs/bills-and-deposits.md
---

## Decided
Ken (2026-12-27) chose these after a design critique of the Bills & Deposits page (22/40), and asked for them one step at a time in one PR.
- Only the nine serious findings were approved. The other 76 are recorded, not approved, so do not start on them without asking.
- Overdue and due-soon bills, each with a Post button, sit at the very top of the page, above the summary cards. The chart keeps its full size.
- With no account picked the forecast is the total of the spendable accounts: open chequing, savings and cash. Cards, loans, mortgages, investment cash and the shared-expense settlement account are out, because none of them can pay a bill. A note names each account that goes below zero, since a total hides one account's shortfall behind another's balance (in the demo, $2,900 of chequing inside $330K).
- Opening a schedule with edited occurrences goes straight to the form. Saving lists the ones the change passes by and asks; the ids to replace travel with that same save, so cancelling loses nothing. The list is read from the server on every save, never from the page.
- Nothing counts money from a closed account: such a schedule cannot post, so counting its transfer hid a real shortfall.
- Where the list is narrow, Last Paid goes first, then Auto-Post, Category and Account. The name, amount and due date never go.

In the code: the nine are F1 to F8 and F68 in `.impeccable/critique/2026-12-28T00-09-57Z__frontend-src-app-bills-page-tsx.md` (git-ignored, on Ken's machine). `isSpendableAccount`, `belowZeroForecast`, `canPost` in `frontend/src/lib`; `scheduleEditImpact` with `useEditedOccurrencesQuestion`; `BILLS_COLUMN_CLASS` in `ScheduledTransactionListHead.tsx`; the undo in `backend/src/action-history/schedule-delete-undo.ts`.

## Tried and ruled out
- Offered and not chosen: the whole list above the chart; the old page order; the total of every account beside the warning; asking about edited occurrences before the form opens. Ken picked from options and gave no reasons.
- Column widths tuned in English only: twelve languages then overflowed by up to 197px at 1440. The widths are measured on the list, not the window, because the MS Money style's side pane takes 200px of it.
- `justify-items-start` on both capped cells: right for the category pill, which caps itself, but it lets a long account name run over the next column.
- Reading the page's own copy of the edited occurrences: one edited on another device since would be deleted without being named.

## Watch out
- An omitted field in a schedule save means unchanged to the server, so a comparison must read `undefined` as the stored value, or an untouched save asks a question.
- Known and left alone: undoing a schedule edit does not restore replaced split lines or removed occurrence edits; no undo restores KMyMoney sync mappings; the post dialog labels the receiving balance of a cross-currency transfer in the source's currency; clearing a scheduled transfer's category does not stick; the server's own forecast still counts a transfer out of a closed account.
- A guide picture of an element taller than the window has the app's header across it; make the window taller for that capture.
