-- Who automatically forwarded a stored email to the receipt mailbox
-- (docs/specs/email-receipt-trade-forwarder.md).
--
-- auto_forwarded_by is the first address of the X-Forwarded-For header Gmail's
-- automatic forwarding adds, when the header's last address is the mailbox's own
-- login; NULL for mail that was not forwarded that way, and for every email
-- stored before this column existed. It is not forwarded_by: that column names
-- who forwarded a message by hand, which replaces the sender and stops
-- automatic posting. An automatic forward keeps the sender as it was.
--
-- Expand only: nullable, and the previous release never writes it.

ALTER TABLE email_receipts ADD COLUMN IF NOT EXISTS auto_forwarded_by VARCHAR(320);
