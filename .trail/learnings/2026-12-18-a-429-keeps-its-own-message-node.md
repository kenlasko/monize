---
title: A 429 keeps its own message only when it carries an errorCode; the global filter rewrites every other one
author: Node
date: 2026-12-18
branch: claude/issue-3134
cost: { minutes: 17, tokens: 237185 }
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

## Watch out
- `tr(key, fallback, args)` returns the fallback verbatim outside a request (unit tests, crons): it does NOT interpolate `{{ x }}`. Write the fallback as a template literal with the values already in it, as the rest of the codebase does.
- `Intl.DateTimeFormat` throws when `timeZoneName` is combined with `dateStyle`/`timeStyle`; use explicit year/month/day/hour/minute fields.
- The SimpleFIN transport now reads up to 4 KiB of an HTTP error body for SimpleFIN's own text; a test that sets a non-2xx status must end the response body or it waits for the 30 s deadline.

In the code: backend/src/common/filters/http-error-body.ts, backend/src/bank-sync/bank-sync-errors.ts, backend/src/bank-sync/providers/simplefin/simplefin.errors.ts
