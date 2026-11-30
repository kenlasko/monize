---
title: "Pebble inspector lists splits, attachments and warranties"
author: Node
date: 2026-11-30
branch: claude/issue-2596
cost: { minutes: 12, tokens: 171937 }
touches:
  - frontend/src/i18n/messages/de/transactions.json
  - frontend/src/i18n/messages/es/transactions.json
  - frontend/src/i18n/messages/fr/transactions.json
  - frontend/src/i18n/messages/hi/transactions.json
  - frontend/src/i18n/messages/id/transactions.json
  - frontend/src/i18n/messages/it/transactions.json
  - frontend/src/i18n/messages/ja/transactions.json
  - frontend/src/i18n/messages/ko/transactions.json
  - frontend/src/i18n/messages/nl/transactions.json
  - frontend/src/i18n/messages/pl/transactions.json
---

## Decided
- The Pebble inspector's extra sections live in `frontend/src/components/transactions/variants/PebbleInspectorDetails.tsx` (InspectorSplits / InspectorAttachments / InspectorWarranties), keeping PebbleRegister.tsx under the size cap.
- Attachment/warranty lists are fetched only when `attachmentCount` / `warrantyCount` > 0, keyed on `id:count:attempt` so an edit that changes the count refetches and a stale reply for the previously inspected row is dropped.
- The transaction attachments list includes linked warranties' documents, and `attachmentCount` counts them too, so the inspector shows the whole list (no `splitByOwner`).
- Warranties are plain `next/link`s: the inspector is not in a `pushHistory` Modal, so the close-then-navigate dance in TransactionWarrantiesLine is not needed.
- `AttachmentBadge` now has its own file; both badges take `onInk` for the inked inspected row.
## Watch out
- `ui-conventions.test.ts` fails any hand-written `hover:bg-gray-100 ... dark:hover:bg-gray-` pair; use `HOVER_ROW_ON_PAGE` from `components/ui/Card`.
- Pebble reads the reader's `hiddenColumns`, not the tier table's `tableHidden`; gate row badges on `hidden.has('attachments')`.
- The worktree had no `frontend/node_modules`; `npm ci` first.
