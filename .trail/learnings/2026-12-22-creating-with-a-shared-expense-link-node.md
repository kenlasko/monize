---
title: "Creating with a shared expense link rolls back whole, and a replaced row keeps its link only while the person is still in the group"
author: Node
date: 2026-12-22
branch: claude/issue-3215
cost: { minutes: 16, tokens: 345709 }
id: l-0523dea2
scope: repo
status: active
src: agent
touches:
  - backend/test/helpers/shared-link.ts
  - backend/test/integration/bank-sync.integration.spec.ts
  - backend/test/integration/delegated-write-recheck.integration.spec.ts
  - backend/test/integration/import-duplicates.integration.spec.ts
  - backend/test/integration/shared-transaction-link-writes.integration.spec.ts
  - backend/src/bank-sync/bank-sync-writer.service.spec.ts
  - backend/src/bank-sync/bank-sync-writer.service.ts
  - backend/src/import/import-context.ts
  - backend/src/import/import-regular-processor.service.spec.ts
  - backend/src/import/import-regular-processor.service.ts
---

## Decided
- A transaction created from a shared entry is linked after the rules ran and before the balance moves, inside the create's own transaction. A rule can turn the new row into a transfer, which cannot be linked; the create is then refused whole rather than saved unlinked.
- When an import or bank sync replaces a linked row, the link is written back with its own id and creation time and the pair is not checked again: the replacement corrects the record of the same payment.
- A link into a group the person has left is not carried to the replacing row. The row-level policy refuses any new link into a group you are not in, so carrying it would fail the import row or the whole bank sync; the person could only have unlinked it anyway.
## Tried and ruled out
- Updating the link to point at the new row: the old row has to be deleted before the new one can take its bank id, and the delete cascades the link away first.
- A new message for moving a linked row into a joint account: the existing shared-expense refusal already says to unlink it first.
## Watch out
- Any new path that replaces one transaction by another must hold and carry both the deliveries and the shared expense link.
In the code: backend/src/shared-expenses/shared-transaction-links.ts (holdSharedLinkOf, carryHeldSharedLink, linkTransactionToEntry), TransactionsService.createNew, BankSyncWriterService.write, ImportService.applyDuplicatePlan.
