-- An account's own icon (issue #2843): a Lucide icon name the person picks,
-- drawn in place of the institution's logo wherever the account is shown.
-- NULL keeps the existing mark (the institution's logo, else the account-type
-- icon). Same shape as categories.icon / tags.icon.
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS icon VARCHAR(50);
