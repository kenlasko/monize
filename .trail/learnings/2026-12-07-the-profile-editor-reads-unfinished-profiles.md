---
title: "The profile editor's live read sets aside unfinished parts instead of refusing the draft; problems are named only on Save"
author: Claude
date: 2026-12-07
branch: claude/issue-2918
scope: repo
status: active
src: agent
touches:
  - backend/src/email-receipts/parsing/readable-definition.ts
  - backend/src/email-receipts/parsing/receipt-parser.validation.ts
  - backend/src/email-receipts/parsers/email-receipt-parsers.service.ts
  - frontend/src/components/email-receipts/ParserLivePreview.tsx
  - frontend/src/components/email-receipts/ParserEditorDialog.tsx
  - frontend/src/components/email-receipts/ParserInvalidDialog.tsx
---

## Decided
- `POST /email-receipt-parsers/read` runs `readableDefinition`: validate, remove each refused part (the deepest list entry on the problem's path, else the key), and validate again, up to 8 passes. It returns the first pass's problems as `setAside`. `test` and save still refuse the whole draft.
- The validator option `{ reading: true }` skips only the checks about booking: the trade's required action/symbol, `trade_amount_missing`, `trade_account_missing`, and `link_key_missing`. Deleting a part cannot fix these, so without the option a trade draft showed nothing until it had an amount and an account.
- The preview lists no problems. Save on an invalid profile opens `ParserInvalidDialog`, and closing it goes to the field or to the red list under the form.

## Tried and ruled out
- Pruning on the client after a 400 (parse the problems, retry): two round trips per keystroke pause, and it cannot get past the booking checks.

## Watch out
- `Modal` gives the focus back to whatever had it when it closes, in its effect cleanup. A jump to a field in the popup's onClose is overwritten, so it runs in the parent's effect (`afterNoticeRef`).
