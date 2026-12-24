---
title: "On a phone the transaction form folds sections not in use under More, and which ones is settled when it opens"
author: Node
date: 2026-12-24
branch: claude/issue-3271
cost: { minutes: 25, tokens: 261543 }
id: l-1c860ee0
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/transactions/TransactionForm.tsx
  - frontend/src/components/transactions/TransactionFormAttachments.tsx
  - frontend/src/components/transactions/TransactionFormPlaceholder.tsx
  - frontend/src/components/transactions/TransactionFormSections.test.tsx
  - frontend/src/components/transactions/TransactionFormSections.tsx
  - frontend/src/components/transactions/variants/TransactionFormMoney.tsx
  - frontend/src/i18n/messages/de/transactions.json
  - frontend/src/i18n/messages/en/transactions.json
  - frontend/src/i18n/messages/es/transactions.json
  - frontend/src/i18n/messages/fr/transactions.json
---

## Decided
Issue #3271: on a phone a new entry folds Status, Attachments and Warranties under a More line. A saved transaction folds only the sections it does not use: status Unreconciled, no attachments, no warranties, and an unlinked Shared Expense (not named in the issue; treated as an unused part). Tags and Description stay in view. A new entry opened with shared files keeps Attachments in view. Which sections fold is settled when the form opens, so nothing moves while it is being filled in. A running guided tour starts the line open, because a tour step points at the Warranties line.

## Tried and ruled out
Rendering the in-view and the folded sections as two separate lists: React matches keys within one list only, so turning the phone sideways would remount a section and drop an open document scan.
Keying the new section block by the bare transaction id: the delivery section beside it already uses that key, and React then drew the delivery section several times. The one failing form test was this, not the known intermittent failures.

## Watch out
The fold trusts the register row's counts. A row without them (Reconcile's) is unknown and keeps its sections in view, and an attachment saved in the form asks the host to refresh, or a cancelled edit would reopen with the file hidden.

In the code: TransactionFormSections.tsx (`unusedSections`), AttachmentsSection `onChanged`, host prop `onDeliveriesChanged`.
