-- Saved account filters: a name for a set of accounts (some criteria, or a list
-- ticked by hand) that every account picker offers, whichever page it is on.
-- They are saved filters of their own surface, `accounts`.
--
-- The value list is SAVED_FILTER_SURFACES in
-- backend/src/saved-filters/saved-filter.types.ts; saved-filter.contract.spec.ts
-- compares it with database/schema.sql and with the newest migration that
-- states the check.
--
-- Expand only: the check is widened, so every stored row passes, and the
-- previous release never asks for the new surface.

ALTER TABLE saved_filters
    DROP CONSTRAINT IF EXISTS saved_filters_surface_check;
ALTER TABLE saved_filters
    ADD CONSTRAINT saved_filters_surface_check
    CHECK (surface IN ('transactions', 'bills', 'investmentCash', 'investmentTrades', 'accounts'));
