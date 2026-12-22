---
title: "A link inside a transaction form's dialog must close the form first, or the dialog's history step undoes the navigation"
author: Node
date: 2026-12-22
branch: claude/issue-3217
cost: { minutes: 22, tokens: 124481 }
id: l-4df26a4a
scope: repo
status: active
replaces: l-8991a9c5
src: agent
touches:
  - frontend/src/components/shared-expenses/SharedLinkBadge.tsx
  - frontend/src/components/transactions/TransactionActionSheet.tsx
  - frontend/src/components/transactions/TransactionList.sharedLink.test.tsx
  - frontend/src/lib/shared-entry-transaction.ts
  - website/docs/search-index.json
  - website/docs/shared-expenses.html
  - website/docs/shared-expenses.md
  - "frontend/src/app/shared-expenses/from-transaction/[transactionId]/page.test.tsx"
  - frontend/src/components/shared-expenses/SharedCreateFromTransaction.tsx
  - frontend/src/app/transactions/page.test.tsx
---

## Decided
The shared expense section closes the form and only then navigates, when the page showing the form supplies no handler of its own, because the category, payee, investments, warranty and report pages show the same form in a dialog that adds a browser history entry. It asks first if the form has unsaved changes, because closing would otherwise throw them away.
Two pages take the navigation over, because each has something of its own to protect: the Transactions page routes it through its unsaved-changes guard, and the Reconcile page always asks, because the ticked rows would be lost even when the form is clean.
Any action on the Transactions page that leaves it from a register row goes through the same free-entry-form guard as New and Edit, because a docked form or entry line stays open beside the row.

## Tried and ruled out
A plain link in the section: ruled out because the new page unmounts the dialog, its cleanup steps history back, and the reader lands where they started with their edits gone. Unit tests that passed a handler in did not catch it, so it took a code review.
Passing a handler from every host page: not taken, because it means many places to edit and the next host would forget.
A direct router push for the row's Split With People action: ruled out after review, because it dropped a half-typed docked entry without asking.

## Watch out
Any new link added inside the transaction form has the same problem on those pages, because they share the dialog behaviour. A host that holds state of its own (a selection, a wizard step) has to pass its own handler, because the section only knows about unsaved form fields.

In the code:
frontend/src/components/shared-expenses/SharedExpenseSection.tsx (closeThenPush, over frontend/src/lib/after-modal-history-pop.ts); the history cleanup is in frontend/src/components/ui/Modal.tsx. Handlers: navigateFromForm and whenEntryFormFree in frontend/src/app/transactions/page.tsx, leavingTo in frontend/src/app/reconcile/page.tsx.
