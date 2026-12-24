---
title: "A narrow register shows the paperclip beside the payee, and clicking any paperclip previews the files without opening the transaction"
author: Node
date: 2026-12-24
branch: claude/issue-3275
cost: { minutes: 29, tokens: 111850 }
id: l-3126e433
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/transactions/AttachmentBadge.tsx
  - frontend/src/components/transactions/AttachmentPreviewDialog.tsx
  - frontend/src/components/transactions/RegisterAttachmentBadges.tsx
  - frontend/src/components/transactions/TransactionAttachmentList.tsx
  - frontend/src/components/transactions/TransactionAttachmentsDialog.test.tsx
  - frontend/src/components/transactions/TransactionAttachmentsDialog.tsx
  - frontend/src/components/transactions/TransactionList.attachments.test.tsx
  - frontend/src/components/transactions/TransactionList.test.tsx
  - frontend/src/components/transactions/TransactionList.tsx
  - frontend/src/components/transactions/TransactionList.uiStyles.test.tsx
---

## Decided
Issue #3275: the Attachments column is the lowest width tier, so a narrower register gave no sign of a receipt. A second paperclip now sits beside the payee and is hidden by the exact complement of the column's own width, so one of the two is always on screen and never both. It takes the theme's accent (Ken asked for the palette's colour, not a fixed blue). Every register style's paperclip is a button; the register list hosts the one dialog.
A joint account's row and an acting delegate get a plain mark: the server lists a transaction's attachments to their owner only, so a button there would open an error or an empty list.

## Tried and ruled out
- Opening a small loading window and swapping it for the preview: closing one history-pushing window while another opens races the browser's Back, and it flickers. The row's count picks the window up front, and a single file loads inside the preview's own frame.
- Holding the dialog in the row: clicks inside it bubble through React back to the row, which opens the editor.
- Showing the count on a phone's Compact and Dense rows: the payee column is capped at 100px and the name was left 32px. The icon alone, closer to the name, leaves 48px.

## Watch out
jsdom evaluates no container query, so both paperclips are in the DOM in tests; tell them apart by test id. A static Vite build of the list, served inside the pinned Playwright container, measured real widths in under a minute without the full stack.

In the code: REGISTER_ATTACHMENTS_FALLBACK in register-columns.ts, AttachmentBadge, TransactionAttachmentsDialog.
