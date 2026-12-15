---
title: "A bulk Transfer category on a split parent goes to the transfer lines the register showed, and their linked rows follow"
author: Node
date: 2026-12-15
branch: claude/issue-3053
cost: { minutes: 15, tokens: 161405 }
id: l-b1856738
scope: repo
status: active
src: agent
touches:
  - backend/src/transactions/bulk-split-transfer-lines.ts
  - backend/src/transactions/bulk-split-transfer-lines.spec.ts
  - docs/specs/transfer-categories.md
---

## Decided
Issue #3053: bulk-updating a split parent with a Transfer category used to skip it with "kept its split lines' categories", because only category lines were ever recategorized. Now the parent's transfer lines that the view showed take the category, and so does the row each line created in the other account (INV-CATEGORY-002, one category per transfer). Category lines still keep theirs. The "kept its split lines' categories" reason is given only for parents where no transfer line was written; a parent with a written line counts as updated, and its lines are counted in splitLinesUpdated.

Which transfer lines count as shown: no category filter, or the Transfers pseudo-filter, means every transfer line. A real category filter means the lines in those categories. The uncategorized filter alone means none, unless an is:transfer search is active. Range, search and tag filters narrow the same way they do for category lines. An income/expense view uses its postings. A float view shows no transfer line.

## Watch out
The rows the lines created are locked in the second lockTransactionRows call, after the parents, never together with them: lockTransactionRows refuses a parent and its own leg in one call. They answer the strict reconciled lock through writeCategoryPartner, the same way a selected plain transfer's other leg does.

In the code: backend/src/transactions/bulk-split-transfer-lines.ts (readShownTransferLines, transferLinePartners); TransactionBulkUpdateService.resolveTransferLineFilter and planCategoryWrite; docs/specs/transfer-categories.md section 4.2.
