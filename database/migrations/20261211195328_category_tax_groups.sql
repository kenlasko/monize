-- Category groups, budget marks and tax reporting, schema only
-- (docs/future-plans/category-tax-groups.md sections 5 to 7).
--
-- Three user-owned reference tables: category_groups, tax_forms and
-- tax_form_lines (a line belongs to one form). Categories gain a group, a
-- budget mark, an abbreviation and their tax settings; user_preferences gains
-- the day the tax year starts on.
--
-- Every reference into the new tables is same-owner by construction: it is a
-- composite foreign key on (id, user_id), the pattern bank_sync_provider_requests
-- and the shared_* tables use, so no row can name another user's group, form
-- or line. A category's line is a composite key on (line, form), so the line
-- always belongs to the category's form (CT-2).
--
-- Deleting a form nulls a category's form and its line; deleting a line nulls
-- only the line. The two foreign-key actions on a form delete run in an order
-- PostgreSQL does not let the schema choose, and the CHECK that a line needs a
-- form would refuse the form's SET NULL while the line was still set, so a
-- BEFORE UPDATE trigger clears the line whenever the form becomes NULL.
--
-- Expand only: new tables and new nullable or defaulted columns the previous
-- release neither reads nor writes. Idempotent: safe to run repeatedly.

CREATE TABLE IF NOT EXISTS category_groups (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_category_groups_id_user UNIQUE (id, user_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_category_groups_user_name
    ON category_groups (user_id, lower(name));

CREATE TABLE IF NOT EXISTS tax_forms (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    -- Free text such as "CA", "US" or "DE".
    jurisdiction VARCHAR(50),
    external_ref VARCHAR(50),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_tax_forms_id_user UNIQUE (id, user_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_tax_forms_user_name
    ON tax_forms (user_id, lower(name));

CREATE TABLE IF NOT EXISTS tax_form_lines (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tax_form_id UUID NOT NULL,
    line_number VARCHAR(50),
    name VARCHAR(255) NOT NULL,
    -- Where an imported line came from, such as "TXF:460".
    external_ref VARCHAR(50),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- The target of a category's (line, form) foreign key.
    CONSTRAINT uq_tax_form_lines_id_form UNIQUE (id, tax_form_id),
    CONSTRAINT fk_tax_form_lines_form_owner
        FOREIGN KEY (tax_form_id, user_id) REFERENCES tax_forms(id, user_id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_tax_form_lines_form_number_name
    ON tax_form_lines (tax_form_id, lower(coalesce(line_number, '')), lower(name));
CREATE INDEX IF NOT EXISTS idx_tax_form_lines_user ON tax_form_lines(user_id);

ALTER TABLE categories ADD COLUMN IF NOT EXISTS category_group_id UUID;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS budget_mark VARCHAR(20);
ALTER TABLE categories ADD COLUMN IF NOT EXISTS abbreviation VARCHAR(20);
ALTER TABLE categories ADD COLUMN IF NOT EXISTS tax_include BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS tax_treatment VARCHAR(20);
ALTER TABLE categories ADD COLUMN IF NOT EXISTS tax_percentage NUMERIC(5,2);
ALTER TABLE categories ADD COLUMN IF NOT EXISTS tax_form_id UUID;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS tax_form_line_id UUID;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS tax_form_copy VARCHAR(50);

ALTER TABLE categories DROP CONSTRAINT IF EXISTS chk_categories_budget_mark;
ALTER TABLE categories ADD CONSTRAINT chk_categories_budget_mark
    CHECK (budget_mark IN ('NEED', 'WANT', 'SAVING', 'REGULAR_INCOME', 'IRREGULAR_INCOME'));

ALTER TABLE categories DROP CONSTRAINT IF EXISTS chk_categories_tax_treatment;
ALTER TABLE categories ADD CONSTRAINT chk_categories_tax_treatment
    CHECK (tax_treatment IN ('TAXABLE_INCOME', 'NON_TAXABLE_INCOME', 'DEDUCTIBLE', 'CREDIT', 'TAX_PAID', 'INFORMATIONAL'));

ALTER TABLE categories DROP CONSTRAINT IF EXISTS chk_categories_tax_percentage;
ALTER TABLE categories ADD CONSTRAINT chk_categories_tax_percentage
    CHECK (tax_percentage > 0 AND tax_percentage <= 100);

-- CT-3: a percentage only on a deductible expense or a credit.
ALTER TABLE categories DROP CONSTRAINT IF EXISTS chk_categories_tax_percentage_treatment;
ALTER TABLE categories ADD CONSTRAINT chk_categories_tax_percentage_treatment
    CHECK (tax_percentage IS NULL OR (tax_treatment IS NOT NULL AND tax_treatment IN ('DEDUCTIBLE', 'CREDIT')));

-- CT-2: a line without a form is refused. The composite foreign key below is
-- MATCH SIMPLE, so on its own it would accept a line beside a NULL form.
ALTER TABLE categories DROP CONSTRAINT IF EXISTS chk_categories_tax_line_needs_form;
ALTER TABLE categories ADD CONSTRAINT chk_categories_tax_line_needs_form
    CHECK (tax_form_line_id IS NULL OR tax_form_id IS NOT NULL);

ALTER TABLE categories DROP CONSTRAINT IF EXISTS fk_categories_category_group_owner;
ALTER TABLE categories ADD CONSTRAINT fk_categories_category_group_owner
    FOREIGN KEY (category_group_id, user_id) REFERENCES category_groups(id, user_id)
    ON DELETE SET NULL (category_group_id);

ALTER TABLE categories DROP CONSTRAINT IF EXISTS fk_categories_tax_form_owner;
ALTER TABLE categories ADD CONSTRAINT fk_categories_tax_form_owner
    FOREIGN KEY (tax_form_id, user_id) REFERENCES tax_forms(id, user_id)
    ON DELETE SET NULL (tax_form_id);

ALTER TABLE categories DROP CONSTRAINT IF EXISTS fk_categories_tax_form_line;
ALTER TABLE categories ADD CONSTRAINT fk_categories_tax_form_line
    FOREIGN KEY (tax_form_line_id, tax_form_id) REFERENCES tax_form_lines(id, tax_form_id)
    ON DELETE SET NULL (tax_form_line_id);

-- CT-5: an abbreviation names one category of its owner.
CREATE UNIQUE INDEX IF NOT EXISTS uq_categories_user_abbreviation
    ON categories (user_id, lower(abbreviation)) WHERE abbreviation IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_categories_category_group ON categories(category_group_id);
CREATE INDEX IF NOT EXISTS idx_categories_tax_form ON categories(tax_form_id);
CREATE INDEX IF NOT EXISTS idx_categories_tax_form_line ON categories(tax_form_line_id);

-- A category whose form becomes NULL (a form delete's SET NULL, or a write)
-- loses its line with it, so chk_categories_tax_line_needs_form never refuses
-- the form delete and no line is left behind its form.
CREATE OR REPLACE FUNCTION categories_clear_tax_line_without_form() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF NEW.tax_form_id IS NULL THEN
        NEW.tax_form_line_id := NULL;
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_categories_clear_tax_line_without_form ON categories;
CREATE TRIGGER trg_categories_clear_tax_line_without_form
    BEFORE UPDATE OF tax_form_id ON categories
    FOR EACH ROW EXECUTE FUNCTION categories_clear_tax_line_without_form();

ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS tax_year_start_month SMALLINT NOT NULL DEFAULT 1;
ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS tax_year_start_day SMALLINT NOT NULL DEFAULT 1;

ALTER TABLE user_preferences DROP CONSTRAINT IF EXISTS user_preferences_tax_year_start_month_check;
ALTER TABLE user_preferences ADD CONSTRAINT user_preferences_tax_year_start_month_check
    CHECK (tax_year_start_month BETWEEN 1 AND 12);

ALTER TABLE user_preferences DROP CONSTRAINT IF EXISTS user_preferences_tax_year_start_day_check;
ALTER TABLE user_preferences ADD CONSTRAINT user_preferences_tax_year_start_day_check
    CHECK (tax_year_start_day BETWEEN 1 AND 31);

-- Row-level security: direct ownership plus the delegation READ arm the
-- owner's categories carry (migration 134), so a joint-account grantee reads
-- the owner's groups, forms and lines as it reads the owner's categories
-- (CT-9). WITH CHECK stays owner-only.
DROP POLICY IF EXISTS category_groups_isolation ON category_groups;
CREATE POLICY category_groups_isolation ON category_groups
  USING (user_id = (SELECT app_current_user_id())
      OR (SELECT app_bypass_rls())
      OR EXISTS (SELECT 1 FROM account_delegates d
                 WHERE d.owner_user_id = category_groups.user_id
                   AND d.status = 'active'
                   AND d.delegate_user_id = (SELECT app_real_user_id())))
  WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS tax_forms_isolation ON tax_forms;
CREATE POLICY tax_forms_isolation ON tax_forms
  USING (user_id = (SELECT app_current_user_id())
      OR (SELECT app_bypass_rls())
      OR EXISTS (SELECT 1 FROM account_delegates d
                 WHERE d.owner_user_id = tax_forms.user_id
                   AND d.status = 'active'
                   AND d.delegate_user_id = (SELECT app_real_user_id())))
  WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS tax_form_lines_isolation ON tax_form_lines;
CREATE POLICY tax_form_lines_isolation ON tax_form_lines
  USING (user_id = (SELECT app_current_user_id())
      OR (SELECT app_bypass_rls())
      OR EXISTS (SELECT 1 FROM account_delegates d
                 WHERE d.owner_user_id = tax_form_lines.user_id
                   AND d.status = 'active'
                   AND d.delegate_user_id = (SELECT app_real_user_id())))
  WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

ALTER TABLE category_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE tax_forms ENABLE ROW LEVEL SECURITY;
ALTER TABLE tax_form_lines ENABLE ROW LEVEL SECURITY;
