---
title: "The profile editor's live preview finds parser lines in the email's HTML by text search, and its same-origin frame must not let the email navigate"
author: Ken
date: 2026-12-07
branch: feat/email-receipt-live-preview
cost: { minutes: 6, tokens: 56545 }
id: l-1122742f
scope: repo
status: active
replaces: l-4b6fdd2c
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
- The preview re-reads the email through a read route (the test's dry run without the transaction search) and draws the trace's line numbers and value offsets into it. The route is `read` because `:id/preview` is taken, and it is not a token read route, to keep that guard list unchanged.
- The HTML view finds each parser line again in the email's text, folded the server's way, searching forward. Server-side htmlparser2 offsets were rejected: entity decoding makes them fragile.

## Tried and ruled out
- `scrollIntoView` on a mark: it also scrolls the dialog. The frame's own document and the lines list are scrolled directly.
- Folding with no separator between elements: minified cells ("Total" and "$9.99") and `<br>` (never an ancestor of text) joined words, so text-part lines were not found.

## Watch out
- The frame is allow-same-origin. Anything in the email that navigates it to an app address sends the reader's cookies: meta refresh, a link's own `target="_self"`, the email's `<base>`. All are stripped before framing; any new navigation vector needs the same.
- Two server lists (invisible characters, block tags) are copied to the client and pinned by a contract test.

In the code:
- backend/src/email-receipts/parsing/receipt-glob.ts (`captureSpan`); POST /email-receipt-parsers/read
- frontend/src/lib/email-html-marks.ts (`markEmailHtml`, `dropPragmas`, `VOID_BREAKS`); email-html-marks.contract.test.ts
- frontend/src/components/email-receipts/EmailPreviewFrame.tsx; guard in EmailHtmlFrame.test.tsx
