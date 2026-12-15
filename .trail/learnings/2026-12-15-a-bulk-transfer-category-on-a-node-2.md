---
title: "A bulk Transfer category on a split parent goes to the transfer lines the register showed, and their linked rows follow"
author: Node
date: 2026-12-15
branch: claude/issue-3053
cost: { minutes: 8, tokens: 21970 }
id: l-200a05f1
scope: repo
status: active
replaces: l-b1856738
src: agent
touches:
  - backend/src/transactions/bulk-split-transfer-lines.spec.ts
  - backend/src/transactions/bulk-split-transfer-lines.ts
  - backend/src/transactions/transaction-bulk-update.service.spec.ts
  - backend/src/transactions/transaction-bulk-update.service.ts
  - backend/test/integration/category-fit-transactions.integration.spec.ts
  - docs/specs/transfer-categories.md
---

## Decided
Issue #3053: bulk-updating a split parent with a Transfer category used to skip it with "kept its split lines' categories", because only category lines were ever recategorized. Now the parent's transfer lines that the view showed take the category, and so does the row each line created in the other account (INV-CATEGORY-002, one category per transfer). Category lines still keep theirs.

A parent counts as updated, and is never given the "kept" reason, when the plan found at least one transfer line it showed. That holds whether or not anything was actually written. The writes (partnerWrites) feed only splitLinesUpdated and the undo snapshot.

Which transfer lines count as shown: no category filter, or the Transfers pseudo-filter, means every transfer line. A real category filter means the lines in those categories. The uncategorized filter alone means none, unless an is:transfer search is active. Range, search and tag filters narrow the same way they do for category lines. An income/expense view uses its postings. A float view shows no transfer line.

## Tried and ruled out
Deciding "reached" from the writes. writeCategoryPartner returns null when the line already holds the category. So a rerun, or a line that already carries the category while only its linked row is written, reported the split as kept and skipped: the exact message from the issue. Plain transfer rows count as updated whether or not the value changed.

## Watch out
The rows the lines created are locked in the second lockTransactionRows call, after the parents, never together with them: lockTransactionRows refuses a parent and its own leg in one call. They answer the strict reconciled lock through writeCategoryPartner, the same way a selected plain transfer's other leg does.

In the code: backend/src/transactions/bulk-split-transfer-lines.ts (readShownTransferLines, transferLinePartners); TransactionBulkUpdateService.resolveTransferLineFilter, planCategoryWrite (transferLineParentIds) and the result counting in bulkUpdate; docs/specs/transfer-categories.md section 4.2.
