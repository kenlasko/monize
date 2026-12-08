---
title: "The profile editor's live preview finds parser lines in the email's HTML by text search, and its same-origin frame must not let the email navigate"
author: Ken
date: 2026-12-07
branch: feat/email-receipt-live-preview
cost: { minutes: 7, tokens: 20067 }
id: l-4b6fdd2c
scope: repo
status: active
src: agent
touches:
  - frontend/src/i18n/messages/de/emailReceipts.json
  - frontend/src/i18n/messages/es/emailReceipts.json
  - frontend/src/i18n/messages/fr/emailReceipts.json
  - frontend/src/i18n/messages/hi/emailReceipts.json
  - frontend/src/i18n/messages/id/emailReceipts.json
  - frontend/src/i18n/messages/it/emailReceipts.json
  - frontend/src/i18n/messages/ja/emailReceipts.json
  - frontend/src/i18n/messages/ko/emailReceipts.json
  - frontend/src/i18n/messages/nl/emailReceipts.json
  - frontend/src/i18n/messages/pl/emailReceipts.json
---

## Decided
- The editor marks what a profile reads by re-reading the email through a cheap read route (the test's dry run without the transaction search) and drawing the trace's line numbers and value offsets into the email. Offsets come from the glob matcher's capture runs, kept in a side table so the shared captures type keeps its shape.
- The HTML view finds each parser line again in the email's own text, folded the server's way, searching forward from the previous line. The server's htmlparser2 offsets were not used: entity decoding makes them fragile and that file is the only allowed htmlparser2 importer.
- The route is `read`, not `preview`: `:id/preview` already runs a saved parser over sample emails. It is not marked as a read for personal access tokens, because that would widen a reviewed guard list and the editor uses its session.

## Tried and ruled out
- `scrollIntoView` on a mark inside the frame or the lines list: it also scrolls the dialog around it. The frame's own scrolling element and the list are scrolled directly.
- Folding the HTML's text with no separator between elements: minified mail has no whitespace between table cells, so a text-part line like "Total $9.99" never matched "Total" and "$9.99" in two cells. A space that belongs to no node is put between text in different block elements (the server's BLOCK_TAGS).

## Watch out
- The preview frame is allow-same-origin. An email's meta refresh to one of the app's own addresses would load it with the reader's cookies, so every meta http-equiv of the email is dropped before framing. Any future relaxation of that frame needs the same thinking.
- The client copies two server lists (invisible characters, block tags); a contract test fails when they drift.

In the code:
- backend/src/email-receipts/parsing/receipt-glob.ts (`captureSpan`), backend/src/transaction-rules/rule-glob-capture.ts (`matchGlobWithCaptureRanges`)
- POST /email-receipt-parsers/read, `dryRunReceipt(..., { match: false })`
- frontend/src/lib/email-html-marks.ts (`markEmailHtml`, `dropPragmas`), frontend/src/lib/email-html-marks.contract.test.ts
- frontend/src/components/email-receipts/EmailPreviewFrame.tsx; guard in EmailHtmlFrame.test.tsx
