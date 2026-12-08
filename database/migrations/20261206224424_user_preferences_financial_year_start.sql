-- The month a user's financial (tax) year starts, 1-12. The Tax Summary report
-- and the financial-year date presets open their year on the first day of this
-- month instead of on 1 January. A financial year is named by the calendar
-- year it ends in, so with July (7) FY2026 runs 2025-07-01 to 2026-06-30;
-- January (1) is the calendar year.
--
-- Rollout: additive, with a default, so a pod of the previous release keeps
-- inserting preference rows without naming the column. Idempotent: ADD COLUMN
-- IF NOT EXISTS, and the constraint is dropped before it is added.

ALTER TABLE user_preferences
  ADD COLUMN IF NOT EXISTS financial_year_start_month SMALLINT NOT NULL DEFAULT 7;

ALTER TABLE user_preferences
  DROP CONSTRAINT IF EXISTS user_preferences_financial_year_start_month_check;
ALTER TABLE user_preferences
  ADD CONSTRAINT user_preferences_financial_year_start_month_check
  CHECK (financial_year_start_month BETWEEN 1 AND 12);
