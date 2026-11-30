---
title: "Deleted Transactions is reached from Action History and the delete toast, not a Transactions header button"
author: Ken
date: 2026-11-30
branch: claude/deleted-transactions-entry-points
cost: { minutes: 25, tokens: 146608 }
id: l-4c30fb4c
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/transactions/deleted-toast.tsx
  - frontend/src/components/transactions/deleted-toast.test.tsx
---

## Decided
The Deleted Transactions record (/transactions/deleted) is opened from the foot of the header's Action History panel and from a link in the success toast after a single or bulk delete. Ken removed the outline button that sat beside New Transaction / Quick Add on the Transactions page: a rarely used, read-only audit log does not belong at the same level as the page's primary actions. The toast link shows up at the moment the record matters, and teaches that it exists.

The guided tour's "Open the record" step now points at the link inside the Action History panel and holds the panel open with a new `openActionHistory` step flag, the sibling of `openNotificationBell` / `openToolsMenu`.

## Tried and ruled out
- A command palette entry and a Tools menu entry were considered and not taken; Tools lists things you manage, and this is a log.
- A header overflow menu: the page has none, and building one for a single item is not worth it.

## Watch out
- The toast link is hidden for an acting delegate (the route refuses one); pass `null` as the label.
- The toast lasts 6s (success toasts default to 3s) so the link can be reached.
- Other delete surfaces (reconcile page, Duplicate Transactions report) still use a plain toast.

In the code: frontend/src/components/transactions/deleted-toast.tsx (toastTransactionsDeleted), TransactionList handleDeleteConfirm, transactions page executeBulkDelete, ActionHistoryPanel (useTourOpensActionHistory), lib/tours/definitions/deleted-transactions.ts.
