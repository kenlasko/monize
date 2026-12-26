---
title: "The transaction form gives each key:value tag key its own dropdown, only for keys already used on transactions"
author: Node
date: 2026-12-26
branch: claude/issue-3300
cost: { minutes: 44, tokens: 319926 }
id: l-e10361ac
scope: repo
status: active
src: agent
touches:
  - docs/frontend/ui-conventions.md
  - e2e/docs-screenshots/tags.spec.ts
  - e2e/docs-screenshots/transactions.spec.ts
  - frontend/src/components/transactions/TransactionTagFields.tsx
  - frontend/src/components/transactions/variants/TransactionFormMoney.tsx
  - frontend/src/i18n/messages/de/transactions.json
  - frontend/src/i18n/messages/en/transactions.json
  - frontend/src/i18n/messages/es/transactions.json
  - frontend/src/i18n/messages/fr/transactions.json
  - frontend/src/i18n/messages/hi/transactions.json
---

## Decided
Ken (issue #3300) chose one dropdown per key, side by side, over a Tag Key plus Tag Value pair: someone who tags both a cost centre and a project sets them in two picks. Keys get a field on their own, with no setting. The ordinary Tags field stays for everything else and for creating tags. A key may hold several values. Split lines, scheduled transactions and bulk update keep one list.
In the code: `buildTagEntryFields` in frontend/src/lib/tag-options.ts, drawn by frontend/src/components/transactions/TransactionTagFields.tsx.

## Tried and ruled out
- A field for every key the user has: keys used only on securities (country, strategy) would clutter the transaction form.
- A "Select a value..." placeholder: cut off on a phone with two fields to a line, and the label already names the key.
- Showing every tag until usage answers: rows vanished from an open list, so Tags is disabled for that moment, only for users who have such tags.

## Watch out
- The demo data has three keys in use, so every guide picture of the transaction form shows them.
- MS Money pictures need DejaVu fonts in the Playwright container (`fonts-dejavu-core`), or the header and register come out in another typeface.
- The category box ignores typing for 100 ms after it opens; a capture script that types at once loses the text.
