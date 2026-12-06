---
title: "Issue 2818 decisions: copy stays for non-linked sources, purchase files read-only on the warranty"
author: Node
date: 2026-12-06
branch: claude/issue-2818
cost: { minutes: 26, tokens: 322574 }
touches:
  - backend/src/attachments/attachment-parent.ts
  - backend/test/integration/warranty-attachments.integration.spec.ts
  - docs/system-invariants.md
  - frontend/src/components/warranties/WarrantyAddExistingDocument.test.tsx
  - frontend/src/components/warranties/useWarrantyDocumentCandidates.ts
  - backend/src/attachments/warranty-document-candidates.service.ts
  - "frontend/src/app/warranties/[id]/page.test.tsx"
  - "frontend/src/app/warranties/[id]/page.tsx"
  - frontend/src/lib/attachments.test.ts
  - frontend/src/lib/attachments.ts
---

## Decided
- Ken (2026-12-05, on issue 2818): a document from a transaction that is NOT the warranty's linked purchase, or from another warranty, is still COPIED by Add Existing (the 2026-11-10 copy design stands). A link table was offered as a follow-up, not built. Only the linked purchase's own attachments are reached without a copy.
- On the warranty page the linked purchase's attachments have no Delete (and no kind picker): the file is the transaction's and is managed there, even though the transaction page does let you delete a linked warranty's documents.
- The warranty reach de-duplicates by sha256 inside attachmentReachableFromWarrantySql / warrantyReachesAttachmentJoinSql: a purchase attachment whose file is already one of the warranty's own documents (pre-2818 copies) is reached once, as the own row. List, documentCount, candidates and the copy check all share it.
- Shared Expenses "Warranty documents" now also offers the purchase files reached through a warranty; kept on purpose (publish accepts any own private document).

## Tried and ruled out
- Keying WarrantyDocumentsSection on the page's reloadToken: it would remount (and flash Loading) on every reload. Keyed on warranty.transactionId plus a purchaseVersion bumped only by handlePurchaseSaved.

## Watch out
- attachmentsApi.upload must invalidate `warranties:` for a transaction parent too: a linked warranty's documentCount counts the purchase's files.
- useWarrantyDocumentCandidates: reset the page request when the search changes (info-from-previous-render), and key "answered" on the retry nonce, or a returned-to search resumes at a stale offset and a retry shows no loading state.
- vitest: a path filter with [id] matches nothing; filter by the directory (src/app/warranties/) plus -t.
