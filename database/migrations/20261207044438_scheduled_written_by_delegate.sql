-- Who last wrote a schedule, and an occurrence's override (INV-RULE-001,
-- issue #2846). A structural rule action (convert_to_transfer, split,
-- settle_loan_installment) never runs on a row a non-owner actor writes in the
-- owner's account. The auto-post cron posts as the owner with no actor of its
-- own, so it takes the actor of what it posts: true when an acting delegate
-- (bills section) wrote the schedule, or the override, last; false when the
-- owner did. Expand-only: a previous release never writes it and reads false.
-- Rows written before this migration are not known to be a delegate's and
-- stay false.
ALTER TABLE scheduled_transactions
    ADD COLUMN IF NOT EXISTS written_by_delegate BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE scheduled_transaction_overrides
    ADD COLUMN IF NOT EXISTS written_by_delegate BOOLEAN NOT NULL DEFAULT false;
