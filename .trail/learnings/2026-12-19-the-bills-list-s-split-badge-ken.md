---
title: "The Bills list's Split badge tooltip shows the next occurrence's lines with amounts, a loan's priced on first open"
author: Ken
date: 2026-12-19
branch: feat/bills-split-tooltip-amounts
cost: { minutes: 48, tokens: 261556 }
id: l-71c19fd5
scope: repo
status: active
src: agent
touches:
  - docs/frontend/ui-conventions.md
  - frontend/src/app/bills/page.tsx
  - frontend/src/components/scheduled-transactions/ScheduledSplitTooltip.tsx
  - frontend/src/components/scheduled-transactions/ScheduledTransactionList.i18n.test.ts
  - frontend/src/components/scheduled-transactions/ScheduledTransactionList.test.tsx
  - frontend/src/components/scheduled-transactions/ScheduledTransactionList.tsx
  - frontend/src/components/ui/InfoTooltip.test.tsx
  - frontend/src/components/ui/InfoTooltip.tsx
  - frontend/src/i18n/messages/en/scheduledTransactions.json
  - frontend/src/i18n/messages/xx/scheduledTransactions.json
---

## Decided
Ken (2026-12-19): the Split badge on Bills & Deposits lists each line of the NEXT OCCURRENCE with its amount, one per row (not the template's stored lines). An override's own lines win; an override that unsplits says so. A loan bill's principal and interest come from the server's loan projection, fetched only when the tooltip first opens, never read off the template.

## Tried and ruled out
Showing the template's stored split amounts: a loan bill's stored principal/interest are stale after the first payment (INV-LOAN-009), and an override can restate the lines, so the tooltip would contradict what Post will book. Fetching every loan bill's projection on list load: one request per loan bill for a tooltip most readers never open.

## Watch out
The Amount column still shows the schedule's effective amount, which the server does not price per loan payment, so a loan bill's tooltip carries its own "This payment" line that can differ from the column. An investment line in a foreign currency has no amount until it posts (converted at the posting date's rate); the tooltip says so rather than showing the stored figure. The list's i18n guard scans the new tooltip file too, because the split lines' Uncategorized string moved there.

In the code: frontend/src/lib/scheduled-split-lines.ts (nextOccurrenceSplit, priceLoanSplitLines), frontend/src/components/scheduled-transactions/ScheduledSplitTooltip.tsx, InfoTooltip's onOpen prop.
