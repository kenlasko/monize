---
title: "Pebble side panel shows each split line's tags, and captions a split row's own tags as Transaction tags"
author: Node
date: 2026-12-18
branch: claude/issue-3121
cost: { minutes: 8, tokens: 123240 }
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
Review of issue #3121: a tag drawn on a Pebble surface (row, inspector split lines) uses the one Pebble tag pill, which draws the tag's colour wash and its icon. A hand-copied pill dropped the icon, so a tag with an icon looked different under a split line than on the row.
A cross-currency investment write with no stored rate fetches one from a live provider. In CI the providers can stall (Yahoo EAI_AGAIN, NBP 503 in the same run), and the case then times out at 30 s. A "no rate" case seeds a rate before the write and deletes every rate before the read it asserts on.

## Tried and ruled out
Hiding the top-level tags on a split row: the tag is real data on the parent, so it is relabelled, not hidden.
Copying the colour-wash style into a new span: it looks right for icon-less tags and silently drops the icon.
Writing with no rate and deleting afterwards (the earlier pattern): correct result, but network-dependent and flaky.

## Watch out
Whether reports count a parent's tag on a split transaction alongside its lines' tags was not investigated; the issue left it open.

In the code: SplitLineTags in frontend/src/components/transactions/variants/PebbleInspectorDetails.tsx; caption in the Inspector of PebbleRegister.tsx; keys transactions list.pebble.transactionTags / list.pebble.splitTags.
The standard register (TransactionRow) still has its own duplicated pill markup; merging it with the Pebble pill was left out of scope (see the #2940 learning).

In the code: PebbleTagPill (plain pill) and PebbleRowTags (clickable variant) in frontend/src/components/transactions/variants/PebbleRowTags.tsx; SplitLineTags in PebbleInspectorDetails.tsx uses PebbleTagPill.
Any other integration case that writes a cross-currency row with no stored rate has the same flake.

In the code: backend/test/integration/investment-category-account-breakdown.integration.spec.ts, "withholds the account's total..." case: usdToCad(1.4, "2026-03-14") before reinvest(), then DELETE FROM exchange_rates.
