-- A category on more than one tax form line (issue #3016,
-- docs/specs/category-tax-groups.md section 5).
--
-- A category held one tax form, one line of it and one copy, in three columns
-- of its own row. A Money file links one category to several lines (TXSRC
-- holds a row per link), and a person may report one category on more than
-- one line, on one form or on several. The links move to their own table:
-- one row per (form, optional line of it, optional copy) a category is
-- reported on, ordered by `position`.
--
-- Same-owner by construction, as every reference into the tax tables is: the
-- category is the composite (category_id, user_id) key (categories gains the
-- (id, user_id) unique it needs), the form the composite (tax_form_id,
-- user_id) key, and the line the composite (tax_form_line_id, tax_form_id)
-- key, so a link's line always belongs to its form (CT-2). Deleting the
-- category, the form or the line deletes the links that name it; a cascade
-- rather than SET NULL, because a link nulled to "no line" could collide with
-- a form-only link of the same category under the unique constraint, and a
-- form delete reaches the links twice (through the form and through each of
-- its lines) in an order the schema cannot choose.
--
-- The existing links are copied across. The three columns on categories stay
-- (expand only): the previous release still reads and writes them during a
-- rollout. This release reads neither and writes each category's first link
-- into them as a mirror, so the previous release, during the rollout or
-- after a rollback, still shows it. A later release drops them.
--
-- Idempotent: safe to run repeatedly.

-- Checked in pg_constraint rather than dropped and re-added: on a rerun the
-- link table's foreign key depends on it, and the drop would be refused.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname = 'uq_categories_id_user'
                      AND conrelid = 'categories'::regclass) THEN
        ALTER TABLE categories ADD CONSTRAINT uq_categories_id_user UNIQUE (id, user_id);
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS category_tax_lines (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category_id UUID NOT NULL,
    tax_form_id UUID NOT NULL,
    tax_form_line_id UUID,
    -- Which copy of the form, such as "2" or "Rental: Main St"; free text.
    tax_form_copy VARCHAR(50),
    -- The order the category's links are listed in, from 0.
    position SMALLINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE category_tax_lines DROP CONSTRAINT IF EXISTS fk_category_tax_lines_category_owner;
ALTER TABLE category_tax_lines ADD CONSTRAINT fk_category_tax_lines_category_owner
    FOREIGN KEY (category_id, user_id) REFERENCES categories(id, user_id) ON DELETE CASCADE;

ALTER TABLE category_tax_lines DROP CONSTRAINT IF EXISTS fk_category_tax_lines_form_owner;
ALTER TABLE category_tax_lines ADD CONSTRAINT fk_category_tax_lines_form_owner
    FOREIGN KEY (tax_form_id, user_id) REFERENCES tax_forms(id, user_id) ON DELETE CASCADE;

ALTER TABLE category_tax_lines DROP CONSTRAINT IF EXISTS fk_category_tax_lines_line;
ALTER TABLE category_tax_lines ADD CONSTRAINT fk_category_tax_lines_line
    FOREIGN KEY (tax_form_line_id, tax_form_id) REFERENCES tax_form_lines(id, tax_form_id) ON DELETE CASCADE;

-- One link per form, line and copy on a category. NULLS NOT DISTINCT, so two
-- form-only links, or two links with no copy, are the same link.
ALTER TABLE category_tax_lines DROP CONSTRAINT IF EXISTS uq_category_tax_lines_link;
ALTER TABLE category_tax_lines ADD CONSTRAINT uq_category_tax_lines_link
    UNIQUE NULLS NOT DISTINCT (category_id, tax_form_id, tax_form_line_id, tax_form_copy);

CREATE INDEX IF NOT EXISTS idx_category_tax_lines_user ON category_tax_lines(user_id);
CREATE INDEX IF NOT EXISTS idx_category_tax_lines_form ON category_tax_lines(tax_form_id);
CREATE INDEX IF NOT EXISTS idx_category_tax_lines_line ON category_tax_lines(tax_form_line_id);

-- Copy each category's one link across. A rerun finds the row already there.
INSERT INTO category_tax_lines (user_id, category_id, tax_form_id, tax_form_line_id, tax_form_copy, position)
SELECT c.user_id, c.id, c.tax_form_id, c.tax_form_line_id, c.tax_form_copy, 0
  FROM categories c
 WHERE c.tax_form_id IS NOT NULL
ON CONFLICT DO NOTHING;

-- Row-level security: direct ownership plus the delegation READ arm the
-- owner's categories, forms and lines carry (CT-9), so a joint-account
-- grantee reads the owner's links as it reads the owner's categories. WITH
-- CHECK stays owner-only, and a RESTRICTIVE policy admits a DELETE only from
-- the owner's identity, as on every table with that read arm.
DROP POLICY IF EXISTS category_tax_lines_isolation ON category_tax_lines;
CREATE POLICY category_tax_lines_isolation ON category_tax_lines
  USING (user_id = (SELECT app_current_user_id())
      OR (SELECT app_bypass_rls())
      OR EXISTS (SELECT 1 FROM account_delegates d
                 WHERE d.owner_user_id = category_tax_lines.user_id
                   AND d.status = 'active'
                   AND d.delegate_user_id = (SELECT app_real_user_id())))
  WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS category_tax_lines_owner_delete ON category_tax_lines;
CREATE POLICY category_tax_lines_owner_delete ON category_tax_lines
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

ALTER TABLE category_tax_lines ENABLE ROW LEVEL SECURITY;
