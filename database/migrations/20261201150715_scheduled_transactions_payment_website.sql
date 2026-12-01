-- Scheduled transactions: the address of the site a bill is paid on, offered
-- as a link when the bill is posted (issue #2647). Stored absolute
-- (https added to a bare domain) like payees.website, and bounded the same.
--
-- Pure expand: one nullable column, so the previous release keeps working
-- against this schema during a rolling deploy.

ALTER TABLE scheduled_transactions
  ADD COLUMN IF NOT EXISTS payment_website VARCHAR(2048);
