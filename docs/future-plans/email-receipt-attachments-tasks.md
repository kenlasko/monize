# Email receipt attachments: agent task list

> Companion to [`email-receipt-attachments.md`](./email-receipt-attachments.md)
> (the proposal). Do the tasks in dependency order and mark each one done.

## How to use this list (read first, every session)

- **No task after S1 starts before S1.** The maintainer answers Q1 to Q5 in
  section 9 of the proposal on issue #2858 (or its discussion), and the answers
  are written into the proposal. A different answer to Q1 (stage at ingestion)
  changes D1, A1 and A2 entirely; re-plan rather than adapt.
- **The governing invariants apply to every task:** the mailbox is read, never
  written (INV-RECEIPT-001); the step runs only after an approval committed and
  writes no ledger row (INV-RECEIPT-003); every byte goes through
  `AttachmentsService.create` (INV-ATTACHMENT-001). A task that writes an
  attachment any other way is wrong: stop.
- **Definition of done**, per `AGENTS.md` "Required before you push":
  - `backend/`: `npm run lint && npx tsc --noEmit && npm run typecheck`,
    `npm run test:changed`; plus `npm run build && npm run test:integration`
    (D1, A2, A3 change a query, an entity and a migration).
  - `frontend/`: `npm run lint && npm run type-check && npm run i18n:check`,
    `npm run test:changed`, `npm run build`.
  - Migration: `npm run migration:lint`, `scripts/verify-schema.sh`,
    `node scripts/check-migration-prefixes.mjs`.
  - Stage new files before running a guard (`git add -N`).

## Task graph

| ID | Task | Depends on | Status |
|----|------|-----------|--------|
| S1 | Q1 to Q5 answered and recorded in the proposal | -- | [x] every recommendation accepted on #2858 |
| D1 | Migration + `schema.sql`: the four `email_receipts` columns, their CHECKs and partial index (plus `attach_pdfs` on the mailbox if Q2 says so); entity and frontend type | S1 | [ ] |
| A1 | Manifest at ingestion: PDF parts from the `simpleParser` pass, sniffed, capped, hashed; stored as `pdf_parts` | D1 | [ ] |
| A2 | `ImapMailboxClient.fetchByUid` (read-only, UIDVALIDITY checked, size cap) and its source-scan coverage | S1 | [ ] |
| A3 | Attach step in the poll lease: due-receipt selection, per-part `create` with deterministic `operationId` and precondition, outcome recording, "Attach again" endpoint | A1, A2 | [ ] |
| A4 | Source-email link on the transaction side (shape per Q3) | S1 | [ ] |
| F1 | Receipt card: attachment status and reason, "Attach again"; transaction attachment panel: the source-email link | A3, A4 | [ ] |
| B1 | Docs: `email-receipts.md` sections 4 and 6, `docs/system-invariants.md` mechanism text for INV-RECEIPT-001/003, `docs/external-side-effects.md` section 2 (one more caller of `create`), website page and screenshots | A3, F1 | [ ] |
| T1 | Translate every locale (backend reasons and frontend strings) | F1 | [ ] |

## Tasks

### D1. Columns

Files: `database/migrations/<UTC timestamp>_add_email_receipt_pdf_parts.sql`,
`database/schema.sql`, `backend/src/email-receipts/entities/`,
`frontend/src/types/email-receipts.ts`.

- Acceptance: `migration:lint` clean; `verify-schema.sh` replays as a no-op;
  every new column nullable or defaulted (expand-only).

### A1. Manifest

Files: `backend/src/email-receipts/imap/mail-text.util.ts`,
`backend/src/email-receipts/poll/receipt-rows.ts`.

- Acceptance: the manifest cases in the proposal's test matrix; an email with
  no PDF stores `[]`, never null.

### A2. Read by UID

Files: `backend/src/email-receipts/imap/imap-mailbox-client.ts`,
`backend/src/email-receipts/imap/imap-source-scan.spec.ts`.

- Acceptance: the read-only options test covers the new method; UIDVALIDITY
  mismatch and a missing UID answer "gone", not an error.

### A3. Attach step

Files: `backend/src/email-receipts/poll/email-receipt-poll.service.ts`, a new
`backend/src/email-receipts/attach/receipt-pdf-attach.service.ts`,
`backend/src/email-receipts/receipts/email-receipts.controller.ts`.

- Acceptance: every integration row of the proposal's test matrix, including
  the crash-and-retry case (three attachments, not five) and the
  deleted-transaction case (nothing written).

### A4 and F1. Link and UI

Files: `backend/src/email-receipts/receipts/receipt-links-view.ts`, the
attachment list response or a new transaction route,
`frontend/src/components/email-receipts/`, the transaction attachment panel.
