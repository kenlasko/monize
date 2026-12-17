# Email receipts: PDF attachments and the source-email link after approval

Specification of what happens to an email receipt's PDF parts once its
proposal is approved: they are re-read from the mailbox and attached to the
transaction the receipt enriched, and the attachment list says which email
each one came from. It extends the email receipts design
([`email-receipts.md`](../future-plans/email-receipts.md), whose section 10a
names this follow-up, and task F4 of
[`email-receipts-tasks.md`](../future-plans/email-receipts-tasks.md)). Written
2026-12-06 against `main` at `b3a2066f7` for issue #2858, where the maintainer
accepted every recommendation in section 9 ("Go with the recommended actions",
2026-12-06): A, a mailbox toggle on by default, the link as a field of the
attachment list, nothing for receipts approved before it ships, and every
linked email's PDFs, settlement first. It shipped in PR #2880 (merge
6e210ce63): the migration `20261206234957_email_receipt_pdf_attachments.sql`
(the four `email_receipts` columns and `attach_pdfs` on the mailbox), the
manifest in `backend/src/email-receipts/imap/mail-text.util.ts`, the read by
UID in `imap-mailbox-client.ts`, the attach step and its SQL in
`backend/src/email-receipts/attach/`, `POST /email-receipts/:id/attach-pdfs`
for "Attach again", the `sourceEmail` field on the transaction attachment
list, and `ReceiptPdfAttachments` on the frontend. It keeps INV-RECEIPT-001,
INV-RECEIPT-003, INV-RECEIPT-006 and INV-ATTACHMENT-001 (section 10). The plan
is retired and this document is kept as the specification the code is held
to; what was deliberately left unbuilt is recorded under Follow-ups at the
end.

## 1. Goal

When a receipt's proposal is approved, the transaction it enriched gets:

1. **the email's PDF parts as attachments** (an invoice, an order confirmation
   PDF), stored exactly like a file the user uploaded; and
2. **a link back to the source email** (sender, subject, a link to the receipt
   on the receipts page), shown where the transaction's attachments are shown.

Nothing changes before approval, and nothing changes in the ledger: an
attachment is not a ledger write, and INV-RECEIPT-003 (a receipt changes the
ledger only through the review card and the confirm path) is untouched because
this step runs only after that path committed.

Out of scope: images and other attachment types (a receipt photo is the OCR
item in section 11 of the design); trade confirmations
(`investment_transaction_id`: an investment transaction is not an attachment
parent, `chk_attachment_one_parent`); attaching the email itself as an `.eml`
file; receipts ingested before this ships (section 6).

## 2. What existed before this feature

As written on 2026-12-06; the first row is what this feature changed.

| Fact | Where | Consequence |
|---|---|---|
| The poll downloads each message's full source (`BODY.PEEK[]`, capped at `EMAIL_RECEIPTS_MAX_MESSAGE_BYTES`, default 2 MB) and keeps only headers and text | `backend/src/email-receipts/imap/imap-mailbox-client.ts`, `backend/src/email-receipts/imap/mail-text.util.ts` | The PDF bytes are seen once and discarded; neither the client nor `email_receipts` stores them. |
| The receipt row keeps the message's address in the mailbox | `email_receipts (mailbox_id, uid_validity, uid)`, unique | The same message can be read again by UID while UIDVALIDITY is unchanged. |
| The transaction-to-email link already exists as data | `email_receipts.transaction_id`, `ai_review_requests.email_receipt_id`; `readEnrichedBy` in `backend/src/email-receipts/receipts/receipt-links-view.ts` reads "the email whose applied request sits on this transaction" | **The link needs no new column.** The design's section 10a suggested `source_email_receipt_id` on `transactions`; it would duplicate what the applied request already records, and dangle the same way when the receipt is deleted. |
| Attachments have one creation path with an idempotency key and a caller precondition | `AttachmentsService.create(userId, parent, file, original, kind, operationId, precondition)` in `backend/src/attachments/attachments.service.ts` | The upload intent, the parent lock, the 10-per-transaction cap, the MIME sniff, the 10 MB limit, the tombstone and the orphan sweep all apply unchanged. |

The design's section 10a also said the PDFs would be written "through
`shardedSegments`". That was imprecise: a receipt PDF is an attachment, so it
goes through the attachment storage provider (`database`, `local` or `s3`);
the local provider shards internally. Nothing in this feature calls
`shardedSegments` directly.

## 3. Options for where the bytes come from

| | A. Re-read the message after approval (recommended) | B. Stage the PDFs at ingestion | C. Re-read inside the confirm transaction |
|---|---|---|---|
| New byte store | none | a table of PDF bytes per receipt (in PostgreSQL, like `ai_relay_attachment_blobs`) | none |
| Retention question | none new (section 7) | every PDF of every receipt, approved or not, until purged | none new |
| Backup classification | none new | a new excluded table | none new |
| Works after the user deleted the email from the mailbox | no: reported as unavailable | yes | no |
| Confirm path changes | none | copy bytes inside or after confirm | an IMAP round trip (up to 60 s timeouts) under the confirm's row locks; approval fails when the mailbox is down |
| Mailbox load | one extra `BODY.PEEK[]` per approved receipt with PDFs | none | same as A |

**A is recommended.** The design already treats the mailbox as the copy of
record ("`email_receipts` is excluded: a mailbox copy the user can re-read"), A
adds no store of user documents that the backup, the retention question and
the support backup would each have to classify, and it leaves the confirm path
alone. Its cost, a PDF that is gone when the email is gone, is reported to the
user rather than hidden (section 5). C is rejected outright: network I/O inside
a ledger transaction. The rest of this document describes A.

## 4. Schema (one migration, expand-only)

`email_receipts`, the existing Direct-bucket table, gains four nullable or
defaulted columns. No new table, so no new RLS policy, no backup classification
(the table is already in `INTENTIONALLY_EXCLUDED_TABLES`) and no support-backup
rule.

```
email_receipts
  pdf_parts jsonb null
    -- the manifest, written at ingestion; NO BYTES:
    -- [{ "index": 0, "filename": "invoice-123.pdf", "byteSize": 48213,
    --    "sha256": "<64 hex>" }]
    -- null  = not recorded (ingested before this shipped): never attached
    -- []    = the email has no PDF part
  attachments_status varchar(12) null
    -- null = nothing to do yet (not applied, or no PDF part)
    -- 'pending' | 'attached' | 'partial' | 'unavailable' | 'failed'
  attachments_reason varchar(40) null
    -- why 'partial' / 'unavailable' / 'failed' (section 5)
  attachments_attempts int not null default 0

  CHECK (pdf_parts IS NULL OR (jsonb_typeof(pdf_parts) = 'array'
         AND jsonb_array_length(pdf_parts) <= 5))
  CHECK (attachments_status IS NULL OR attachments_status IN
         ('pending', 'attached', 'partial', 'unavailable', 'failed'))
  CHECK (attachments_attempts >= 0)
  INDEX (user_id) WHERE attachments_status = 'pending'
```

The manifest is filled by `extractMailText`'s caller from the same
`simpleParser` pass that reads the text today: a part counts when mailparser
reports it as an attachment, its sniffed type (`attachment-mime.util.ts`) is
`application/pdf` and it is at most `MAX_ATTACHMENT_BYTES`; at most five, in
message order. The filename is the attachment upload's own sanitised name.
`database/schema.sql` changes in the same commit; the entity, the frontend type
and the receipt view gain the fields.

## 5. The attach step

**Trigger.** Approval is detected by data, not by a call from the confirm path:
a receipt is due when its request is `applied`, its `transaction_id` is set,
`pdf_parts` is a non-empty array and `attachments_status` is null or `pending`.
The applied-request read is the one `readEnrichedBy` already uses. So
`backend/src/ai/actions/` and the review queue are not changed at all; an
approval from the card, the inbox's `approve-batch`, the chat or auto-apply all
qualify identically.

**Where it runs.** In the poll, inside the per-mailbox lease the poll already
holds (INV-RECEIPT-006), after ingestion and processing: at most five due
receipts per poll, oldest approval first. "Poll now" runs it too, so a user who
just approved does not wait for the cron. No new cron, no new lease name.

**Per receipt, in this order:**

1. **Read, outside any transaction.** A new read-only method on
   `ImapMailboxClient`, `fetchByUids(conn, uidValidity, uids, maxBytes)`
   (one connection for every due receipt of the mailbox): the
   folder opened with `readOnly: true`, the message fetched with
   `BODY.PEEK[]`, the same size cap, and the folder's UIDVALIDITY compared
   first. It lives in `imap-mailbox-client.ts` (the only file importing
   `imapflow`), so `imap-source-scan.spec.ts` keeps holding INV-RECEIPT-001.
2. **Pick the parts** from the message by the manifest's index and check each
   against the manifest's `sha256`. A part that does not match is skipped (an
   IMAP message is immutable under one UIDVALIDITY, so a mismatch is a server
   fault, not something to guess around).
3. **Write each part** with `AttachmentsService.create(userId, { kind:
   "transaction", id: transactionId }, file, undefined, "other", operationId,
   precondition)`:
   - `operationId` is deterministic per (receipt, part index), a name-based UUID,
     so a retry after a crash returns the attachment the first attempt
     committed instead of writing a second one (the existing
     `uq_attachments_upload_request` index and fingerprint check).
   - `precondition`, run under the transaction's row lock inside `create`,
     re-reads that the receipt's request is still `applied` on this
     transaction. A transaction deleted, or a receipt re-linked, between the
     fetch and the write refuses before anything is written.
   - Bytes and metadata follow section 2 of `docs/external-side-effects.md`
     unchanged: the upload intent committed on its own connection before the
     put, the put, the metadata row and the intent clear in one transaction,
     the compensating delete on failure, and the orphan sweep for a crash
     between. Nothing new to register in the gap list.
4. **Record the outcome** in one short `withScopedDb` transaction on the
   receipt row (locked, re-checked): `attached`, `partial` with a reason, or
   back to `pending` with `attachments_attempts + 1`. A crash before this step
   leaves `pending`; the next run re-reads the message and every part it
   already wrote is answered by its `operationId`.

**Refusals and what the user sees** (on the receipt card and in the
transaction's attachment panel; every reason translated):

| Situation | Status | Reason | What the message tells the user |
|---|---|---|---|
| Message no longer in the folder, or UIDVALIDITY changed | `unavailable` | `message_gone` | The email was removed from the mailbox; download the PDF from it and attach it by hand. |
| Transaction deleted, or receipt re-linked | none written; status cleared | -- | Nothing (there is nothing to attach to). |
| Transaction at the 10-attachment cap | `partial` | `attachment_cap` | How many PDFs were not attached, and that removing an attachment and pressing "Attach again" retries. |
| A part over 10 MB, not a PDF by sniffing, or its hash differs | `partial` | `part_rejected` | Which file was not attached and why. |
| Mailbox disconnected, login failed, network error | stays `pending` | -- (the mailbox's own `last_error` already says why) | "Waiting for the mailbox"; after 5 attempts `failed`, `mailbox_unreachable`. |

"Attach again" on the receipt card sets `failed`, `partial` or `unavailable`
back to `pending` with the attempts reset; it is a write the user asked for,
under the receipt row lock, and is refused for a receipt with no PDF parts.

## 6. Receipts ingested before this ships

`pdf_parts` is null for them, so they are never attached and nothing changes
for a receipt the user already approved. Back-filling would mean re-reading
every old message to build a manifest, and attaching documents to transactions
approved months ago without the user asking; neither was built. (Q4 settled
that no per-receipt "Attach PDFs" action is offered for these.)

## 7. Retention

- **No new copy of the document is kept anywhere but the transaction.** The
  manifest is metadata (names, sizes, hashes) and goes when the receipt row
  goes.
- **An attached PDF is the transaction's.** It is in the backup with every
  other attachment, it is deleted with the transaction (the tombstone trigger
  and orphan sweep for `local`/`s3`, the `attachment_blobs` cascade for
  `database`), and deleting the receipt, the mailbox or the email in the
  mailbox does not remove it. That is the user's own document now; removing it
  is the attachment's delete button.
- **The design's open Q3 (purge stored email text after N days)** gains one
  constraint if it is ever built: a receipt with `attachments_status =
  'pending'` is not purged until the step has run, or the purge sets it to
  `unavailable` first.
- **Mailbox-side retention is the user's.** A mailbox that auto-deletes
  (a provider's trash rule) before approval produces `unavailable`, which the
  receipt card says in those words.

## 8. The source-email link

No migration and no new route (Q3 chose the field). Each row of the
transaction attachment list carries `sourceEmail`: `{ receiptId, subject }`
for an attachment that came from an approved receipt, `null` for an upload.
It is read by `attachmentSourceEmailSql` in
`backend/src/email-receipts/attach/receipt-attach-sql.ts`, which matches the
attachment by content: an email whose PDFs belong to the attachment's
transaction (its own applied request, or its settlement's for a linked
component) and whose manifest holds a part with the attachment's SHA-256. So
the attachment needs no column, and an attachment on a warranty or another
non-transaction parent is never matched. The list stays under the attachment
routes' own `AuthGuard('jwt')`, `ParseUUIDPipe` and JWT user. The transaction's
attachment panel shows "From email: <subject>" linking to the receipts page
filtered to that receipt. When the receipt has been deleted the link is simply
absent; the attached PDFs stay.

## 9. Decisions (answered: every recommendation accepted)

- **Q1. Re-read after approval (A) or stage at ingestion (B)?** Recommended: A,
  for the reasons in section 3.
- **Q2. On by default, or a mailbox setting?** Recommended: a mailbox toggle
  "Attach PDF receipts to the transaction after approval", default on, stored
  as `attach_pdfs boolean not null default true` on `email_receipt_mailboxes`
  (one more expand-only column in the same migration). Off means no manifest
  is recorded and no attach step runs.
- **Q3. Where the source-email link lives.** Recommended: a field on the
  transaction attachment list response, so the panel makes one request; the
  alternative is the separate endpoint in section 8.
- **Q4. Receipts approved before this ships.** Recommended: nothing (section
  6). The alternative is a manual "Attach PDFs" action that re-reads the
  message once to build the manifest.
- **Q5. Linked receipts** (`docs/specs/email-receipt-linked-receipts.md`: a
  settlement email plus its component emails on one transaction). Recommended:
  each email's PDFs, the settlement's first, all subject to the one
  transaction cap; the first version may ship with the settlement email's
  PDFs only. As built, it did not need that allowance: a component joined to
  its settlement (`joined` or `scaled`) has its PDFs attached too, the
  settlement's first within one approval (`appliedRequestForReceiptSql` and
  the ordering in `receipt-pdf-attach.service.ts`).

## 10. Invariants

| ID | How this change keeps it |
|---|---|
| INV-RECEIPT-001 | `fetchByUids` is read-only (EXAMINE, `BODY.PEEK[]`) and lives in the one file `imap-source-scan.spec.ts` scans. |
| INV-RECEIPT-003 | No ledger write; the step runs only for a request already `applied` and re-checks it under the parent lock. |
| INV-RECEIPT-006 | Runs inside the existing per-mailbox poll lease. |
| INV-ATTACHMENT-001 | Every byte goes through `AttachmentsService.create`; its intent and sweep protocol is unchanged. |

No new invariant ID is proposed; if the maintainer wants "an attachment from a
receipt is written at most once per part" named, it is held by
`uq_attachments_upload_request` and the deterministic `operationId`.

## 11. Test matrix

| Case | Kind |
|---|---|
| Manifest: a PDF part counted; an image, an inline part, a part over 10 MB, a `.pdf` name that sniffs as HTML not counted; at most 5 | unit (`mail-text`) |
| `fetchByUids`: opened read-only, fetched with `BODY.PEEK[]`, UIDVALIDITY mismatch answers "gone", size cap honoured | unit + the source scan |
| Due-receipt selection: applied request with parts is due; proposed, dismissed, no parts, null manifest, `attached` are not | integration (real PostgreSQL, RLS on) |
| Approve, poll: N attachments on the transaction with the manifest's hashes, status `attached` | integration |
| Crash after the second of three writes (throw before step 4), re-run: three attachments, not five | integration |
| Transaction deleted between fetch and write: nothing written, status cleared | integration |
| Transaction at 9 of 10 with two PDFs: one attached, `partial`, `attachment_cap` | integration |
| Message gone / UIDVALIDITY changed: `unavailable`, `message_gone`, nothing written | unit |
| Mailbox unreachable five times: `failed`, `mailbox_unreachable`; "Attach again" resets | unit |
| Another user's receipt or transaction is never selected or written | integration (RLS enforce) |
| Receipt card and attachment panel show each status and the source-email link | frontend unit |

## 12. Follow-ups

Every task of the retired task list was done. Two things were left open on
purpose.

- **Receipts approved before this shipped** (Q4) are never attached, because
  their manifest is null. A manual "Attach PDFs" action that re-reads the
  message once to build the manifest is the alternative the maintainer
  declined; it would be its own proposal.
- **Website screenshots were not retaken.** The website page describes the
  feature, but no screen that the documentation screenshots show holds the
  new state (an attached receipt PDF or its status on the receipt card), so
  none was retaken. A new shot that shows it would be added with the page.

The constraint section 7 puts on any future purge of stored email text (a
receipt still `pending` is not purged until the step has run) stands with the
email receipts design's open Q3, wherever that is built.
