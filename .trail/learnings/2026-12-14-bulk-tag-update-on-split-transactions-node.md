---
title: "Bulk tag update on split transactions writes the shown split lines, not the parent"
author: Node
date: 2026-12-14
branch: claude/issue-3031
cost: { minutes: 32, tokens: 230978 }
touches:
  - backend/src/action-history/action-history.service.spec.ts
  - backend/src/action-history/action-history.service.ts
  - backend/src/transactions/bulk-split-line-tags.ts
  - backend/src/transactions/transaction-bulk-update.service.spec.ts
  - backend/src/transactions/transaction-bulk-update.service.ts
  - docs/specs/split-bulk-update.md
  - docs/system-invariants.md
  - frontend/src/components/transactions/ReportBulkReview.test.tsx
  - frontend/src/components/transactions/ReportBulkReview.tsx
  - frontend/src/i18n/messages/de/transactions.json
---

## Decided
- A bulk tag update (`tagIds`) on a split parent goes to the category lines the register drew it by: the same restriction recategorization uses (`resolveLineRestriction`, float filter, report postings' splitIds). The parent keeps its own tags.
- Fallbacks to tagging the parent: no line-narrowing filter; no category line shown (Transfers filter / is:transfer -> restriction []); under a tag filter, a parent that itself carries a filtered tag (excluded in `readShownSplitLineTags` via NOT EXISTS on transaction_tags), so clearing the filtered tag clears it where it lives.
- Undo snapshot line entries are `{ id, categoryId?, tagIds? }`; keys present only when written. `undoBulkUpdate` restores the category only when `"categoryId" in split`, and calls `assertTagsStillExist` over line tagIds before any write.
- The Income vs Expenses review dialog (`ReportBulkReview.tsx`) no longer lists tags as a whole-transaction field; new key `bulk.review.tags`.

## Tried and ruled out
- Routing tags to lines only under a category filter: inconsistent with INV-REPORT-006, where the register draws a split by its lines under category, tag, search and report filters alike.
- Calling `setSplitTagsBulk` unconditionally with an empty list: harmless, but it broke existing "not.toHaveBeenCalled" expectations, so the call is guarded.

## Watch out
- Lock the split parents BEFORE `resolveLineRestriction` reads line ids on a tags-only run; nothing else locks them on that path.
- In the bulk-update spec mocks, `resolveLineRestriction` and the tag read both match "FROM transaction_splits s"; tell them apart by "AS tag_ids". An empty restriction short-circuits the tag read entirely.
- Pre-existing gaps not fixed: parent-tag undo hits a raw FK error on a deleted tag; `syncTransferTags` counterpart writes aren't in the undo snapshot.
- No node_modules in a fresh worktree: `npm ci --ignore-scripts` per layer; backend tsc needs `--max-old-space-size=4096`.
