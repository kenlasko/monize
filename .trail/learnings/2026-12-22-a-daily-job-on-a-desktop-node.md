---
title: "A daily job on a desktop install catches up its newest missed run from a frequent tick, instead of firing at one fixed minute"
author: Node
date: 2026-12-22
branch: claude/issue-3207
cost: { minutes: 44, tokens: 542247 }
id: l-9fb9da3c
scope: repo
status: active
src: agent
touches:
  - frontend/src/app/settings/bank-sync/page.test.tsx
  - frontend/src/app/settings/bank-sync/page.tsx
  - frontend/src/components/settings/bank-sync/BankSyncAllCard.test.tsx
  - frontend/src/components/settings/bank-sync/BankSyncAllCard.tsx
  - frontend/src/i18n/messages/de/settings.json
  - frontend/src/i18n/messages/en/settings.json
  - frontend/src/i18n/messages/es/settings.json
  - frontend/src/i18n/messages/fr/settings.json
  - frontend/src/i18n/messages/hi/settings.json
  - frontend/src/i18n/messages/id/settings.json
---

## Decided
Issue #3207: Monize for Windows is off at night, so the bank sync's fixed 05:17 UTC cron never ran. The job now looks every five minutes and 60 seconds after a start, works out each user's newest due occurrence, and runs it once if accounts have not synced since. Accounts synced by hand since then are not read again, which keeps SimpleFIN's 24 requests a day. The user's chosen time is stored on their preferences; no value keeps 05:17 UTC, so existing servers behave as before.
In the code: `lastDailySyncOccurrence` and `missedOccurrence` in backend/src/bank-sync/daily-sync-schedule.ts, `BankSyncCronService.runDueSyncs`, `BankSyncScheduleService.setTime`.
A review of issue #3207 found that changing the daily bank sync time and then changing it back lost a missed sync. Choosing a time now only asks whether the old time's newest occurrence already ran. If it ran, the new time's past occurrence is claimed, so nothing syncs at once. If it never ran, nothing is left claimed and the next look decides per account.
In the code: `BankSyncScheduleService.setTime` claims the old key and hands it back in the same transaction with `releasePermanentClaim`.

## Tried and ruled out
- Handing the claim back when a sync fails, or claiming per account so a run cut off part-way resumes: a retry spends the bank's unattended reads, and two replicas would each make their own SimpleFIN download. The next window re-reads a week anyway.
- Comparing the wall clock with a "settled at" time after a start: a timer can fire slightly early by that clock and a PC corrects its clock after boot, so the look was skipped. A flag the timer clears does not have this.
- Saving the time box only on blur: a phone's picker can close while the box keeps focus.
- Also asking whether an account is behind the old occurrence. Going 08:00 to 20:00 and back, with the last sync at 21:00 the evening before, finds nobody behind at 20:00, so going back to 08:00 claimed the sync still owed. Releasing the old claim alone does not fix that.

## Watch out
- The claim is permanent, so nothing that can fail may sit between it and the banks: read timezone and language first.
- Changing the time must claim the new time's already-past occurrence, or it syncs at once; but not when the old schedule still owes a sync, or that one is lost.
- Integration specs that sync by hand and then call the cron must move `last_success_at` back a day first, or nothing is owed.
- The accepted price: if every account was synced by hand before the old occurrence ever ran, a new time between that sync and now syncs once at once.
- One case is still lost: the time chosen in between already ran on an earlier day under its own schedule. Switching to it and back then looks like a run that happened.
- A claim mock that always wins cannot see any of this; the spec needs one that remembers its keys.
