-- Option terms on a security (issue #3166, docs/specs/stock-options.md 6.1)
--
-- A traded option (security_type OPTION) or an employee option grant
-- (EMPLOYEE_OPTION) carries the stock it is on, call or put, strike, expiry
-- and contract size; a grant also carries its grant date and tax kind (NSO or
-- ISO). Every column is nullable and NULL unless the security is an option
-- type; grant_date and option_tax_kind are NULL unless it is EMPLOYEE_OPTION.
--
-- underlying_security_id is a composite foreign key with user_id, so an
-- option can only name its owner's security (same-owner by construction, the
-- pattern of fk_categories_category_group_owner). Deleting the underlying
-- clears only the link: ON DELETE SET NULL (underlying_security_id).
--
-- Expand only: new nullable columns, a unique key over (id, user_id) that the
-- primary key already implies, and CHECKs on the new columns alone, which the
-- previous release never writes. Idempotent: safe to run repeatedly.

ALTER TABLE securities ADD COLUMN IF NOT EXISTS underlying_security_id UUID;
ALTER TABLE securities ADD COLUMN IF NOT EXISTS option_right VARCHAR(4);
ALTER TABLE securities ADD COLUMN IF NOT EXISTS strike_price NUMERIC(24, 10);
ALTER TABLE securities ADD COLUMN IF NOT EXISTS expiration_date DATE;
ALTER TABLE securities ADD COLUMN IF NOT EXISTS contract_size INTEGER;
ALTER TABLE securities ADD COLUMN IF NOT EXISTS grant_date DATE;
ALTER TABLE securities ADD COLUMN IF NOT EXISTS option_tax_kind VARCHAR(3);

-- The target of the (underlying_security_id, user_id) key below.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname = 'uq_securities_id_user'
                      AND conrelid = 'securities'::regclass) THEN
        ALTER TABLE securities ADD CONSTRAINT uq_securities_id_user UNIQUE (id, user_id);
    END IF;
END $$;

ALTER TABLE securities DROP CONSTRAINT IF EXISTS fk_securities_underlying_owner;
ALTER TABLE securities ADD CONSTRAINT fk_securities_underlying_owner
    FOREIGN KEY (underlying_security_id, user_id) REFERENCES securities(id, user_id)
    ON DELETE SET NULL (underlying_security_id);

-- An option is never its own underlying.
ALTER TABLE securities DROP CONSTRAINT IF EXISTS chk_securities_underlying_not_self;
ALTER TABLE securities ADD CONSTRAINT chk_securities_underlying_not_self
    CHECK (underlying_security_id <> id);

-- Option terms only on an option type (and grant terms only on an employee
-- option) are enforced by the service here, not by a CHECK: the previous
-- release still serving during the rollout can change the type of a row that
-- holds terms, and a CHECK would refuse its write. The CHECKs are a contract
-- step for a later release (docs/database-migrations.md, "accept both, ship the
-- writer, tighten later").

ALTER TABLE securities DROP CONSTRAINT IF EXISTS chk_securities_option_right;
ALTER TABLE securities ADD CONSTRAINT chk_securities_option_right
    CHECK (option_right IN ('CALL', 'PUT'));

ALTER TABLE securities DROP CONSTRAINT IF EXISTS chk_securities_option_tax_kind;
ALTER TABLE securities ADD CONSTRAINT chk_securities_option_tax_kind
    CHECK (option_tax_kind IN ('NSO', 'ISO'));

ALTER TABLE securities DROP CONSTRAINT IF EXISTS chk_securities_strike_price;
ALTER TABLE securities ADD CONSTRAINT chk_securities_strike_price
    CHECK (strike_price > 0);

ALTER TABLE securities DROP CONSTRAINT IF EXISTS chk_securities_contract_size;
ALTER TABLE securities ADD CONSTRAINT chk_securities_contract_size
    CHECK (contract_size > 0 AND contract_size <= 10000);

CREATE INDEX IF NOT EXISTS idx_securities_underlying
    ON securities(underlying_security_id) WHERE underlying_security_id IS NOT NULL;
