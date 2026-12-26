---
title: "The transaction form gives each key:value tag key its own dropdown, only for keys already used on transactions"
author: Node
date: 2026-12-26
branch: claude/issue-3300
cost: { minutes: 45, tokens: 324435 }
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
- The lock-wait helper can be told which held lock to look behind, and the cross-currency QIF race test does so. An import returns while its account recomputes still run, and two of them queue on the same account row. On a slow CI runner that unrelated wait ended the helper's poll before the import under test had parked, so the lock was released too early.
- The proof was forcing the overlap: two sessions queued on one account row while the race started gave CI's exact result, one imported and no error. With the fix the same overlap passes.

## Tried and ruled out
- A field for every key the user has: keys used only on securities (country, strategy) would clutter the transaction form.
- A "Select a value..." placeholder: cut off on a phone with two fields to a line, and the label already names the key.
- Showing every tag until usage answers: rows vanished from an open list, so Tags is disabled for that moment, only for users who have such tags.
- Looping the race 60 times locally to catch it: it always passed, because the recomputes finish before the poll starts.
- Settling the recomputes in the setup instead: any other background work an import starts would bring the same failure back.

## Watch out
- The demo data has three keys in use, so every guide picture of the transaction form shows them.
- MS Money pictures need DejaVu fonts in the Playwright container (`fonts-dejavu-core`), or the header and register come out in another typeface.
- The category box ignores typing for 100 ms after it opens; a capture script that types at once loses the text.
- Only direct waiters count: a second backend queued on the same row waits on the first one, not on the holder.
- The plain form of the helper is safe only where the setup leaves no background work.
- When the lock is released early, the import records a second transfer beside the confirmed one. That is the bank importer's own limitation, not a lock failure.

In the code: `blockedBy` on `waitForLockWaiters` and `pid` on `HeldLock` (backend/test/helpers/race.ts); `importDuring` in backend/test/integration/import-qif-investment-transfer.integration.spec.ts. To see every lock wait, set `log_lock_waits=on` and `deadlock_timeout=1ms` on a throwaway Postgres.
