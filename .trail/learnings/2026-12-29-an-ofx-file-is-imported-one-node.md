---
title: "An OFX file is imported one statement at a time, into an account the person confirmed and Monize remembers"
author: Node
date: 2026-12-29
branch: claude/issue-3399
cost: { minutes: 112, tokens: 744833 }
id: l-8faefbbb
scope: repo
status: active
src: agent
touches:
  - backend/src/import/import-source-accounts.service.ts
  - backend/src/import/import.service.spec.ts
  - backend/src/import/import.service.ts
  - backend/src/import/ofx-statements.spec.ts
  - backend/src/import/ofx-statements.ts
  - docs/specs/ofx-statement-accounts.md
  - frontend/src/components/import/SelectAccountStep.test.tsx
  - frontend/src/components/import/SelectAccountStep.tsx
  - website/docs/importing-transactions.md
  - backend/src/backup/export-table-queries.ts
---

## Decided
- Issue #3399 (Ken agreed to every recommendation): each statement of an OFX file is its own import. A statement in another currency, or into an account another bank account already goes to, needs a confirmation, and the server checks it too.
- The remembered account is keyed by a one-way HMAC of the bank account's identity (kind, bank, branch, number, type, currency) under a key derived from the server secret. Only a masked label is stored, and the rows stay out of backups.
- Each row names the key it was hashed with. Rows of a replaced secret are ignored: otherwise the same bank account reads as "another bank account" and is refused.
- An OFX destination is never guessed from the file name. QIF and CSV keep their guess.
- The API refuses a file of several statements that does not name one (absent or null).
- Cash rows of an investment statement still import, as a statement of their own. They always did; only the trades are unread.

## Tried and ruled out
- Storing the bank account number encrypted, or carrying the mapping in backups: not needed to recognize the account.
- Leaving out investment statements whole: it silently dropped cash rows that imported before.
- A mask that shows only stars below eight characters: two short account numbers in one file could not be told apart.

## Watch out
- Two bank accounts sharing one Monize account: a row with the same bank id, date and amount in both is skipped as already imported. Left alone on purpose, because changing the stored key would stop earlier imports from being recognized.
- Building both e2e images at once ran the worker out of memory and took Docker down. Build one at a time.

In the code: `backend/src/import/ofx-statements.ts`, `backend/src/import/import-source-accounts.service.ts`, `frontend/src/app/import/ofx-statement-review.ts`, `docs/specs/ofx-statement-accounts.md`, INV-IMPORT-009; `docker compose build backend`, then `docker compose build frontend`.
