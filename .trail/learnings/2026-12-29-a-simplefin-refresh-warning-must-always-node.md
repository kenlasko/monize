---
title: "A SimpleFIN refresh warning must always have a way out: stopped banks and unlinked accounts are never raised again"
author: Node
date: 2026-12-29
branch: claude/issue-3388
cost: { minutes: 18, tokens: 291188 }
id: l-89caae1a
scope: repo
status: active
src: agent
touches:
  - docs/specs/simplefin-bank-sync.md
  - frontend/src/components/settings/bank-sync/BankSyncAllCard.test.tsx
  - frontend/src/components/settings/bank-sync/BankSyncAllCard.tsx
  - frontend/src/components/settings/bank-sync/SimplefinSettingsCard.test.tsx
  - frontend/src/components/settings/bank-sync/SimplefinSettingsCard.tsx
  - frontend/src/i18n/messages/de/settings.json
  - frontend/src/i18n/messages/en/settings.json
  - frontend/src/i18n/messages/es/settings.json
  - frontend/src/i18n/messages/fr/settings.json
  - frontend/src/i18n/messages/hi/settings.json
---

## Decided
Issue #3388: a refresh reviews only what is still in use. A stopped institution and an account nobody linked ask nothing; a missing linked account is settled by unlinking it, a removed institution by stopping it. A removed institution is marked failed with instructions, not stopped automatically, so it comes back by itself if Bridge lists it again.
In the code: simplefin-discovery-review.ts, and the spec section "What a refresh asks a person to review".

## Tried and ruled out
- A new "removed" connection status: it needs a migration of the status CHECK, and the failed status with a specific message already says it.
- Treating any error as the explanation of a missing account: an error about an account that is still listed hid the missing one.

## Watch out
- Sync all banks turns on after the first confirmed preview, and people read "refreshed" as "previewed". That is why the hint lists the waiting accounts.
- simplefin-storage.integration.spec.ts needs every DATABASE_* variable set, not only the port.
