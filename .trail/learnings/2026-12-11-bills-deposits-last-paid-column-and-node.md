---
title: "Bills & Deposits: Last Paid column, and the list has no column sorting"
author: Node
date: 2026-12-11
branch: claude/issue-2986
cost: { minutes: 7, tokens: 72566 }
touches:
  - frontend/src/components/scheduled-transactions/ScheduledTransactionList.test.tsx
  - frontend/src/components/scheduled-transactions/ScheduledTransactionList.tsx
  - frontend/src/i18n/messages/de/scheduledTransactions.json
  - frontend/src/i18n/messages/en/scheduledTransactions.json
  - frontend/src/i18n/messages/es/scheduledTransactions.json
  - frontend/src/i18n/messages/fr/scheduledTransactions.json
  - frontend/src/i18n/messages/hi/scheduledTransactions.json
  - frontend/src/i18n/messages/id/scheduledTransactions.json
  - frontend/src/i18n/messages/it/scheduledTransactions.json
  - frontend/src/i18n/messages/ja/scheduledTransactions.json
---

## Decided
- Last Paid reads the existing `lastPostedDate` (already serialized from the entity; stamped with todayYMD() at posting, so it is the posting day). No backend change.
- Column sits between Schedule and Auto-Post, `hidden lg:table-cell`, class `ui-sched-last-paid`; not added to the phone wrapped card.
- Key `list.columns.lastPaid` in every scheduledTransactions.json locale (en-US/en-GB have no such file), pseudo regenerated.

## Tried and ruled out
- Assuming the table was sortable: it is not. `app/bills/page.tsx` sorts by next due date only and the list header comment says it has no sort control. Asked the maintainer whether to make all columns sortable (Investments registers commit 14be3850a is the pattern).

## Watch out
- Worktree frontend had no node_modules; `npm ci` first. `npm run type-check` OOMed once via npx eslint chain; `NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit` works.
- website/docs/bills-and-deposits.md column table must change with the list; screenshot bills-list.png not yet re-shot.

## Update: sorting and screenshots (maintainer chose "every column sortable")
- Decided: `lib/bills-sort.ts` (`sortBills`, `resolveBillsSort`, `autoPostState`, `scheduledCategoryText`, `lastPaidDate`) + `hooks/useBillsSort.ts` (persisted under `bills.list.sort`) + `ScheduledTransactionListHead.tsx` (SortableHeader per column, phone chip strip). Amount sorts in the default currency via `convertToDefault`; same-day grouping only under the Schedule sort.
- Watch out: the docs screenshot run needs Chromium system libs the worker lacks; run Playwright inside `mcr.microsoft.com/playwright:v<version>-noble` with `--network host`. Build the e2e images one service at a time, or the BuildKit daemon dies.
- Watch out: the demo seed never sets `last_posted_date`, so the Last Paid column shows only dashes in the docs pictures.
