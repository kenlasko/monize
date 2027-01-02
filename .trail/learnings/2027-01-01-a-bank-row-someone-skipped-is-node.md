---
title: "A bank row someone skipped is remembered in its own table, and is never imported unasked, even if the bank leaves it out for a day"
author: Node
date: 2027-01-01
branch: claude/issue-3488
cost: { minutes: 49, tokens: 408506 }
id: l-9ef118cc
scope: repo
status: active
src: agent
touches:
  - backend/src/bank-sync/bank-sync-cron.service.spec.ts
  - backend/src/bank-sync/bank-sync-cron.service.ts
  - backend/src/bank-sync/bank-sync-waiting-rows.ts
  - backend/src/bank-sync/bank-sync-writer.service.spec.ts
  - backend/src/bank-sync/bank-sync-writer.service.ts
  - backend/src/bank-sync/entities/bank-sync-account.entity.ts
  - backend/src/bank-sync/entities/bank-sync-waiting-row.entity.ts
  - backend/src/bank-sync/rls-context-smoke.spec.ts
  - backend/test/integration/bank-sync-waiting-rows.integration.spec.ts
  - database/migrations/20270101164104_bank_sync_waiting_rows.sql
---

## Decided
- A bank row left undecided, whether skipped or a possible duplicate left for later, is stored by its key in a table of its own. The writer itself leaves it alone unless the person's choices name it.
- A row missing from a preview the person confirmed is kept and marked as not listed. It stops holding the account, because there is nothing on screen to decide, but it waits again if the bank lists it again.
- The account wording ("first import is confirmed from a preview") stays wrong for skipped rows until the sub-issue about the account page. The plan for the ten bank sync review issues records this.

In the code: `bank_sync_waiting_rows`, `backend/src/bank-sync/bank-sync-waiting-rows.ts`, INV-BANKSYNC-005, `docs/future-plans/bank-sync-review.md`.

## Tried and ruled out
- Storing waiting rows in the ledger of imported rows: a row there claims the key, so the row would read as already imported.
- Forgetting a row once a confirmed preview no longer listed it: one short answer from the bank, then the full list the next day, imported the row unasked.
- Relying only on "this account needs its preview" in the callers: the daily sync lists its accounts before it reads the banks, and a skip does not move the last success date, so a row skipped in between was imported.
- Adding an English string for the account page now: the locale parity test fails on a key the other languages lack.

## Watch out
- While a row waits, the last success date does not move. A SimpleFIN read is 45 days from there, so letting the daily sync run on such accounts needs a new window first.
- Several writer specs answer any query containing `SELECT external_key`; the waiting-rows query is written `SELECT w.external_key` so they do not answer it by accident.
