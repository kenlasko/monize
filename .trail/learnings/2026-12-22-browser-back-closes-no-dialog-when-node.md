---
title: Browser Back closes no dialog when its close callback changes on every render
author: Node
date: 2026-12-22
branch: claude/issue-3216
cost: { minutes: 55, tokens: 556355 }
id: l-d417618d
scope: repo
status: active
src: agent
touches:
  - "frontend/src/app/shared-expenses/[groupId]/page.entry.test.tsx"
  - "frontend/src/app/shared-expenses/[groupId]/page.tsx"
  - frontend/src/components/shared-expenses/SharedLinkTransactionDialog.test.tsx
  - frontend/src/components/shared-expenses/SharedLinkTransactionDialog.tsx
  - frontend/src/components/transactions/TransactionForm.test.tsx
  - frontend/src/components/transactions/useTransactionFormModel.ts
  - docs/frontend/ui-conventions.md
  - frontend/src/components/shared-expenses/SharedLinkTransactionFacts.tsx
  - frontend/src/components/shared-expenses/SharedLinkedTransactions.test.tsx
  - frontend/src/components/shared-expenses/SharedLinkedTransactions.tsx
---

## Decided
Dialogs opened from the shared expense entry get a stable close callback, so Back closes them. The shared dialog component was left alone: changing it affects every screen and needs its own agreement.

In the code: `useCallback` for `onClose`/`onCancel` in `SharedLinkedTransactions.tsx`; a busy dialog refuses through `onBeforeClose`, which restores the history entry.

## Tried and ruled out
- A leaked programmatic history pop: the trace showed no `history.back()` call.
- A plain jsdom check: it passes, because no router re-renders the page there. The test must re-render from an earlier popstate listener with `flushSync`.

## Watch out
- The router re-renders between two listeners of one popstate, and a dialog that re-registers its own listener in that gap never sees the event.
- The entry detail itself still has an inline close callback, so Back does not close it. That predates this change; a fix in `Modal.tsx` (keep the latest callback in a ref) would cover every screen.
