-- One budget line per category in a budget (issue #2710, M-10).
--
-- `addCategory` refuses a category already in the budget under the budget
-- row's lock, but nothing in the schema held the rule, and the generated
-- budget's apply path did not check it at all: two lines for one category
-- each count its spending, so the budget doubled it.
--
-- De-duplication: of each budget's lines for one category, the oldest
-- (created_at, then id) is kept and the rest are deleted. Their period rows
-- and monthly plan amounts go with them (ON DELETE CASCADE); those rows
-- counted the same spending a second time. Transfer lines and the float have
-- no category and are untouched (the index is partial on category_id).
--
-- Expand only: the previous release never writes a duplicate through
-- `addCategory`; its apply path now fails on one instead of writing it.
-- Idempotent: the DELETE finds nothing on a second run.

DELETE FROM budget_categories
 WHERE id IN (
     SELECT id
       FROM (
           SELECT id,
                  ROW_NUMBER() OVER (
                      PARTITION BY budget_id, category_id
                      ORDER BY created_at ASC NULLS LAST, id ASC
                  ) AS rn
             FROM budget_categories
            WHERE category_id IS NOT NULL
       ) ranked
      WHERE ranked.rn > 1
 );

CREATE UNIQUE INDEX IF NOT EXISTS uq_budget_categories_budget_category
    ON budget_categories (budget_id, category_id)
    WHERE category_id IS NOT NULL;
