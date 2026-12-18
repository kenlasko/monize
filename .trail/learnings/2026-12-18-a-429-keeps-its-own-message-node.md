---
title: A 429 keeps its own message only when it carries an errorCode; the global filter rewrites every other one
author: Node
date: 2026-12-18
branch: claude/issue-3134
cost: { minutes: 49, tokens: 490104 }
id: l-96014c90
scope: repo
status: active
src: agent
touches:
  - backend/src/bank-sync/bank-sync-errors.spec.ts
  - backend/src/bank-sync/bank-sync-errors.ts
  - backend/src/bank-sync/providers/bank-sync-provider.errors.ts
  - backend/src/bank-sync/providers/simplefin/simplefin.errors.spec.ts
  - backend/src/bank-sync/providers/simplefin/simplefin.errors.ts
  - backend/src/bank-sync/providers/simplefin/simplefin.mapper.ts
  - backend/src/bank-sync/providers/simplefin/simplefin.provider.spec.ts
  - backend/src/bank-sync/providers/simplefin/simplefin.provider.ts
  - backend/src/bank-sync/providers/simplefin/simplefin.transport.spec.ts
  - backend/src/bank-sync/providers/simplefin/simplefin.transport.ts
---

## Decided
Issue #3134: the bank-sync preview showed "Too many requests. Please wait a few minutes" for SimpleFIN's 24-hour quota. The cause was not the bank-sync mapping (it had its own rate-limit sentence) but the global exception filter, which replaced the message of EVERY 429. It now replaces only a 429 whose body has no `errorCode` (the throttler's); a coded 429 keeps its translated message and a `retryAt`. That also lets the bond series allowance and the email-receipt import 429s show their own messages, which they were already written to do.

A provider message worded for the person is flagged `shownToUser` on `BankSyncProviderError`, and `mapBankSyncProviderError` answers with it under the kind's status; without the flag the kind's generic sentence is used, as before.
Every bank-sync provider error message is truncated to 300 characters when the error is built, and the frontend shows only that message (it never reads `retryAt`). So a message is composed with what the person cannot learn elsewhere first: the refusal and the next-request time, never cut. Optional parts follow only if they fit: an explanation sentence (its own translation key, so it can be dropped), then the provider's quoted text, shortened to the room left and left out under 20 characters.

Also from the same review (issue #3134): when "Sync now" opens a preview instead of syncing (an account awaiting its first preview), that preview must download fresh; "manual syncs are always fresh" (maintainer). And "Download again" is offered only for a reused download.

## Watch out
- `tr(key, fallback, args)` returns the fallback verbatim outside a request (unit tests, crons): it does NOT interpolate `{{ x }}`. Write the fallback as a template literal with the values already in it, as the rest of the codebase does.
- `Intl.DateTimeFormat` throws when `timeZoneName` is combined with `dateStyle`/`timeStyle`; use explicit year/month/day/hour/minute fields.
- The SimpleFIN transport now reads up to 4 KiB of an HTTP error body for SimpleFIN's own text; a test that sets a non-2xx status must end the response body or it waits for the 30 s deadline.

In the code: backend/src/common/filters/http-error-body.ts, backend/src/bank-sync/bank-sync-errors.ts, backend/src/bank-sync/providers/simplefin/simplefin.errors.ts
Test the length in every locale against the shipped catalogues, not only English: translations run 10-25% longer.

In the code: MAX_BANK_SYNC_PROVIDER_MESSAGE_LENGTH (bank-sync-provider.errors.ts), `fitted()` in providers/simplefin/simplefin.errors.ts, keys errors.bankSync.simplefinDailyLimitReached + simplefinLimitReason; per-locale tests in simplefin.errors.spec.ts use withTranslationLocale with a catalogue-backed fake I18nService. Frontend: BankSyncPreviewModal `refresh` prop, set by BankSyncAccountRow's handleSync.

## Tried and ruled out
Appending the retry sentence after the quote: a 160-character quote pushed it past 300 in English, and de/fr/it/nl were worse; the budget refusal alone passed 300 in id/it/tr with a long date.
