---
title: "Issue #2840: document type picker on a warranty's linked-purchase attachments"
author: Node
date: 2026-12-06
branch: claude/issue-2840
cost: { minutes: 28, tokens: 161916 }
touches:
  - backend/src/attachments/attachments.service.spec.ts
  - backend/src/attachments/attachments.service.ts
  - backend/test/integration/warranty-attachments.integration.spec.ts
  - docs/specs/warranty-tracker.md
  - frontend/src/components/transactions/AttachmentsSection.test.tsx
  - frontend/src/components/transactions/AttachmentsSection.tsx
  - website/docs/search-index.json
  - website/docs/warranties.html
  - website/docs/warranties.md
  - backend/src/attachments/attachment-parent.ts
---

## Decided
- The kind of a linked purchase's attachment is stored on that attachment's own row (transaction parent), not in a per-warranty override table: no migration, and every warranty linked to the same purchase reads one kind. `AttachmentsService.updateDocumentKind` accepts a transaction attachment only when a warranty of the caller's reaches it via `warrantyReachesAttachmentJoinSql` (the same join the warranty's list uses), read `FOR SHARE OF w` so an unlink racing the write waits or refuses.
- Frontend: in `AttachmentsSection.tsx` warranty mode, `kindEditable = isWarranty && !readOnly`; purchase rows keep no Delete. The register (transaction list) still has no picker (W4).
- Unlinking leaves the kind on the row; Add Existing copies start from it. Documented in docs/specs/warranty-tracker.md section 7.

## Tried and ruled out
- Leaving the hidden scan original reachable: the reach check passes for it (same transaction_id), the UPDATE then writes only the original, and the deferred `check_attachment_pair_parent` trigger fails the commit with a 500. `updateDocumentKind` now 404s a row with `originalOfAttachmentId !== null` (unit fixtures must set it to `null`, or `undefined !== null` refuses everything).

## Watch out
- The existing integration case in `warranty-attachments.integration.spec.ts` refused a kind on an attachment of `linkedTxId`; once purchase attachments are editable, the refusal case has to use `otherTxId`.
- `document_revision` is not bumped on a kind change (pre-existing; the shared-documents writer does bump it).
- The docs screenshot `warranties-documents` shows only the warranty's own documents, so it needed no retake; `npm run docs:build` in frontend/ regenerates warranties.html and search-index.json.
