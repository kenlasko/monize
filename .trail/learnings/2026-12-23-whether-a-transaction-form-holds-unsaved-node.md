---
title: "Whether a transaction form holds unsaved work: a blank new entry is judged by its values, a stored row by the form library's flag plus its side amounts"
author: Node
date: 2026-12-23
branch: claude/issue-3254
cost: { minutes: 8, tokens: 45838 }
id: l-aa7b7754
scope: repo
status: active
replaces: l-5eed6b2a
src: agent
touches:
  - frontend/src/components/transactions/TransactionForm.test.tsx
  - frontend/src/components/transactions/useTransactionFormModel.ts
  - website/docs/search-index.json
  - website/docs/transactions.html
  - website/docs/transactions.md
  - frontend/src/components/transactions/new-entry-work.ts
---

## Decided
Issue #3254: a blank new entry is compared field by field with what the form itself put there (default account, date, payee, auto-filled category), so an untouched one is replaced without asking. A stored row or duplicate keeps the form library's changed flag, and on Ken's request in PR #3255 every amount edit now sets it.
In the code: `newEntryHoldsWork` in frontend/src/components/transactions/new-entry-work.ts; `hasUnsavedChanges` in useTransactionFormModel.ts.

## Tried and ruled out
Only stopping the currency auto-fill from marking a new entry changed: that false flag was hiding that amounts never marked the form changed, and that tags, split lines, transfer fields, foreign amount and staged files are not form fields. Those entries would have been dropped without a prompt.

## Watch out
A new field on the form must be added to `NewEntryFields`. On a stored row every `setValue` made by a reader's edit needs `shouldDirty: true`, and state outside the form library needs its own comparison: the foreign total and received amount have one; tags, split lines, transfer destination and transfer payee still do not.
