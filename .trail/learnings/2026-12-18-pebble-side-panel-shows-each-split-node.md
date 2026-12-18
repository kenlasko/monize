---
title: "Pebble side panel shows each split line's tags, and captions a split row's own tags as Transaction tags"
author: Node
date: 2026-12-18
branch: claude/issue-3121
cost: { minutes: 5, tokens: 82300 }
id: l-65d13d51
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/transactions/TransactionList.uiStyles.test.tsx
  - frontend/src/components/transactions/variants/PebbleInspectorDetails.test.tsx
  - frontend/src/components/transactions/variants/PebbleInspectorDetails.tsx
  - frontend/src/components/transactions/variants/PebbleRegister.tsx
  - frontend/src/i18n/messages/de/transactions.json
  - frontend/src/i18n/messages/en/transactions.json
  - frontend/src/i18n/messages/es/transactions.json
  - frontend/src/i18n/messages/fr/transactions.json
  - frontend/src/i18n/messages/hi/transactions.json
  - frontend/src/i18n/messages/id/transactions.json
---

## Decided
Issue #3121 (Ken asked for it in the issue): a split row's own tags stay in the field rows but are captioned "Transaction tags"; each split line's tags render as pills under that line. A plain row still says "Tags". The fix is display only: the transaction list endpoint already loads splits.tags.

## Tried and ruled out
Hiding the top-level tags on a split row: the tag is real data on the parent, so it is relabelled, not hidden.

## Watch out
Whether reports count a parent's tag on a split transaction alongside its lines' tags was not investigated; the issue left it open.

In the code: SplitLineTags in frontend/src/components/transactions/variants/PebbleInspectorDetails.tsx; caption in the Inspector of PebbleRegister.tsx; keys transactions list.pebble.transactionTags / list.pebble.splitTags.
