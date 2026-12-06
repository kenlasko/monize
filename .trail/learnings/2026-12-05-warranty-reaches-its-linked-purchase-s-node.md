---
title: "Warranty reaches its linked purchase's attachments; Add Existing lists candidates (issue 2818)"
author: Node
date: 2026-12-05
branch: claude/issue-2818
cost: { minutes: 23, tokens: 306337 }
touches:
  - website/docs/search-index.json
  - website/docs/warranties.html
  - website/docs/warranties.md
  - frontend/src/components/transactions/AttachmentsSection.test.tsx
  - frontend/src/components/transactions/AttachmentsSection.tsx
  - frontend/src/components/warranties/WarrantyAddExistingDocument.test.tsx
  - frontend/src/components/warranties/WarrantyAddExistingDocument.tsx
  - frontend/src/components/warranties/WarrantyDocumentCandidateRow.tsx
  - frontend/src/components/warranties/useWarrantyDocumentCandidates.ts
  - frontend/src/i18n/messages/de/warranties.json
---

## Decided
- A warranty's document list reaches its linked purchase's OWN attachments through warranties.transaction_id (attachmentReachableFromWarrantySql / warrantyReachesAttachmentJoinSql in attachment-parent.ts), the mirror of the 2026-10-22 ruling for transactions. No copy, no schema change; the warranty keeps its own file store (so Ken's 2026-10-21 "a warranty with no transaction would have no file store" objection does not apply: this is additive).
- Owner only: findAllFor takes an AttachmentReader and a delegate's warranty list stays own rows, because getForDownload refuses a transaction-parented row to a delegate. documentCount follows the same split (accountScope undefined = owner).
- On the warranty page those rows render under "From the linked purchase" with no kind picker, no Delete, outside the cap.
- Add Existing reads GET warranties/:id/attachments/candidates (WarrantyDocumentCandidatesService): driven from the user's attachment rows, limit+1 for hasMore, NOT EXISTS on sha256 over everything the warranty already reaches. The old picker walked the register with hasAttachments (EXISTS per row + count), which was the slowness.
- Copy for documents outside the linked purchase is unchanged (still a copy), pending the maintainer's answer on a link table.

## Tried and ruled out
- `NOT (reach predicate)` to exclude reached rows: the `= (subquery)` form yields NULL for a warranty with no purchase, and NOT NULL drops every row. Use NOT EXISTS.

## Watch out
- primary-attachment.guard.spec.ts fails a hand-written `original_of_attachment_id = x` join; use attachmentOriginalSql("ta.id", "orig").
- AttachmentsSection.test.tsx mocks attachmentsApi wholesale; a new method the Add Existing dialog calls must be added there.
- Integration specs run fine against a throwaway `docker run postgres:18-alpine` on another port with DATABASE_PORT set; npx tsc needs NODE_OPTIONS=--max-old-space-size=4096 on this repo.
