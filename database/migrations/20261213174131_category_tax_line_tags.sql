-- Tags a category's tax form line requires (issue #3021,
-- docs/specs/category-tax-groups.md section 5).
--
-- A person may want a category counted on a tax form line only when the
-- transaction, or the split line, also carries one of some tags: "Medical"
-- on the medical-expenses line only when it is tagged "Family". Each row
-- names one tag one link (a `category_tax_lines` row) requires; a link with
-- none counts every row of its category, and a link with some counts a row
-- carrying any of them.
--
-- Same-owner by construction: the link is the composite
-- (category_tax_line_id, user_id) key and the tag the composite (tag_id,
-- user_id) key, so the two gain the (id, user_id) unique they need. Deleting
-- the link deletes its tags (a category's links are replaced wholesale on
-- every save), and deleting a tag removes it from every link requiring it; a
-- link left with none counts every row again (the tag delete names the count
-- first).
--
-- Idempotent: safe to run repeatedly.

-- Checked in pg_constraint rather than dropped and re-added: on a rerun the
-- foreign keys below depend on them, and the drop would be refused.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname = 'uq_tags_id_user'
                      AND conrelid = 'tags'::regclass) THEN
        ALTER TABLE tags ADD CONSTRAINT uq_tags_id_user UNIQUE (id, user_id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname = 'uq_category_tax_lines_id_user'
                      AND conrelid = 'category_tax_lines'::regclass) THEN
        ALTER TABLE category_tax_lines ADD CONSTRAINT uq_category_tax_lines_id_user UNIQUE (id, user_id);
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS category_tax_line_tags (
    category_tax_line_id UUID NOT NULL,
    tag_id UUID NOT NULL,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (category_tax_line_id, tag_id)
);

ALTER TABLE category_tax_line_tags DROP CONSTRAINT IF EXISTS fk_category_tax_line_tags_link_owner;
ALTER TABLE category_tax_line_tags ADD CONSTRAINT fk_category_tax_line_tags_link_owner
    FOREIGN KEY (category_tax_line_id, user_id) REFERENCES category_tax_lines(id, user_id) ON DELETE CASCADE;

ALTER TABLE category_tax_line_tags DROP CONSTRAINT IF EXISTS fk_category_tax_line_tags_tag_owner;
ALTER TABLE category_tax_line_tags ADD CONSTRAINT fk_category_tax_line_tags_tag_owner
    FOREIGN KEY (tag_id, user_id) REFERENCES tags(id, user_id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_category_tax_line_tags_user ON category_tax_line_tags(user_id);
CREATE INDEX IF NOT EXISTS idx_category_tax_line_tags_tag ON category_tax_line_tags(tag_id);

-- Row-level security: direct ownership plus the delegation READ arm the
-- owner's categories and their tax lines carry (CT-9). WITH CHECK stays
-- owner-only, and a RESTRICTIVE policy admits a DELETE only from the owner's
-- identity, as on every table with that read arm.
DROP POLICY IF EXISTS category_tax_line_tags_isolation ON category_tax_line_tags;
CREATE POLICY category_tax_line_tags_isolation ON category_tax_line_tags
  USING (user_id = (SELECT app_current_user_id())
      OR (SELECT app_bypass_rls())
      OR EXISTS (SELECT 1 FROM account_delegates d
                 WHERE d.owner_user_id = category_tax_line_tags.user_id
                   AND d.status = 'active'
                   AND d.delegate_user_id = (SELECT app_real_user_id())))
  WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS category_tax_line_tags_owner_delete ON category_tax_line_tags;
CREATE POLICY category_tax_line_tags_owner_delete ON category_tax_line_tags
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

ALTER TABLE category_tax_line_tags ENABLE ROW LEVEL SECURITY;
