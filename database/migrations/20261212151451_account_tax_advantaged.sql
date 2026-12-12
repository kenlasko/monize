-- A tax-advantaged account flag (issue #3002), like Money's tax-deferred
-- account setting: an RRSP, IRA, HSA or similar. The Tax Summary counts a
-- transfer under a DEDUCTIBLE or CREDIT category only on the leg that moves
-- money from an account that is not tax-advantaged into one that is, so a
-- withdrawal from an RRSP no longer reads as a contribution
-- (docs/specs/category-tax-groups.md CT-7, INV-TAXSUM-001). Existing accounts
-- start unflagged.
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS is_tax_advantaged BOOLEAN NOT NULL DEFAULT false;
