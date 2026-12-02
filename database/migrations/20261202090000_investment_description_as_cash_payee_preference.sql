-- Preference: show an investment transaction's description as the payee of
-- its linked cash row (issue #2663, docs/specs/investment-charges.md
-- section 14).
--
-- Default false, so every existing user keeps the generated payee text. The
-- flag changes what is written from now on; no stored cash row is rewritten.

ALTER TABLE user_preferences
  ADD COLUMN IF NOT EXISTS investment_description_as_cash_payee BOOLEAN NOT NULL DEFAULT false;
