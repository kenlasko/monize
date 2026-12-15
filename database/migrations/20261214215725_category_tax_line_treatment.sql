-- A tax treatment and percentage on each tax form line a category is
-- reported on (issue #3047, docs/specs/category-tax-groups.md section 5).
--
-- One category may be treated differently on each form: home office costs
-- deductible at 30% on a business form and informational on another. The
-- treatment and the percentage move onto the link. The two columns on
-- categories stay: they are the treatment of a category on no form line
-- (reported under "Unassigned"), and the starting treatment of a line added
-- without its own.
--
-- A link with no treatment of its own is reported under its category's
-- treatment and percentage. Every existing link is given its category's
-- values here, so a later change to the category's own treatment does not
-- move the lines already set. The previous release, during a rollout or
-- after a rollback, writes links without these columns; a link it inserts
-- reads as the category's, which is what that release meant. A change it
-- makes to a category's own treatment does not reach the links given their
-- own values here, the same expand-then-contract gap #3016 accepted for its
-- mirror columns.
--
-- The CHECKs are the ones on categories (CT-1's list, CT-3).
--
-- Idempotent: safe to run repeatedly.

ALTER TABLE category_tax_lines ADD COLUMN IF NOT EXISTS tax_treatment VARCHAR(20);
ALTER TABLE category_tax_lines ADD COLUMN IF NOT EXISTS tax_percentage NUMERIC(5,2);

ALTER TABLE category_tax_lines DROP CONSTRAINT IF EXISTS chk_category_tax_lines_tax_treatment;
ALTER TABLE category_tax_lines ADD CONSTRAINT chk_category_tax_lines_tax_treatment
    CHECK (tax_treatment IN ('TAXABLE_INCOME', 'NON_TAXABLE_INCOME', 'DEDUCTIBLE', 'CREDIT', 'TAX_PAID', 'INFORMATIONAL'));

ALTER TABLE category_tax_lines DROP CONSTRAINT IF EXISTS chk_category_tax_lines_tax_percentage;
ALTER TABLE category_tax_lines ADD CONSTRAINT chk_category_tax_lines_tax_percentage
    CHECK (tax_percentage > 0 AND tax_percentage <= 100);

-- CT-3: a percentage only on a deductible expense or a credit.
ALTER TABLE category_tax_lines DROP CONSTRAINT IF EXISTS chk_category_tax_lines_tax_percentage_treatment;
ALTER TABLE category_tax_lines ADD CONSTRAINT chk_category_tax_lines_tax_percentage_treatment
    CHECK (tax_percentage IS NULL OR (tax_treatment IS NOT NULL AND tax_treatment IN ('DEDUCTIBLE', 'CREDIT')));

-- Each existing link takes its category's treatment and percentage. A link
-- already holding a treatment is left alone, so a rerun changes nothing.
UPDATE category_tax_lines l
   SET tax_treatment = c.tax_treatment,
       tax_percentage = c.tax_percentage
  FROM categories c
 WHERE c.id = l.category_id
   AND c.user_id = l.user_id
   AND l.tax_treatment IS NULL
   AND c.tax_treatment IS NOT NULL;
