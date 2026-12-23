---
title: "A blank new transaction asks to be saved only when the reader entered something, judged by its values and not the form library's changed flag"
author: Node
date: 2026-12-23
branch: claude/issue-3254
cost: { minutes: 8, tokens: 145375 }
id: l-5eed6b2a
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/transactions/new-entry-work.ts
---

## Decided
Issue #3254: a new entry is compared field by field with what the form itself put there (default account, date, payee, auto-filled category). Edits, duplicates and handed-over drafts keep their old rule.
In the code: `newEntryHoldsWork` in frontend/src/components/transactions/new-entry-work.ts, used by useTransactionFormModel.ts.

## Tried and ruled out
Only stopping the currency auto-fill from marking the form changed: that false flag was hiding that typing an amount never marked the form changed itself, and that tags, split lines, transfer fields, foreign amount and staged files are not form fields. Those entries would then have been dropped without a prompt.

## Watch out
A new field on the transaction form must be added to `NewEntryFields`, or typing only in it is lost without a prompt.
