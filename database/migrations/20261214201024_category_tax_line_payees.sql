-- Payees a category's tax form line counts or leaves out (issue #3044,
-- docs/specs/category-tax-groups.md section 5).
--
-- A person may want a category counted on a tax form line only for some
-- payees ("Donations" on the charitable line only when paid to the named
-- charities), or for every payee but some. Each row names one payee of one
-- link (a `category_tax_lines` row). `excluded` says which list it is on: a
-- link whose rows are all `excluded = false` counts only a row whose
-- transaction has one of those payees; a link whose rows are all
-- `excluded = true` counts every row but those payees' (a row with no payee
-- is counted). A link with no row counts every payee. The application writes
-- one list per link.
--
-- Same-owner by construction: the link is the composite
-- (category_tax_line_id, user_id) key and the payee the composite
-- (payee_id, user_id) key, so payees gain the (id, user_id) unique it needs.
-- Deleting the link deletes its payees (a category's links are replaced
-- wholesale on every save). A payee delete is refused while a link names it
-- (payee-references.ts); the cascade covers only the account delete.
--
-- Idempotent: safe to run repeatedly.

-- Checked in pg_constraint rather than dropped and re-added: on a rerun the
-- foreign key below depends on it, and the drop would be refused.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname = 'uq_payees_id_user'
                      AND conrelid = 'payees'::regclass) THEN
        ALTER TABLE payees ADD CONSTRAINT uq_payees_id_user UNIQUE (id, user_id);
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS category_tax_line_payees (
    category_tax_line_id UUID NOT NULL,
    payee_id UUID NOT NULL,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    excluded BOOLEAN NOT NULL DEFAULT false,
    PRIMARY KEY (category_tax_line_id, payee_id)
);

ALTER TABLE category_tax_line_payees DROP CONSTRAINT IF EXISTS fk_category_tax_line_payees_link_owner;
ALTER TABLE category_tax_line_payees ADD CONSTRAINT fk_category_tax_line_payees_link_owner
    FOREIGN KEY (category_tax_line_id, user_id) REFERENCES category_tax_lines(id, user_id) ON DELETE CASCADE;

ALTER TABLE category_tax_line_payees DROP CONSTRAINT IF EXISTS fk_category_tax_line_payees_payee_owner;
ALTER TABLE category_tax_line_payees ADD CONSTRAINT fk_category_tax_line_payees_payee_owner
    FOREIGN KEY (payee_id, user_id) REFERENCES payees(id, user_id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_category_tax_line_payees_user ON category_tax_line_payees(user_id);
CREATE INDEX IF NOT EXISTS idx_category_tax_line_payees_payee ON category_tax_line_payees(payee_id);

-- Row-level security: direct ownership plus the delegation READ arm the
-- owner's categories and their tax lines carry (CT-9). WITH CHECK stays
-- owner-only, and a RESTRICTIVE policy admits a DELETE only from the owner's
-- identity, as on every table with that read arm.
DROP POLICY IF EXISTS category_tax_line_payees_isolation ON category_tax_line_payees;
CREATE POLICY category_tax_line_payees_isolation ON category_tax_line_payees
  USING (user_id = (SELECT app_current_user_id())
      OR (SELECT app_bypass_rls())
      OR EXISTS (SELECT 1 FROM account_delegates d
                 WHERE d.owner_user_id = category_tax_line_payees.user_id
                   AND d.status = 'active'
                   AND d.delegate_user_id = (SELECT app_real_user_id())))
  WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS category_tax_line_payees_owner_delete ON category_tax_line_payees;
CREATE POLICY category_tax_line_payees_owner_delete ON category_tax_line_payees
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

ALTER TABLE category_tax_line_payees ENABLE ROW LEVEL SECURITY;
