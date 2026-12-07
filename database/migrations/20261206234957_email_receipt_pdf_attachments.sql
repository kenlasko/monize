-- Email receipt PDF attachments (docs/future-plans/email-receipt-attachments.md):
-- after a receipt's proposal is approved, the poll reads the message again and
-- attaches its PDF parts to the transaction through the ordinary attachment path.
--
-- email_receipts.pdf_parts is the manifest written at ingestion: one entry per PDF
-- part ({index, filename, byteSize, sha256}), at most five, never the bytes. NULL
-- means "not recorded" (a receipt stored before this, an archive import, or a
-- mailbox with the toggle off) and is never attached; [] means the email has no
-- PDF. attachments_status says how the attach step ended (NULL: not run);
-- attachments_reason says why for partial, unavailable and failed;
-- attachments_attempts counts the runs a mailbox that could not be read cost.
--
-- email_receipt_mailboxes.attach_pdfs is the owner's switch, on by default.
--
-- Expand only: every new column is nullable or defaulted, and no earlier code
-- reads them, so the previous release keeps working during a rolling deploy.

ALTER TABLE email_receipts ADD COLUMN IF NOT EXISTS pdf_parts JSONB;
ALTER TABLE email_receipts ADD COLUMN IF NOT EXISTS attachments_status VARCHAR(12);
ALTER TABLE email_receipts ADD COLUMN IF NOT EXISTS attachments_reason VARCHAR(40);
ALTER TABLE email_receipts ADD COLUMN IF NOT EXISTS attachments_attempts INTEGER NOT NULL DEFAULT 0;

ALTER TABLE email_receipts DROP CONSTRAINT IF EXISTS ck_email_receipts_pdf_parts;
ALTER TABLE email_receipts
    ADD CONSTRAINT ck_email_receipts_pdf_parts
    CHECK (pdf_parts IS NULL
           OR (jsonb_typeof(pdf_parts) = 'array'
               AND jsonb_array_length(pdf_parts) <= 5));

ALTER TABLE email_receipts DROP CONSTRAINT IF EXISTS ck_email_receipts_attachments_status;
ALTER TABLE email_receipts
    ADD CONSTRAINT ck_email_receipts_attachments_status
    CHECK (attachments_status IS NULL
           OR attachments_status IN ('pending', 'attached', 'partial',
                                     'unavailable', 'failed'));

ALTER TABLE email_receipts DROP CONSTRAINT IF EXISTS ck_email_receipts_attachments_attempts;
ALTER TABLE email_receipts
    ADD CONSTRAINT ck_email_receipts_attachments_attempts
    CHECK (attachments_attempts >= 0);

-- The attach step's candidates: a manifest with a PDF and no final outcome yet.
CREATE INDEX IF NOT EXISTS idx_email_receipts_attach_due
    ON email_receipts(mailbox_id)
    WHERE pdf_parts IS NOT NULL
      AND pdf_parts <> '[]'::jsonb
      AND (attachments_status IS NULL OR attachments_status = 'pending');

ALTER TABLE email_receipt_mailboxes
    ADD COLUMN IF NOT EXISTS attach_pdfs BOOLEAN NOT NULL DEFAULT true;
