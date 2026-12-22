---
title: "A link inside a transaction form's dialog must close the form first, or the dialog's history step undoes the navigation"
author: Node
date: 2026-12-22
branch: claude/issue-3217
cost: { minutes: 1, tokens: 2520 }
id: l-8991a9c5
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/shared-expenses/SharedExpenseSection.tsx
  - frontend/src/lib/after-modal-history-pop.ts
  - frontend/src/components/ui/Modal.tsx
---

## Decided
The shared expense section closes the form and only then navigates, when the page showing the form supplies no handler of its own, because only the Transactions page supplies one while the category, payee, investments, reconcile, warranty and report pages show the same form in a dialog that adds a browser history entry. It asks first if the form has unsaved changes, because closing would otherwise throw them away.

## Tried and ruled out
A plain link in the section: ruled out because the new page unmounts the dialog, its cleanup steps history back, and the reader lands where they started with their edits gone. Unit tests that passed a handler in did not catch it, so it took a code review.
Passing a handler from every host page: not taken, because it means many places to edit and the next host would forget.

## Watch out
Any new link added inside the transaction form has the same problem on those pages, because they share the dialog behaviour.

In the code:
frontend/src/components/shared-expenses/SharedExpenseSection.tsx (closeThenPush, over frontend/src/lib/after-modal-history-pop.ts); the history cleanup is in frontend/src/components/ui/Modal.tsx.
