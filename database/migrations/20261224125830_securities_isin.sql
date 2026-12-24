-- The ISIN (ISO 6166) of a security, as its own optional field.
--
-- Until now it had nowhere to go but the symbol, which a fund without a ticker
-- used for lack of anything better, or the free-text description.
--
-- Nullable, because not every security has one, and deliberately NOT unique: an
-- ISIN names the instrument, not the listing, so the same ETF held on two
-- exchanges or in two currencies is two securities with one ISIN.
--
-- Twelve characters is the whole code. The format and the check digit are
-- validated by the API (`IsIsin`), which is also what stores it in upper case.

ALTER TABLE securities ADD COLUMN IF NOT EXISTS isin VARCHAR(12);
