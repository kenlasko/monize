-- Monize - Database Schema
-- PostgreSQL Schema for Microsoft Money replacement

-- Extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS pg_trgm; -- trigram indexes for transaction search
CREATE EXTENSION IF NOT EXISTS btree_gist; -- equality columns beside a range in one GiST exclusion constraint

-- Schema migration tracking (used by db-migrate to track applied migrations)
CREATE TABLE IF NOT EXISTS schema_migrations (
    filename VARCHAR(255) PRIMARY KEY,
    applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Users and Authentication
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    email VARCHAR(255) UNIQUE, -- NULL allowed for OIDC users without email
    password_hash VARCHAR(255), -- kept on an SSO link; usable only with OIDC_ALLOW_PASSWORD_LOGIN
    first_name VARCHAR(100),
    last_name VARCHAR(100),
    auth_provider VARCHAR(50) DEFAULT 'local', -- 'local', 'oidc'
    oidc_subject VARCHAR(255) UNIQUE,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    last_login TIMESTAMP,
    last_activity_at TIMESTAMP, -- updated fire-and-forget on every authenticated request (throttled in the request interceptor) so emergency access treats "browsing the app" as resetting the dormancy timer
    reset_token VARCHAR(255),
    reset_token_expiry TIMESTAMP,
    email_verified BOOLEAN NOT NULL DEFAULT false, -- gates local login; new self-service registrants must verify their email when SMTP is enabled (bootstrap/admin/delegate/OIDC accounts are created verified)
    email_verification_token VARCHAR(255), -- hashed token emailed for email verification
    email_verification_token_expiry TIMESTAMP,
    pending_email VARCHAR(255), -- requested new address, applied only when the emailed confirmation link is followed
    email_change_token VARCHAR(255), -- hashed single-use token emailed to pending_email
    email_change_token_expiry TIMESTAMP,
    role VARCHAR(20) NOT NULL DEFAULT 'user', -- 'admin', 'user'
    must_change_password BOOLEAN NOT NULL DEFAULT false,
    two_factor_secret VARCHAR(255), -- encrypted TOTP secret for 2FA
    pending_two_factor_secret VARCHAR(255), -- staged secret during 2FA setup
    failed_login_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until TIMESTAMP,
    backup_codes TEXT,
    oidc_link_pending BOOLEAN NOT NULL DEFAULT false,
    oidc_link_token VARCHAR(255),
    oidc_link_expires_at TIMESTAMP,
    pending_oidc_subject VARCHAR(255),
    is_delegate_only BOOLEAN NOT NULL DEFAULT false, -- true when the row exists solely as an owner-managed delegate identity (created via Shared Access, never claimed via /register)
    backup_encryption_enabled BOOLEAN NOT NULL DEFAULT false,
    backup_password_enc TEXT, -- legacy: recoverable backup password; superseded by backup_key_*, cleared as each row is converted, never written
    backup_key_enc TEXT, -- backup data key (base64) encrypted with ENCRYPTION_KEY, so the auto-backup cron can encrypt without the password
    backup_key_wrap TEXT, -- the same data key wrapped under the backup password's scrypt key (base64); copied into every automatic backup header
    backup_key_password_ref VARCHAR(64) -- SHA-256 of the password_hash the wrap was made for; NULL for an OIDC dedicated backup password
);

CREATE INDEX IF NOT EXISTS idx_users_reset_token ON users(reset_token) WHERE reset_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_users_email_verification_token ON users(email_verification_token) WHERE email_verification_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_users_email_change_token ON users(email_change_token) WHERE email_change_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_users_oidc_link_token ON users(oidc_link_token) WHERE oidc_link_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_users_last_activity_at ON users(last_activity_at) WHERE last_activity_at IS NOT NULL;

-- Currencies
CREATE TABLE currencies (
    code VARCHAR(3) PRIMARY KEY, -- ISO 4217 code (USD, CAD, EUR, etc)
    name VARCHAR(100) NOT NULL,
    symbol VARCHAR(10) NOT NULL,
    -- At most 8, the scale account-currency money is stored at (NUMERIC(24, 8)).
    decimal_places SMALLINT DEFAULT 2
        CONSTRAINT currencies_decimal_places_check CHECK (decimal_places BETWEEN 0 AND 8),
    is_active BOOLEAN DEFAULT true,
    created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL, -- NULL = system currency
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    -- FIAT or CRYPTO; a CRYPTO currency is the currency of CRYPTO accounts only
    -- (INV-CRYPTO-001) and is priced by the crypto exchange rate provider.
    kind VARCHAR(10) NOT NULL DEFAULT 'FIAT'
        CONSTRAINT currencies_kind_check CHECK (kind IN ('FIAT', 'CRYPTO')),
    -- The Yahoo <COIN>-<FIAT> symbol a coin is priced from (BTC-EUR); NULL on a
    -- FIAT row, and NULL on a CRYPTO row no provider quotes (an unpriced coin).
    quote_symbol VARCHAR(20),
    CONSTRAINT currencies_quote_symbol_crypto_only CHECK (kind = 'CRYPTO' OR quote_symbol IS NULL)
);

-- A user's deletion clears created_by_user_id (ON DELETE SET NULL); a currency
-- that loses its creator must not become an active system currency every user is
-- offered, so it is deactivated as the creator is cleared.
CREATE OR REPLACE FUNCTION currencies_creator_cleared_deactivate() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
    NEW.is_active := false;
    RETURN NEW;
END;
$$;

CREATE TRIGGER currencies_creator_cleared_deactivate
    BEFORE UPDATE OF created_by_user_id ON currencies
    FOR EACH ROW
    WHEN (OLD.created_by_user_id IS NOT NULL AND NEW.created_by_user_id IS NULL)
    EXECUTE FUNCTION currencies_creator_cleared_deactivate();

-- Per-user currency preferences (visibility + is_active)
CREATE TABLE user_currency_preferences (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    currency_code VARCHAR(3) NOT NULL REFERENCES currencies(code) ON DELETE CASCADE,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, currency_code)
);

CREATE INDEX idx_ucp_user ON user_currency_preferences(user_id);
CREATE INDEX idx_ucp_currency ON user_currency_preferences(currency_code);

-- Exchange Rates (historical data)
CREATE TABLE exchange_rates (
    id BIGSERIAL PRIMARY KEY,
    from_currency VARCHAR(3) REFERENCES currencies(code),
    to_currency VARCHAR(3) REFERENCES currencies(code),
    rate NUMERIC(20, 10) NOT NULL,
    rate_date DATE NOT NULL,
    source VARCHAR(50), -- API source name
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(from_currency, to_currency, rate_date)
);

CREATE INDEX idx_exchange_rates_date ON exchange_rates(rate_date DESC);
CREATE INDEX idx_exchange_rates_currencies ON exchange_rates(from_currency, to_currency);

-- What a rate provider is known to hold for one pair, and where the next
-- history fill resumes. One row per pair in the canonical orientation only
-- (from_currency < to_currency, INV-FX-003), held by the CHECK rather than by
-- a convention in the writer: a rate window answers a pair, not a direction.
-- Global reference data like exchange_rates itself, so no owner column.
CREATE TABLE exchange_rate_coverage (
    id BIGSERIAL PRIMARY KEY,
    from_currency VARCHAR(3) NOT NULL REFERENCES currencies(code),
    to_currency VARCHAR(3) NOT NULL REFERENCES currencies(code),
    -- Earliest date the provider is known to carry a rate for the pair; NULL
    -- while nothing has established one. Nothing before it is asked for again.
    earliest_available_date DATE,
    -- Where the next fill resumes: the earliest date whose gap has not yet
    -- been put to the provider. NULL means never probed. Moves forward only.
    first_gap_date DATE,
    -- The earliest date any fill has planned over, which is what makes the
    -- pointer above safe when a reader imports older data. Moves back only.
    probed_from DATE,
    -- The provider chain that wrote the row: ordered source slugs joined with
    -- commas. A row written under another chain (or NULL) reads as never
    -- probed, and the next write replaces its dates rather than merging them.
    providers VARCHAR(200),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_exchange_rate_coverage_pair UNIQUE (from_currency, to_currency),
    CONSTRAINT ck_exchange_rate_coverage_canonical CHECK (from_currency < to_currency)
);

-- Account Types
CREATE TYPE account_type AS ENUM (
    'CHEQUING',
    'SAVINGS',
    'CREDIT_CARD',
    'LOAN',
    'MORTGAGE',
    'INVESTMENT',
    'CASH',
    'LINE_OF_CREDIT',
    'ASSET',
    'OTHER',
    'CRYPTO'
);

-- Accounts
CREATE TABLE accounts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_type account_type NOT NULL,
    account_sub_type VARCHAR(50), -- 'INVESTMENT_CASH', 'INVESTMENT_BROKERAGE' for linked investment pairs
    managed_purpose VARCHAR(30),
    shared_expense_group_id UUID, -- FK added after shared_groups
    linked_account_id UUID REFERENCES accounts(id) ON DELETE SET NULL, -- links cash <-> brokerage accounts
    name VARCHAR(255) NOT NULL,
    description TEXT,
    currency_code VARCHAR(3) NOT NULL REFERENCES currencies(code),
    account_number VARCHAR(100), -- masked/encrypted
    institution VARCHAR(255), -- legacy free-text institution name (superseded by institution_id)
    institution_id UUID, -- structured financial institution (FK added after institutions table)
    icon VARCHAR(50), -- Lucide icon name; drawn instead of the institution's logo when set
    opening_balance NUMERIC(24, 8) DEFAULT 0,
    current_balance NUMERIC(24, 8) DEFAULT 0,
    credit_limit NUMERIC(24, 8), -- for credit cards
    interest_rate NUMERIC(8, 4), -- for loans, mortgages, savings
    -- Credit card statement fields (constraints named to match migrations 027/028
    -- so fresh installs and upgraded installs produce the same constraint set)
    statement_due_day INTEGER, -- day of month payment is due (credit cards only)
    statement_settlement_day INTEGER, -- last day of billing cycle (credit cards only)
    is_closed BOOLEAN DEFAULT false,
    closed_date DATE,
    -- Balance-threshold alerts (migration 187; docs/specs/balance-threshold-notifications.md).
    -- Thresholds in the account's own currency (NULL = off); the *_armed latches
    -- make the crossing rule hold across evaluations (a CAS, INV-BALANCE-002).
    low_balance_threshold NUMERIC(24, 8),
    high_balance_threshold NUMERIC(24, 8),
    low_alert_armed BOOLEAN NOT NULL DEFAULT false,
    high_alert_armed BOOLEAN NOT NULL DEFAULT false,
    is_favourite BOOLEAN DEFAULT false,
    favourite_sort_order INTEGER DEFAULT 0,
    exclude_from_net_worth BOOLEAN DEFAULT false,
    -- A tax-advantaged account (RRSP, IRA, HSA...): the Tax Summary counts a
    -- DEDUCTIBLE or CREDIT transfer only into one, never out of one (CT-7).
    is_tax_advantaged BOOLEAN NOT NULL DEFAULT false,
    -- Loan-specific fields
    payment_amount NUMERIC(24, 8), -- payment amount per period for loans
    extra_payment_amount NUMERIC(24, 8), -- standing extra-principal instruction inside that payment
    payment_frequency VARCHAR(20), -- 'WEEKLY', 'BIWEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY'
    payment_start_date DATE, -- when loan payments start
    source_account_id UUID REFERENCES accounts(id) ON DELETE SET NULL, -- account payments come from
    principal_category_id UUID, -- category for principal portion (FK added after categories table)
    interest_category_id UUID, -- category for interest portion (FK added after categories table)
    interest_booking_mode VARCHAR(16) NOT NULL DEFAULT 'AUTO', -- how interest is recorded for rate detection: AUTO | SPLIT | SEPARATE
    overpayment_category_id UUID, -- category tagging standalone overpayments/extra principal (FK added after categories table)
    overpayment_memo VARCHAR(255), -- memo text marking a payment as a standalone overpayment (case-insensitive substring match)
    overpayment_payee_id UUID, -- payee whose payments count as standalone overpayments/extra principal (FK added after payees table)
    -- Foreign-transaction fee: the bank's FX conversion fee (a percentage) folded
    -- into the converted amount on foreign-entered transactions.
    fx_fee_percent NUMERIC(8, 4), -- foreign-currency conversion fee as a percentage
    scheduled_transaction_id UUID, -- linked scheduled transaction for payments (FK added after scheduled_transactions table)
    -- Asset-specific fields
    asset_category_id UUID, -- category for tracking value changes on asset accounts (FK added after categories table)
    date_acquired DATE, -- date the asset was acquired (for net worth historical accuracy)
    linked_loan_account_id UUID, -- asset's financing loan/mortgage (self-referential FK added below; for the equity view)
    -- Mortgage-specific fields
    -- Compounding convention and amortization method (docs/specs/mortgage-types.md):
    -- 'ANNUITY' | 'CANADIAN_FIXED' | 'LINEAR' | 'INTEREST_ONLY'. Read only on a
    -- MORTGAGE; every other account carries the default, the annuity engine a
    -- plain LOAN uses.
    mortgage_type VARCHAR(20) NOT NULL DEFAULT 'ANNUITY',
    -- What an extra repayment does to a LINEAR mortgage's constant principal:
    -- 'SHORTEN_TERM' (null reads as this) or 'LOWER_INSTALLMENT'. Null on every
    -- other type (accounts_prepayment_mode_linear_only).
    prepayment_mode VARCHAR(20),
    term_months INTEGER, -- Mortgage term length in months (e.g., 60 for 5-year term)
    term_end_date DATE, -- When the current term ends (for renewal reminders)
    amortization_months INTEGER, -- Total amortization period in months (e.g., 300 for 25 years)
    original_principal NUMERIC(24, 8), -- Original mortgage amount for reference
    -- The rule a loan's "Payment matching" created; a pointer for the UI only
    -- (FK added after transaction_rules).
    payment_matching_rule_id UUID,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_statement_due_day
      CHECK (statement_due_day IS NULL OR (statement_due_day >= 1 AND statement_due_day <= 31)),
    CONSTRAINT chk_statement_settlement_day
      CHECK (statement_settlement_day IS NULL OR (statement_settlement_day >= 1 AND statement_settlement_day <= 31)),
    CONSTRAINT chk_statement_due_day_cc_only
      CHECK (account_type = 'CREDIT_CARD' OR statement_due_day IS NULL),
    CONSTRAINT chk_statement_settlement_day_cc_only
      CHECK (account_type = 'CREDIT_CARD' OR statement_settlement_day IS NULL),
    CONSTRAINT accounts_mortgage_type_check
      CHECK (mortgage_type IN ('ANNUITY', 'CANADIAN_FIXED', 'LINEAR', 'INTEREST_ONLY')),
    CONSTRAINT accounts_prepayment_mode_check
      CHECK (prepayment_mode IN ('SHORTEN_TERM', 'LOWER_INSTALLMENT')),
    CONSTRAINT accounts_prepayment_mode_linear_only
      CHECK (prepayment_mode IS NULL OR mortgage_type = 'LINEAR'),
    -- LINEAR and INTEREST_ONLY have no constant payment; each installment is
    -- priced at its due date (docs/specs/mortgage-types.md, decision 11).
    CONSTRAINT accounts_payment_amount_method_check
      CHECK (
        payment_amount IS NULL
        OR mortgage_type IS NULL
        OR mortgage_type IN ('ANNUITY', 'CANADIAN_FIXED')
      ),
    -- The target of the (account_id, user_id) key of retirement_plan_accounts
    -- (migration 20261215003305).
    CONSTRAINT uq_accounts_id_user UNIQUE (id, user_id)
);

CREATE INDEX idx_accounts_user ON accounts(user_id);
CREATE INDEX idx_accounts_type ON accounts(account_type);
CREATE INDEX idx_accounts_account_sub_type ON accounts(account_sub_type);
CREATE INDEX idx_accounts_linked_account_id ON accounts(linked_account_id);
CREATE INDEX idx_accounts_linked_loan_account_id ON accounts(linked_loan_account_id);
CREATE INDEX idx_accounts_asset_category ON accounts(asset_category_id);
CREATE INDEX idx_accounts_term_end_date ON accounts(term_end_date) WHERE account_type = 'MORTGAGE' AND term_end_date IS NOT NULL;
CREATE INDEX idx_accounts_interest_category ON accounts(interest_category_id);
CREATE INDEX idx_accounts_principal_category ON accounts(principal_category_id);
CREATE INDEX idx_accounts_overpayment_category ON accounts(overpayment_category_id);
CREATE INDEX idx_accounts_overpayment_payee ON accounts(overpayment_payee_id);
CREATE INDEX idx_accounts_scheduled_transaction ON accounts(scheduled_transaction_id);
CREATE INDEX idx_accounts_source_account ON accounts(source_account_id);
CREATE INDEX idx_accounts_institution ON accounts(institution_id);

-- ---------------------------------------------------------------------------
-- Category groups and tax forms (20261211195328_category_tax_groups.sql,
-- docs/specs/category-tax-groups.md section 5): user-owned reference
-- data a category points at. Every reference into these tables is a composite
-- foreign key on (id, user_id), so no row can name another user's group, form
-- or line, and a category's line is keyed on (line, form), so it always belongs
-- to the category's form (CT-2).
-- ---------------------------------------------------------------------------
CREATE TABLE category_groups (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_category_groups_id_user UNIQUE (id, user_id)
);

CREATE UNIQUE INDEX uq_category_groups_user_name
    ON category_groups (user_id, lower(name));

CREATE TABLE tax_forms (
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

CREATE UNIQUE INDEX uq_tax_forms_user_name
    ON tax_forms (user_id, lower(name));

CREATE TABLE tax_form_lines (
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

CREATE UNIQUE INDEX uq_tax_form_lines_form_number_name
    ON tax_form_lines (tax_form_id, lower(coalesce(line_number, '')), lower(name));
CREATE INDEX idx_tax_form_lines_user ON tax_form_lines(user_id);

-- Categories for transactions
CREATE TABLE categories (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    parent_id UUID REFERENCES categories(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    icon VARCHAR(50),
    color VARCHAR(7), -- hex color
    -- 'income', 'expense' or 'transfer'; a child has its parent's type. A
    -- Transfer category goes only on a transfer row (INV-CATEGORY-001).
    category_type VARCHAR(10) NOT NULL DEFAULT 'expense',
    auto_sign BOOLEAN,
    is_system BOOLEAN DEFAULT false, -- system categories can't be deleted
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    -- Category groups, budget marks and tax reporting
    -- (docs/specs/category-tax-groups.md sections 5 to 7).
    category_group_id UUID,
    budget_mark VARCHAR(20),
    abbreviation VARCHAR(20),
    tax_include BOOLEAN NOT NULL DEFAULT false,
    tax_treatment VARCHAR(20),
    tax_percentage NUMERIC(5,2),
    -- Superseded by category_tax_lines (migration 20261213151046): read by
    -- nothing since 1.23.0, which writes only a mirror of each category's
    -- first link here for the previous release; dropped by a later release.
    tax_form_id UUID,
    tax_form_line_id UUID,
    tax_form_copy VARCHAR(50),
    UNIQUE(user_id, name, parent_id),
    -- The target of the (category_id, user_id) key of category_tax_lines.
    CONSTRAINT uq_categories_id_user UNIQUE (id, user_id),
    CONSTRAINT chk_categories_category_type
        CHECK (category_type IN ('income', 'expense', 'transfer')),
    CONSTRAINT chk_categories_budget_mark
        CHECK (budget_mark IN ('NEED', 'WANT', 'SAVING', 'REGULAR_INCOME', 'IRREGULAR_INCOME')),
    CONSTRAINT chk_categories_tax_treatment
        CHECK (tax_treatment IN ('TAXABLE_INCOME', 'NON_TAXABLE_INCOME', 'DEDUCTIBLE', 'CREDIT', 'TAX_PAID', 'INFORMATIONAL')),
    CONSTRAINT chk_categories_tax_percentage
        CHECK (tax_percentage > 0 AND tax_percentage <= 100),
    -- CT-3: a percentage only on a deductible expense or a credit.
    CONSTRAINT chk_categories_tax_percentage_treatment
        CHECK (tax_percentage IS NULL OR (tax_treatment IS NOT NULL AND tax_treatment IN ('DEDUCTIBLE', 'CREDIT'))),
    -- CT-2: a line without a form is refused. The composite foreign key below
    -- is MATCH SIMPLE, so on its own it would accept a line beside a NULL form.
    CONSTRAINT chk_categories_tax_line_needs_form
        CHECK (tax_form_line_id IS NULL OR tax_form_id IS NOT NULL),
    CONSTRAINT fk_categories_category_group_owner
        FOREIGN KEY (category_group_id, user_id) REFERENCES category_groups(id, user_id)
        ON DELETE SET NULL (category_group_id),
    CONSTRAINT fk_categories_tax_form_owner
        FOREIGN KEY (tax_form_id, user_id) REFERENCES tax_forms(id, user_id)
        ON DELETE SET NULL (tax_form_id),
    CONSTRAINT fk_categories_tax_form_line
        FOREIGN KEY (tax_form_line_id, tax_form_id) REFERENCES tax_form_lines(id, tax_form_id)
        ON DELETE SET NULL (tax_form_line_id)
);

CREATE INDEX idx_categories_user ON categories(user_id);
CREATE INDEX idx_categories_parent ON categories(parent_id);
CREATE INDEX idx_categories_name_trgm ON categories USING gin (name gin_trgm_ops);
-- CT-5: an abbreviation names one category of its owner.
CREATE UNIQUE INDEX uq_categories_user_abbreviation
    ON categories (user_id, lower(abbreviation)) WHERE abbreviation IS NOT NULL;
CREATE INDEX idx_categories_category_group ON categories(category_group_id);
CREATE INDEX idx_categories_tax_form ON categories(tax_form_id);
CREATE INDEX idx_categories_tax_form_line ON categories(tax_form_line_id);

-- A category whose form becomes NULL (a form delete's SET NULL, or a write)
-- loses its line with it. The two foreign-key actions of a form delete run in
-- an order the schema cannot choose, and chk_categories_tax_line_needs_form
-- would refuse the form's SET NULL while the line was still set.
CREATE OR REPLACE FUNCTION categories_clear_tax_line_without_form() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF NEW.tax_form_id IS NULL THEN
        NEW.tax_form_line_id := NULL;
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER trg_categories_clear_tax_line_without_form
    BEFORE UPDATE OF tax_form_id ON categories
    FOR EACH ROW EXECUTE FUNCTION categories_clear_tax_line_without_form();

-- The tax form lines a category is reported on (migration 20261213151046,
-- docs/specs/category-tax-groups.md section 5): one row per form, optional
-- line of that form, and optional copy. Every reference is same-owner by
-- construction, and the line's composite key keeps it on its form (CT-2).
-- Deleting the category, the form or the line deletes the link.
CREATE TABLE category_tax_lines (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category_id UUID NOT NULL,
    tax_form_id UUID NOT NULL,
    tax_form_line_id UUID,
    -- Which copy of the form, such as "2" or "Rental: Main St"; free text.
    tax_form_copy VARCHAR(50),
    -- The order the category's links are listed in, from 0.
    position SMALLINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- How the category is treated on this line (issue #3047); NULL reports
    -- it under the category's own treatment and percentage.
    tax_treatment VARCHAR(20),
    tax_percentage NUMERIC(5,2),
    CONSTRAINT chk_category_tax_lines_tax_treatment
        CHECK (tax_treatment IN ('TAXABLE_INCOME', 'NON_TAXABLE_INCOME', 'DEDUCTIBLE', 'CREDIT', 'TAX_PAID', 'INFORMATIONAL')),
    CONSTRAINT chk_category_tax_lines_tax_percentage
        CHECK (tax_percentage > 0 AND tax_percentage <= 100),
    -- CT-3: a percentage only on a deductible expense or a credit.
    CONSTRAINT chk_category_tax_lines_tax_percentage_treatment
        CHECK (tax_percentage IS NULL OR (tax_treatment IS NOT NULL AND tax_treatment IN ('DEDUCTIBLE', 'CREDIT'))),
    CONSTRAINT fk_category_tax_lines_category_owner
        FOREIGN KEY (category_id, user_id) REFERENCES categories(id, user_id) ON DELETE CASCADE,
    CONSTRAINT fk_category_tax_lines_form_owner
        FOREIGN KEY (tax_form_id, user_id) REFERENCES tax_forms(id, user_id) ON DELETE CASCADE,
    CONSTRAINT fk_category_tax_lines_line
        FOREIGN KEY (tax_form_line_id, tax_form_id) REFERENCES tax_form_lines(id, tax_form_id) ON DELETE CASCADE,
    -- One link per form, line and copy on a category.
    CONSTRAINT uq_category_tax_lines_link
        UNIQUE NULLS NOT DISTINCT (category_id, tax_form_id, tax_form_line_id, tax_form_copy),
    -- The target of the (category_tax_line_id, user_id) key of category_tax_line_tags.
    CONSTRAINT uq_category_tax_lines_id_user UNIQUE (id, user_id)
);

CREATE INDEX idx_category_tax_lines_user ON category_tax_lines(user_id);
CREATE INDEX idx_category_tax_lines_form ON category_tax_lines(tax_form_id);
CREATE INDEX idx_category_tax_lines_line ON category_tax_lines(tax_form_line_id);

-- Payees
CREATE TABLE payees (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    default_category_id UUID REFERENCES categories(id),
    notes TEXT,
    website VARCHAR(2048), -- the payee's site; stored absolute (https unless an explicit http:// was given)
    -- Brand icon: the website's favicon, fetched server-side and cached here so
    -- the browser never contacts a third party to render it. Same four columns
    -- and same semantics as institutions.
    logo_data BYTEA,
    logo_content_type VARCHAR(100),
    has_logo BOOLEAN NOT NULL DEFAULT false,
    logo_fetched_at TIMESTAMP,
    -- Contact information. address is free text (one field, not structured
    -- parts) because formats are locale-specific and its only consumer is a
    -- maps link that takes a single query string. phone is stored in ONE form
    -- whichever surface wrote it -- E.164 with an optional RFC 3966 extension
    -- suffix (+12064488762, +442079460958;ext=12) -- so two records of the same
    -- number compare equal and a tel: link dials the same digits either way.
    -- Rows written before that rule are deliberately not backfilled: they hold
    -- whatever was typed until the payee is next saved, so a reader must format
    -- through formatPhoneForDisplay rather than assume the shape.
    address TEXT,
    email VARCHAR(255),
    phone VARCHAR(50),
    -- Provenance for contact details a lookup wrote rather than the user.
    -- contact_lookup_at stamps an attempt that got an answer (found something
    -- or established there was nothing), so the background enrichment runs at
    -- most once per payee (its UPDATE is keyed on contact_lookup_at IS NULL).
    -- contact_lookup_source is set only when at least one field was actually
    -- written by a lookup; the detail page's badge keys off it.
    contact_lookup_at TIMESTAMPTZ,
    contact_lookup_source VARCHAR(32),
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    -- Short codes typed to pick this payee in the payee picker and Quick Add.
    -- One namespace with category abbreviations per user, held by
    -- trg_payees_abbreviation_namespace below.
    abbreviations TEXT[] NOT NULL DEFAULT '{}'::text[],
    UNIQUE(user_id, name),
    CONSTRAINT ck_payees_abbreviations_count CHECK (cardinality(abbreviations) <= 10),
    CONSTRAINT payees_contact_lookup_source_check
      CHECK (contact_lookup_source IS NULL
             OR contact_lookup_source IN ('ai-web-search','ai-knowledge','ai-relay','google-places')),
    -- The target of the (payee_id, user_id) key of category_tax_line_payees.
    CONSTRAINT uq_payees_id_user UNIQUE (id, user_id)
);

CREATE INDEX idx_payees_user ON payees(user_id);
CREATE INDEX idx_payees_user_active ON payees(user_id, is_active);
CREATE INDEX idx_payees_name_trgm ON payees USING gin (name gin_trgm_ops);

-- A payee or category abbreviation names one payee or one category of its
-- owner, never both. Category against category is uq_categories_user_abbreviation;
-- the rest is this trigger, serialised per user on an advisory lock
-- (LockScope.AbbreviationNamespace, 13) and raised as a unique violation named
-- abbreviation_namespace.
CREATE OR REPLACE FUNCTION enforce_abbreviation_namespace() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    wanted TEXT[];
    clash TEXT;
BEGIN
    IF TG_TABLE_NAME = 'categories' THEN
        IF NEW.abbreviation IS NULL THEN
            RETURN NEW;
        END IF;
        IF TG_OP = 'UPDATE' AND lower(NEW.abbreviation) IS NOT DISTINCT FROM lower(OLD.abbreviation) THEN
            RETURN NEW;
        END IF;
        wanted := ARRAY[lower(NEW.abbreviation)];
    ELSE
        IF cardinality(NEW.abbreviations) = 0 THEN
            RETURN NEW;
        END IF;
        IF TG_OP = 'UPDATE' AND NEW.abbreviations IS NOT DISTINCT FROM OLD.abbreviations THEN
            RETURN NEW;
        END IF;
        SELECT array_agg(DISTINCT lower(a)) INTO wanted FROM unnest(NEW.abbreviations) AS a;
        IF cardinality(wanted) < cardinality(NEW.abbreviations) THEN
            RAISE EXCEPTION 'a payee lists the same abbreviation twice'
                USING ERRCODE = 'unique_violation', CONSTRAINT = 'abbreviation_namespace';
        END IF;
    END IF;

    PERFORM pg_advisory_xact_lock(13, hashtext(NEW.user_id::text));

    SELECT a INTO clash
      FROM payees p, unnest(p.abbreviations) AS a
     WHERE p.user_id = NEW.user_id
       AND (TG_TABLE_NAME = 'categories' OR p.id <> NEW.id)
       AND lower(a) = ANY (wanted)
     LIMIT 1;
    IF clash IS NULL AND TG_TABLE_NAME = 'payees' THEN
        SELECT c.abbreviation INTO clash
          FROM categories c
         WHERE c.user_id = NEW.user_id
           AND lower(c.abbreviation) = ANY (wanted)
         LIMIT 1;
    END IF;
    IF clash IS NOT NULL THEN
        RAISE EXCEPTION 'the abbreviation "%" is already in use', clash
            USING ERRCODE = 'unique_violation', CONSTRAINT = 'abbreviation_namespace';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER trg_payees_abbreviation_namespace
    BEFORE INSERT OR UPDATE OF abbreviations ON payees
    FOR EACH ROW EXECUTE FUNCTION enforce_abbreviation_namespace();

CREATE TRIGGER trg_categories_abbreviation_namespace
    BEFORE INSERT OR UPDATE OF abbreviation ON categories
    FOR EACH ROW EXECUTE FUNCTION enforce_abbreviation_namespace();

-- Payee Aliases (for mapping imported payee names to canonical payees)
CREATE TABLE payee_aliases (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    payee_id UUID NOT NULL REFERENCES payees(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    alias VARCHAR(255) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_payee_aliases_payee ON payee_aliases(payee_id);
CREATE INDEX idx_payee_aliases_user ON payee_aliases(user_id);
CREATE UNIQUE INDEX idx_payee_aliases_user_alias ON payee_aliases(user_id, LOWER(alias));

-- Financial Institutions (per-user registry of banks/brokerages). The brand
-- icon is the website's favicon, fetched server-side and cached in logo_data so
-- the browser never contacts a third party to render it.
CREATE TABLE institutions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    website TEXT NOT NULL,
    country VARCHAR(2),
    logo_data BYTEA,
    logo_content_type VARCHAR(100),
    has_logo BOOLEAN NOT NULL DEFAULT false,
    logo_fetched_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, name)
);

CREATE INDEX idx_institutions_user ON institutions(user_id);

-- Transactions
CREATE TABLE transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    shared_expense_posting_id UUID, -- FK added after shared_postings
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    transaction_date DATE NOT NULL,
    payee_id UUID REFERENCES payees(id),
    payee_name VARCHAR(255), -- can be different from payee.name
    category_id UUID REFERENCES categories(id) ON DELETE SET NULL, -- category for non-split transactions
    amount NUMERIC(24, 8) NOT NULL, -- positive for income/deposits, negative for expenses
    currency_code VARCHAR(3) NOT NULL REFERENCES currencies(code),
    exchange_rate NUMERIC(20, 10) DEFAULT 1, -- rate at transaction time (account-currency units per 1 unit of original currency for foreign entry)
    -- Foreign-currency entry: amount actually paid, stored alongside the
    -- account-currency amount. NULL for ordinary transactions.
    original_amount NUMERIC(24, 8), -- amount as typed in the original currency
    original_currency_code VARCHAR(3) CONSTRAINT fk_transactions_original_currency REFERENCES currencies(code), -- currency actually paid in
    description TEXT,
    reference_number VARCHAR(100), -- check number, confirmation number, etc
    reconciled_date DATE,
    status VARCHAR(20) DEFAULT 'UNRECONCILED', -- 'UNRECONCILED', 'CLEARED', 'RECONCILED', 'VOID'
    is_split BOOLEAN DEFAULT false, -- indicates this is a split transaction
    parent_transaction_id UUID REFERENCES transactions(id) ON DELETE CASCADE, -- for split children
    is_transfer BOOLEAN DEFAULT false, -- indicates this is part of an account-to-account transfer
    linked_transaction_id UUID REFERENCES transactions(id) ON DELETE SET NULL, -- links the paired transfer transaction
    external_id VARCHAR(255), -- caller-supplied idempotency key for an API create; unique per account (below)
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    amount_is_provisional BOOLEAN NOT NULL DEFAULT false -- the importer's estimate for a cross-currency transfer leg, until the other account's file confirms it
);

COMMENT ON COLUMN transactions.amount_is_provisional IS
  'The amount is the importer''s estimate for the other account''s leg of a cross-currency transfer, not yet confirmed by that account''s own file or by the reader. The only source of truth for the state (docs/future-plans/provisional-amounts.md).';

CREATE INDEX idx_transactions_user ON transactions(user_id);
CREATE INDEX idx_transactions_account ON transactions(account_id);
CREATE INDEX idx_transactions_date ON transactions(transaction_date DESC);
CREATE INDEX idx_transactions_payee ON transactions(payee_id);
CREATE INDEX idx_transactions_category ON transactions(category_id);
CREATE INDEX idx_transactions_parent ON transactions(parent_transaction_id);
CREATE INDEX idx_transactions_linked ON transactions(linked_transaction_id);
CREATE INDEX idx_transactions_original_currency ON transactions(original_currency_code);
-- The importer's pending lookups and the provisional counts read only the
-- flagged rows, a handful per account.
CREATE INDEX idx_transactions_provisional ON transactions(user_id, account_id) WHERE amount_is_provisional;
-- Trigram indexes accelerate the register/report search (ILIKE '%term%')
CREATE INDEX idx_transactions_payee_name_trgm ON transactions USING gin (payee_name gin_trgm_ops);
CREATE INDEX idx_transactions_description_trgm ON transactions USING gin (description gin_trgm_ops);
-- At most one row per (account, external_id): an API create retried with the
-- same key returns the row it already made instead of a second one.
CREATE UNIQUE INDEX idx_transactions_account_external_id
  ON transactions(account_id, external_id)
  WHERE external_id IS NOT NULL;

-- Transaction Splits (details for split transactions)
CREATE TABLE transaction_splits (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    kind VARCHAR(20) NOT NULL DEFAULT 'category', -- 'category', 'transfer', or 'investment'
    category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    transfer_account_id UUID REFERENCES accounts(id) ON DELETE CASCADE, -- target account for transfer splits
    linked_transaction_id UUID REFERENCES transactions(id) ON DELETE SET NULL, -- linked transaction in target account
    amount NUMERIC(24, 8) NOT NULL,
    memo TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_split_kind_exclusive CHECK (
        (kind = 'category'   AND transfer_account_id IS NULL) OR
        (kind = 'transfer'   AND transfer_account_id IS NOT NULL) OR
        (kind = 'investment' AND category_id IS NULL AND transfer_account_id IS NULL)
    )
);

CREATE INDEX idx_transaction_splits_transaction ON transaction_splits(transaction_id);
CREATE INDEX idx_transaction_splits_category ON transaction_splits(category_id);
CREATE INDEX idx_transaction_splits_transfer_account ON transaction_splits(transfer_account_id);
CREATE INDEX idx_transaction_splits_linked ON transaction_splits(linked_transaction_id);

-- An account's reconciliation statements (migration 20261218162002): one row
-- per account and statement date, with the balance the statement printed
-- (NULL when recorded without one; stored, never derived, in the account's
-- currency and signed like the account balance). The period a statement
-- covers runs from the account's previous statement date (exclusive) to its
-- own (inclusive); the first has no start. uq_account_statements_account_date
-- holds an account to one statement per date (INV-STATEMENT-001). Statement
-- files are transaction_attachments rows whose parent is the statement.
CREATE TABLE account_statements (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    statement_date DATE NOT NULL,
    statement_balance NUMERIC(24,8),
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX uq_account_statements_account_date
    ON account_statements(account_id, statement_date);
CREATE INDEX idx_account_statements_user ON account_statements(user_id);

-- Attachments: receipts/invoices/documents stored in Postgres by default.
-- Metadata lives here; the bytes live in attachment_blobs (database provider)
-- or an external store keyed by storage_key. See migration 109.
--
-- An attachment has exactly one parent (chk_attachment_one_parent, WTY-003):
-- the transaction whose receipt it is, the warranty whose receipt, manual
-- or photo it is (docs/specs/warranty-tracker.md decision 7), the shared group
-- or shared entry it was published to, the account it documents as a whole,
-- or the account statement it is a file of. The
-- table keeps its historical name. Ownership is user_id on this row whichever
-- parent it has, so the attachment_blobs policy, the tombstone trigger, the
-- orphan sweeper and the storage migrator never look at the parent.
CREATE TABLE transaction_attachments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    transaction_id UUID REFERENCES transactions(id) ON DELETE CASCADE,
    -- The other parent. Its foreign key to warranties is added after that
    -- table, further down (fk added with ALTER TABLE, like accounts').
    warranty_id UUID,
    shared_group_id UUID, -- FK added after shared_groups
    shared_entry_id UUID, -- FK added after shared_entries
    account_id UUID REFERENCES accounts(id) ON DELETE CASCADE, -- an account's own document
    account_statement_id UUID REFERENCES account_statements(id) ON DELETE CASCADE, -- a statement's file
    upload_request_id VARCHAR(36),
    upload_fingerprint VARCHAR(64),
    document_revision INTEGER NOT NULL DEFAULT 1,
    -- What a warranty's document is; a transaction's attachments are 'other'
    -- (the register offers no picker) unless a linked warranty lists them and
    -- its owner set the kind there (issue 2840).
    document_kind VARCHAR(20) NOT NULL DEFAULT 'other', -- 'receipt' | 'manual' | 'photo' | 'warranty' | 'other'
    filename VARCHAR(255) NOT NULL,
    content_type VARCHAR(100) NOT NULL, -- server-sniffed MIME, not the client's claim
    byte_size BIGINT NOT NULL,
    sha256 CHAR(64) NOT NULL, -- hex digest of the original bytes (integrity + dedup)
    storage_provider VARCHAR(20) NOT NULL DEFAULT 'database', -- 'database' | 'local' | 's3'
    storage_key VARCHAR(512) NOT NULL, -- database/local: attachment id; s3: object key
    -- Set on the unprocessed original of a scanned document, pointing at the
    -- visible (enhanced) attachment; NULL for every attachment a user sees.
    -- The link lives on the original so deleting the visible row cascades to
    -- it. See docs/specs/document-scanner.md.
    original_of_attachment_id UUID NULL REFERENCES transaction_attachments(id) ON DELETE CASCADE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_attachment_not_own_original
        CHECK (original_of_attachment_id IS NULL OR original_of_attachment_id <> id),
    CONSTRAINT chk_attachment_document_kind
        CHECK (document_kind IN ('receipt', 'manual', 'photo', 'warranty', 'other')),
    -- Exactly one of the six parent kinds.
    CONSTRAINT chk_attachment_one_parent
        CHECK (num_nonnulls(transaction_id, warranty_id, shared_group_id, shared_entry_id,
                            account_id, account_statement_id) = 1)
);

CREATE INDEX idx_transaction_attachments_transaction ON transaction_attachments(transaction_id);
CREATE INDEX idx_transaction_attachments_warranty ON transaction_attachments(warranty_id);
CREATE INDEX idx_transaction_attachments_user ON transaction_attachments(user_id);
CREATE INDEX idx_attachments_account
    ON transaction_attachments(account_id) WHERE account_id IS NOT NULL;
CREATE INDEX idx_attachments_account_statement
    ON transaction_attachments(account_statement_id) WHERE account_statement_id IS NOT NULL;
-- At most one original per attachment: a scan pair is exactly two rows.
CREATE UNIQUE INDEX uq_transaction_attachments_original_of
    ON transaction_attachments(original_of_attachment_id)
    WHERE original_of_attachment_id IS NOT NULL;

-- Attachment bytes for the built-in database storage provider. Kept in a
-- separate table so the metadata table (and its list queries) never touch BYTEA.
CREATE TABLE attachment_blobs (
    attachment_id UUID PRIMARY KEY REFERENCES transaction_attachments(id) ON DELETE CASCADE,
    data BYTEA NOT NULL
);

-- Attachment objects whose metadata is gone and whose bytes still need deleting
-- (migration 140).
--
-- Only the database provider keeps bytes where PostgreSQL can roll them back. A
-- local filesystem write and an S3 put cannot join the transaction, so deleting
-- the object before the metadata delete committed left metadata pointing at bytes
-- that no longer existed. And deleting a transaction removes its attachment
-- metadata by ON DELETE CASCADE with no application code running at all, so
-- those objects were never deleted.
--
-- A trigger writes the tombstone, which is why it covers every path the
-- application does not control.
--
-- NOTE: there is no sweeper yet. This half of the protocol -- the durable record
-- that an external object was orphaned -- ships on its own, and nothing reads the
-- table. Said plainly here because the previous wording named an
-- `AttachmentOrphanSweeper` that does not exist, and a comment asserting a
-- component into being is how the missing half stops being noticed. Until a
-- consumer lands, these rows accumulate (slowly: the trigger fires only for
-- providers other than `database`) and reclaiming the bytes is a manual job.
--
-- Two things whatever sweeper eventually lands must do, both consequences of the
-- unique key below:
--   * re-check `transaction_attachments` for a live row with the same
--     (storage_provider, storage_key) before deleting anything. A tombstone is
--     keyed by object, not by attachment, so an object deleted and later
--     re-uploaded under the same key has one tombstone and one live attachment,
--     and deleting the bytes would destroy the live one.
--   * delete the object first and the row second, so a crash between the two
--     costs a retry rather than a leaked object -- the ordering rule in the root
--     CLAUDE.md.
--
-- user_id is ON DELETE SET NULL, not CASCADE: deleting a user is exactly when
-- their bytes most need removing, so the record must outlive them.
CREATE TABLE attachment_blob_tombstones (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    storage_provider VARCHAR(20) NOT NULL,
    storage_key VARCHAR(255) NOT NULL,
    deleted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- Non-NULL marks this row as an upload still in flight and says until when
    -- (migration 146). The sweeper skips a live lease, which is a *latency*
    -- mechanism: it exists so the sweep does not cause avoidable upload failures.
    -- NULL means an ordinary deletion record, swept immediately.
    upload_lease_expires_at TIMESTAMP,
    -- The sweeper's claim, set by a conditional UPDATE *before* the external
    -- delete. This is the *correctness* mechanism: the uploader's "clear the
    -- intent" step requires `swept_at IS NULL` inside the transaction that commits
    -- the metadata row, so metadata pointing at deleted bytes is impossible
    -- whichever of the two wins the row (audit RV4-002).
    swept_at TIMESTAMP,
    -- How long a swept *upload intent* is kept after its object was deleted
    -- (migration 147). The fence above is about metadata; this is about bytes. A
    -- put that stalled past its lease can land after the sweep deleted the key, and
    -- a process killed before its compensating delete leaves those bytes with no
    -- tombstone to enumerate them -- unreferenced and undiscoverable (audit
    -- RRV4-002). Keeping the row until this passes means the next hourly sweep
    -- re-deletes the key and only then retires the row. NULL on an ordinary
    -- deletion record, whose metadata is already gone, so nothing can write those
    -- bytes again.
    late_write_quarantine_until TIMESTAMP,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT
);

-- The sweeper's candidate predicate: rows with no live upload lease. A quarantined
-- row is found again through this same arm, because the claim that quarantined it
-- also cleared the lease -- which is why `late_write_quarantine_until` carries no
-- index of its own (migration 145): nothing selects on it.
CREATE INDEX idx_abt_sweepable
    ON attachment_blob_tombstones(storage_provider, deleted_at)
    WHERE upload_lease_expires_at IS NULL;

-- Unique, so a tombstone is idempotent: two records for one object describe the
-- same pending deletion, and the trigger can therefore be a plain
-- ON CONFLICT DO NOTHING insert with no bookkeeping of its own.
CREATE UNIQUE INDEX idx_abt_object
    ON attachment_blob_tombstones(storage_provider, storage_key);
CREATE INDEX idx_abt_deleted_at ON attachment_blob_tombstones(deleted_at);

-- SECURITY DEFINER so the tombstone is written as the table owner: under RLS the
-- trigger would otherwise insert as the invoking role and be refused whenever the
-- deleted row's owner is not the session's identity, and a refused trigger fails
-- the DELETE itself. search_path is pinned -- a SECURITY DEFINER function that
-- resolves its tables through the caller's search_path is an escalation hole.
CREATE OR REPLACE FUNCTION record_attachment_blob_tombstone() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    INSERT INTO attachment_blob_tombstones (user_id, storage_provider, storage_key)
    VALUES (OLD.user_id, OLD.storage_provider, OLD.storage_key)
    ON CONFLICT (storage_provider, storage_key) DO NOTHING;
    RETURN OLD;
END;
$$;

-- Only for providers whose bytes live outside PostgreSQL. The database provider
-- keeps them in attachment_blobs, whose own foreign key cascades.
CREATE TRIGGER trg_attachment_blob_tombstone
    AFTER DELETE ON transaction_attachments
    FOR EACH ROW
    WHEN (OLD.storage_provider <> 'database')
    EXECUTE FUNCTION record_attachment_blob_tombstone();

-- Late-write quarantine enforcement (migration 148). The sweeper's claim settles
-- what metadata may commit, not what bytes exist: a put stalled past its lease can
-- land after the key was deleted. The quarantine is a rule spread across the claim,
-- the retire and the uploader's compensating clear, and these two triggers are what
-- make a forgotten predicate in any of them fail loudly rather than silently drop a
-- row whose key may still be written. Covers DELETE only -- TRUNCATE fires no
-- row-level trigger.
CREATE OR REPLACE FUNCTION stamp_attachment_quarantine() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
    NEW.late_write_quarantine_until := COALESCE(
        NEW.late_write_quarantine_until,
        OLD.late_write_quarantine_until,
        CURRENT_TIMESTAMP + INTERVAL '6 hours'
    );
    RETURN NEW;
END;
$$;

-- On any claim (swept_at NULL -> non-NULL) of a row that was an upload intent (it
-- had a lease), stamp the quarantine if unset. Covers a writer that does not know
-- the column exists; COALESCE lets the application's own value win.
CREATE TRIGGER trg_abt_stamp_quarantine
    BEFORE UPDATE ON attachment_blob_tombstones
    FOR EACH ROW
    WHEN (
      NEW.swept_at IS NOT NULL
      AND OLD.swept_at IS NULL
      AND OLD.upload_lease_expires_at IS NOT NULL
    )
    EXECUTE FUNCTION stamp_attachment_quarantine();

CREATE OR REPLACE FUNCTION reject_quarantined_tombstone_delete() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION
      'attachment tombstone % is under late-write quarantine until %; a stalled upload may still write to this key',
      OLD.storage_key, OLD.late_write_quarantine_until
      USING ERRCODE = 'raise_exception';
END;
$$;

-- Reject deletion of a still-quarantined row. retire()/retireKey() exclude such
-- rows by the quarantine and both uploader clears exclude them by `swept_at IS
-- NULL`, so no application path should ever trip this.
CREATE TRIGGER trg_abt_reject_quarantined_delete
    BEFORE DELETE ON attachment_blob_tombstones
    FOR EACH ROW
    WHEN (
      OLD.late_write_quarantine_until IS NOT NULL
      AND OLD.late_write_quarantine_until > CURRENT_TIMESTAMP
    )
    EXECUTE FUNCTION reject_quarantined_tombstone_delete();

-- Tags
CREATE TABLE tags (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    color VARCHAR(7),
    icon VARCHAR(50),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    -- The target of the (tag_id, user_id) key of category_tax_line_tags.
    CONSTRAINT uq_tags_id_user UNIQUE (id, user_id)
);

CREATE UNIQUE INDEX idx_tags_user_name ON tags(user_id, LOWER(name));
CREATE INDEX idx_tags_user ON tags(user_id);

-- The tags a category's tax form line requires (migration 20261213174131,
-- issue #3021, docs/specs/category-tax-groups.md section 5): a link with none
-- counts every row of its category, a link with some counts a row whose
-- transaction or split line carries any of them. Same-owner by construction;
-- deleting the link or the tag deletes the row.
CREATE TABLE category_tax_line_tags (
    category_tax_line_id UUID NOT NULL,
    tag_id UUID NOT NULL,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (category_tax_line_id, tag_id),
    CONSTRAINT fk_category_tax_line_tags_link_owner
        FOREIGN KEY (category_tax_line_id, user_id) REFERENCES category_tax_lines(id, user_id) ON DELETE CASCADE,
    CONSTRAINT fk_category_tax_line_tags_tag_owner
        FOREIGN KEY (tag_id, user_id) REFERENCES tags(id, user_id) ON DELETE CASCADE
);

CREATE INDEX idx_category_tax_line_tags_user ON category_tax_line_tags(user_id);
CREATE INDEX idx_category_tax_line_tags_tag ON category_tax_line_tags(tag_id);

-- The payees a category's tax form line counts or leaves out (migration
-- 20261214201024, issue #3044, docs/specs/category-tax-groups.md section 5):
-- a link with none counts every payee; rows with excluded = false count only
-- a row whose transaction has one of them; rows with excluded = true count
-- every row but those payees' (a row with no payee is counted). One list per
-- link, written by the application. Same-owner by construction; deleting the
-- link deletes the row, and a payee delete is refused while a link names it.
CREATE TABLE category_tax_line_payees (
    category_tax_line_id UUID NOT NULL,
    payee_id UUID NOT NULL,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    excluded BOOLEAN NOT NULL DEFAULT false,
    PRIMARY KEY (category_tax_line_id, payee_id),
    CONSTRAINT fk_category_tax_line_payees_link_owner
        FOREIGN KEY (category_tax_line_id, user_id) REFERENCES category_tax_lines(id, user_id) ON DELETE CASCADE,
    CONSTRAINT fk_category_tax_line_payees_payee_owner
        FOREIGN KEY (payee_id, user_id) REFERENCES payees(id, user_id) ON DELETE CASCADE
);

CREATE INDEX idx_category_tax_line_payees_user ON category_tax_line_payees(user_id);
CREATE INDEX idx_category_tax_line_payees_payee ON category_tax_line_payees(payee_id);

-- Transaction Tags (many-to-many)
CREATE TABLE transaction_tags (
    transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    tag_id UUID NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (transaction_id, tag_id)
);

CREATE INDEX idx_transaction_tags_tag ON transaction_tags(tag_id);
CREATE INDEX idx_transaction_tags_transaction ON transaction_tags(transaction_id);

-- Transaction Split Tags (many-to-many)
CREATE TABLE transaction_split_tags (
    transaction_split_id UUID NOT NULL REFERENCES transaction_splits(id) ON DELETE CASCADE,
    tag_id UUID NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (transaction_split_id, tag_id)
);

CREATE INDEX idx_transaction_split_tags_tag ON transaction_split_tags(tag_id);
CREATE INDEX idx_transaction_split_tags_split ON transaction_split_tags(transaction_split_id);

-- Transaction Rules: per-user rules applied when a transaction is created or
-- imported (docs/future-plans/transaction-rules.md section 4). position is the
-- evaluation order, unique per user and deferrable so a reorder can rewrite
-- several positions in one transaction. condition/actions are validated by the
-- application on write. The defaults on triggers, condition, actions and the
-- trace's source/changes exist for the RLS spec's generic row seeder.
CREATE TABLE transaction_rules (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT true,
    position INTEGER NOT NULL,
    triggers TEXT[] NOT NULL DEFAULT ARRAY['create', 'import']::text[],
    condition JSONB NOT NULL DEFAULT '{}'::jsonb,
    actions JSONB NOT NULL DEFAULT '[]'::jsonb,
    stop_processing BOOLEAN NOT NULL DEFAULT false,
    revision INTEGER NOT NULL DEFAULT 1, -- compare-and-swap counter for updates
    active_from DATE, -- first transaction date the rule applies to (inclusive); NULL = open
    active_to DATE,   -- last transaction date the rule applies to (inclusive); NULL = open
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_transaction_rules_name_length
      CHECK (char_length(name) BETWEEN 1 AND 100),
    CONSTRAINT ck_transaction_rules_position CHECK (position >= 0),
    CONSTRAINT ck_transaction_rules_revision CHECK (revision >= 1),
    CONSTRAINT ck_transaction_rules_triggers
      CHECK (cardinality(triggers) >= 1 AND triggers <@ ARRAY['create', 'import']::text[]),
    CONSTRAINT ck_transaction_rules_active_window
      CHECK (active_from IS NULL OR active_to IS NULL OR active_from <= active_to),
    CONSTRAINT uq_transaction_rules_user_position
      UNIQUE (user_id, position) DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX idx_transaction_rules_user_position ON transaction_rules(user_id, position);

-- Transaction Rule Applications (the trace: what each rule changed on which
-- transaction). Trimmed by a retention cron.
CREATE TABLE transaction_rule_applications (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    rule_id UUID NOT NULL REFERENCES transaction_rules(id) ON DELETE CASCADE,
    transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    source VARCHAR(20) NOT NULL DEFAULT 'manual', -- 'create' | 'import' | 'manual'
    changes JSONB NOT NULL DEFAULT '{}'::jsonb, -- before/after per field
    applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_transaction_rule_applications_source
      CHECK (source IN ('create', 'import', 'manual'))
);

CREATE INDEX idx_transaction_rule_applications_rule
    ON transaction_rule_applications(rule_id, applied_at DESC);
CREATE INDEX idx_transaction_rule_applications_transaction
    ON transaction_rule_applications(transaction_id);

-- Email receipts (docs/future-plans/email-receipts.md section 4): a user's
-- dedicated IMAP mailbox (one per user), per-merchant parsers, and the stored
-- emails. password_enc and oauth_refresh_token_enc are AES-256-GCM ciphertext
-- and never returned to a client; a mailbox is a password mailbox (a password, no
-- provider) or an oauth2 one (a provider, no password; the refresh token is
-- absent while it is disconnected), which ck_email_receipt_mailboxes_credentials
-- holds;
-- uid_validity and last_uid are the poll's cursor; UNIQUE (mailbox_id,
-- uid_validity, uid) is the ingestion idempotency. email_receipts.ai_review_request_id
-- has no foreign key: ai_review_requests references email_receipts. Defined
-- before ai_review_requests, whose email_receipt_id points here. The defaults on
-- the CHECKed columns exist for the RLS spec's generic row seeder.
CREATE TABLE email_receipt_mailboxes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    host VARCHAR(255) NOT NULL,
    port INTEGER NOT NULL DEFAULT 993,
    security VARCHAR(10) NOT NULL DEFAULT 'tls',
    username VARCHAR(320) NOT NULL,
    password_enc TEXT,
    auth_method VARCHAR(10) NOT NULL DEFAULT 'password',
    oauth_provider VARCHAR(12),
    oauth_refresh_token_enc TEXT,
    folder VARCHAR(255) NOT NULL DEFAULT 'INBOX',
    enabled BOOLEAN NOT NULL DEFAULT false,
    ai_mode VARCHAR(12) NOT NULL DEFAULT 'off',
    auto_apply BOOLEAN NOT NULL DEFAULT false,
    profile_proposals_count_toward_ai_limit BOOLEAN NOT NULL DEFAULT true,
    -- Attach the email's PDF parts to the transaction after approval
    -- (docs/specs/email-receipt-attachments.md).
    attach_pdfs BOOLEAN NOT NULL DEFAULT true,
    uid_validity BIGINT,
    last_uid BIGINT,
    last_polled_at TIMESTAMPTZ,
    last_success_at TIMESTAMPTZ,
    last_error VARCHAR(300),
    last_error_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_email_receipt_mailboxes_user UNIQUE (user_id),
    CONSTRAINT ck_email_receipt_mailboxes_host_length
      CHECK (char_length(host) BETWEEN 1 AND 255),
    CONSTRAINT ck_email_receipt_mailboxes_port
      CHECK (port BETWEEN 1 AND 65535),
    CONSTRAINT ck_email_receipt_mailboxes_security
      CHECK (security IN ('tls', 'starttls')),
    CONSTRAINT ck_email_receipt_mailboxes_ai_mode
      CHECK (ai_mode IN ('off', 'on_demand', 'automatic')),
    CONSTRAINT ck_email_receipt_mailboxes_auth_method
      CHECK (auth_method IN ('password', 'oauth2')),
    CONSTRAINT ck_email_receipt_mailboxes_oauth_provider
      CHECK (oauth_provider IS NULL OR oauth_provider IN ('google', 'microsoft')),
    CONSTRAINT ck_email_receipt_mailboxes_credentials
      CHECK (
        (auth_method = 'password'
          AND password_enc IS NOT NULL
          AND oauth_provider IS NULL
          AND oauth_refresh_token_enc IS NULL)
        OR
        (auth_method = 'oauth2'
          AND oauth_provider IS NOT NULL
          AND password_enc IS NULL)
      )
);

CREATE TABLE email_receipt_parsers (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    payee_id UUID REFERENCES payees(id) ON DELETE SET NULL,
    from_domains TEXT[] NOT NULL DEFAULT ARRAY['example.invalid']::text[],
    subject_contains TEXT[] NOT NULL DEFAULT '{}'::text[],
    definition JSONB NOT NULL DEFAULT '{}'::jsonb,
    status VARCHAR(10) NOT NULL DEFAULT 'draft',
    source VARCHAR(10) NOT NULL DEFAULT 'manual',
    approved_at TIMESTAMPTZ,
    revision INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_email_receipt_parsers_name_length
      CHECK (char_length(name) BETWEEN 1 AND 100),
    CONSTRAINT ck_email_receipt_parsers_from_domains
      CHECK (cardinality(from_domains) BETWEEN 1 AND 10),
    CONSTRAINT ck_email_receipt_parsers_subject_contains
      CHECK (cardinality(subject_contains) BETWEEN 0 AND 10),
    CONSTRAINT ck_email_receipt_parsers_status
      CHECK (status IN ('draft', 'approved')),
    CONSTRAINT ck_email_receipt_parsers_source
      CHECK (source IN ('manual', 'ai')),
    CONSTRAINT ck_email_receipt_parsers_revision CHECK (revision >= 1)
);

CREATE TABLE email_receipts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    mailbox_id UUID NOT NULL REFERENCES email_receipt_mailboxes(id) ON DELETE CASCADE,
    uid_validity BIGINT NOT NULL,
    uid BIGINT NOT NULL,
    message_id VARCHAR(500),
    from_address VARCHAR(320) NOT NULL,
    from_domain VARCHAR(255) NOT NULL,
    subject VARCHAR(500) NOT NULL,
    received_at TIMESTAMPTZ NOT NULL,
    body_text TEXT NOT NULL,
    body_html TEXT,
    forwarded_by VARCHAR(320),
    -- Who automatically forwarded the email here (X-Forwarded-For); not forwarded_by,
    -- which is a forward by hand (docs/specs/email-receipt-trade-forwarder.md).
    auto_forwarded_by VARCHAR(320),
    original_sent_at TIMESTAMPTZ,
    status VARCHAR(20) NOT NULL DEFAULT 'pending',
    status_reason VARCHAR(40),
    parser_id UUID REFERENCES email_receipt_parsers(id) ON DELETE SET NULL,
    parsed JSONB,
    trade JSONB,
    -- The ledger row a trade email accounts for (FK added after investment_transactions below).
    investment_transaction_id UUID,
    transaction_id UUID REFERENCES transactions(id) ON DELETE SET NULL,
    candidate_transaction_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
    match_kind VARCHAR(20),
    ai_review_request_id UUID,
    -- The link value of a `component` receipt (docs/specs/email-receipt-linked-receipts.md); null otherwise.
    link_key VARCHAR(100),
    -- The PDF parts' manifest written at ingestion ({index, filename, byteSize,
    -- sha256}, never the bytes): NULL not recorded (never attached), [] none.
    -- attachments_* say how the attach step after approval ended
    -- (docs/specs/email-receipt-attachments.md).
    pdf_parts JSONB,
    attachments_status VARCHAR(12),
    attachments_reason VARCHAR(40),
    attachments_attempts INTEGER NOT NULL DEFAULT 0,
    -- Set when the delivery pass has read the email
    -- (docs/specs/delivery-tracking.md section 4); NULL not read yet.
    delivery_scanned_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_email_receipts_message UNIQUE (mailbox_id, uid_validity, uid),
    CONSTRAINT ck_email_receipts_pdf_parts
      CHECK (pdf_parts IS NULL
             OR (jsonb_typeof(pdf_parts) = 'array'
                 AND jsonb_array_length(pdf_parts) <= 5)),
    CONSTRAINT ck_email_receipts_attachments_status
      CHECK (attachments_status IS NULL
             OR attachments_status IN ('pending', 'attached', 'partial',
                                       'unavailable', 'failed')),
    CONSTRAINT ck_email_receipts_attachments_attempts
      CHECK (attachments_attempts >= 0),
    CONSTRAINT ck_email_receipts_body_length
      CHECK (char_length(body_text) <= 100000),
    CONSTRAINT ck_email_receipts_body_html_length
      CHECK (body_html IS NULL OR char_length(body_html) <= 1000000),
    CONSTRAINT ck_email_receipts_status
      CHECK (status IN ('pending', 'skipped', 'no_parser', 'parse_failed',
                        'unmatched', 'ambiguous', 'review_conflict', 'review',
                        'ignored', 'component')),
    CONSTRAINT ck_email_receipts_match_kind
      CHECK (match_kind IS NULL
             OR match_kind IN ('order_id', 'reference', 'amount_payee',
                               'amount_date', 'amount_only', 'manual')),
    CONSTRAINT ck_email_receipts_candidates
      CHECK (cardinality(candidate_transaction_ids) <= 10)
);

-- The receipts page and the poll's rematch both read a user's receipts by state,
-- newest first. The unique key above already serves the mailbox cascade.
CREATE INDEX idx_email_receipts_user_status
    ON email_receipts(user_id, status, received_at);
CREATE INDEX idx_email_receipts_transaction
    ON email_receipts(transaction_id) WHERE transaction_id IS NOT NULL;
CREATE INDEX idx_email_receipts_parser
    ON email_receipts(parser_id) WHERE parser_id IS NOT NULL;
CREATE INDEX idx_email_receipts_investment_transaction
    ON email_receipts(investment_transaction_id) WHERE investment_transaction_id IS NOT NULL;
CREATE INDEX idx_email_receipts_link_key
    ON email_receipts(user_id, link_key) WHERE link_key IS NOT NULL;
-- The attach step's candidates: a manifest with a PDF and no final outcome yet.
CREATE INDEX idx_email_receipts_attach_due
    ON email_receipts(mailbox_id)
    WHERE pdf_parts IS NOT NULL
      AND pdf_parts <> '[]'::jsonb
      AND (attachments_status IS NULL OR attachments_status = 'pending');
-- The delivery pass's candidates: a mailbox's unread, not skipped emails,
-- newest first.
CREATE INDEX idx_email_receipts_delivery_scan
    ON email_receipts(mailbox_id, received_at)
    WHERE delivery_scanned_at IS NULL AND status <> 'skipped';
CREATE INDEX idx_email_receipt_parsers_user
    ON email_receipt_parsers(user_id);
CREATE INDEX idx_email_receipt_parsers_payee
    ON email_receipt_parsers(payee_id) WHERE payee_id IS NOT NULL;

-- Linked email receipts (docs/specs/email-receipt-linked-receipts.md): one row
-- per part of a settlement receipt (a repayment email): the part's link value
-- and amount, the component receipt it joined (set only for `joined` and
-- `scaled`; SET NULL when that email is deleted) and what the part became. The
-- rows of a settlement are replaced in the transaction that stores its new
-- state; a deleted settlement takes its rows with it. The defaults on part_index
-- and outcome exist for the RLS spec's generic row seeder.
CREATE TABLE email_receipt_links (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    settlement_receipt_id UUID NOT NULL REFERENCES email_receipts(id) ON DELETE CASCADE,
    part_index INTEGER NOT NULL DEFAULT 0,
    link_value VARCHAR(100),
    part_amount NUMERIC(24,8) NOT NULL,
    component_receipt_id UUID REFERENCES email_receipts(id) ON DELETE SET NULL,
    outcome VARCHAR(30) NOT NULL DEFAULT 'no_link',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_email_receipt_links_part UNIQUE (settlement_receipt_id, part_index),
    CONSTRAINT ck_email_receipt_links_part_index
      CHECK (part_index BETWEEN 0 AND 99),
    CONSTRAINT ck_email_receipt_links_part_amount
      CHECK (part_amount >= 0),
    CONSTRAINT ck_email_receipt_links_outcome
      CHECK (outcome IN ('no_link', 'not_found', 'component_incomplete',
                         'component_used', 'joined', 'scaled', 'amount_exceeds'))
);

-- A component that arrives after its settlement finds the parts waiting for it;
-- `taken` sums the parts that already used a component.
CREATE INDEX idx_email_receipt_links_waiting
    ON email_receipt_links(user_id, link_value)
    WHERE component_receipt_id IS NULL AND link_value IS NOT NULL;
CREATE INDEX idx_email_receipt_links_component
    ON email_receipt_links(component_receipt_id) WHERE component_receipt_id IS NOT NULL;

-- AI review requests: the durable queue behind a rule's `request_ai_review`
-- action (docs/future-plans/transaction-rules.md section 6.5). pending ->
-- claimed -> proposed -> applied | rejected, expired from any open state; the
-- transitions are conditional UPDATEs. At most one open request per
-- (transaction_id, rule_id): the partial unique index is the dedupe. rule_id is
-- nullable, and NULLs are distinct there, so a manual request is not deduped
-- (NULLS NOT DISTINCT would make deleting a rule fail on two open requests).
-- A request of kind email_parser_draft (email-receipts design section 6) asks an
-- agent to write a receipt parser from up to 25 stored emails (at most five per
-- sender, at most five senders): it has no transaction, names its emails in
-- email_receipt_ids (no foreign key: an array has none) and its main sender domain
-- in parser_domain, and at most one is open per (user, domain). NULL transaction
-- ids are distinct in the open-request index above, so it never conflicts there.
-- The defaults on kind, status and expires_at exist for the RLS spec's generic
-- row seeder.
CREATE TABLE ai_review_requests (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    transaction_id UUID REFERENCES transactions(id) ON DELETE CASCADE,
    rule_id UUID REFERENCES transaction_rules(id) ON DELETE SET NULL,
    kind VARCHAR(40) NOT NULL DEFAULT 'transaction_review',
    instruction TEXT NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending',
    claimed_by TEXT,
    claimed_at TIMESTAMPTZ,
    proposal JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP + INTERVAL '30 days',
    email_receipt_id UUID REFERENCES email_receipts(id) ON DELETE SET NULL,
    email_receipt_ids UUID[],
    parser_domain VARCHAR(255),
    bank_sync_waiting_row_id UUID, -- FK added after bank_sync_waiting_rows
    CONSTRAINT ck_ai_review_requests_kind
      CHECK (kind IN ('transaction_review', 'email_receipt', 'email_parser_draft', 'email_trade', 'bank_sync_match')),
    CONSTRAINT ck_ai_review_requests_email_receipt_ids
      CHECK (email_receipt_ids IS NULL OR cardinality(email_receipt_ids) <= 25),
    CONSTRAINT ck_ai_review_requests_transaction_required
      CHECK (kind IN ('email_parser_draft', 'email_trade') OR transaction_id IS NOT NULL),
    CONSTRAINT ck_ai_review_requests_trade_shape
      CHECK (kind <> 'email_trade' OR transaction_id IS NULL),
    CONSTRAINT ck_ai_review_requests_parser_draft_shape
      CHECK (
        (kind = 'email_parser_draft'
          AND transaction_id IS NULL
          AND email_receipt_ids IS NOT NULL
          AND cardinality(email_receipt_ids) >= 1
          AND parser_domain IS NOT NULL)
        OR
        (kind <> 'email_parser_draft'
          AND email_receipt_ids IS NULL
          AND parser_domain IS NULL)
      ),
    CONSTRAINT ck_ai_review_requests_instruction_length
      CHECK (char_length(instruction) BETWEEN 1 AND 1000),
    CONSTRAINT ck_ai_review_requests_status
      CHECK (status IN ('pending', 'claimed', 'proposed', 'applied', 'rejected', 'expired'))
);

CREATE INDEX idx_ai_review_requests_claim
    ON ai_review_requests(user_id, status, created_at);
CREATE INDEX idx_ai_review_requests_transaction
    ON ai_review_requests(transaction_id);
CREATE INDEX idx_ai_review_requests_rule
    ON ai_review_requests(rule_id) WHERE rule_id IS NOT NULL;
CREATE INDEX idx_ai_review_requests_expiry
    ON ai_review_requests(expires_at) WHERE status IN ('pending', 'claimed', 'proposed');
CREATE UNIQUE INDEX uq_ai_review_requests_open
    ON ai_review_requests(transaction_id, rule_id)
    WHERE status IN ('pending', 'claimed', 'proposed');
CREATE INDEX idx_ai_review_requests_email_receipt
    ON ai_review_requests(email_receipt_id) WHERE email_receipt_id IS NOT NULL;
CREATE UNIQUE INDEX uq_ai_review_requests_parser_draft_open
    ON ai_review_requests(user_id, parser_domain)
    WHERE kind = 'email_parser_draft' AND status IN ('pending', 'claimed', 'proposed');
CREATE UNIQUE INDEX uq_ai_review_requests_trade_open
    ON ai_review_requests(email_receipt_id)
    WHERE kind = 'email_trade' AND status IN ('pending', 'claimed', 'proposed');
CREATE UNIQUE INDEX uq_ai_review_requests_bank_match_open
    ON ai_review_requests(bank_sync_waiting_row_id)
    WHERE kind = 'bank_sync_match' AND status IN ('pending', 'claimed', 'proposed');
CREATE INDEX idx_ai_review_requests_bank_sync_waiting_row
    ON ai_review_requests(bank_sync_waiting_row_id) WHERE bank_sync_waiting_row_id IS NOT NULL;

-- Securities (stocks, bonds, mutual funds, ETFs)
-- Defined before scheduled_transactions because that table (and others below)
-- carry inline FKs to securities(id); the FK target must exist first when the
-- whole schema is applied as a single script on a fresh database.
CREATE TABLE securities (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    symbol VARCHAR(20) NOT NULL, -- ticker symbol (unique per user)
    name VARCHAR(255) NOT NULL,
    isin VARCHAR(12), -- ISO 6166 code, optional; not unique: one instrument, several listings
    security_type VARCHAR(50), -- 'STOCK', 'ETF', 'MUTUAL_FUND', 'BOND', etc
    exchange VARCHAR(50), -- 'NYSE', 'NASDAQ', 'TSX', 'TSXV', etc
    currency_code VARCHAR(3) NOT NULL REFERENCES currencies(code),
    description TEXT, -- free-text notes, optionally pre-filled from the quote provider
    is_active BOOLEAN DEFAULT true,
    is_favourite BOOLEAN NOT NULL DEFAULT false, -- pinned to the dashboard Favourite Securities widget
    price_chart_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    price_alert_percent NUMERIC(9,4) CHECK (price_alert_percent >= 0.1 AND price_alert_percent <= 1000),
    skip_price_updates BOOLEAN DEFAULT false, -- user switch: no automatic price fetching; imports set it on symbols they invent
    sector VARCHAR(100),             -- stock sector from Yahoo Finance (e.g. 'Technology')
    industry VARCHAR(100),           -- stock industry (e.g. 'Consumer Electronics')
    sector_weightings JSONB,         -- ETF sector breakdown [{sector, weight}] (weight is a decimal 0-1, from Yahoo)
    country_weightings JSONB,        -- manual ETF/fund country breakdown [{name, weight}] (weight is a decimal 0-1)
    asset_weightings JSONB,          -- manual ETF/fund asset-class breakdown [{name, weight}] (free-text names, weight is a decimal 0-1)
    sector_data_updated_at TIMESTAMP, -- cache staleness check
    website VARCHAR(2048),           -- issuer/product page; auto-filled from Yahoo for shares
    ir_website VARCHAR(2048),        -- investor-relations page; manual, no provider supplies it
    quote_provider VARCHAR(20),      -- per-security provider override: 'yahoo' | 'msn' | 'lse' | 'deutsche_boerse' | 'html_table' | NULL = user default
    msn_instrument_id VARCHAR(50),   -- cached MSN Financial Instrument ID (SecId)
    quote_url VARCHAR(2048),         -- web page whose price table the 'html_table' provider reads
    historical_backfill_attempted_at TIMESTAMP, -- last time we asked the provider for a multi-year backfill
    market_timezone VARCHAR(64),     -- IANA zone the instrument trades in, from the provider (e.g. America/New_York)
    market_open_time TIME,           -- start of the regular session, in market_timezone local time
    market_close_time TIME,          -- end of the regular session, in market_timezone local time
    bond_program_id UUID,            -- linked bond program (FK fk_securities_bond_program, added below); a linked security is priced by the bond engine only
    bond_auto_fetch BOOLEAN NOT NULL DEFAULT false, -- fetch every new series of the linked program automatically (daily series cron)
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    -- Option terms (migration 20261220193028, docs/specs/stock-options.md 6.1):
    -- NULL unless security_type is OPTION or EMPLOYEE_OPTION; grant_date and
    -- option_tax_kind NULL unless it is EMPLOYEE_OPTION.
    underlying_security_id UUID,     -- the stock the option is on (FK fk_securities_underlying_owner, added below; same owner)
    option_right VARCHAR(4),         -- 'CALL' | 'PUT'
    strike_price NUMERIC(24, 10),    -- per unit, in the security's currency
    expiration_date DATE,            -- last day the option can be exercised
    contract_size INTEGER,           -- units per contract: OPTION defaults to 100, EMPLOYEE_OPTION to 1
    grant_date DATE,                 -- employee options only
    option_tax_kind VARCHAR(3),      -- employee options only: 'NSO' | 'ISO'
    UNIQUE(user_id, symbol),
    -- The target of the (underlying_security_id, user_id) key below.
    CONSTRAINT uq_securities_id_user UNIQUE (id, user_id),
    CONSTRAINT securities_quote_provider_check
      CHECK (quote_provider IS NULL OR quote_provider IN ('yahoo','msn','lse','deutsche_boerse','html_table')),
    -- An option is never its own underlying.
    CONSTRAINT chk_securities_underlying_not_self
      CHECK (underlying_security_id <> id),
    -- Option terms only on an option type: enforced by the service for now; the
    -- CHECK follows in a later release (docs/specs/stock-options.md 6.1), since
    -- the previous release can still change the type of a row that holds terms.
    CONSTRAINT chk_securities_option_right
      CHECK (option_right IN ('CALL', 'PUT')),
    CONSTRAINT chk_securities_option_tax_kind
      CHECK (option_tax_kind IN ('NSO', 'ISO')),
    CONSTRAINT chk_securities_strike_price
      CHECK (strike_price > 0),
    CONSTRAINT chk_securities_contract_size
      CHECK (contract_size > 0 AND contract_size <= 10000)
);

CREATE INDEX idx_securities_user_id ON securities(user_id);
CREATE INDEX idx_securities_symbol ON securities(symbol);
CREATE INDEX idx_securities_exchange ON securities(exchange);
CREATE INDEX idx_securities_user_favourite ON securities(user_id, is_favourite);
CREATE INDEX idx_securities_bond_program ON securities(bond_program_id) WHERE bond_program_id IS NOT NULL;
CREATE INDEX idx_securities_underlying ON securities(underlying_security_id) WHERE underlying_security_id IS NOT NULL;

-- An option names only its owner's security; deleting the underlying clears
-- the link and keeps the option.
ALTER TABLE securities
    ADD CONSTRAINT fk_securities_underlying_owner
    FOREIGN KEY (underlying_security_id, user_id) REFERENCES securities(id, user_id)
    ON DELETE SET NULL (underlying_security_id);

-- Security Tags (many-to-many) -- reuses the shared tags pool, mirrors transaction_tags
CREATE TABLE security_tags (
    security_id UUID NOT NULL REFERENCES securities(id) ON DELETE CASCADE,
    tag_id UUID NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (security_id, tag_id)
);

CREATE INDEX idx_security_tags_tag ON security_tags(tag_id);
CREATE INDEX idx_security_tags_security ON security_tags(security_id);

-- Scheduled Transactions (recurring payments / bills & deposits)
CREATE TABLE scheduled_transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL, -- display name for the scheduled transaction
    payee_id UUID REFERENCES payees(id),
    payee_name VARCHAR(255),
    category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    amount NUMERIC(24, 8) NOT NULL,
    currency_code VARCHAR(3) NOT NULL REFERENCES currencies(code),
    -- Foreign-currency entry (mirrors the same trio on transactions). When set,
    -- original_amount is the fixed amount the biller charges in
    -- original_currency_code, and `amount` is the account-currency estimate
    -- derived from it at exchange_rate -- refreshed daily from the latest rate,
    -- and re-derived for the posting date when the occurrence is posted.
    original_amount NUMERIC(24, 8),
    original_currency_code VARCHAR(3) REFERENCES currencies(code),
    exchange_rate NUMERIC(20, 10) NOT NULL DEFAULT 1,
    description TEXT,
    reference_number VARCHAR(100), -- copied to each posted occurrence unless the post supplies one
    payment_website VARCHAR(2048), -- where the bill is paid; absolute http(s) URL, linked from the post dialog
    -- 'ONCE', 'DAILY', 'WEEKLY', 'BIWEEKLY', 'EVERY4WEEKS', 'SEMIMONTHLY',
    -- 'MONTHLY', 'EVERY2MONTHS', 'QUARTERLY', 'EVERY4MONTHS', 'SEMIANNUAL',
    -- 'YEARLY', 'EVERY2YEARS', 'CUSTOM'
    -- (backend/src/scheduled-transactions/dto: FrequencyType)
    frequency VARCHAR(20) NOT NULL,
    next_due_date DATE NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE,
    occurrences_remaining INTEGER, -- if set, countdown of remaining occurrences
    total_occurrences INTEGER, -- original total if using occurrence limit
    is_active BOOLEAN DEFAULT true,
    auto_post BOOLEAN DEFAULT false, -- automatically create transaction when due
    -- Bounded (issue #1247 review): this reaches a date computation, and a value
    -- past JavaScript's Date range serialized the reminder window's upper bound
    -- as "NaN-NaN-NaN", which the text-comparing occurrence expander read as an
    -- unlimited window. See MAX_REMINDER_DAYS_BEFORE in
    -- backend/src/scheduled-transactions/reminder-window.ts.
    reminder_days_before INTEGER DEFAULT 3,
    last_posted_date DATE, -- when the transaction was last posted
    is_split BOOLEAN DEFAULT false, -- indicates amounts are split across categories
    is_transfer BOOLEAN DEFAULT false, -- indicates this is an account-to-account transfer
    transfer_account_id UUID REFERENCES accounts(id) ON DELETE SET NULL, -- destination account for transfers
    is_investment BOOLEAN DEFAULT false, -- indicates this posts as an investment transaction (mutually exclusive with is_transfer)
    investment_action VARCHAR(50), -- BUY/SELL/DIVIDEND/REINVEST/INTEREST/CAPITAL_GAIN/SPLIT/TRANSFER_IN/TRANSFER_OUT/ADD_SHARES/REMOVE_SHARES
    investment_security_id UUID REFERENCES securities(id),
    investment_funding_account_id UUID REFERENCES accounts(id), -- alternate cash source (e.g., bank for contribution+buy)
    investment_quantity NUMERIC(20, 8),
    investment_price NUMERIC(24, 10),
    investment_commission NUMERIC(24, 8) DEFAULT 0,
    investment_total_amount NUMERIC(24, 8), -- for amount-only actions (DIVIDEND, INTEREST, CAPITAL_GAIN)
    investment_exchange_rate NUMERIC(20, 10),
    -- Currency pair the stored FX rate was resolved for (issue #1167). NULL on
    -- rows written before the provenance change; posting reuses the rate only
    -- when this pair still matches the current (security, settlement) currencies.
    investment_exchange_rate_from_currency VARCHAR(3),
    investment_exchange_rate_to_currency VARCHAR(3),
    -- The Income category a scheduled distribution's gross is reported under once
    -- posted (docs/specs/investment-charges.md 2.4); its fees and taxes are the
    -- rows of scheduled_investment_charges, and investment_commission their sum.
    investment_income_category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    tag_ids JSONB DEFAULT '[]'::jsonb, -- array of tag UUIDs to apply when posting
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    -- Every occurrence without an override stating its own amount is priced
    -- from the payee and category's payment history, per calendar month
    -- (docs/specs/scheduled-amount-estimate.md). Plain schedules only, never
    -- auto-posted; `amount` is the snapshot for the next occurrence.
    amount_is_estimated BOOLEAN NOT NULL DEFAULT false,
    -- An acting delegate wrote the schedule last (INV-RULE-001): its automatic
    -- posting skips the owner's structural rule actions, as the delegate's
    -- own post would.
    written_by_delegate BOOLEAN NOT NULL DEFAULT false,
    -- The rule a 'CUSTOM' schedule repeats by, in its canonical form
    -- (CustomRecurrence, backend/src/common/custom-recurrence.ts;
    -- docs/specs/custom-recurrence.md); NULL for every other frequency. The
    -- service enforces the pairing; the CHECK waits for a contract migration.
    custom_recurrence JSONB,
    CONSTRAINT chk_scheduled_transactions_kind_exclusive CHECK (
        NOT (is_transfer = TRUE AND is_investment = TRUE)
    ),
    CONSTRAINT chk_scheduled_reminder_days_before CHECK (
        reminder_days_before IS NULL OR (reminder_days_before BETWEEN 0 AND 366)
    )
);

CREATE INDEX idx_scheduled_transactions_user ON scheduled_transactions(user_id);
CREATE INDEX idx_scheduled_transactions_next_due ON scheduled_transactions(next_due_date);
CREATE INDEX idx_scheduled_transactions_active ON scheduled_transactions(is_active);
CREATE INDEX idx_scheduled_transactions_transfer_account ON scheduled_transactions(transfer_account_id);
CREATE INDEX idx_scheduled_transactions_inv_security ON scheduled_transactions(investment_security_id) WHERE investment_security_id IS NOT NULL;

-- Scheduled Transaction Splits
CREATE TABLE scheduled_transaction_splits (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    scheduled_transaction_id UUID NOT NULL REFERENCES scheduled_transactions(id) ON DELETE CASCADE,
    kind VARCHAR(20) NOT NULL DEFAULT 'category', -- 'category', 'transfer', or 'investment'
    category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    transfer_account_id UUID REFERENCES accounts(id) ON DELETE CASCADE, -- target account for transfer splits
    amount NUMERIC(24, 8) NOT NULL,
    memo TEXT,
    -- Investment-split fields (populated when kind='investment'):
    investment_action VARCHAR(50),
    investment_security_id UUID REFERENCES securities(id),
    investment_quantity NUMERIC(20, 8),
    investment_price NUMERIC(24, 10),
    investment_commission NUMERIC(24, 8),
    investment_exchange_rate NUMERIC(20, 10),
    -- Currency pair the stored FX rate was resolved for (issue #1167); see the
    -- matching columns on scheduled_transactions.
    investment_exchange_rate_from_currency VARCHAR(3),
    investment_exchange_rate_to_currency VARCHAR(3),
    -- See the matching column on scheduled_transactions.
    investment_income_category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    -- The brokerage account the line trades in; NULL means the brokerage half
    -- linked to the schedule's own investment cash account.
    investment_brokerage_account_id UUID REFERENCES accounts(id),
    CONSTRAINT chk_scheduled_split_kind_exclusive CHECK (
        (kind = 'category'   AND transfer_account_id IS NULL AND investment_action IS NULL) OR
        (kind = 'transfer'   AND transfer_account_id IS NOT NULL AND investment_action IS NULL) OR
        (kind = 'investment' AND category_id IS NULL AND transfer_account_id IS NULL AND investment_action IS NOT NULL)
    )
);

CREATE INDEX idx_scheduled_transaction_splits_scheduled ON scheduled_transaction_splits(scheduled_transaction_id);
CREATE INDEX idx_scheduled_transaction_splits_category ON scheduled_transaction_splits(category_id);
CREATE INDEX idx_scheduled_transaction_splits_transfer_account ON scheduled_transaction_splits(transfer_account_id);
CREATE INDEX idx_scheduled_transaction_splits_inv_security ON scheduled_transaction_splits(investment_security_id);
CREATE INDEX idx_scheduled_transaction_splits_inv_brokerage
    ON scheduled_transaction_splits(investment_brokerage_account_id)
    WHERE investment_brokerage_account_id IS NOT NULL;
CREATE INDEX idx_scheduled_transactions_inv_income_category
    ON scheduled_transactions(investment_income_category_id)
    WHERE investment_income_category_id IS NOT NULL;
CREATE INDEX idx_scheduled_transaction_splits_inv_income_category
    ON scheduled_transaction_splits(investment_income_category_id)
    WHERE investment_income_category_id IS NOT NULL;

-- Template charge lines of a scheduled investment trade
-- (docs/specs/investment-charges.md 2.4): what the trade posts as its charge
-- lines. investment_commission on the schedule, or on its split line, is their
-- sum. Owned by the schedule and, for an investment line of a scheduled split,
-- also by that line.
CREATE TABLE scheduled_investment_charges (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scheduled_transaction_id UUID NOT NULL REFERENCES scheduled_transactions(id) ON DELETE CASCADE,
    -- Set for an investment line of a scheduled split; NULL for the schedule's own trade.
    scheduled_transaction_split_id UUID REFERENCES scheduled_transaction_splits(id) ON DELETE CASCADE,
    kind VARCHAR(10) NOT NULL,
    -- In the security's currency, the unit investment_commission is in.
    amount NUMERIC(24,8) NOT NULL,
    category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    memo VARCHAR(255),
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_scheduled_investment_charges_kind CHECK (kind IN ('FEE', 'TAX')),
    CONSTRAINT chk_scheduled_investment_charges_amount CHECK (amount >= 0)
);

CREATE INDEX idx_scheduled_investment_charges_scheduled
    ON scheduled_investment_charges(scheduled_transaction_id);
CREATE INDEX idx_scheduled_investment_charges_split
    ON scheduled_investment_charges(scheduled_transaction_split_id)
    WHERE scheduled_transaction_split_id IS NOT NULL;
CREATE INDEX idx_scheduled_investment_charges_user
    ON scheduled_investment_charges(user_id);
CREATE INDEX idx_scheduled_investment_charges_category
    ON scheduled_investment_charges(category_id);

-- Scheduled Transaction Split Tags (many-to-many)
CREATE TABLE scheduled_transaction_split_tags (
    scheduled_transaction_split_id UUID NOT NULL REFERENCES scheduled_transaction_splits(id) ON DELETE CASCADE,
    tag_id UUID NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (scheduled_transaction_split_id, tag_id)
);

CREATE INDEX idx_scheduled_transaction_split_tags_tag ON scheduled_transaction_split_tags(tag_id);
CREATE INDEX idx_scheduled_transaction_split_tags_split ON scheduled_transaction_split_tags(scheduled_transaction_split_id);

-- Add deferred foreign keys for loan accounts (after categories and scheduled_transactions tables exist)
ALTER TABLE accounts ADD CONSTRAINT fk_accounts_principal_category
    FOREIGN KEY (principal_category_id) REFERENCES categories(id) ON DELETE SET NULL;
ALTER TABLE accounts ADD CONSTRAINT fk_accounts_interest_category
    FOREIGN KEY (interest_category_id) REFERENCES categories(id) ON DELETE SET NULL;
ALTER TABLE accounts ADD CONSTRAINT fk_accounts_overpayment_category
    FOREIGN KEY (overpayment_category_id) REFERENCES categories(id) ON DELETE SET NULL;
ALTER TABLE accounts ADD CONSTRAINT fk_accounts_overpayment_payee
    FOREIGN KEY (overpayment_payee_id) REFERENCES payees(id) ON DELETE SET NULL;
ALTER TABLE accounts ADD CONSTRAINT fk_accounts_scheduled_transaction
    FOREIGN KEY (scheduled_transaction_id) REFERENCES scheduled_transactions(id) ON DELETE SET NULL;
ALTER TABLE accounts ADD CONSTRAINT fk_accounts_asset_category
    FOREIGN KEY (asset_category_id) REFERENCES categories(id) ON DELETE SET NULL;
ALTER TABLE accounts ADD CONSTRAINT fk_accounts_institution
    FOREIGN KEY (institution_id) REFERENCES institutions(id) ON DELETE SET NULL;
ALTER TABLE accounts ADD CONSTRAINT fk_accounts_linked_loan_account
    FOREIGN KEY (linked_loan_account_id) REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE accounts ADD CONSTRAINT fk_accounts_payment_matching_rule
    FOREIGN KEY (payment_matching_rule_id) REFERENCES transaction_rules(id) ON DELETE SET NULL;

-- Scheduled Transaction Overrides (for modifying individual occurrences)
CREATE TABLE scheduled_transaction_overrides (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    scheduled_transaction_id UUID NOT NULL REFERENCES scheduled_transactions(id) ON DELETE CASCADE,
    original_date DATE NOT NULL, -- The original calculated occurrence date this override replaces
    override_date DATE NOT NULL, -- The actual date for this occurrence (may differ if date was changed)
    amount NUMERIC(24, 8),
    category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    description TEXT,
    is_split BOOLEAN,
    splits JSONB, -- JSON array of split overrides: [{categoryId, amount, memo}]
    -- Per-occurrence investment overrides (BUY/SELL/REINVEST etc.); NULL means "use base value"
    investment_quantity NUMERIC(20, 8),
    investment_price NUMERIC(24, 10),
    investment_total_amount NUMERIC(24, 8),
    -- This occurrence's auto-post choice: NULL follows the schedule's auto_post,
    -- TRUE posts it automatically, FALSE leaves it for manual posting.
    auto_post BOOLEAN,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    -- An acting delegate wrote this override last (INV-RULE-001): the
    -- occurrence's automatic posting skips the owner's structural rules.
    written_by_delegate BOOLEAN NOT NULL DEFAULT false,
    -- An occurrence's IDENTITY is its recurrence slot, so that is what is
    -- unique: `override_date` is the day the occurrence was moved TO, an
    -- attribute of the override rather than its name. Keyed on override_date
    -- (migration 168) this permitted two overrides for one slot -- the posting
    -- then used whichever row the reader's map happened to keep -- and refused
    -- two different occurrences moved onto the same day, which is legitimate.
    CONSTRAINT uq_sched_txn_overrides_occurrence
        UNIQUE (scheduled_transaction_id, original_date)
);

CREATE INDEX idx_sched_txn_overrides_sched_txn_id ON scheduled_transaction_overrides(scheduled_transaction_id);
CREATE INDEX idx_sched_txn_overrides_date ON scheduled_transaction_overrides(override_date);
-- The override-due predicates every occurrence read runs are
-- `(scheduled_transaction_id, override_date)`. Migration 166 retired the unique
-- constraint that used to supply this index as a side effect of its own; it is
-- declared explicitly now so nothing depends on a constraint for a lookup.
CREATE INDEX idx_sched_txn_overrides_sched_txn_override_date ON scheduled_transaction_overrides(scheduled_transaction_id, override_date);

COMMENT ON COLUMN scheduled_transaction_overrides.auto_post IS
  'This occurrence''s auto-post choice: NULL follows the schedule, TRUE posts it automatically, FALSE leaves it for manual posting.';

-- Posted occurrences (migration 140). The occurrence -- not the schedule -- is
-- the thing that must happen once, and this unique key is its name. Manual and
-- automatic posting both insert it inside the same transaction as the money they
-- create, so the key arbitrates between two replicas, a manual post racing the
-- cron, and a retry after a crash. original_due_date is the schedule's own
-- next_due_date at posting time, not posted_date, which an override moves.
CREATE TABLE scheduled_transaction_postings (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    scheduled_transaction_id UUID NOT NULL REFERENCES scheduled_transactions(id) ON DELETE CASCADE,
    original_due_date DATE NOT NULL,
    posted_date DATE NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- The settlement claim (docs/specs/loan-installment-settlement.md 5.2): the
    -- transaction that paid the occurrence, who claimed it, the rule that did,
    -- and the priced breakdown a rule booked.
    transaction_id UUID NULL REFERENCES transactions(id) ON DELETE CASCADE,
    source VARCHAR(16) NOT NULL DEFAULT 'post',
    rule_id UUID NULL REFERENCES transaction_rules(id) ON DELETE SET NULL,
    pricing JSONB NULL,
    CONSTRAINT chk_stp_source CHECK (source IN ('post', 'rule')),
    CONSTRAINT chk_stp_rule_claim_transaction
        CHECK (source = 'post' OR transaction_id IS NOT NULL)
);

CREATE UNIQUE INDEX idx_stp_occurrence
    ON scheduled_transaction_postings(scheduled_transaction_id, original_due_date);
CREATE UNIQUE INDEX idx_stp_transaction
    ON scheduled_transaction_postings(transaction_id)
    WHERE transaction_id IS NOT NULL;

-- Security documents: factsheet, KIID, prospectus, annual report, tax slip,
-- research. Real columns rather than a JSONB blob so the type, name, date and
-- address are all sortable (discussion #964). Linked documents only for now;
-- uploads need the attachments table generalised beyond transactions first.
CREATE TABLE security_documents (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    security_id UUID NOT NULL REFERENCES securities(id) ON DELETE CASCADE,
    document_type VARCHAR(30) NOT NULL DEFAULT 'OTHER',
    name VARCHAR(255) NOT NULL,
    document_date DATE,             -- the date on the document, not when it was added
    url VARCHAR(2048) NOT NULL,
    notes TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT security_documents_type_check
      CHECK (document_type IN (
        'FACTSHEET','KIID','PROSPECTUS','ANNUAL_REPORT',
        'SEMI_ANNUAL_REPORT','TAX','RESEARCH','OTHER'
      ))
);

CREATE INDEX idx_security_documents_security
  ON security_documents(security_id, document_date DESC NULLS LAST);
CREATE INDEX idx_security_documents_user ON security_documents(user_id);

-- The split history of a security (docs/specs/security-split-history.md): a
-- record of the stock splits it had, which changes no holding and no cost
-- basis. A split that multiplies a position is an investment transaction with
-- action SPLIT. The ratio is kept as the two numbers that were announced.
CREATE TABLE security_splits (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    security_id UUID NOT NULL REFERENCES securities(id) ON DELETE CASCADE,
    split_date DATE NOT NULL,
    new_shares NUMERIC(20, 8) NOT NULL,
    old_shares NUMERIC(20, 8) NOT NULL,
    source VARCHAR(20) NOT NULL DEFAULT 'MANUAL',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_security_splits_security_date UNIQUE (security_id, split_date),
    CONSTRAINT security_splits_shares_check CHECK (new_shares > 0 AND old_shares > 0),
    CONSTRAINT security_splits_source_check CHECK (source IN ('MANUAL', 'MICROSOFT_MONEY'))
);

CREATE INDEX idx_security_splits_user ON security_splits(user_id);

-- The contract terms of a GIC or other term deposit
-- (docs/specs/term-deposits.md section 4), held as a security or as an account
-- of its own. Every term is optional and NULL is "not known". A renewal is a
-- new row naming the one before it. Nothing computed is stored.
CREATE TABLE term_deposits (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    security_id UUID REFERENCES securities(id) ON DELETE CASCADE,
    account_id UUID REFERENCES accounts(id) ON DELETE CASCADE,
    previous_id UUID REFERENCES term_deposits(id) ON DELETE SET NULL, -- the term this one renews
    contract_number VARCHAR(100),
    principal NUMERIC(24, 8),       -- account-held only; a security's comes from its ledger
    closed_on DATE,                 -- account-held only; the day it was paid out or renewed
    annual_rate NUMERIC(8, 4),      -- percent: 3.3000 is 3.3%
    issue_date DATE,                -- first day that earns interest
    maturity_date DATE,             -- this day earns nothing
    payment_frequency VARCHAR(12),
    payment_day VARCHAR(10),
    compounding VARCHAR(12),
    day_count VARCHAR(16),          -- NULL is "not stated"
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_term_deposits_security UNIQUE (security_id),
    CONSTRAINT term_deposits_source_check
        CHECK ((security_id IS NULL) <> (account_id IS NULL)),
    CONSTRAINT term_deposits_account_only_check
        CHECK (account_id IS NOT NULL OR (principal IS NULL AND closed_on IS NULL)),
    CONSTRAINT term_deposits_previous_check CHECK (previous_id <> id),
    CONSTRAINT term_deposits_principal_check CHECK (principal > 0),
    CONSTRAINT term_deposits_annual_rate_check
        CHECK (annual_rate >= 0 AND annual_rate <= 1000),
    CONSTRAINT term_deposits_dates_check CHECK (maturity_date > issue_date),
    CONSTRAINT term_deposits_closed_on_check CHECK (closed_on >= issue_date),
    CONSTRAINT term_deposits_payment_frequency_check
        CHECK (payment_frequency IN ('MONTHLY', 'QUARTERLY', 'SEMI_ANNUAL', 'ANNUAL', 'AT_MATURITY')),
    CONSTRAINT term_deposits_payment_day_check
        CHECK (payment_day IN ('ISSUE_DAY', 'MONTH_END')),
    CONSTRAINT term_deposits_compounding_check
        CHECK (compounding IN ('NONE', 'MONTHLY', 'QUARTERLY', 'SEMI_ANNUAL', 'ANNUAL')),
    CONSTRAINT term_deposits_day_count_check
        CHECK (day_count IN ('ACTUAL_365_366', 'ACTUAL_365', 'ACTUAL_360', 'THIRTY_360'))
);

CREATE INDEX idx_term_deposits_user ON term_deposits(user_id);
CREATE INDEX idx_term_deposits_account ON term_deposits(account_id);
CREATE INDEX idx_term_deposits_previous ON term_deposits(previous_id);

-- Security Prices (historical)
CREATE TABLE security_prices (
    id BIGSERIAL PRIMARY KEY,
    security_id UUID NOT NULL REFERENCES securities(id) ON DELETE CASCADE,
    price_date DATE NOT NULL,
    open_price NUMERIC(24, 10),
    high_price NUMERIC(24, 10),
    low_price NUMERIC(24, 10),
    close_price NUMERIC(24, 10) NOT NULL,
    adjusted_close NUMERIC(24, 10),
    volume BIGINT,
    source VARCHAR(50), -- yahoo_finance, msn_finance, manual, bond_engine (a bond-linked security's engine price), or transaction action (buy, sell, reinvest, transfer_in, transfer_out)
    quoted_at TIMESTAMPTZ, -- instant the provider says the quote was struck; NULL for manual/transaction-derived rows
    refreshed_at TIMESTAMPTZ, -- instant a provider refresh last wrote this row; NULL for manual/transaction-derived rows
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(security_id, price_date)
);

CREATE INDEX idx_security_prices_security ON security_prices(security_id);
CREATE INDEX idx_security_prices_date ON security_prices(price_date DESC);

-- Market Index Prices (global reference data, like exchange_rates)
--
-- An index has no owner and nobody holds units of it, so it is not a security:
-- one S&P 500 close serves the whole deployment. index_code is the app's own
-- stable key (backend/src/securities/market-indexes.ts), not the provider's
-- spelling, so changing provider is not a data migration.
CREATE TABLE market_index_prices (
    id BIGSERIAL PRIMARY KEY,
    index_code VARCHAR(32) NOT NULL,
    price_date DATE NOT NULL,
    close_price NUMERIC(24, 10) NOT NULL,
    adjusted_close NUMERIC(24, 10),
    source VARCHAR(50) NOT NULL, -- yahoo_finance
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(index_code, price_date)
);

CREATE INDEX idx_market_index_prices_code_date ON market_index_prices(index_code, price_date DESC);

-- Per-index fetch bookkeeping, so a provider that cannot serve an index is not
-- re-asked on every request.
CREATE TABLE market_index_sync (
    index_code VARCHAR(32) PRIMARY KEY,
    last_attempt_at TIMESTAMPTZ,
    last_success_at TIMESTAMPTZ,
    last_error TEXT
);

-- Sovereign bond reference data, any issuer country (docs/specs/polish-retail-bonds.md;
-- migration 20261010170817_bond_reference_tables.sql). Global reference data with
-- no owner column: one instrument's terms or one CPI print serves every account,
-- so these are RLS-exempt (see the marker block at the foot of the RLS section).
-- INV-BOND-001: terms versions and period rates are immutable against UPDATE and
-- DELETE, enforced by the row-level trigger bond_reject_mutation(). TRUNCATE fires
-- no row-level trigger and is not covered (an operator action; the integration
-- suites reset tables with it).
CREATE TABLE bond_programs (
    id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    issuer_country_code CHAR(2) NOT NULL,
    issuer_code         VARCHAR(40) NOT NULL,
    program_code        VARCHAR(40) NOT NULL,
    currency_code       VARCHAR(3) NOT NULL REFERENCES currencies(code),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (issuer_country_code, issuer_code, program_code)
);

CREATE TABLE bond_instruments (
    id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    issuer_country_code CHAR(2) NOT NULL,
    issuer_code         VARCHAR(40) NOT NULL,
    program_code        VARCHAR(40) NOT NULL,
    bond_program_id     UUID NOT NULL REFERENCES bond_programs(id) ON DELETE RESTRICT,
    series_code         VARCHAR(40) NOT NULL,
    currency_code       VARCHAR(3) NOT NULL REFERENCES currencies(code),
    marketability       VARCHAR(30) NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (issuer_country_code, issuer_code, series_code)
);

CREATE TABLE bond_terms_versions (
    bond_instrument_id UUID NOT NULL REFERENCES bond_instruments(id) ON DELETE RESTRICT,
    version            INTEGER NOT NULL CHECK (version >= 1),
    terms              JSONB NOT NULL,
    content_hash       VARCHAR(64) NOT NULL,
    source_url         TEXT NOT NULL,
    published_at       DATE,
    retrieved_at       TIMESTAMPTZ NOT NULL,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (bond_instrument_id, version)
);

CREATE TABLE bond_period_rates (
    bond_instrument_id UUID NOT NULL REFERENCES bond_instruments(id) ON DELETE RESTRICT,
    period_number      INTEGER NOT NULL CHECK (period_number >= 1),
    annual_rate        NUMERIC(20, 10) NOT NULL,
    source_url         TEXT NOT NULL,
    retrieved_at       TIMESTAMPTZ NOT NULL,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (bond_instrument_id, period_number)
);

CREATE TABLE benchmark_series (
    code            VARCHAR(40) PRIMARY KEY,
    kind            VARCHAR(10) NOT NULL CHECK (kind IN ('STEP', 'MONTHLY')),
    publisher       VARCHAR(40) NOT NULL,
    source_url      TEXT NOT NULL,
    unit            VARCHAR(20) NOT NULL,
    covered_through DATE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE benchmark_values (
    benchmark_code   VARCHAR(40) NOT NULL REFERENCES benchmark_series(code) ON DELETE RESTRICT,
    observation_date DATE NOT NULL,
    value            NUMERIC(20, 10) NOT NULL,
    published_on     DATE,
    source_url       TEXT NOT NULL,
    retrieved_at     TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (benchmark_code, observation_date)
);

-- A security's link to a bond program. Declared here because securities is
-- created before the bond tables (a transaction's link to a series follows
-- investment_transactions below). RESTRICT: a program or a series is never deleted from
-- under a row that points at it.
ALTER TABLE securities
    ADD CONSTRAINT fk_securities_bond_program
    FOREIGN KEY (bond_program_id) REFERENCES bond_programs(id) ON DELETE RESTRICT;

CREATE OR REPLACE FUNCTION bond_reject_mutation() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION
      '% rows are immutable once written (INV-BOND-001); % is refused. Publish a new version instead.',
      TG_TABLE_NAME, TG_OP
      USING ERRCODE = 'raise_exception';
END;
$$;

CREATE TRIGGER trg_bond_programs_immutable
    BEFORE UPDATE OR DELETE ON bond_programs
    FOR EACH ROW EXECUTE FUNCTION bond_reject_mutation();

CREATE TRIGGER trg_bond_instruments_immutable
    BEFORE UPDATE OR DELETE ON bond_instruments
    FOR EACH ROW EXECUTE FUNCTION bond_reject_mutation();

CREATE TRIGGER trg_bond_terms_versions_immutable
    BEFORE UPDATE OR DELETE ON bond_terms_versions
    FOR EACH ROW EXECUTE FUNCTION bond_reject_mutation();

CREATE TRIGGER trg_bond_period_rates_immutable
    BEFORE UPDATE OR DELETE ON bond_period_rates
    FOR EACH ROW EXECUTE FUNCTION bond_reject_mutation();

-- The upstream release check's answer, as one row. Held on the deployment
-- rather than in a field per process: two replicas answering /updates from two
-- caches disagree about whether an update exists, and a restart re-asks GitHub,
-- whose unauthenticated rate limit is per IP and shared by every replica behind
-- one egress address. The row is also the claim -- the refresh stamps
-- checked_at only when the stored one is older than the window, and only the
-- statement that stamped it calls GitHub. Singleton, no owner column, so
-- RLS-exempt (see the marker block at the foot of the RLS section).
CREATE TABLE update_check_state (
    id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
    -- When GitHub was last ASKED. A failed check still holds the window, or an
    -- unreachable provider turns every tick on every replica into a request.
    checked_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    latest_version TEXT,
    release_url TEXT,
    release_name TEXT,
    published_at TIMESTAMPTZ,
    last_error TEXT
);

-- Deployment-wide leases for the jobs one replica should run per tick: the three
-- outbound market-data fetches (exchange rates, security prices, market indexes)
-- and the attachment relocation pass that follows a storage-provider switch.
-- Each fires on every replica; the writes underneath converge whoever runs them
-- (idempotent upserts; per-row, locked and keyed by attachment id for the
-- relocation), so what a second replica duplicates is the cost and not the
-- result. A lease rather than a permanent claim,
-- because this is a cost control and a crashed holder must never block the next
-- tick: lease_until is shorter than the cron interval. lease_token identifies
-- the holder, so a worker delayed past its own expiry cannot release a lease
-- another replica has retaken.
--
-- Distinct from market_index_sync, which keeps its own per-index attempt
-- cooldown: that decides how often ONE index is worth re-asking for, this
-- decides which replica asks at all. Deployment-wide state with no owner
-- column, so RLS-exempt -- see the marker block at the foot of the RLS section.
CREATE TABLE fetch_sync (
    job TEXT PRIMARY KEY,
    lease_until TIMESTAMPTZ,
    lease_token UUID,
    last_success_at TIMESTAMPTZ,
    last_error TEXT,
    progress JSONB
);

-- Outbound market-data provider availability, and what has already been said
-- about it by email. The in-process circuit breaker decides whether to call
-- out; this row is what survives a restart (an outage that restarts the
-- container must not reset the clock the alert gate reads) and what serializes
-- the alert across replicas via a conditional UPDATE on the notification
-- columns. See backend/src/provider-health/ and docs/specs/provider-outage-alerts.md.
CREATE TABLE provider_health (
    provider VARCHAR(64) PRIMARY KEY,
    state VARCHAR(16) NOT NULL DEFAULT 'up',
    recent_failures INTEGER NOT NULL DEFAULT 0,
    outage_started_at TIMESTAMPTZ,
    last_failure_at TIMESTAMPTZ,
    last_failure_reason TEXT,
    last_success_at TIMESTAMPTZ,
    outage_notified_at TIMESTAMPTZ,
    last_notified_at TIMESTAMPTZ,
    CONSTRAINT provider_health_state_check CHECK (state IN ('up', 'down'))
);

CREATE INDEX idx_provider_health_down ON provider_health (provider) WHERE state = 'down';

-- Investment Holdings
CREATE TABLE holdings (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    security_id UUID NOT NULL REFERENCES securities(id),
    quantity NUMERIC(20, 8) NOT NULL DEFAULT 0,
    average_cost NUMERIC(24, 10), -- average cost per unit
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(account_id, security_id)
);

CREATE INDEX idx_holdings_account ON holdings(account_id);
CREATE INDEX idx_holdings_security ON holdings(security_id);

-- Investment Transactions
CREATE TYPE investment_action AS ENUM (
    'BUY',
    'SELL',
    'DIVIDEND',
    'INTEREST',
    'CAPITAL_GAIN',
    'SPLIT',
    'TRANSFER_IN',
    'TRANSFER_OUT',
    'REINVEST',
    'ADD_SHARES',
    'REMOVE_SHARES',
    -- Money's full distribution vocabulary (issue #1149, migration 158). Each
    -- is a refinement of a base action: same share/cash behaviour, distinct
    -- income kind for tax reporting.
    'REINVEST_INTEREST',
    'REINVEST_CAPITAL_GAIN_SHORT',
    'REINVEST_CAPITAL_GAIN_LONG',
    'CAPITAL_GAIN_SHORT',
    'CAPITAL_GAIN_LONG',
    'REDEEM',
    -- Return of capital (issue #1800): cash in like a dividend, no shares, and
    -- the amount reduces the position's cost basis instead of counting as income.
    'RETURN_OF_CAPITAL',
    -- The rest of Money's activities (issue #2975,
    -- docs/specs/money-investment-activities.md): short sale and cover,
    -- medium-term gains, other income and expense, and the option events.
    'SHORT_SELL',
    'BUY_TO_COVER',
    'CAPITAL_GAIN_MEDIUM',
    'REINVEST_CAPITAL_GAIN_MEDIUM',
    'MISC_INCOME',
    'MISC_EXPENSE',
    'OPTION_GRANT',
    'OPTION_VEST',
    'OPTION_EXERCISE',
    'OPTION_EXPIRE',
    -- Traded option trades (issue #3166, docs/specs/stock-options.md 6.2):
    -- refinements of BUY, SELL, SHORT_SELL and BUY_TO_COVER.
    'BUY_TO_OPEN',
    'SELL_TO_CLOSE',
    'SELL_TO_OPEN',
    'BUY_TO_CLOSE',
    -- Expiry of a traded option (docs/specs/stock-options.md 6.2, SO-2): closes
    -- the whole position at zero; no cash, no charges.
    'EXPIRATION',
    -- Exercise of a long and assignment of a written traded option
    -- (docs/specs/stock-options.md 6.2, 6.3, SO-3): close units of the option
    -- and write a linked BUY or SELL of the underlying at the strike, which
    -- carries the cash and the charges.
    'EXERCISE',
    'ASSIGNMENT',
    'ADJUST_COST_BASIS'
);

CREATE TABLE investment_transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    transaction_id UUID REFERENCES transactions(id) ON DELETE SET NULL,
    transaction_split_id UUID REFERENCES transaction_splits(id) ON DELETE CASCADE, -- when embedded inside a split transaction
    linked_transaction_id UUID REFERENCES investment_transactions(id) ON DELETE SET NULL, -- links the two legs of a security transfer (TRANSFER_OUT <-> TRANSFER_IN); of a traded option exercise (EXERCISE/ASSIGNMENT <-> its stock BUY/SELL); of an employee option exercise (each BUY/SELL/MISC_EXPENSE leg -> its OPTION_EXERCISE, which links to the BUY); and of a trade and its accrued interest (REDEEM/BUY/SELL <-> INTEREST). A link alone does not make a stock leg: exercise_leg does
    security_id UUID REFERENCES securities(id),
    funding_account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
    action investment_action NOT NULL,
    transaction_date DATE NOT NULL,
    quantity NUMERIC(20, 8),
    price NUMERIC(24, 10),
    commission NUMERIC(24, 8) DEFAULT 0,
    total_amount NUMERIC(24, 8) NOT NULL,
    exchange_rate NUMERIC(20, 10) NOT NULL DEFAULT 1,
    description TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'UNRECONCILED', -- 'UNRECONCILED', 'CLEARED', 'RECONCILED', 'VOID'
    bond_instrument_id UUID, -- the bond series a share-moving row of a program-linked security acts on (FK added with the bond tables below)
    income_category_id UUID REFERENCES categories(id) ON DELETE SET NULL, -- the Income category a distribution's gross is reported under (docs/specs/investment-charges.md)
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    basis_adjustment NUMERIC(24, 8), -- on a stock leg (exercise_leg): the option basis or credit it carries into the cost or proceeds, NULL there meaning unknown; on an employee exercise's BUY the NSO spread (docs/specs/stock-options.md 6.3); on an ADJUST_COST_BASIS: the signed change of the position's cost, in the security's currency (docs/specs/adjust-cost-basis.md)
    exercise_leg BOOLEAN NOT NULL DEFAULT false, -- a leg an option exercise or assignment wrote; decides a stock leg, never the link alone
    recorded_price_currency VARCHAR(3) -- the currency price was in before the security moved to another; no foreign key, only compared
);

COMMENT ON COLUMN investment_transactions.exercise_leg IS
  'A leg an option exercise or assignment wrote: the BUY or SELL of the underlying linked to an EXERCISE, ASSIGNMENT or OPTION_EXERCISE, or the sell-to-cover MISC_EXPENSE linked to an OPTION_EXERCISE. The only source of truth for a stock leg (docs/specs/stock-options.md 6.3).';

COMMENT ON COLUMN investment_transactions.recorded_price_currency IS
  'The currency price was in before its security moved to another one: written on the trades priced in it by the edit, undo or redo that changes the security''s currency. NULL means no such change: the currency is read off the rate and the settlement currency (INV-PRICE-001).';

CREATE INDEX idx_investment_transactions_user ON investment_transactions(user_id);
CREATE INDEX idx_investment_transactions_income_category ON investment_transactions(income_category_id) WHERE income_category_id IS NOT NULL;
CREATE INDEX idx_investment_transactions_status ON investment_transactions(status);
CREATE INDEX idx_investment_transactions_account ON investment_transactions(account_id);
CREATE INDEX idx_investment_transactions_security ON investment_transactions(security_id);
CREATE INDEX idx_investment_transactions_date ON investment_transactions(transaction_date DESC);
CREATE INDEX idx_investment_transactions_transaction ON investment_transactions(transaction_id);
CREATE INDEX idx_investment_transactions_split_id ON investment_transactions(transaction_split_id);
CREATE INDEX idx_investment_transactions_linked ON investment_transactions(linked_transaction_id);
CREATE INDEX idx_investment_transactions_bond_instrument ON investment_transactions(bond_instrument_id) WHERE bond_instrument_id IS NOT NULL;
ALTER TABLE email_receipts ADD CONSTRAINT fk_email_receipts_investment_transaction
    FOREIGN KEY (investment_transaction_id) REFERENCES investment_transactions(id) ON DELETE SET NULL;
-- A share-moving row's series (bond-program-securities.md 2.3); RESTRICT keeps a
-- series from being deleted from under a row that names it.
ALTER TABLE investment_transactions
    ADD CONSTRAINT fk_investment_transactions_bond_instrument
    FOREIGN KEY (bond_instrument_id) REFERENCES bond_instruments(id) ON DELETE RESTRICT;

-- Charge lines (docs/specs/investment-charges.md): the fees and taxes of one
-- investment transaction. investment_transactions.commission is their sum
-- (INV-CHARGE-001, the deferred trigger below the category type triggers).
CREATE TABLE investment_transaction_charges (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    investment_transaction_id UUID NOT NULL REFERENCES investment_transactions(id) ON DELETE CASCADE,
    kind VARCHAR(10) NOT NULL,
    -- In the security's currency, the unit investment_transactions.commission is in.
    amount NUMERIC(24,8) NOT NULL,
    category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    memo VARCHAR(255),
    sort_order INTEGER NOT NULL DEFAULT 0,
    -- Set only by migration 20261201213205_investment_charges.sql; cleared by the next write that states the row's lines.
    needs_review BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_investment_transaction_charges_kind CHECK (kind IN ('FEE', 'TAX')),
    CONSTRAINT chk_investment_transaction_charges_amount CHECK (amount >= 0)
);

CREATE INDEX idx_investment_transaction_charges_transaction
    ON investment_transaction_charges(investment_transaction_id);
CREATE INDEX idx_investment_transaction_charges_user
    ON investment_transaction_charges(user_id);
CREATE INDEX idx_investment_transaction_charges_category
    ON investment_transaction_charges(category_id);

-- User Preferences
CREATE TABLE user_preferences (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    default_currency VARCHAR(3) REFERENCES currencies(code),
    date_format VARCHAR(20) DEFAULT 'YYYY-MM-DD',
    number_format VARCHAR(20) DEFAULT 'en-US',
    theme VARCHAR(20) DEFAULT 'light',
    color_theme VARCHAR(20) NOT NULL DEFAULT 'default',
    ui_style VARCHAR(20) NOT NULL DEFAULT 'standard',
    timezone VARCHAR(50) DEFAULT 'browser',
    notification_email BOOLEAN DEFAULT true,
    two_factor_enabled BOOLEAN DEFAULT false,
    getting_started_dismissed BOOLEAN DEFAULT false,
    week_starts_on SMALLINT DEFAULT 1,
    budget_digest_enabled BOOLEAN DEFAULT true,
    budget_digest_day VARCHAR(10) DEFAULT 'MONDAY',
    favourite_report_ids TEXT[] DEFAULT '{}',
    dashboard_widgets TEXT[] DEFAULT '{}', -- ordered visible dashboard widget ids; empty = default layout
    dashboard_widget_config JSONB NOT NULL DEFAULT '{}', -- per-widget settings (timeframe, accounts, chart type), keyed by widget id
    hidden_table_columns JSONB NOT NULL DEFAULT '{}', -- hidden column ids, keyed by table kind: transactions, investmentHoldings, investmentRegister
    view_defaults JSONB NOT NULL DEFAULT '{}', -- account-level defaults for browser-local view settings (density, hideRegisterYear, widgetsCollapsed, chartCollapsed, accountOpenTarget)
    show_created_at BOOLEAN DEFAULT false,
    time_format VARCHAR(10) DEFAULT '24h',
    preferred_exchanges TEXT[] DEFAULT '{}',
    dismissed_update_version VARCHAR(50),
    last_seen_version VARCHAR(50), -- version whose "What's New" notes the user acknowledged (Don't show this again)
    show_whats_new BOOLEAN DEFAULT true, -- settings kill-switch for the What's New auto-popup
    tour_progress JSONB NOT NULL DEFAULT '{}', -- guided-tour completion, keyed by opaque tour id: { status, version?, updatedAt }
    default_quote_provider VARCHAR(20) NOT NULL DEFAULT 'yahoo',
    recent_transactions_limit SMALLINT NOT NULL DEFAULT 5,
    ai_bubble_enabled BOOLEAN DEFAULT false, -- opt-in app-wide floating AI chat bubble
    ai_trivia_enabled BOOLEAN DEFAULT true, -- the trivia line beside the dashboard greeting
    lock_reconciled_transactions BOOLEAN NOT NULL DEFAULT false, -- strict mode: refuse any alteration of a RECONCILED transaction
    payee_contact_lookup_enabled BOOLEAN NOT NULL DEFAULT false, -- opt-in: look up a new payee's website/address/email/phone through the user's AI provider
    investment_description_as_cash_payee BOOLEAN NOT NULL DEFAULT false, -- opt-in: a linked investment cash row's payee is the investment row's description
    language VARCHAR(10) NOT NULL DEFAULT 'en', -- UI language; ISO 639-1 or BCP 47 tag matched against SUPPORTED_LOCALES
    last_client_timezone VARCHAR(64), -- Most recently reported X-Client-Timezone, used by cron jobs when timezone='browser'
    default_map_provider VARCHAR(20) NOT NULL DEFAULT 'device', -- which map service an address link opens; 'device' means decide from the platform
    tax_year_start_month SMALLINT NOT NULL DEFAULT 1, -- the tax year starts on this month and day (category-tax-groups section 4)
    tax_year_start_day SMALLINT NOT NULL DEFAULT 1, -- clamped to the month's length by the reader
    bank_sync_time VARCHAR(5), -- HH:MM in the owner's time zone the daily bank sync runs at; NULL = 05:17 UTC
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT user_preferences_default_quote_provider_check
      CHECK (default_quote_provider IN ('yahoo','msn','lse','deutsche_boerse')),
    CONSTRAINT user_preferences_recent_transactions_limit_check
      CHECK (recent_transactions_limit BETWEEN 1 AND 20),
    CONSTRAINT user_preferences_default_map_provider_check
      CHECK (default_map_provider IN ('device','openstreetmap','google','apple','bing','waze')),
    CONSTRAINT user_preferences_tax_year_start_month_check
      CHECK (tax_year_start_month BETWEEN 1 AND 12),
    CONSTRAINT user_preferences_tax_year_start_day_check
      CHECK (tax_year_start_day BETWEEN 1 AND 31),
    CONSTRAINT user_preferences_bank_sync_time_check
      CHECK (bank_sync_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);

-- Auto Backup Settings (per-user configuration for automatic backups to a folder)
CREATE TABLE auto_backup_settings (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    enabled BOOLEAN NOT NULL DEFAULT false,
    folder_path VARCHAR(1024) NOT NULL DEFAULT '',
    frequency VARCHAR(20) NOT NULL DEFAULT 'daily',
    backup_time VARCHAR(5) NOT NULL DEFAULT '02:00',
    timezone VARCHAR(100) NOT NULL DEFAULT 'UTC',
    retention_daily SMALLINT NOT NULL DEFAULT 7,
    retention_weekly SMALLINT NOT NULL DEFAULT 4,
    retention_monthly SMALLINT NOT NULL DEFAULT 6,
    last_backup_at TIMESTAMP,
    last_backup_status VARCHAR(20),
    last_backup_error VARCHAR(1024),
    next_backup_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- The deployment's automatic-backup policy, as one row: the schedule, folder
-- and retention every account is reconciled onto. It lived on the earliest
-- active administrator's auto_backup_settings row, where deactivating,
-- demoting or restoring that administrator silently rewrote a deployment-wide
-- setting. auto_backup_settings above keeps only what is one account's -- the
-- bookkeeping of its own runs, next_backup_at among it, which is also the
-- cron's claim. manual_run_claimed_at is the fan-out claim for "Back Up Every
-- Account Now", not a setting. Deployment-wide state with no owner column, so
-- RLS-exempt.
CREATE TABLE auto_backup_policy (
    id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
    enabled BOOLEAN NOT NULL DEFAULT true,
    folder_path VARCHAR(1024) NOT NULL DEFAULT '',
    frequency VARCHAR(20) NOT NULL DEFAULT 'daily',
    backup_time VARCHAR(5) NOT NULL DEFAULT '02:00',
    timezone VARCHAR(100) NOT NULL DEFAULT 'UTC',
    retention_daily SMALLINT NOT NULL DEFAULT 7,
    retention_weekly SMALLINT NOT NULL DEFAULT 4,
    retention_monthly SMALLINT NOT NULL DEFAULT 6,
    manual_run_claimed_at TIMESTAMP,
    manual_run_claim_token UUID,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Trusted Devices (for 2FA "remember this device" feature)
CREATE TABLE trusted_devices (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash VARCHAR(64) NOT NULL,
    device_name VARCHAR(255) NOT NULL,
    ip_address INET,
    user_agent_hash VARCHAR(64),
    last_used_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMP NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_trusted_devices_user ON trusted_devices(user_id);
CREATE UNIQUE INDEX idx_trusted_devices_token ON trusted_devices(token_hash);

-- Refresh Tokens (for JWT refresh token rotation with family-based replay detection)
CREATE TABLE refresh_tokens (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash VARCHAR(64) NOT NULL,
    family_id UUID NOT NULL,
    is_revoked BOOLEAN NOT NULL DEFAULT false,
    remember_me BOOLEAN NOT NULL DEFAULT false,
    expires_at TIMESTAMP NOT NULL,
    replaced_by_hash VARCHAR(64),
    acting_as_user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    delegation_id UUID,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX idx_refresh_tokens_token_hash ON refresh_tokens(token_hash);
CREATE INDEX idx_refresh_tokens_family ON refresh_tokens(family_id);
CREATE INDEX idx_refresh_tokens_expires ON refresh_tokens(expires_at);

-- OIDC destructive step-up claims (migration 155). One row per SPENT step-up
-- proof, so a proof authorises one destructive action across the whole
-- deployment rather than once per Node process: `INSERT ... ON CONFLICT DO
-- NOTHING` on the primary key is atomic, so of two concurrent restores routed to
-- two replicas exactly one inserts and the other is refused. Transient auth
-- bookkeeping with a logical five-minute lifetime (each claim opportunistically
-- sweeps rows past expiry; nothing reaps them on a schedule); excluded from
-- backups.
CREATE TABLE oidc_step_up_claims (
    jti TEXT PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL,
    claimed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX idx_oidc_step_up_claims_expires ON oidc_step_up_claims(expires_at);

-- Delegate account access (Phase 1). A user (owner) can grant another user
-- (delegate) scoped access to their data. Delegates are normal `users` rows;
-- this defines the relationship and per-account permissions. Only can_read is
-- enforced in Phase 1; the other grant columns exist for Phase 2.
CREATE TABLE account_delegates (
    id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    owner_user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    delegate_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status           VARCHAR(20) NOT NULL DEFAULT 'active', -- 'pending' | 'active' | 'revoked'
    created_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    revoked_at       TIMESTAMP,
    payees_can_create     BOOLEAN NOT NULL DEFAULT false,
    payees_can_edit       BOOLEAN NOT NULL DEFAULT false,
    payees_can_delete     BOOLEAN NOT NULL DEFAULT false,
    categories_can_create BOOLEAN NOT NULL DEFAULT false,
    categories_can_edit   BOOLEAN NOT NULL DEFAULT false,
    categories_can_delete BOOLEAN NOT NULL DEFAULT false,
    tags_can_create       BOOLEAN NOT NULL DEFAULT false,
    tags_can_edit         BOOLEAN NOT NULL DEFAULT false,
    tags_can_delete       BOOLEAN NOT NULL DEFAULT false,
    bills_can_read        BOOLEAN NOT NULL DEFAULT false,
    investments_can_read  BOOLEAN NOT NULL DEFAULT false,
    budgets_can_read      BOOLEAN NOT NULL DEFAULT false,
    reports_can_read      BOOLEAN NOT NULL DEFAULT false,
    ai_can_read           BOOLEAN NOT NULL DEFAULT false,
    warranties_can_read   BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT account_delegates_owner_delegate_unique UNIQUE (owner_user_id, delegate_user_id),
    CONSTRAINT account_delegates_no_self CHECK (owner_user_id <> delegate_user_id)
);

CREATE INDEX idx_account_delegates_delegate ON account_delegates(delegate_user_id) WHERE status = 'active';
CREATE INDEX idx_account_delegates_owner ON account_delegates(owner_user_id);

CREATE TABLE account_delegate_grants (
    id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    delegation_id UUID NOT NULL REFERENCES account_delegates(id) ON DELETE CASCADE,
    account_id    UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    can_read   BOOLEAN NOT NULL DEFAULT true,
    can_create BOOLEAN NOT NULL DEFAULT false,
    can_edit   BOOLEAN NOT NULL DEFAULT false,
    can_delete BOOLEAN NOT NULL DEFAULT false,
    -- Joint account opt-in (migration 133): with can_read, makes the account
    -- natively visible in the delegate's OWN context. false = plain grant,
    -- visible only while acting in the owner's context.
    is_joint   BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT account_delegate_grants_unique UNIQUE (delegation_id, account_id)
);

CREATE INDEX idx_adg_delegation ON account_delegate_grants(delegation_id);
-- The transactions policy arm and CrossOwnerAccessService probe by account.
CREATE INDEX idx_adg_account ON account_delegate_grants(account_id);

-- A delegate's account favourites, independent of the owner's
-- accounts.is_favourite (which stays owner-scoped).
CREATE TABLE delegate_account_favourites (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    delegate_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (delegate_user_id, account_id)
);

CREATE INDEX idx_delegate_account_favourites_user
    ON delegate_account_favourites(delegate_user_id);

-- A grantee's per-account "exclude this joint account from MY net worth"
-- overlay (migration 133). Row presence = excluded. Keyed by the real user,
-- like delegate_account_favourites, so the owner's
-- accounts.exclude_from_net_worth stays owner-scoped.
CREATE TABLE delegate_net_worth_exclusions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    delegate_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (delegate_user_id, account_id)
);

CREATE INDEX idx_delegate_net_worth_exclusions_user
    ON delegate_net_worth_exclusions(delegate_user_id);

-- Emergency Access. Lets the owner pre-designate one or more contacts who
-- receive a magic link to take over the account after a configurable
-- period of inactivity. The free-form message body is stored as
-- AES-256-GCM ciphertext (EncryptionService, keyed by ENCRYPTION_KEY)
-- so a database dump cannot leak it; the running app decrypts on demand.
CREATE TABLE emergency_access_settings (
    owner_user_id         UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    enabled               BOOLEAN NOT NULL DEFAULT false,
    grant_after_days      INTEGER NOT NULL DEFAULT 14 CHECK (grant_after_days > 0),
    reminder_after_days   INTEGER NOT NULL DEFAULT 7  CHECK (reminder_after_days > 0),
    message_ciphertext    TEXT,
    last_reminder_sent_at TIMESTAMP,
    granted_at            TIMESTAMP,
    -- Which grant cycle this owner is on (migration 150). Advanced by the single
    -- statement that transitions ungranted -> granted, so a contact's delivery
    -- state belongs to one cycle instead of to the row: no re-arm path
    -- (revokeAfterReturn, disable/re-enable, a manual reset) has to remember to
    -- clear anything, which is what stopped emergency access from ever firing a
    -- second time (audit RRV4-004).
    grant_generation      INTEGER NOT NULL DEFAULT 1,
    created_at            TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at            TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT emergency_access_settings_reminder_lt_grant
        CHECK (reminder_after_days < grant_after_days)
);

CREATE TABLE emergency_access_contacts (
    id                     UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    owner_user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    first_name             VARCHAR(100) NOT NULL,
    email                  VARCHAR(255) NOT NULL,
    claim_token_hash       VARCHAR(128),
    claim_token_expires_at TIMESTAMP,
    claim_token_used_at    TIMESTAMP,
    claim_voided_reason    VARCHAR(20), -- 'claimed_by_other' | 'owner_revoked' | NULL
    -- When the notice for `notified_grant_generation` was actually sent
    -- (migration 149). The delivery record, kept apart from the claim that
    -- coordinates the send: a claim answers "may I do this now" and cannot also
    -- answer "has this been done", because the second question has to outlive the
    -- process that asked the first. That is how the daily check finds a grant a
    -- killed replica never delivered (audit FV4-004).
    --
    -- A timestamp for operators, not a predicate: migration 150 moved "is a link
    -- still owed" onto the generation below, because this column was never reset
    -- and therefore made emergency access fire at most once per contact row.
    claim_notified_at      TIMESTAMP,
    -- The grant cycle whose notice this contact received (migration 150). Owed a
    -- link whenever it differs from the owner's `grant_generation`, which is what
    -- makes a re-armed grant owe every contact again without any reset path having
    -- to say so (audit RRV4-004). NULL means never notified.
    notified_grant_generation INTEGER,
    -- The undelivered credential (migration 149), AES-256-GCM under
    -- ENCRYPTION_KEY. Written with the hash before the first send, re-read by a
    -- retry so it re-sends the *same* link rather than minting one that kills the
    -- link already in the recipient's inbox, and cleared in the statement that
    -- records delivery. A credential at rest, so it does not outlive the delivery
    -- it exists for (audit RV4-004).
    claim_token_ciphertext TEXT,
    created_at             TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at             TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX idx_emergency_access_contacts_owner_email
    ON emergency_access_contacts(owner_user_id, lower(email));

-- "Granted owners with a contact still owed a link", read on every daily sweep
-- (migration 150). Composite rather than partial: the predicate is a disjunction
-- (`notified_grant_generation IS NULL OR notified_grant_generation < $2`) and no
-- partial index can serve the second arm, so both arms read from this one instead.
CREATE INDEX idx_eac_awaiting_notice
    ON emergency_access_contacts(owner_user_id, notified_grant_generation);

CREATE INDEX idx_emergency_access_contacts_token_hash
    ON emergency_access_contacts(claim_token_hash)
    WHERE claim_token_hash IS NOT NULL;

-- Rolling-deployment fence for the binary that predates the delivery columns
-- (migration 151). The pre-149 release rotates `claim_token_hash` guarded only by
-- a snapshot of `granted_at`, so a stale old pod can overwrite -- and kill -- a
-- link the new protocol has already minted or delivered. The current code never
-- writes a new hash without the matching `claim_token_ciphertext` in the same
-- statement, so a rotation touching neither ciphertext nor generation is
-- legacy-shaped, and it is refused exactly when it would destroy new-protocol
-- state: an undelivered credential in flight, or a live delivered link. Hash
-- clears (revocation, consumption) and rotations over rows with no new-protocol
-- state pass through unchanged.
CREATE OR REPLACE FUNCTION reject_legacy_emergency_token_rotation() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.claim_token_ciphertext IS NOT NULL THEN
        RAISE EXCEPTION
            'emergency-access contact % has an undelivered credential; a generation-blind token rotation would desync it (a newer release owns this credential cycle)',
            OLD.id;
    END IF;
    IF OLD.notified_grant_generation IS NOT NULL
       AND OLD.claim_token_hash IS NOT NULL
       AND OLD.claim_token_used_at IS NULL
       AND OLD.claim_token_expires_at IS NOT NULL
       AND OLD.claim_token_expires_at >= CURRENT_TIMESTAMP THEN
        RAISE EXCEPTION
            'emergency-access contact % holds a live delivered link; a generation-blind token rotation would kill it (a newer release owns this credential cycle)',
            OLD.id;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_eac_reject_legacy_token_rotation
    BEFORE UPDATE ON emergency_access_contacts
    FOR EACH ROW
    WHEN (
      NEW.claim_token_hash IS NOT NULL
      AND NEW.claim_token_hash IS DISTINCT FROM OLD.claim_token_hash
      AND NEW.claim_token_ciphertext IS NOT DISTINCT FROM OLD.claim_token_ciphertext
      AND NEW.notified_grant_generation IS NOT DISTINCT FROM OLD.notified_grant_generation
    )
    EXECUTE FUNCTION reject_legacy_emergency_token_rotation();

-- Custom Reports (user-defined configurable reports)
-- view_type: TABLE, LINE_CHART, BAR_CHART, PIE_CHART
-- timeframe_type: LAST_7_DAYS, LAST_30_DAYS, LAST_MONTH, LAST_3_MONTHS, LAST_6_MONTHS, LAST_12_MONTHS, LAST_YEAR, YEAR_TO_DATE, CUSTOM
-- group_by: NONE, CATEGORY, PAYEE, MONTH, WEEK, DAY
-- filters: { accountIds?: string[], categoryIds?: string[], payeeIds?: string[], searchText?: string }
-- config: {
--   metric: NONE | TOTAL_AMOUNT | COUNT | AVERAGE,
--   includeTransfers: boolean,
--   direction: INCOME_ONLY | EXPENSES_ONLY | BOTH,
--   customStartDate?: string,
--   customEndDate?: string,
--   tableColumns?: (LABEL | VALUE | COUNT | PERCENTAGE | DATE | PAYEE | DESCRIPTION | MEMO | CATEGORY | ACCOUNT)[],
--   sortBy?: LABEL | VALUE | COUNT | PERCENTAGE | DATE | PAYEE | DESCRIPTION | MEMO | CATEGORY | ACCOUNT,
--   sortDirection?: ASC | DESC
-- }
CREATE TABLE custom_reports (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    icon VARCHAR(50),
    background_color VARCHAR(7),
    view_type VARCHAR(20) NOT NULL DEFAULT 'BAR_CHART',
    timeframe_type VARCHAR(30) NOT NULL DEFAULT 'LAST_3_MONTHS',
    group_by VARCHAR(20) NOT NULL DEFAULT 'CATEGORY',
    filters JSONB NOT NULL DEFAULT '{}',
    config JSONB NOT NULL DEFAULT '{"metric": "TOTAL_AMOUNT", "includeTransfers": false, "direction": "EXPENSES_ONLY"}',
    is_favourite BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_custom_reports_user_id ON custom_reports(user_id);
CREATE INDEX idx_custom_reports_user_favourite ON custom_reports(user_id, is_favourite);
CREATE INDEX idx_custom_reports_user_sort ON custom_reports(user_id, sort_order);

-- Custom investment reports (MS Money-style portfolio column reports).
-- config JSONB shape:
-- {
--   columns: string[]      -- ordered column keys (always starts with "symbol")
--   accountIds: string[]   -- holdings accounts to include ([] = all)
--   sortColumn: string|null
--   sortDirection: ASC | DESC
--   asOfDate: string|null  -- YYYY-MM-DD, null = latest market day at run time
-- }
CREATE TABLE investment_reports (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    icon VARCHAR(50),
    background_color VARCHAR(7),
    group_by VARCHAR(20) NOT NULL DEFAULT 'NONE',
    config JSONB NOT NULL DEFAULT '{}',
    is_favourite BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_investment_reports_user_id ON investment_reports(user_id);
CREATE INDEX idx_investment_reports_user_favourite ON investment_reports(user_id, is_favourite);
CREATE INDEX idx_investment_reports_user_sort ON investment_reports(user_id, sort_order);

-- Saved filters: a name for the filters a person has on, on one page. The
-- `accounts` ones name a set of accounts, for every account picker.
-- filters: the page's own URL parameters, { <parameter>: string | string[] }. The
-- ids inside have no foreign key on purpose: a saved filter never stops the
-- record it names from being deleted.
CREATE TABLE saved_filters (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    surface VARCHAR(20) NOT NULL,
    name VARCHAR(100) NOT NULL,
    filters JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT saved_filters_surface_check CHECK (surface IN ('transactions', 'bills', 'investmentCash', 'investmentTrades', 'accounts'))
);

-- One name per person and page, ignoring case; also serves the list.
CREATE UNIQUE INDEX uq_saved_filters_user_surface_name
    ON saved_filters (user_id, surface, lower(name));

-- Row-Level Security identity helpers (see docs/specs/row-level-security.md).
--
-- app.current_user_id -- effective user (the owner when a delegate is acting).
-- app.real_user_id    -- authenticated identity (the delegate while acting);
--                        equals current_user_id outside delegation.
-- app.bypass_rls      -- set only inside an explicit withSystemContext scope.
--
-- Fail-closed: an unset/empty GUC yields NULL, every policy predicate is false,
-- zero rows. A non-UUID GUC value raises 22P02 rather than returning rows.
-- STABLE lets policies call these as (SELECT app_...()) scalar subqueries, which
-- the planner evaluates once per statement instead of once per row.

CREATE OR REPLACE FUNCTION app_current_user_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.current_user_id', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION app_real_user_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.real_user_id', true), '')::uuid
$$;

-- COALESCE keeps the function from returning NULL when the GUC is unset: the
-- OR-ed policy predicates are fail-closed either way, but a boolean function
-- that can return NULL would silently match nothing under `NOT app_bypass_rls()`.
CREATE OR REPLACE FUNCTION app_bypass_rls() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(current_setting('app.bypass_rls', true) = 'on', false)
$$;

COMMENT ON FUNCTION app_current_user_id() IS
  'RLS: effective user id from the app.current_user_id GUC (owner when a delegate acts). NULL when unset -- policies then match no rows.';
COMMENT ON FUNCTION app_real_user_id() IS
  'RLS: authenticated user id from the app.real_user_id GUC (the delegate while acting; equals app_current_user_id() otherwise).';
COMMENT ON FUNCTION app_bypass_rls() IS
  'RLS: true inside a withSystemContext scope, letting cross-user jobs (cron, seed, admin, pre-session auth) see every row.';
-- Triggers for updated_at timestamps.
--
-- Honours the app.preserve_timestamps GUC so backup restore can write rows with
-- their original updated_at values without ALTER TABLE ... DISABLE TRIGGER (which
-- would require table ownership the runtime role must not have). Inert while the
-- GUC is unset: current_setting(..., true) returns NULL, NULL = 'on' is not true,
-- and the function stamps CURRENT_TIMESTAMP as it always has.
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    IF current_setting('app.preserve_timestamps', true) = 'on' THEN
        -- Restore path: keep the updated_at value supplied by the caller.
        RETURN NEW;
    END IF;
    NEW.updated_at = CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$ language 'plpgsql';

COMMENT ON FUNCTION update_updated_at_column() IS
  'Stamps NEW.updated_at with CURRENT_TIMESTAMP, unless the app.preserve_timestamps GUC is ''on'' (backup restore).';

CREATE TRIGGER update_users_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_accounts_updated_at BEFORE UPDATE ON accounts FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_account_statements_updated_at BEFORE UPDATE ON account_statements FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_transactions_updated_at BEFORE UPDATE ON transactions FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_scheduled_transactions_updated_at BEFORE UPDATE ON scheduled_transactions FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_scheduled_transaction_overrides_updated_at BEFORE UPDATE ON scheduled_transaction_overrides FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_securities_updated_at BEFORE UPDATE ON securities FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_security_documents_updated_at BEFORE UPDATE ON security_documents FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_security_splits_updated_at BEFORE UPDATE ON security_splits FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_term_deposits_updated_at BEFORE UPDATE ON term_deposits FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_holdings_updated_at BEFORE UPDATE ON holdings FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_investment_transactions_updated_at BEFORE UPDATE ON investment_transactions FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_user_preferences_updated_at BEFORE UPDATE ON user_preferences FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_trusted_devices_updated_at BEFORE UPDATE ON trusted_devices FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_refresh_tokens_updated_at BEFORE UPDATE ON refresh_tokens FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_custom_reports_updated_at BEFORE UPDATE ON custom_reports FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_investment_reports_updated_at BEFORE UPDATE ON investment_reports FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_saved_filters_updated_at BEFORE UPDATE ON saved_filters FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- NOTE: Account balances (current_balance) are managed by application code
-- (accounts.service.ts, transactions.service.ts, import.service.ts) via updateBalance() calls.
-- No database trigger is used for balance tracking.

-- Currencies are intentionally NOT pre-seeded. A user's currency is created on
-- demand (with a proper symbol) when they pick it at onboarding, and their
-- default-preference currency is created lazily on first use if they skip.

-- Monthly Account Balances (cached end-of-month balances for net worth report)
CREATE TABLE monthly_account_balances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  month DATE NOT NULL,
  balance NUMERIC(24, 8) NOT NULL DEFAULT 0,
  market_value NUMERIC(24, 8),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (account_id, month)
);

CREATE INDEX idx_mab_user_month ON monthly_account_balances(user_id, month);

-- Create indexes for performance
CREATE INDEX idx_transactions_status ON transactions(status);
CREATE INDEX idx_accounts_closed ON accounts(is_closed);
CREATE INDEX idx_accounts_user_favourite_sort ON accounts(user_id, favourite_sort_order);
CREATE INDEX idx_scheduled_transactions_account ON scheduled_transactions(account_id);

-- Composite indexes for common query patterns
CREATE INDEX idx_transactions_user_date ON transactions(user_id, transaction_date DESC);
CREATE INDEX idx_transactions_user_account_date ON transactions(user_id, account_id, transaction_date DESC);
CREATE INDEX idx_transactions_user_date_created ON transactions(user_id, transaction_date DESC, created_at DESC, id DESC);
CREATE INDEX idx_transactions_account_date ON transactions(account_id, transaction_date DESC);
CREATE INDEX idx_mab_account_month ON monthly_account_balances(account_id, month);
CREATE INDEX idx_security_prices_security_date ON security_prices(security_id, price_date DESC);

-- AI Provider Configs (per-user AI provider configuration with encrypted API keys)
CREATE TABLE ai_provider_configs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider VARCHAR(50) NOT NULL,        -- 'anthropic', 'openai', 'ollama', 'openai-compatible'
    display_name VARCHAR(100),            -- User-friendly label
    is_active BOOLEAN DEFAULT true,
    priority INTEGER DEFAULT 0,           -- For fallback ordering (lower = higher priority)
    model VARCHAR(100),                   -- e.g., 'claude-sonnet-4-20250514', 'gpt-4o', 'llama3'
    api_key_enc TEXT,                     -- Encrypted API key (null for Ollama)
    base_url VARCHAR(500),               -- Custom endpoint URL (required for Ollama/compatible)
    config JSONB DEFAULT '{}',           -- Provider-specific settings (temperature, maxTokens, etc.)
    input_cost_per_1m NUMERIC(12, 4),    -- User-defined input cost per 1M tokens (for usage cost estimation)
    output_cost_per_1m NUMERIC(12, 4),   -- User-defined output cost per 1M tokens (for usage cost estimation)
    cost_currency VARCHAR(3) NOT NULL DEFAULT 'USD', -- ISO 4217 currency of the cost rates
    -- Per-query budgets for the AI Assistant's tool-calling loop, owned by the
    -- user who owns this provider. NULL = use the built-in default; the
    -- AI_QUERY_* environment variables size the centrally managed provider
    -- (AI_DEFAULT_PROVIDER) only. See backend/src/ai/query/query-budgets.ts.
    query_max_iterations INTEGER,        -- Analysis steps (loop iterations) per query
    query_max_tool_calls INTEGER,        -- Data lookups (tool calls) per query
    query_timeout_minutes INTEGER,       -- Wall-clock minutes before a query is cut short
    query_max_input_tokens INTEGER,      -- Cumulative input tokens per query
    query_max_tool_result_chars INTEGER, -- Characters kept from a single tool result
    query_max_output_tokens INTEGER,     -- Tokens per model response, thinking included; also insights, forecast, trivia
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, provider, priority)
);

CREATE INDEX idx_ai_provider_configs_user ON ai_provider_configs(user_id);
CREATE INDEX idx_ai_provider_configs_user_active ON ai_provider_configs(user_id, is_active);

-- Payee contact lookup: Google Places configuration and request counters
-- (migration 188). See backend/src/payees/lookup/google-places/.
-- api_key_enc is ciphertext under ENCRYPTION_KEY, named to match
-- ai_provider_configs.api_key_enc so the backup key transport applies.
-- monthly_cap defaults to 1000: the free monthly allowance of Google's Text
-- Search Enterprise SKU, which is the SKU a field mask asking for websiteUri
-- or internationalPhoneNumber is billed at.
CREATE TABLE payee_lookup_settings (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    api_key_enc TEXT,                     -- Encrypted Google Places API key (null = user configured none)
    google_places_enabled BOOLEAN NOT NULL DEFAULT true,
    -- The AI source's own switch (migration 191). Symmetric with the one
    -- above: disabled means never reached, not even as the fallback when the
    -- Places cap is spent.
    ai_enabled BOOLEAN NOT NULL DEFAULT true,
    cap_enabled BOOLEAN NOT NULL DEFAULT true,
    monthly_cap INTEGER NOT NULL DEFAULT 1000,
    -- Which source answers first (migration 189). An order, not a switch: the
    -- other source is still reached when this one cannot answer for a
    -- configuration or budget reason, never to paper over a failure.
    preferred_source VARCHAR(20) NOT NULL DEFAULT 'google-places',
    -- Which AI provider answers, when AI does (migration 190). NULL = no
    -- preference: every active provider in priority order, as before. Pinned so
    -- a lookup cannot fall through to a model the user did not choose to pay
    -- for. SET NULL on delete: losing the provider must not delete the Google
    -- Places key stored beside it.
    ai_provider_config_id UUID REFERENCES ai_provider_configs(id) ON DELETE SET NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT payee_lookup_settings_monthly_cap_check
        CHECK (monthly_cap BETWEEN 1 AND 1000000),
    CONSTRAINT payee_lookup_settings_preferred_source_check
        CHECK (preferred_source IN ('google-places', 'ai'))
);

CREATE TRIGGER update_payee_lookup_settings_updated_at
    BEFORE UPDATE ON payee_lookup_settings
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Per-user request counter for a user's own Google Places key. month is a
-- Pacific 'YYYY-MM' string written by the claim statement -- Pacific because
-- Google's free monthly allowance resets at midnight Pacific on the 1st.
CREATE TABLE payee_lookup_usage (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    month CHAR(7) NOT NULL,
    google_places_requests INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, month)
);

-- Request counter for the OPERATOR's key (GOOGLE_PLACES_API_KEY). No owner
-- column: one operator key is one bill. RLS-exempt, like provider_health.
CREATE TABLE google_places_instance_usage (
    month CHAR(7) PRIMARY KEY,
    requests INTEGER NOT NULL DEFAULT 0
);

-- AI Usage Logs (token usage tracking per AI request)
CREATE TABLE ai_usage_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider VARCHAR(50) NOT NULL,
    model VARCHAR(100) NOT NULL,
    feature VARCHAR(50) NOT NULL,         -- 'categorize', 'insight', 'query', 'forecast', 'test'
    input_tokens INTEGER NOT NULL,
    output_tokens INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL,
    error TEXT,                            -- Error message if request failed
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_ai_usage_logs_user ON ai_usage_logs(user_id);
CREATE INDEX idx_ai_usage_logs_user_created ON ai_usage_logs(user_id, created_at DESC);
CREATE INDEX idx_ai_usage_logs_user_feature ON ai_usage_logs(user_id, feature);

CREATE TRIGGER update_ai_provider_configs_updated_at
    BEFORE UPDATE ON ai_provider_configs
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- AI Insights (spending insights and anomaly detection)
CREATE TABLE ai_insights (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type VARCHAR(50) NOT NULL,           -- 'anomaly', 'trend', 'subscription', 'budget_pace', 'seasonal', 'new_recurring'
    title VARCHAR(255) NOT NULL,
    description TEXT NOT NULL,
    severity VARCHAR(20) NOT NULL,       -- 'info', 'warning', 'alert'
    data JSONB DEFAULT '{}',             -- Supporting data (amounts, categories, dates)
    is_dismissed BOOLEAN DEFAULT false,
    generated_at TIMESTAMP NOT NULL,
    expires_at TIMESTAMP NOT NULL,       -- Auto-cleanup old insights
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_ai_insights_user ON ai_insights(user_id);
CREATE INDEX idx_ai_insights_user_dismissed ON ai_insights(user_id, is_dismissed);
CREATE INDEX idx_ai_insights_expires ON ai_insights(expires_at);
CREATE INDEX idx_ai_insights_user_type ON ai_insights(user_id, type);

-- The trivia line beside the dashboard greeting: one row per user, replaced
-- whole by the daily generation, holding the sentences and the figures they quote.
CREATE TABLE dashboard_trivia (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    items JSONB NOT NULL DEFAULT '[]',
    figures JSONB NOT NULL DEFAULT '{}',
    -- The language the sentences are in, or the browser's where the reader's
    -- preference is to follow it: the daily job has no browser to ask.
    language VARCHAR(10),
    generated_at TIMESTAMP NOT NULL
);

-- AI relay: the queue between a browser holding an SSE stream and the user's
-- own MCP agent long-polling for work. Rows rather than process memory because
-- a second replica serving the agent's poll cannot see a prompt the first
-- replica queued, and a restart between "enqueued" and "answered" loses the
-- turn with nothing able to notice. Direct RLS bucket, owner only: a delegate
-- reading someone's accounts has no business claiming their prompts.
CREATE TABLE ai_relay_prompts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    -- pending -> claimed -> answered -> expired, and expired directly from
    -- either of the first two. `expired` is the one terminal state and carries
    -- both endings: a turn nobody finished, and one whose answer the browser
    -- has taken (answered_at is what tells a human reading the table apart).
    -- The CHECK is the state machine's vocabulary; the transitions are
    -- conditional UPDATEs where the loser gets zero rows.
    -- Born pending: the default is the initial state, not a convenience.
    status TEXT NOT NULL DEFAULT 'pending',
    -- The turn as the agent receives it: prompt text, prior history, attachment
    -- refs. JSONB because it is a payload handed over whole, never filtered on.
    prompt JSONB NOT NULL,
    answer JSONB,
    -- The MCP session that claimed this turn. A relay turn belongs to ONE
    -- session; liveness from another session the user has open is not part of it.
    claimed_by TEXT,
    -- The credential that claimed this turn. Only it may answer the turn, or
    -- adopt it from a reconnected session; another credential of the same user
    -- is refused (#2176).
    claimed_credential TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    claimed_at TIMESTAMPTZ,
    answered_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT ck_ai_relay_prompts_status
      CHECK (status IN ('pending', 'claimed', 'answered', 'expired'))
);

CREATE INDEX idx_ai_relay_prompts_claim
    ON ai_relay_prompts(user_id, status, created_at);
CREATE INDEX idx_ai_relay_prompts_expiry
    ON ai_relay_prompts(expires_at);

-- One row per user whose agent has ever polled. Progress, not business data:
-- the timestamps decide whether the tunnel indicator reads offline, listening
-- or busy, and nothing financial reads them. agent_credential is the one
-- credential serving the web chat; another credential claims nothing until it
-- has been quiet past agent_seen_at and has no turn in flight (#2176).
CREATE TABLE ai_relay_agents (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    last_poll_at TIMESTAMPTZ,
    idle_since TIMESTAMPTZ,
    idle_disconnected_at TIMESTAMPTZ,
    agent_credential TEXT,
    agent_seen_at TIMESTAMPTZ
);

-- Write-confirmation cards composed after the browser's stream gave up, so an
-- action the agent decided on is still approvable when the browser returns
-- instead of being silently lost.
CREATE TABLE ai_relay_actions (
    -- The descriptor's own id. Text, not UUID: this table does not get to
    -- choose the grammar of an id the agent minted.
    id TEXT NOT NULL,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    card JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMPTZ NOT NULL,
    -- Owner first: the pickup endpoint drains by user, and an action id is only
    -- unique within the user who owns it.
    PRIMARY KEY (user_id, id)
);

CREATE INDEX idx_ai_relay_actions_expiry
    ON ai_relay_actions(expires_at);

-- Metadata for a file uploaded with a relayed chat prompt, and its bytes.
--
-- Deliberately NOT routed through ATTACHMENT_STORAGE_PROVIDER: that provider's
-- `database` implementation writes attachment_blobs, whose primary key is a
-- foreign key to transaction_attachments and whose policy reads the owner from
-- that row, so a relay attachment -- which has no transaction -- cannot be
-- stored there. The table pair below mirrors
-- transaction_attachments/attachment_blobs instead: metadata queries never
-- touch BYTEA, bytes and metadata commit or roll back together, and the
-- cascade reclaims the bytes with the row, so the relay sweep has nothing
-- outside PostgreSQL to leak. These are scratch -- a few megabytes for at most
-- twenty minutes.
CREATE TABLE ai_relay_attachments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    -- How the MCP resource must return the file: extracted text, a base64
    -- blob, or a PDF that tries text first. Defaulted, like
    -- security_documents.document_type, for the same reason: the RLS
    -- enforcement spec's generic seeder invents a `t<n>` string for a NOT NULL
    -- text column with no default, which no CHECK-constrained column can
    -- accept. `text` is the branch that needs no special handling.
    kind TEXT NOT NULL DEFAULT 'text',
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- Outlives the longest a prompt can stay in flight, so the agent can still
    -- read the file right up to the moment the browser gives up.
    expires_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT ck_ai_relay_attachments_kind
      CHECK (kind IN ('image', 'pdf', 'text'))
);

CREATE INDEX idx_ai_relay_attachments_expiry
    ON ai_relay_attachments(expires_at);

CREATE TABLE ai_relay_attachment_blobs (
    attachment_id UUID PRIMARY KEY
        REFERENCES ai_relay_attachments(id) ON DELETE CASCADE,
    data BYTEA NOT NULL
);

-- Personal Access Tokens (for MCP server and API access)
CREATE TABLE personal_access_tokens (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    token_prefix VARCHAR(8) NOT NULL,     -- First 8 chars (e.g., "pat_xxxx") for display identification
    token_hash VARCHAR(64) NOT NULL,      -- SHA-256 hash of the full token
    -- Comma-separated. The vocabulary is defined once in
    -- backend/src/auth/scopes.ts (API_SCOPES) and every consumer derives from
    -- it; do not widen this comment without widening that constant. It used to
    -- list a third scope, 'reports', that no issuance path ever accepted.
    scopes VARCHAR(500) NOT NULL DEFAULT 'read', -- 'read', 'write'
    last_used_at TIMESTAMP,
    expires_at TIMESTAMP,                 -- NULL = never expires
    is_revoked BOOLEAN DEFAULT false,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_pat_user ON personal_access_tokens(user_id);
CREATE UNIQUE INDEX idx_pat_token_hash ON personal_access_tokens(token_hash);
CREATE INDEX idx_pat_user_active ON personal_access_tokens(user_id, is_revoked)
    WHERE is_revoked = false;

CREATE TRIGGER update_personal_access_tokens_updated_at
    BEFORE UPDATE ON personal_access_tokens
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Budget Planner Tables

-- Budgets - core budget definition
CREATE TABLE budgets (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    budget_type VARCHAR(20) NOT NULL DEFAULT 'MONTHLY',
    period_start DATE NOT NULL,
    period_end DATE,
    base_income NUMERIC(24, 8),
    income_linked BOOLEAN DEFAULT false,
    strategy VARCHAR(30) NOT NULL DEFAULT 'FIXED',
    is_active BOOLEAN DEFAULT true,
    currency_code VARCHAR(3) NOT NULL REFERENCES currencies(code),
    config JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_budgets_user ON budgets(user_id);
CREATE INDEX idx_budgets_user_active ON budgets(user_id, is_active);

-- Budget wizard drafts: one unfinished Create Budget wizard per person
-- (docs/specs/budget-wizard-draft.md). payload is the client's own document in
-- the shape format_version names; the ids inside have no foreign key on purpose.
-- Never read by a report, and never a budget until the wizard is submitted.
CREATE TABLE budget_wizard_drafts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_id UUID NOT NULL, -- the open wizard that wrote the row last
    revision INTEGER NOT NULL,
    format_version INTEGER NOT NULL,
    payload JSONB, -- NULL once closed
    closed_at TIMESTAMPTZ, -- used or discarded; the next draft takes the row's place
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_budget_wizard_drafts_user UNIQUE (user_id),
    CONSTRAINT chk_budget_wizard_drafts_closed
        CHECK ((closed_at IS NULL) = (payload IS NOT NULL))
);

CREATE TRIGGER update_budget_wizard_drafts_updated_at BEFORE UPDATE ON budget_wizard_drafts FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Budget Buckets - the named pots of a Bucket-strategy budget
-- (docs/specs/bucket-budget.md section 6.1). A target is a percent of
-- bucket income or an amount per period; the percent upper bound and the
-- case-insensitive name rule are the service's.
CREATE TABLE budget_buckets (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    budget_id UUID NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
    -- Stored trimmed.
    name VARCHAR(50) NOT NULL,
    target_type VARCHAR(10) NOT NULL,
    -- A percent (PERCENT) or an amount in the budget's currency per period
    -- (AMOUNT).
    target_value NUMERIC(24, 8) NOT NULL,
    carry_over BOOLEAN NOT NULL DEFAULT false,
    carry_cap NUMERIC(24, 8),
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_budget_buckets_budget_name UNIQUE (budget_id, name),
    CONSTRAINT chk_budget_buckets_target_type
        CHECK (target_type IN ('PERCENT', 'AMOUNT')),
    CONSTRAINT chk_budget_buckets_target_value CHECK (target_value > 0),
    CONSTRAINT chk_budget_buckets_carry_cap
        CHECK (carry_cap IS NULL OR carry_cap > 0)
);

CREATE INDEX idx_budget_buckets_budget ON budget_buckets(budget_id);

-- Budget Categories - per-category budget allocation
CREATE TABLE budget_categories (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    budget_id UUID NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
    category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    transfer_account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
    is_transfer BOOLEAN DEFAULT false,
    category_group VARCHAR(20),
    amount NUMERIC(24, 8) NOT NULL,
    is_income BOOLEAN DEFAULT false,
    rollover_type VARCHAR(20) DEFAULT 'NONE',
    rollover_cap NUMERIC(24, 8),
    flex_group VARCHAR(100),
    alert_warn_percent INTEGER DEFAULT 80,
    alert_critical_percent INTEGER DEFAULT 95,
    notes TEXT,
    sort_order INTEGER DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    -- The bucket a non-income line belongs to; deleting the bucket unassigns it.
    bucket_id UUID REFERENCES budget_buckets(id) ON DELETE SET NULL,
    -- A category line that also counts the rows of every descendant category
    -- no closer line covers (docs/specs/budget-subcategory-rollup.md).
    include_subcategories BOOLEAN NOT NULL DEFAULT false,
    -- The budget's float: no category, counts the spending no other line
    -- counts (docs/specs/budget-float-line.md). At most one per budget.
    is_float BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT chk_budget_categories_float CHECK (
        NOT is_float
        OR (category_id IS NULL
            AND transfer_account_id IS NULL
            AND is_income IS NOT TRUE
            AND is_transfer IS NOT TRUE)
    )
);

CREATE INDEX idx_budget_categories_budget ON budget_categories(budget_id);
CREATE INDEX idx_budget_categories_bucket ON budget_categories(bucket_id)
    WHERE bucket_id IS NOT NULL;
CREATE INDEX idx_budget_categories_category ON budget_categories(category_id);
CREATE INDEX idx_budget_categories_transfer_account ON budget_categories(transfer_account_id)
    WHERE transfer_account_id IS NOT NULL;
CREATE INDEX idx_budget_categories_flex ON budget_categories(budget_id, flex_group)
    WHERE flex_group IS NOT NULL;
CREATE UNIQUE INDEX uq_budget_categories_float ON budget_categories (budget_id)
    WHERE is_float;
-- One line per category in a budget: a second line would count the
-- category's spending twice (issue #2710, M-10).
CREATE UNIQUE INDEX uq_budget_categories_budget_category
    ON budget_categories (budget_id, category_id)
    WHERE category_id IS NOT NULL;

-- Budget Category Months - a line's planned amount for one calendar month
-- (docs/specs/budget-monthly-plan.md). A month with no row plans the line's
-- own amount. month is the first day of the month.
CREATE TABLE budget_category_months (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    budget_category_id UUID NOT NULL REFERENCES budget_categories(id) ON DELETE CASCADE,
    month DATE NOT NULL,
    amount NUMERIC(24, 8) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_budget_category_months_line_month
        UNIQUE (budget_category_id, month),
    CONSTRAINT chk_budget_category_months_first_day
        CHECK (EXTRACT(DAY FROM month) = 1),
    CONSTRAINT chk_budget_category_months_amount
        CHECK (amount >= 0 AND amount <= 999999999999)
);

-- Budget Periods - snapshot of each completed period
CREATE TABLE budget_periods (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    budget_id UUID NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
    period_start DATE NOT NULL,
    period_end DATE NOT NULL,
    actual_income NUMERIC(24, 8) DEFAULT 0,
    -- The Transfer Funding part of actual_income, frozen at the close; NULL
    -- for a period closed before it was recorded (unknown, not zero).
    transfer_funding NUMERIC(24, 8),
    actual_expenses NUMERIC(24, 8) DEFAULT 0,
    total_budgeted NUMERIC(24, 8) DEFAULT 0,
    status VARCHAR(20) DEFAULT 'OPEN',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    -- The budget's settings as the period was closed with them, which a later
    -- recalculation reads (docs/specs/budget-closed-period-recalculation.md);
    -- NULL while open and for a period closed before they were saved.
    close_settings JSONB,
    UNIQUE(budget_id, period_start)
);

CREATE INDEX idx_budget_periods_budget ON budget_periods(budget_id);
CREATE INDEX idx_budget_periods_dates ON budget_periods(budget_id, period_start, period_end);
CREATE INDEX idx_budget_periods_open ON budget_periods(budget_id, status) WHERE status = 'OPEN';

-- Budget Period Categories - per-category actuals for each period
CREATE TABLE budget_period_categories (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    budget_period_id UUID NOT NULL REFERENCES budget_periods(id) ON DELETE CASCADE,
    budget_category_id UUID NOT NULL REFERENCES budget_categories(id) ON DELETE CASCADE,
    category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    budgeted_amount NUMERIC(24, 8) NOT NULL,
    rollover_in NUMERIC(24, 8) DEFAULT 0,
    actual_amount NUMERIC(24, 8) DEFAULT 0,
    effective_budget NUMERIC(24, 8) NOT NULL,
    rollover_out NUMERIC(24, 8) DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(budget_period_id, budget_category_id)
);

CREATE INDEX idx_bpc_period ON budget_period_categories(budget_period_id);
CREATE INDEX idx_bpc_category ON budget_period_categories(category_id);

-- Budget Period Buckets - per-bucket carry and frozen figures for each period
-- (docs/specs/bucket-budget.md section 6.3). bucket_name keeps the
-- name as it was when the row was last written, so a closed period still
-- reads after its bucket is deleted (bucket_id then NULL).
CREATE TABLE budget_period_buckets (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    budget_period_id UUID NOT NULL REFERENCES budget_periods(id) ON DELETE CASCADE,
    bucket_id UUID REFERENCES budget_buckets(id) ON DELETE SET NULL,
    bucket_name VARCHAR(50) NOT NULL,
    target_type VARCHAR(10) NOT NULL,
    target_value NUMERIC(24, 8) NOT NULL,
    -- Bucket income at the close; null while open or when unknown.
    income_basis NUMERIC(24, 8),
    -- Null while open, and when the allocation is unknown at the close.
    allocated_amount NUMERIC(24, 8),
    carry_in NUMERIC(24, 8) NOT NULL DEFAULT 0,
    actual_amount NUMERIC(24, 8) NOT NULL DEFAULT 0,
    carry_out NUMERIC(24, 8) NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_budget_period_buckets_period_bucket
        UNIQUE (budget_period_id, bucket_id),
    CONSTRAINT chk_budget_period_buckets_target_type
        CHECK (target_type IN ('PERCENT', 'AMOUNT')),
    CONSTRAINT chk_budget_period_buckets_target_value CHECK (target_value > 0)
);

CREATE INDEX idx_budget_period_buckets_bucket ON budget_period_buckets(bucket_id)
    WHERE bucket_id IS NOT NULL;

-- Every durable notification, whatever produced it (migration 179, renamed from
-- budget_alerts). The table stopped being about budgets some time ago:
-- BACKUP_FAILED, SMTP_FAILURE, PROVIDER_OUTAGE and SCHEDULED_POST_FAILED live
-- here with budget_id NULL, and this is what the bell in the header reads. One
-- durable row, one read model, one creation door (NotificationService).
--
-- `severity` is the priority axis discussion #1291 asked for -- it has carried
-- that meaning since the first budget alert -- so there is no second column for
-- it. Localization is the stored English fallback plus the facts in `data`,
-- rendered in the reader's language by the client (or, for copy composed on the
-- server, through emailTranslator); there are no message-key columns for a
-- second mechanism to drift against. There is no `category` column either: what
-- a notification is *about* is a pure function of alert_type, so it is derived
-- by `notificationCategoryOf` rather than stored beside the value it is derived
-- from. Migration 179 has the full reasoning for all four.
CREATE TABLE notifications (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    budget_id UUID REFERENCES budgets(id) ON DELETE CASCADE,
    budget_category_id UUID REFERENCES budget_categories(id) ON DELETE CASCADE,
    alert_type VARCHAR(30) NOT NULL,
    severity VARCHAR(20) NOT NULL,
    title VARCHAR(255) NOT NULL,
    message TEXT NOT NULL,
    data JSONB DEFAULT '{}',
    -- The in-app path this points at, e.g. '/budgets/<id>'. Always a same-origin
    -- path, never a URL: the service worker resolves it against the app's own
    -- origin and discards anything that leaves it.
    target VARCHAR(255),
    is_read BOOLEAN DEFAULT false,
    is_email_sent BOOLEAN DEFAULT false,
    period_start DATE NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    dismissed_at TIMESTAMP,
    dedupe_key VARCHAR(120)
);

CREATE INDEX idx_notifications_user ON notifications(user_id);
CREATE INDEX idx_notifications_user_unread ON notifications(user_id, is_read) WHERE is_read = false;
CREATE INDEX idx_notifications_budget_period ON notifications(budget_id, period_start);

-- The app's own de-duplication rule as a database key (migration 140).
-- deduplicateAlerts() drops a candidate matching an existing (alert_type,
-- budget_category_id) unless its severity is strictly higher, so severity
-- belongs in the key and an escalation still inserts. COALESCE because a
-- budget-wide alert has a NULL category and NULL never equals NULL in a unique
-- index: without it the budget-wide alerts would be the only unguarded ones.
--
-- Duplicates predating the key are collapsed by the migration's preflight before
-- it is created, keeping whichever row the user acted on.
--
-- A flex-group warning is budget-wide too, and the group it is about lives only
-- in `data`, so the group is part of the key: two flex groups over 90 percent in
-- one period are two alerts (audit A26-L39, migration
-- 20261022103319_notifications_fingerprint_flex_group.sql).
CREATE UNIQUE INDEX idx_notifications_fingerprint
    ON notifications(
        budget_id,
        period_start,
        alert_type,
        COALESCE(budget_category_id, '00000000-0000-0000-0000-000000000000'::uuid),
        severity,
        COALESCE(data->>'flexGroup', '')
    );

-- System-level alerts (BACKUP_FAILED, PROVIDER_OUTAGE, SMTP_FAILURE, ...) have
-- budget_id NULL, which the fingerprint index above cannot arbitrate: budget_id
-- is not COALESCE'd there and NULL never equals NULL in a unique index. They
-- carry an explicit dedupe_key instead (migration 170); the partial unique
-- index makes INSERT ... ON CONFLICT DO NOTHING RETURNING id the cross-replica
-- arbiter for both the row and its admin email (only the insert winner sends).
-- Budget-generated alerts keep dedupe_key NULL.
CREATE UNIQUE INDEX idx_notifications_dedupe
    ON notifications(user_id, dedupe_key)
    WHERE dedupe_key IS NOT NULL;

-- Per-category notification channel preferences (migration 180,
-- docs/specs/notification-preferences.md). One row per (user, category); an
-- absent row means the default matrix. Phase 1 carries only the live channel,
-- email; push, unifiedpush and the throttle window land with the dispatch that
-- reads them. `category` is a derived NotificationCategory value (PAYMENTS,
-- BUDGETS, SYSTEM today), never a raw alert_type.
CREATE TABLE notification_preferences (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category VARCHAR(20) NOT NULL,
    -- Report-mode email (batch/digest); live and unthrottled (migration 180).
    email BOOLEAN NOT NULL DEFAULT true,
    -- Notification-mode email (immediate, one per event); stored now, delivered
    -- with the push dispatch in Phase 5 (migration 181).
    email_notification BOOLEAN NOT NULL DEFAULT false,
    -- Per-category cooldown for the notification-mode fan-out; 0 disables.
    -- Stored now, enforced in Phase 5 (migration 181).
    throttle_minutes INTEGER NOT NULL DEFAULT 0,
    -- Per-category web push, the other notification-mode fan-out; read by the
    -- Phase 5 dispatch (migration 183). DEFAULT FALSE: a matrix cell cannot turn
    -- a device on, so push stays off until a device is enabled and the category
    -- toggled.
    push BOOLEAN NOT NULL DEFAULT false,
    -- Per-category UnifiedPush/ntfy channel (migration 184); the same encrypted
    -- Web Push wire as `push`, delivered to a distributor endpoint. DEFAULT
    -- FALSE for the push reason: off until a UnifiedPush subscription exists.
    unifiedpush BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, category)
);

CREATE TRIGGER update_notification_preferences_updated_at BEFORE UPDATE ON notification_preferences FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Repeating / one-time notification reminders (migration 182,
-- docs/specs/notification-preferences.md Section 13). One row per active reminder
-- a user asked for; it carries the template a fire re-emits, so a fire never
-- reloads the (possibly dismissed) source notification. Each fire re-emits
-- through NotificationService.create with a per-fire dedupe key (a fresh in-app
-- row every interval). source_notification_id is ON DELETE SET NULL so a deleted
-- source stops the nag rather than deleting the reminder mid-fire.
CREATE TABLE notification_reminders (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source_notification_id UUID REFERENCES notifications(id) ON DELETE SET NULL,
    alert_type VARCHAR(30) NOT NULL,
    severity VARCHAR(20) NOT NULL,
    title VARCHAR(255) NOT NULL,
    message TEXT NOT NULL,
    data JSONB DEFAULT '{}',
    target VARCHAR(255),
    dedupe_base VARCHAR(80),
    repeat_mode VARCHAR(10) NOT NULL,
    interval_minutes INTEGER NOT NULL,
    next_fire_at TIMESTAMP NOT NULL,
    last_fired_at TIMESTAMP,
    fire_count INTEGER NOT NULL DEFAULT 0,
    stopped_at TIMESTAMP,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_notification_reminders_due
    ON notification_reminders (next_fire_at) WHERE stopped_at IS NULL;
CREATE INDEX idx_notification_reminders_source
    ON notification_reminders (source_notification_id)
    WHERE source_notification_id IS NOT NULL;
-- At most one active reminder per (user, source).
CREATE UNIQUE INDEX idx_notification_reminders_active_source
    ON notification_reminders (user_id, source_notification_id)
    WHERE stopped_at IS NULL AND source_notification_id IS NOT NULL;

CREATE TRIGGER update_notification_reminders_updated_at BEFORE UPDATE ON notification_reminders FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Per-user state for the daily portfolio-movement notification (migration 186;
-- docs/specs/portfolio-movement-notifications.md). The opt-in threshold plus the
-- producer's own last-complete-value baseline. baseline_currency is a resolved
-- reporting-currency snapshot, deliberately not a currencies(code) FK (derived,
-- not user-entered; a currency deletion must not cascade a user's baseline).
CREATE TABLE notification_portfolio_state (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    move_alert_percent NUMERIC(9,4),
    baseline_value NUMERIC(24,8),
    baseline_currency VARCHAR(3),
    baseline_captured_on DATE,
    baseline_positions JSONB,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id)
);

CREATE TRIGGER update_notification_portfolio_state_updated_at BEFORE UPDATE ON notification_portfolio_state FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Triggers for budget tables updated_at
CREATE TRIGGER update_budgets_updated_at BEFORE UPDATE ON budgets FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_budget_categories_updated_at BEFORE UPDATE ON budget_categories FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_budget_periods_updated_at BEFORE UPDATE ON budget_periods FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_budget_period_categories_updated_at BEFORE UPDATE ON budget_period_categories FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_budget_buckets_updated_at BEFORE UPDATE ON budget_buckets FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_budget_period_buckets_updated_at BEFORE UPDATE ON budget_period_buckets FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_budget_category_months_updated_at BEFORE UPDATE ON budget_category_months FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Import Column Mappings (for CSV imports)
CREATE TABLE import_column_mappings (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    column_mappings JSONB NOT NULL,
    transfer_rules JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, name)
);

CREATE INDEX idx_import_column_mappings_user ON import_column_mappings(user_id);

CREATE TRIGGER update_import_column_mappings_updated_at BEFORE UPDATE ON import_column_mappings FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- The Monize account a bank account's OFX statements go to, as the person
-- confirmed it on an import (docs/specs/ofx-statement-accounts.md).
-- identity_hash is an HMAC-SHA256 of the statement's account identity under a
-- key derived from JWT_SECRET; the account number itself is never stored.
CREATE TABLE import_source_accounts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key_id VARCHAR(16) NOT NULL,
    identity_hash VARCHAR(64) NOT NULL,
    account_masked VARCHAR(50) NOT NULL,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_import_source_accounts_user_identity
      UNIQUE (user_id, identity_hash)
);
CREATE INDEX idx_import_source_accounts_account
    ON import_source_accounts(account_id);

-- Staged import files: the decrypted bytes of a binary upload (.mny today),
-- held between the wizard's parse/preview call and the background import so any
-- backend replica can run the job. The user's Money password is request-scoped
-- and never stored here. See migration 117.
CREATE TABLE import_staged_files (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    filename VARCHAR(255) NOT NULL,
    source_format VARCHAR(20) NOT NULL DEFAULT 'mny',
    size_bytes BIGINT NOT NULL,
    sha256 CHAR(64) NOT NULL,
    data BYTEA NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMP NOT NULL
);

CREATE INDEX idx_import_staged_files_user ON import_staged_files(user_id);
CREATE INDEX idx_import_staged_files_expires ON import_staged_files(expires_at);

-- One row per background import attempt. A failed job keeps its staged file so
-- Retry is a new job over the same bytes.
CREATE TABLE import_jobs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    staged_file_id UUID REFERENCES import_staged_files(id) ON DELETE SET NULL,
    source_format VARCHAR(20) NOT NULL DEFAULT 'mny',
    status VARCHAR(20) NOT NULL DEFAULT 'pending', -- 'pending' | 'running' | 'completed' | 'failed'
    options JSONB NOT NULL DEFAULT '{}'::jsonb,
    progress JSONB,
    result JSONB,
    error_key VARCHAR(100),
    error_detail TEXT,
    retryable BOOLEAN NOT NULL DEFAULT false,
    -- Set inside the import transaction, so it commits with the rows it
    -- describes (migration 140). Distinguishes "failed before writing anything,
    -- retry is free" from "the ledger is already written and only the completion
    -- metadata is missing" -- two states the retryable flag used to fold into
    -- one and offer as an ordinary retry, which re-imported the file.
    data_committed BOOLEAN NOT NULL DEFAULT false,
    -- The current attempt's identity (migration 144), minted by `claim()` and
    -- required by every write the worker makes. The reaper clears it, which is
    -- what stops a worker it already gave up on from committing anyway: the
    -- import transaction's last statement is a fenced compare-and-set on this
    -- column, and a zero-row result rolls the whole import back (audit RV4-001).
    attempt_token UUID,
    -- The staged file's digest, copied by the commit checkpoint inside the import
    -- transaction (migration 20261022061534). Held by the unique index below, so
    -- the same bytes cannot be committed into one user's ledger twice; cleared
    -- when a "start fresh" import's wipe removed the rows it vouched for.
    content_sha256 CHAR(64),
    heartbeat_at TIMESTAMP,
    started_at TIMESTAMP,
    completed_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    -- Load-bearing for the partial unique index below, not cosmetic: its
    -- predicate names two statuses, so a status the application never intended
    -- would sit outside the predicate and let a second active job exist.
    CONSTRAINT import_jobs_status_check
        CHECK (status IN ('pending', 'running', 'completed', 'failed'))
);

-- `data_committed` may only go false -> true while the job is `running`
-- (migration 145). The application checkpoint also requires the attempt's token,
-- but that only binds code that knows the column exists: during a rolling
-- deployment a previous-version worker runs `UPDATE import_jobs SET
-- data_committed = true WHERE id = $1`, naming no token, and would otherwise
-- commit the whole file after the new reaper had already failed the job and
-- advertised a retry (audit RRV4-001). The reaper's action is `status = 'failed'`,
-- so this refuses exactly that commit -- to either version -- as a statement error
-- that aborts the import transaction.
--
-- Deliberately not "and has a token": an old worker's normal unreaped state is
-- `running` with a NULL token, and refusing that would break every import in
-- flight during the rollout.
CREATE OR REPLACE FUNCTION reject_unfenced_import_checkpoint() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION
      'import job % may not record a data commit while status is %; the attempt was reaped',
      OLD.id, NEW.status
      USING ERRCODE = 'raise_exception';
END;
$$;

CREATE TRIGGER trg_import_job_fenced_checkpoint
    BEFORE UPDATE ON import_jobs
    FOR EACH ROW
    WHEN (
      NEW.data_committed
      AND NOT OLD.data_committed
      AND NEW.status <> 'running'
    )
    EXECUTE FUNCTION reject_unfenced_import_checkpoint();

CREATE INDEX idx_import_jobs_user ON import_jobs(user_id);
CREATE INDEX idx_import_jobs_staged_file ON import_jobs(staged_file_id);
CREATE INDEX idx_import_jobs_running_heartbeat ON import_jobs(heartbeat_at) WHERE status = 'running';
-- One active import per user, enforced where it cannot be raced (migration 140).
-- The key is the user because that is what the product blocks on: hasActiveJob()
-- asks only whether this user has any pending/running job, and the 409 says "an
-- import is already running".
--
-- A fresh database is trivially in this state; an upgraded one need not be, since
-- more than one active job is exactly what the pre-136 code could produce. The
-- migration therefore repairs before it constrains -- see its preflight, and
-- backend/test/integration/migration-140-preflight.integration.spec.ts.
CREATE UNIQUE INDEX idx_import_jobs_one_active_per_user
    ON import_jobs(user_id)
    WHERE status IN ('pending', 'running');
-- One committed import per user and file content (audit A26-H08). The service
-- refuses the start first; this is what makes a second commit of the same bytes
-- abort its own import transaction.
CREATE UNIQUE INDEX idx_import_jobs_committed_content
    ON import_jobs(user_id, content_sha256)
    WHERE content_sha256 IS NOT NULL;

CREATE TRIGGER update_import_jobs_updated_at BEFORE UPDATE ON import_jobs FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- One row per backup restore, so the client can poll how it ended after a proxy
-- closed the request (issue #3077; migration 20261215205921). `running` moves
-- its heartbeat_at while it works; a stale heartbeat is a replica that died
-- mid-restore, and the service fails the row. Finished rows are purged after a
-- day.
CREATE TABLE restore_runs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status VARCHAR(20) NOT NULL DEFAULT 'running',
    result JSONB,
    failure_reason VARCHAR(20),
    error_message TEXT,
    heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT restore_runs_status_check
        CHECK (status IN ('running', 'committed', 'failed')),
    CONSTRAINT restore_runs_failure_reason_check
        CHECK (failure_reason IS NULL OR failure_reason IN ('refused', 'abandoned', 'stalled', 'error'))
);

CREATE INDEX idx_restore_runs_user_started
    ON restore_runs(user_id, started_at DESC);
CREATE INDEX idx_restore_runs_completed_at
    ON restore_runs(completed_at) WHERE completed_at IS NOT NULL;
-- One running restore per user, where it cannot be raced: the 409 a second
-- upload receives is this index refusing its insert.
CREATE UNIQUE INDEX idx_restore_runs_one_running_per_user
    ON restore_runs(user_id) WHERE status = 'running';

CREATE TRIGGER update_restore_runs_updated_at
  BEFORE UPDATE ON restore_runs
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Bank sync (Open Banking / PSD2 through a regulated aggregator; the first
-- provider is Enable Banking): docs/specs/bank-sync.md section 4. The defaults
-- on provider, psu_type, status, auto_sync and the counters exist for the RLS
-- spec's generic row seeder.
--
-- Credentials: one row per user and provider. private_key_enc is the RSA
-- private key encrypted with EncryptionService and never returned to a client
-- (INV-BANKSYNC-002); it is deliberately not named api_key_enc.
CREATE TABLE bank_sync_credentials (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider VARCHAR(30) NOT NULL DEFAULT 'enable_banking',
    application_id VARCHAR(100),
    private_key_enc TEXT,
    access_url_enc TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_bank_sync_credentials_provider
      CHECK (provider IN ('enable_banking', 'simplefin')),
    CONSTRAINT uq_bank_sync_credentials_user_provider
      UNIQUE (user_id, provider),
    CONSTRAINT uq_bank_sync_credentials_id_user
      UNIQUE (id, user_id),
    CONSTRAINT ck_bank_sync_credentials_shape CHECK ((provider = 'enable_banking' AND application_id IS NOT NULL AND private_key_enc IS NOT NULL AND access_url_enc IS NULL) OR (provider = 'simplefin' AND application_id IS NULL AND private_key_enc IS NULL AND access_url_enc IS NOT NULL))
);

CREATE TABLE bank_sync_provider_requests (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    credential_id UUID NOT NULL,
    requested_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_bank_sync_provider_requests_credential_owner
      FOREIGN KEY (credential_id, user_id) REFERENCES bank_sync_credentials(id, user_id) ON DELETE CASCADE
);
CREATE INDEX idx_bank_sync_provider_requests_window
    ON bank_sync_provider_requests(credential_id, requested_at);

-- SimpleFIN downloads kept for reuse (issue #3134): the raw Account Set
-- responses of one complete read, encrypted under ENCRYPTION_KEY, reused by a
-- preview and its confirmation for 24 hours after fetched_at, then purged. While
-- rows of a bank account wait for a decision, a read stays for their review, up
-- to 30 days (SIMPLEFIN_REVIEW_KEEP_DAYS, issue #3491).
CREATE TABLE bank_sync_simplefin_reads (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    credential_id UUID NOT NULL,
    access_url_hash VARCHAR(64) NOT NULL,
    date_from DATE NOT NULL,
    date_to DATE NOT NULL,
    reaches_present BOOLEAN NOT NULL,
    padded BOOLEAN NOT NULL,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    payload_enc TEXT NOT NULL,
    CONSTRAINT bank_sync_simplefin_reads_range_check CHECK (date_from <= date_to),
    CONSTRAINT fk_bank_sync_simplefin_reads_credential_owner
      FOREIGN KEY (credential_id, user_id) REFERENCES bank_sync_credentials(id, user_id) ON DELETE CASCADE
);
CREATE INDEX idx_bank_sync_simplefin_reads_credential
    ON bank_sync_simplefin_reads(credential_id, fetched_at);
CREATE INDEX idx_bank_sync_simplefin_reads_fetched_at
    ON bank_sync_simplefin_reads(fetched_at);

-- Connections: one authorization of one user at one institution.
-- auth_state_hash is the SHA-256 hex of the one-time OAuth state; clearing it
-- is the claim that makes a replayed callback find nothing. psu_type is kept
-- so a re-authorization asks for the same kind of access.
CREATE TABLE bank_sync_connections (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider VARCHAR(30) NOT NULL DEFAULT 'enable_banking',
    institution_name VARCHAR(255) NOT NULL,
    institution_country VARCHAR(2) NOT NULL,
    psu_type VARCHAR(20) NOT NULL DEFAULT 'personal',
    status VARCHAR(20) NOT NULL DEFAULT 'pending',
    auth_state_hash VARCHAR(64),
    auth_started_at TIMESTAMPTZ,
    external_session_id VARCHAR(255),
    valid_until TIMESTAMPTZ,
    auto_sync BOOLEAN NOT NULL DEFAULT true,
    last_error VARCHAR(500),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- How the daily sync reports a successful run (docs/specs/bank-sync-notifications.md
    -- section 3); a column added by 20261001202917_bank_sync_notify_success.sql.
    notify_success VARCHAR(20) NOT NULL DEFAULT 'when_imported',
    -- Whether a synced transaction is tagged with the bank's operation type
    -- (docs/specs/bank-sync.md section 7b); a column added by
    -- 20261002074622_bank_sync_exceptions_and_operation_tags.sql.
    tag_operation_type BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT ck_bank_sync_connections_provider
      CHECK (provider IN ('enable_banking', 'simplefin')),
    CONSTRAINT ck_bank_sync_connections_psu_type
      CHECK (psu_type IN ('personal', 'business')),
    CONSTRAINT ck_bank_sync_connections_status
      CHECK (status IN ('pending', 'active', 'expired', 'revoked', 'failed')),
    CONSTRAINT ck_bank_sync_connections_notify_success
      CHECK (notify_success IN ('always', 'when_imported', 'never'))
);

CREATE INDEX idx_bank_sync_connections_user ON bank_sync_connections(user_id);
CREATE UNIQUE INDEX uq_bank_sync_connections_auth_state
    ON bank_sync_connections(auth_state_hash)
    WHERE auth_state_hash IS NOT NULL;

-- Bank accounts: one account a connection can read, mapped to at most one
-- Monize account. account_id is ON DELETE SET NULL (deleting the Monize account
-- unlinks the bank account); a linked row always has a cut-off date.
-- bank_balance is what the bank reported, at money precision; it never writes
-- accounts.current_balance.
CREATE TABLE bank_sync_accounts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    connection_id UUID NOT NULL REFERENCES bank_sync_connections(id) ON DELETE CASCADE,
    external_account_id VARCHAR(255) NOT NULL,
    identification_hash VARCHAR(255),
    display_name VARCHAR(255),
    identifier_masked VARCHAR(50),
    account_identifier VARCHAR(64),
    cash_account_type VARCHAR(10),
    currency_code VARCHAR(3),
    account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
    sync_from_date DATE,
    backfill_through DATE,
    last_synced_at TIMESTAMPTZ,
    last_success_at TIMESTAMPTZ,
    last_sync_status VARCHAR(20),
    last_sync_error VARCHAR(500),
    last_imported_count INTEGER NOT NULL DEFAULT 0,
    last_skipped_count INTEGER NOT NULL DEFAULT 0,
    last_refused_count INTEGER NOT NULL DEFAULT 0,
    -- Possible duplicates the last write held back for the person to decide
    -- (docs/specs/import-duplicate-review.md section 4).
    held_duplicate_count INTEGER NOT NULL DEFAULT 0,
    -- The account's rows in bank_sync_waiting_rows with unlisted_at NULL, set in
    -- the transaction that writes them; above zero, the account has rows to
    -- review, and keeps syncing the others (docs/specs/bank-sync.md section 7b).
    waiting_row_count INTEGER NOT NULL DEFAULT 0,
    bank_balance NUMERIC(24,8),
    bank_balance_currency VARCHAR(3),
    bank_balance_date DATE,
    bank_balance_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_bank_sync_accounts_last_sync_status
      CHECK (last_sync_status IS NULL OR last_sync_status IN ('succeeded', 'failed')),
    CONSTRAINT ck_bank_sync_accounts_linked_has_cutoff
      CHECK (account_id IS NULL OR sync_from_date IS NOT NULL),
    CONSTRAINT ck_bank_sync_accounts_counts
      CHECK (last_imported_count >= 0 AND last_skipped_count >= 0 AND last_refused_count >= 0),
    CONSTRAINT ck_bank_sync_accounts_held_duplicate_count
      CHECK (held_duplicate_count >= 0),
    CONSTRAINT ck_bank_sync_accounts_waiting_row_count
      CHECK (waiting_row_count >= 0),
    CONSTRAINT uq_bank_sync_accounts_connection_external
      UNIQUE (connection_id, external_account_id)
);

CREATE INDEX idx_bank_sync_accounts_user ON bank_sync_accounts(user_id);
CREATE UNIQUE INDEX uq_bank_sync_accounts_account
    ON bank_sync_accounts(account_id)
    WHERE account_id IS NOT NULL;

-- The ledger behind INV-BANKSYNC-001 (a bank transaction is imported into a
-- Monize account at most once): UNIQUE (account_id, external_key), keyed on the
-- Monize account so a disconnect and reconnect does not re-import history.
-- transaction_id is ON DELETE SET NULL, so a deleted Monize transaction keeps
-- its ledger row and the next sync does not bring it back.
CREATE TABLE bank_sync_imported_transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    external_key VARCHAR(255) NOT NULL,
    transaction_id UUID REFERENCES transactions(id) ON DELETE SET NULL,
    booking_date DATE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- Set when the user added the bank transaction to the exceptions from the
    -- preview: the row then has no transaction and still claims the key, so no
    -- later sync imports it (docs/specs/bank-sync.md section 7b); a column added
    -- by 20261002074622_bank_sync_exceptions_and_operation_tags.sql.
    excluded_at TIMESTAMPTZ,
    -- How the bank row came to be in Monize. NULL on an exception, and on a row
    -- from before this was recorded (docs/specs/bank-sync.md section 7c).
    outcome VARCHAR(10),
    CONSTRAINT uq_bank_sync_imported_transactions_key
      UNIQUE (account_id, external_key),
    CONSTRAINT ck_bank_sync_imported_transactions_outcome
      CHECK (outcome IN ('imported', 'merged', 'kept', 'replaced'))
);

CREATE INDEX idx_bank_sync_imported_transactions_user
    ON bank_sync_imported_transactions(user_id);
-- The ON DELETE SET NULL above scans this column whenever a transaction row is
-- deleted; without the index that is a sequential scan of the ledger.
CREATE INDEX idx_bank_sync_imported_transactions_transaction
    ON bank_sync_imported_transactions(transaction_id)
    WHERE transaction_id IS NOT NULL;

-- The bank rows the person has not decided about yet (docs/specs/bank-sync.md
-- section 7b): left with "Skip now", or a possible duplicate left for later. A
-- row here claims nothing, unlike a ledger row above; no sync imports it
-- without a decision that names it.
CREATE TABLE bank_sync_waiting_rows (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    bank_account_id UUID NOT NULL REFERENCES bank_sync_accounts(id) ON DELETE CASCADE,
    external_key VARCHAR(255) NOT NULL,
    booking_date DATE NOT NULL,
    -- When its wait began; it begins anew when the bank lists an unlisted row again.
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- Set when a confirmed preview no longer listed the row: it no longer counts as
    -- waiting, and is still not imported unasked if the bank lists it again.
    unlisted_at TIMESTAMPTZ,
    -- What the bank said about the row, which an AI assistant may propose about
    -- (docs/specs/bank-sync-assistant-matches.md). NULL on a row stored before
    -- the content was kept. The transaction a row looks like is never stored.
    amount NUMERIC(24,8),
    currency_code VARCHAR(3),
    payee_text TEXT,
    description TEXT,
    reference_number VARCHAR(100),
    CONSTRAINT uq_bank_sync_waiting_rows_key
      UNIQUE (bank_account_id, external_key)
);

CREATE INDEX idx_bank_sync_waiting_rows_user
    ON bank_sync_waiting_rows(user_id);

ALTER TABLE ai_review_requests
    ADD CONSTRAINT ai_review_requests_bank_sync_waiting_row_id_fkey
    FOREIGN KEY (bank_sync_waiting_row_id) REFERENCES bank_sync_waiting_rows(id) ON DELETE SET NULL;

-- What the last download of a bank account held, for the read-only list
-- "Downloaded transactions" (docs/specs/bank-sync.md section 7c): the fields the
-- planner read of each row, encrypted. One row per bank account, replaced by each
-- new download; nothing is imported or reviewed from it.
CREATE TABLE bank_sync_last_downloads (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    bank_account_id UUID NOT NULL REFERENCES bank_sync_accounts(id) ON DELETE CASCADE,
    fetched_at TIMESTAMPTZ NOT NULL,
    date_from DATE NOT NULL,
    date_to DATE NOT NULL,
    pending_count INTEGER NOT NULL DEFAULT 0,
    rows_enc TEXT NOT NULL,
    CONSTRAINT uq_bank_sync_last_downloads_bank_account
      UNIQUE (bank_account_id),
    CONSTRAINT ck_bank_sync_last_downloads_pending_count
      CHECK (pending_count >= 0)
);

CREATE INDEX idx_bank_sync_last_downloads_user
    ON bank_sync_last_downloads(user_id);

-- Every decision a person approved from an assistant's proposal, with the
-- transaction's date, reference and status before and after, so it can be
-- undone. It outlives the bank connection and the transaction.
CREATE TABLE bank_sync_decision_log (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    external_key VARCHAR(255) NOT NULL,
    ledger_row_id UUID NOT NULL,
    bank_identification_hash VARCHAR(255),
    decision VARCHAR(10) NOT NULL DEFAULT 'keep',
    assistant_source VARCHAR(10) NOT NULL,
    assistant_name VARCHAR(255),
    transaction_id UUID REFERENCES transactions(id) ON DELETE SET NULL,
    bank_date DATE NOT NULL,
    bank_amount NUMERIC(24,8) NOT NULL,
    currency_code VARCHAR(3) NOT NULL,
    bank_payee_text TEXT,
    bank_description TEXT,
    bank_reference VARCHAR(100),
    before_date DATE NOT NULL,
    before_reference VARCHAR(100),
    before_status VARCHAR(20) NOT NULL,
    after_date DATE NOT NULL,
    after_reference VARCHAR(100),
    after_status VARCHAR(20) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    undone_at TIMESTAMPTZ,
    CONSTRAINT ck_bank_sync_decision_log_decision
      CHECK (decision IN ('merge', 'keep', 'except')),
    CONSTRAINT ck_bank_sync_decision_log_source
      CHECK (assistant_source IN ('monize', 'mcp'))
);
CREATE INDEX idx_bank_sync_decision_log_user
    ON bank_sync_decision_log(user_id, created_at DESC);
CREATE INDEX idx_bank_sync_decision_log_transaction
    ON bank_sync_decision_log(transaction_id) WHERE transaction_id IS NOT NULL;

-- KMyMoney sync keys (20261211020105_kmy_sync_keys.sql,
-- docs/specs/kmymoney-sync.md section 4.3): which Monize rows each KMyMoney id
-- of each KMyMoney file produced. A NULL kmm_file_id is the keyless marker
-- (at most one per user): the profile holds KMyMoney data no key describes,
-- which gates a first import into it (spec 6.3). Every target is ON DELETE
-- CASCADE, so an entity or row deleted in Monize reads as unmapped.
CREATE TABLE kmy_sync_files (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kmm_file_id VARCHAR(36),
    last_synced_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_kmy_sync_files_user_file UNIQUE (user_id, kmm_file_id)
);

CREATE UNIQUE INDEX uq_kmy_sync_files_user_keyless
    ON kmy_sync_files(user_id) WHERE kmm_file_id IS NULL;

CREATE TABLE kmy_sync_entities (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    sync_file_id UUID NOT NULL REFERENCES kmy_sync_files(id) ON DELETE CASCADE,
    kind VARCHAR(20) NOT NULL,
    kmy_id VARCHAR(100) NOT NULL,
    account_id UUID REFERENCES accounts(id) ON DELETE CASCADE,
    category_id UUID REFERENCES categories(id) ON DELETE CASCADE,
    payee_id UUID REFERENCES payees(id) ON DELETE CASCADE,
    tag_id UUID REFERENCES tags(id) ON DELETE CASCADE,
    security_id UUID REFERENCES securities(id) ON DELETE CASCADE,
    scheduled_transaction_id UUID REFERENCES scheduled_transactions(id) ON DELETE CASCADE,
    CONSTRAINT ck_kmy_sync_entities_one_target CHECK (
        num_nonnulls(account_id, category_id, payee_id, tag_id, security_id,
                     scheduled_transaction_id) = 1
        AND CASE kind
            WHEN 'account' THEN account_id IS NOT NULL
            WHEN 'category' THEN category_id IS NOT NULL
            WHEN 'payee' THEN payee_id IS NOT NULL
            WHEN 'tag' THEN tag_id IS NOT NULL
            WHEN 'security' THEN security_id IS NOT NULL
            WHEN 'schedule' THEN scheduled_transaction_id IS NOT NULL
            ELSE false
        END
    ),
    CONSTRAINT uq_kmy_sync_entities_key UNIQUE (sync_file_id, kind, kmy_id)
);

CREATE INDEX idx_kmy_sync_entities_user
    ON kmy_sync_entities(user_id);
CREATE INDEX idx_kmy_sync_entities_account
    ON kmy_sync_entities(account_id) WHERE account_id IS NOT NULL;
CREATE INDEX idx_kmy_sync_entities_category
    ON kmy_sync_entities(category_id) WHERE category_id IS NOT NULL;
CREATE INDEX idx_kmy_sync_entities_payee
    ON kmy_sync_entities(payee_id) WHERE payee_id IS NOT NULL;
CREATE INDEX idx_kmy_sync_entities_tag
    ON kmy_sync_entities(tag_id) WHERE tag_id IS NOT NULL;
CREATE INDEX idx_kmy_sync_entities_security
    ON kmy_sync_entities(security_id) WHERE security_id IS NOT NULL;
CREATE INDEX idx_kmy_sync_entities_schedule
    ON kmy_sync_entities(scheduled_transaction_id)
    WHERE scheduled_transaction_id IS NOT NULL;

CREATE TABLE kmy_sync_transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    sync_file_id UUID NOT NULL REFERENCES kmy_sync_files(id) ON DELETE CASCADE,
    kmy_transaction_id VARCHAR(100) NOT NULL,
    hash_version SMALLINT NOT NULL,
    source_hash CHAR(64) NOT NULL,
    monize_fingerprint CHAR(64) NOT NULL,
    row_count SMALLINT NOT NULL,
    source_deleted_at TIMESTAMPTZ,
    synced_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT uq_kmy_sync_transactions_key UNIQUE (sync_file_id, kmy_transaction_id)
);

CREATE INDEX idx_kmy_sync_transactions_user
    ON kmy_sync_transactions(user_id);

CREATE TABLE kmy_sync_transaction_rows (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    sync_transaction_id UUID NOT NULL REFERENCES kmy_sync_transactions(id) ON DELETE CASCADE,
    transaction_id UUID REFERENCES transactions(id) ON DELETE CASCADE,
    investment_transaction_id UUID REFERENCES investment_transactions(id) ON DELETE CASCADE,
    CONSTRAINT ck_kmy_sync_transaction_rows_one_target
        CHECK (num_nonnulls(transaction_id, investment_transaction_id) = 1)
);

CREATE INDEX idx_kmy_sync_transaction_rows_user
    ON kmy_sync_transaction_rows(user_id);
CREATE INDEX idx_kmy_sync_transaction_rows_key
    ON kmy_sync_transaction_rows(sync_transaction_id);
CREATE INDEX idx_kmy_sync_transaction_rows_transaction
    ON kmy_sync_transaction_rows(transaction_id)
    WHERE transaction_id IS NOT NULL;
CREATE INDEX idx_kmy_sync_transaction_rows_investment
    ON kmy_sync_transaction_rows(investment_transaction_id)
    WHERE investment_transaction_id IS NOT NULL;

CREATE TRIGGER update_bank_sync_credentials_updated_at BEFORE UPDATE ON bank_sync_credentials FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_bank_sync_connections_updated_at BEFORE UPDATE ON bank_sync_connections FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_bank_sync_accounts_updated_at BEFORE UPDATE ON bank_sync_accounts FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Durable claims on per-user work that must happen at most once (migration 140).
--
-- ScheduleModule lives in the API process, so every backend replica fires every
-- cron (docs/cron-jobs.md). A guard held in process memory is therefore not a
-- guard -- each replica has its own -- and "query for a row like the one I am
-- about to write" is a check-then-act both replicas pass. The unique key makes
-- the claim itself the atomic operation.
--
-- expires_at NULL means a permanent claim (one delivery per user per window);
-- a timestamp means a lease a later worker may retake once it has passed, so a
-- replica killed mid-run does not lock the user out.
CREATE TABLE job_claims (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    claim_type VARCHAR(64) NOT NULL,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    claim_key VARCHAR(200) NOT NULL,
    claimed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- The lease: present while a replica is doing the work, gone or past when it
    -- is not. NULL on a legacy permanent claim.
    expires_at TIMESTAMP,
    -- When the side effect this claim coordinates actually happened
    -- (migration 140). Written *after* the send, and re-read under the lease to
    -- decide whether the work is still owed: a claim taken before the send says
    -- only that somebody intended to send, and an intention does not survive the
    -- process holding it (audit RV4-006). A delivered row is never retaken.
    delivered_at TIMESTAMP,
    -- Which attempt owns the current lease (migration 142). The key above
    -- identifies the *work*; this identifies the holder, so a worker delayed past
    -- its own expiry cannot release a lease another replica has retaken or record a
    -- delivery for a send that replica has not finished (audit DR-RRV4-01). NULL for
    -- a permanent `claimOnce` row, which has no attempt to identify.
    lease_token UUID
);

CREATE UNIQUE INDEX idx_job_claims_key ON job_claims(claim_type, user_id, claim_key);
CREATE INDEX idx_job_claims_claimed_at ON job_claims(claimed_at);

-- Lease-ownership enforcement (migration 142). A session mutating a *live tokenized*
-- lease must own it, proven by the transaction-local `app.job_claim_lease_token`
-- GUC the new release/markDelivered set. The previous binary never sets it, so it
-- cannot delete or mark a lease this deployment has retaken. The WHEN clauses
-- exclude expired rows (retakes, retention sweep), permanent claimOnce rows
-- (NULL token) and delivered rows (NULL expiry), so only the tokenized writes and
-- the old binary's untokenized ones ever reach the guard.
--
-- The depth check exempts the ON DELETE CASCADE from `users`: a cascade carries no
-- lease token because it is the owner going away, not an attempt on the lease, and
-- without the exemption deleting an account raised for as long as the user held any
-- live tokenized lease. A direct DELETE fires this at depth 1; the cascade runs as a
-- trigger on `users` and fires it at depth 2.
CREATE OR REPLACE FUNCTION guard_job_claim_lease_ownership() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
    -- Reached from another trigger: the only such path is the ON DELETE CASCADE
    -- from `users`. Nothing to own once the owner is gone.
    IF pg_trigger_depth() > 1 THEN
        IF TG_OP = 'DELETE' THEN
            RETURN OLD;
        END IF;
        RETURN NEW;
    END IF;

    IF COALESCE(current_setting('app.job_claim_lease_token', true), '')
       IS DISTINCT FROM OLD.lease_token::text THEN
        RAISE EXCEPTION
          'job_claims lease % (%/%/%) is held by another attempt; this session does not own it',
          OLD.lease_token, OLD.claim_type, OLD.user_id, OLD.claim_key
          USING ERRCODE = 'raise_exception';
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_job_claims_guard_delete
    BEFORE DELETE ON job_claims
    FOR EACH ROW
    WHEN (
      OLD.lease_token IS NOT NULL
      AND OLD.expires_at IS NOT NULL
      AND OLD.expires_at > CURRENT_TIMESTAMP
    )
    EXECUTE FUNCTION guard_job_claim_lease_ownership();

CREATE TRIGGER trg_job_claims_guard_update
    BEFORE UPDATE ON job_claims
    FOR EACH ROW
    WHEN (
      OLD.lease_token IS NOT NULL
      AND OLD.expires_at IS NOT NULL
      AND OLD.expires_at > CURRENT_TIMESTAMP
    )
    EXECUTE FUNCTION guard_job_claim_lease_ownership();

-- Authentication attempt counters: the rate limits and lockouts that used to
-- live in a Map per process. A counter in process memory is not a limit when
-- more than one process serves the same account -- each replica enforces its
-- own -- and it forgets everything on a restart, which is the cheapest way to
-- clear a lockout there is.
--
-- No user_id: these are written on the failure path, before any identity is
-- established, and `key` is a hash so a table every session can read is not a
-- directory of who tried to log in. Exempt; see the block at the foot of this
-- file and docs/row-level-security-contract.md.
--
-- The increment and the window reset are one INSERT ... ON CONFLICT DO UPDATE
-- in the service, so two concurrent failures cannot lose one.
CREATE TABLE auth_attempt_counters (
    scope TEXT NOT NULL,
    key TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    window_expires_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (scope, key)
);

CREATE INDEX idx_auth_attempt_counters_expiry
    ON auth_attempt_counters(window_expires_at);

-- The HTTP throttler's counters in CLUSTER_MODE=multi, so a rate limit is one
-- budget per deployment rather than one per process. UNLOGGED on purpose: the
-- rows are a cache, written on every guarded request and meaningless once their
-- window passes, so crash-truncation costs one window of leniency and WAL for
-- them would be waste. `single` never writes here -- it keeps the library's
-- in-process Map.
CREATE UNLOGGED TABLE http_throttle_counters (
    name TEXT NOT NULL,
    key TEXT NOT NULL,
    hits INTEGER NOT NULL,
    window_expires_at TIMESTAMPTZ NOT NULL,
    blocked_until TIMESTAMPTZ,
    PRIMARY KEY (name, key)
);

CREATE INDEX idx_http_throttle_counters_expiry
    ON http_throttle_counters(window_expires_at);

-- One-shot claims: a TOTP code, a confirmed AI action descriptor. The claim is
-- the INSERT, so the winner is decided by the primary key rather than by a
-- read the loser also passed.
--
-- token_hash is SHA-256 of the secret, never the secret: with no owner column
-- every session can read this table, and what it holds must not be replayable.
CREATE TABLE single_use_tokens (
    purpose TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (purpose, token_hash)
);

CREATE INDEX idx_single_use_tokens_expiry
    ON single_use_tokens(expires_at);

-- Trigger for tags updated_at
CREATE TRIGGER update_tags_updated_at BEFORE UPDATE ON tags FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_transaction_rules_updated_at BEFORE UPDATE ON transaction_rules FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_ai_review_requests_updated_at BEFORE UPDATE ON ai_review_requests FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_email_receipt_mailboxes_updated_at BEFORE UPDATE ON email_receipt_mailboxes FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_email_receipt_parsers_updated_at BEFORE UPDATE ON email_receipt_parsers FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
-- The delivery pass's write of delivery_scanned_at keeps updated_at: bulk
-- reprocessing takes each email once by `updated_at < since`, and a profile's
-- reprocess count treats an email updated after the profile as read by it,
-- so a scan mark must not read as a receipt change.
CREATE TRIGGER update_email_receipts_updated_at BEFORE UPDATE ON email_receipts FOR EACH ROW
    WHEN (OLD.delivery_scanned_at IS NOT DISTINCT FROM NEW.delivery_scanned_at)
    EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_email_receipt_links_updated_at BEFORE UPDATE ON email_receipt_links FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Action History (undo/redo support)
CREATE TABLE action_history (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    entity_type VARCHAR(50) NOT NULL,
    entity_id UUID,
    action VARCHAR(20) NOT NULL,
    before_data JSONB,
    after_data JSONB,
    related_entities JSONB,
    is_undone BOOLEAN NOT NULL DEFAULT false,
    description VARCHAR(500) NOT NULL,
    description_key VARCHAR(100),
    description_params JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_action_history_user_created ON action_history(user_id, created_at DESC);
CREATE INDEX idx_action_history_user_undone ON action_history(user_id, is_undone, created_at DESC);

-- OAuth 2.1 Authorization Server payloads (node-oidc-provider adapter)
CREATE TABLE oauth_payloads (
    id VARCHAR(255) NOT NULL,
    model VARCHAR(50) NOT NULL,
    payload JSONB NOT NULL,
    grant_id VARCHAR(255),
    user_code VARCHAR(255),
    uid VARCHAR(255),
    expires_at TIMESTAMP,
    consumed_at TIMESTAMP,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id, model)
);

CREATE INDEX idx_oauth_payloads_grant ON oauth_payloads(grant_id) WHERE grant_id IS NOT NULL;
CREATE INDEX idx_oauth_payloads_uid ON oauth_payloads(uid) WHERE uid IS NOT NULL;
CREATE INDEX idx_oauth_payloads_user_code ON oauth_payloads(user_code) WHERE user_code IS NOT NULL;
CREATE INDEX idx_oauth_payloads_expires ON oauth_payloads(expires_at) WHERE expires_at IS NOT NULL;

-- Monte Carlo retirement-projection scenarios (saved simulation inputs)
CREATE TABLE monte_carlo_scenarios (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    account_ids UUID[] NOT NULL DEFAULT '{}',
    starting_value NUMERIC(24, 8) NOT NULL DEFAULT 0,
    use_current_balance BOOLEAN NOT NULL DEFAULT TRUE,

    years_to_retirement INTEGER NOT NULL,
    annual_contribution NUMERIC(24, 8) NOT NULL DEFAULT 0,
    contribution_growth_rate NUMERIC(8, 6) NOT NULL DEFAULT 0,

    years_in_retirement INTEGER NOT NULL DEFAULT 0,
    annual_withdrawal NUMERIC(24, 8) NOT NULL DEFAULT 0,

    expected_return NUMERIC(8, 6) NOT NULL,
    volatility NUMERIC(8, 6) NOT NULL,

    inflation_rate NUMERIC(8, 6) NOT NULL DEFAULT 0.025,
    show_real_values BOOLEAN NOT NULL DEFAULT FALSE,
    use_historical_returns BOOLEAN NOT NULL DEFAULT FALSE,

    simulation_count INTEGER NOT NULL DEFAULT 5000,
    target_value NUMERIC(24, 8),
    random_seed BIGINT,

    is_favourite BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    last_run_at TIMESTAMP,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT monte_carlo_scenarios_years_to_retirement_check
      CHECK (years_to_retirement BETWEEN 0 AND 100),
    CONSTRAINT monte_carlo_scenarios_years_in_retirement_check
      CHECK (years_in_retirement BETWEEN 0 AND 100),
    CONSTRAINT monte_carlo_scenarios_simulation_count_check
      CHECK (simulation_count BETWEEN 100 AND 50000),
    CONSTRAINT monte_carlo_scenarios_volatility_check
      CHECK (volatility >= 0)
);

CREATE INDEX idx_monte_carlo_scenarios_user ON monte_carlo_scenarios(user_id);
CREATE INDEX idx_monte_carlo_scenarios_user_sort ON monte_carlo_scenarios(user_id, sort_order);

CREATE TRIGGER update_monte_carlo_scenarios_updated_at
  BEFORE UPDATE ON monte_carlo_scenarios
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Per-scenario cash-flow events (one-time or recurring) layered on top of
-- the base contribution/withdrawal phases.
CREATE TABLE monte_carlo_cash_flows (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    scenario_id UUID NOT NULL REFERENCES monte_carlo_scenarios(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    amount NUMERIC(24, 8) NOT NULL,
    flow_type VARCHAR(20) NOT NULL,
    start_year INTEGER NOT NULL,
    end_year INTEGER,
    inflation_adjust BOOLEAN NOT NULL DEFAULT TRUE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT mc_cash_flows_type_check
      CHECK (flow_type IN ('ONE_TIME', 'RECURRING')),
    CONSTRAINT mc_cash_flows_start_year_check
      CHECK (start_year BETWEEN 1 AND 100),
    CONSTRAINT mc_cash_flows_end_year_check
      CHECK (end_year IS NULL OR end_year BETWEEN start_year AND 100)
);

CREATE INDEX idx_monte_carlo_cash_flows_scenario ON monte_carlo_cash_flows(scenario_id);

-- ============================================================
-- LOAN SCENARIOS (saved overpayment simulations)
-- ============================================================

CREATE TABLE loan_scenarios (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    recurring_extra_amount DECIMAL(24,8),
    recurring_extra_mode VARCHAR(64),
    recurring_extra_frequency VARCHAR(16),
    recurring_extra_start_date DATE,
    recurring_extra_end_date DATE,
    target_monthly_payment DECIMAL(24,8),
    target_monthly_payment_mode VARCHAR(64),
    target_monthly_payment_start_date DATE,
    target_monthly_payment_end_date DATE,
    lump_sums JSONB NOT NULL DEFAULT '[]',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_loan_scenarios_user ON loan_scenarios(user_id);
CREATE INDEX idx_loan_scenarios_account ON loan_scenarios(account_id);
CREATE UNIQUE INDEX idx_loan_scenarios_account_name
    ON loan_scenarios(user_id, account_id, LOWER(name));

-- ============================================================
-- LOAN RATE CHANGES (interest-rate history for loans/mortgages)
-- ============================================================

-- 'initial' rows snapshot the origination rate the first time a change is
-- recorded; 'inferred' rows are produced by detection from payment history.
CREATE TABLE loan_rate_changes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    effective_date DATE NOT NULL,
    annual_rate NUMERIC(8,4) NOT NULL,
    new_payment_amount NUMERIC(24,8),
    source VARCHAR(10) NOT NULL DEFAULT 'manual',
    note VARCHAR(500),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_loan_rate_changes_source CHECK (source IN ('manual', 'inferred', 'initial')),
    CONSTRAINT chk_loan_rate_changes_rate CHECK (annual_rate >= 0 AND annual_rate <= 100),
    CONSTRAINT uq_loan_rate_changes_account_date UNIQUE (account_id, effective_date)
);

CREATE INDEX idx_loan_rate_changes_user ON loan_rate_changes(user_id);
CREATE INDEX idx_loan_rate_changes_account_date
    ON loan_rate_changes(account_id, effective_date);

CREATE TABLE gem_strategies (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL DEFAULT 'GEM', -- scenario name; several per user
    cadence VARCHAR(20) NOT NULL DEFAULT 'MONTHLY', -- 'MONTHLY' | 'QUARTERLY'
    lookback_months INTEGER NOT NULL DEFAULT 12, -- momentum window
    tax_rate_percent NUMERIC(9,4), -- applied to an estimated realized gain
    commission_amount NUMERIC(24,8), -- per-switch broker commission estimate
    rules_source_url VARCHAR(500),
    rules_source_label VARCHAR(100),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_gem_strategies_user ON gem_strategies(user_id);

CREATE TRIGGER update_gem_strategies_updated_at
  BEFORE UPDATE ON gem_strategies
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- The brokerage accounts a strategy is run in. The signal is the same for all
-- of them; the report sums the strategy's securities across the set.
CREATE TABLE gem_strategy_accounts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    strategy_id UUID NOT NULL REFERENCES gem_strategies(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX idx_gem_strategy_accounts_pair ON gem_strategy_accounts(strategy_id, account_id);
CREATE INDEX idx_gem_strategy_accounts_user ON gem_strategy_accounts(user_id);

CREATE TABLE gem_strategy_assets (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    strategy_id UUID NOT NULL REFERENCES gem_strategies(id) ON DELETE CASCADE,
    role VARCHAR(20) NOT NULL, -- 'US_EQUITY' | 'EX_US_EQUITY' | 'EM_EQUITY' | 'SAFE' | 'RISK_FREE'
    security_id UUID REFERENCES securities(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX idx_gem_strategy_assets_role ON gem_strategy_assets(strategy_id, role);
CREATE INDEX idx_gem_strategy_assets_user ON gem_strategy_assets(user_id);

CREATE TRIGGER update_gem_strategy_assets_updated_at
  BEFORE UPDATE ON gem_strategy_assets
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TABLE gem_strategy_signals (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    strategy_id UUID NOT NULL REFERENCES gem_strategies(id) ON DELETE CASCADE,
    evaluated_on DATE NOT NULL, -- price date the decision was taken on
    effective_from DATE NOT NULL, -- first day the allocation applies
    state VARCHAR(10) NOT NULL, -- 'RISK_ON' | 'RISK_OFF'
    target_role VARCHAR(20),
    target_security_id UUID REFERENCES securities(id) ON DELETE SET NULL,
    target_weight_percent NUMERIC(9,4) NOT NULL DEFAULT 100,
    momentum JSONB NOT NULL DEFAULT '{}'::jsonb, -- percent per role at evaluation time
    benchmark_role VARCHAR(20), -- role the absolute test measured against; NULL reads as 'SAFE'
    spread_pp NUMERIC(12,4), -- US equity momentum minus benchmark momentum
    lead_pp NUMERIC(12,4), -- winner minus runner-up, RISK_ON only
    previous_role VARCHAR(20), -- role held before this evaluation
    -- Hash of the signal-driving configuration (cadence, lookback, role->security)
    -- this row was calculated under. A period whose fingerprint no longer matches
    -- the strategy is recomputed instead of being served as the current signal.
    config_fingerprint VARCHAR(64),
    -- Version of the evaluation code behind this row. A settings change is
    -- recomputed in place; an algorithm change is not, because the row records
    -- what was actually decided and executed. Older versions are legacy
    -- periods: left untouched, and left out of the current history.
    algorithm_version SMALLINT NOT NULL DEFAULT 1,
    executed BOOLEAN NOT NULL DEFAULT FALSE,
    executed_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- One row per period *per evaluation version*: an older version's row is an
-- immutable record of what was decided and executed, and must not stop the
-- current version from answering the same period.
CREATE UNIQUE INDEX idx_gem_strategy_signals_period ON gem_strategy_signals(strategy_id, evaluated_on, algorithm_version);
CREATE INDEX idx_gem_strategy_signals_user ON gem_strategy_signals(user_id);

-- ---------------------------------------------------------------------------
-- Web Push transport (migration 178).
--
-- push_instance_config is the deployment's push identity: one VAPID key pair
-- per Monize instance, generated on first start so a self-hosted administrator
-- registers nothing with Google, Apple or Firebase. The private half is
-- AES-256-GCM ciphertext under ENCRYPTION_KEY; an instance without that
-- variable stores no key at all rather than a plaintext secret. Deployment-wide
-- state with no owner column, so the table is RLS-exempt for the same reason
-- provider_health is -- see the marker block at the foot of the RLS section.
--
-- Neither table is exported by a backup (INTENTIONALLY_EXCLUDED_TABLES in
-- backend/src/backup/export-table-queries.ts): a subscription names a browser
-- on one machine talking to one origin under one VAPID key, and restoring a
-- production backup onto a test instance must not hand that instance the right
-- to push to real phones.
-- ---------------------------------------------------------------------------

CREATE TABLE push_chart_artifacts (
    id VARCHAR(64) PRIMARY KEY CHECK (id ~ '^[a-f0-9]{64}$'),
    expires_at TIMESTAMPTZ NOT NULL,
    png BYTEA NOT NULL CHECK (octet_length(png) <= 65536)
);
CREATE INDEX idx_push_chart_artifacts_expiry ON push_chart_artifacts(expires_at);

CREATE TABLE push_instance_config (
    -- Singleton. The key admits exactly one value, so a second insert is a
    -- conflict rather than a second push identity for one deployment.
    id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
    vapid_public_key VARCHAR(200) NOT NULL,
    vapid_private_key_enc TEXT NOT NULL,
    vapid_generated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- Instance kill-switch. Off hides the whole push surface from every
    -- account's settings and makes the sender a no-op; it does not delete
    -- subscriptions, so turning it back on restores the devices as they were.
    web_push_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ---------------------------------------------------------------------------
-- OIDC provider signing keys (migration 186).
--
-- oauth_instance_config is this deployment's OIDC signing identity: the JWKS
-- the provider signs ID tokens with, generated on first start. Without it
-- oidc-provider mints a development key pair per process, so two replicas serve
-- two /oauth/jwks documents and a client that fetched one cannot verify a token
-- signed by the other -- and a single pod does the same to itself across a
-- restart.
--
-- Singleton for the same reason push_instance_config is: the key admits exactly
-- one value, so replicas racing on first start collide and the loser re-reads
-- the winner's row. jwks_enc is AES-256-GCM ciphertext under ENCRYPTION_KEY; an
-- instance without that variable stores nothing and keeps the per-process
-- behaviour rather than writing private signing keys in clear. Deployment-wide
-- state with no owner column, so RLS-exempt -- see the marker block at the foot
-- of the RLS section.
--
-- Not exported by a backup (INTENTIONALLY_EXCLUDED_TABLES in
-- backend/src/backup/export-table-queries.ts): restoring a production backup
-- onto a test instance must not hand it the keys that sign for the real issuer.
-- ---------------------------------------------------------------------------

CREATE TABLE oauth_instance_config (
    -- Singleton. One deployment, one signing identity.
    id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
    jwks_enc TEXT NOT NULL,
    generated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE push_subscriptions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL,
    -- SHA-256 hex of the endpoint. The endpoint itself is unbounded text and a
    -- btree index has a row-size limit, so the hash is what gets indexed.
    endpoint_hash VARCHAR(64) NOT NULL,
    p256dh VARCHAR(255) NOT NULL,
    auth VARCHAR(255) NOT NULL,
    -- Which wire this subscription is delivered on (migration 184). 'webpush' is
    -- a browser vendor's push service; 'unifiedpush' is a distributor endpoint
    -- (ntfy/NextPush), the same encrypted Web Push protocol either way. The
    -- per-user channel toggles gate the two independently.
    transport VARCHAR(20) NOT NULL DEFAULT 'webpush'
        CONSTRAINT push_subscriptions_transport_check
        CHECK (transport IN ('webpush', 'unifiedpush')),
    device_name VARCHAR(100),
    user_agent VARCHAR(255),
    -- The address this subscription was registered from (migration 185), so the
    -- device list can tell two browsers on one machine apart -- `device_name` is
    -- derived from the User-Agent and is identical for both. Refreshed on each
    -- re-registration, alongside last_seen_at, and NEVER at delivery time: a
    -- push travels from this server to the push service, which reaches the
    -- device over a connection this deployment does not see, so the address a
    -- device is reachable at today is not knowable here.
    registered_ip INET,
    -- The instance identity this subscription was minted under. A rotation
    -- makes every older subscription undeliverable -- the push service checks
    -- the VAPID signature against the key the subscription was created with --
    -- so the column is what lets the sender skip a stale row even if the
    -- rotation that should have disabled it was interrupted.
    vapid_public_key VARCHAR(200) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_success_at TIMESTAMP,
    failure_count INTEGER NOT NULL DEFAULT 0,
    disabled_at TIMESTAMP,
    disabled_reason VARCHAR(40),
    -- A push device whose account signed out of this browser. Delivery skips it
    -- until the same account signs in there again (the subscribe upsert clears
    -- it). A healthy endpoint, so not a disable: `disabled_at` asks the user for
    -- a repair, and a hold needs none.
    held_at TIMESTAMP
);

-- Globally unique, not unique per user, and that is the security property.
--
-- A push subscription belongs to a browser profile and an origin, NOT to a
-- Monize session: two people sharing one browser get the same endpoint and the
-- same encryption keys from pushManager.subscribe(). Scoped per user, both rows
-- would survive and a notification addressed to the first account would be
-- decrypted and displayed on the device the second account is now using.
--
-- One row per endpoint, and the second subscriber is REFUSED rather than
-- allowed to take the row over: an endpoint is a string the caller supplied,
-- and no ownership check covers it, so a takeover would be a cross-tenant
-- delete on an unverified identifier -- and a silent one. The client answers
-- the refusal by unsubscribing and subscribing again, which mints a fresh
-- endpoint nobody holds. Logging out holds the row (held_at) and releases the
-- endpoint only when the hold is not confirmed.
CREATE UNIQUE INDEX idx_push_subscriptions_endpoint ON push_subscriptions(endpoint_hash);

-- Every send starts with "which of this user's devices are still live".
CREATE INDEX idx_push_subscriptions_user_live ON push_subscriptions(user_id) WHERE disabled_at IS NULL;

-- ---------------------------------------------------------------------------
-- Calendar day notes
--
-- One free-text note per user per calendar date, written and read from the
-- calendar's day panel. Nothing financial reads it and it moves no money.
--
-- UNIQUE (user_id, note_date) is what makes the write a single statement: the
-- upsert is INSERT ... ON CONFLICT DO UPDATE, so two saves of the same day
-- cannot interleave and a save never has to read first. It is also the only
-- index the table needs: the constraint already builds a btree on exactly
-- (user_id, note_date). The CHECK is the same
-- number as CALENDAR_DAY_NOTE_MAX_LENGTH on both layers;
-- backend/src/common/calendar-day-note.contract.spec.ts fails when the three
-- disagree.
-- ---------------------------------------------------------------------------

-- One free-text note over a run of consecutive days: note_date is the first day
-- and end_date the last, inclusive at both ends. A one-day note has both equal.
--
-- The exclusion constraint is what makes "the note covering this day" a
-- well-formed question: two spans of one user whose inclusive dateranges
-- overlap cannot both exist, so every day is covered by at most one note and
-- the editor can be reached from any day the span touches (INV-DAYNOTE-001).
-- It also indexes (user_id, span), which is the only way this table is read.
CREATE TABLE calendar_day_notes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    note_date DATE NOT NULL,
    end_date DATE NOT NULL,
    body TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_calendar_day_notes_span CHECK (end_date >= note_date AND end_date - note_date <= 366),
    CONSTRAINT ck_calendar_day_notes_body_length CHECK (char_length(body) BETWEEN 1 AND 2000),
    CONSTRAINT ex_calendar_day_notes_user_span EXCLUDE USING gist (
        user_id WITH =,
        daterange(note_date, end_date, '[]') WITH &&
    )
);

-- ---------------------------------------------------------------------------
-- Warranties (docs/specs/warranty-tracker.md sections 6.1 and 6.2)
--
-- One purchased item: its expiry, vendor, serial and model numbers and an
-- informational purchase price, optionally linked to the transaction that
-- bought it. A warranty never moves money: nothing sums `purchase_price`, and
-- the transaction link is ON DELETE SET NULL, so deleting the purchase keeps
-- the warranty. Status (lifetime, active, expiring, expired) is derived from
-- `expires_on` and `is_lifetime` by the application and never stored.
--
-- `expires_on` is the stored fact; a lifetime warranty may leave it NULL and
-- every other one must carry it (chk_warranty_expiry). The price carries its
-- own currency, both set or both NULL (chk_warranty_price_currency).
-- ---------------------------------------------------------------------------

CREATE TABLE warranties (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(200) NOT NULL,
    vendor_name VARCHAR(200),
    payee_id UUID REFERENCES payees(id) ON DELETE SET NULL,
    transaction_id UUID REFERENCES transactions(id) ON DELETE SET NULL,
    model_number VARCHAR(100),
    serial_numbers TEXT[] NOT NULL DEFAULT '{}',
    warranty_kind VARCHAR(20) NOT NULL DEFAULT 'manufacturer'
        CHECK (warranty_kind IN ('manufacturer', 'extended', 'store', 'other')),
    purchase_date DATE NOT NULL,
    expires_on DATE,
    is_lifetime BOOLEAN NOT NULL DEFAULT false,
    purchase_price NUMERIC(24,8) CHECK (purchase_price IS NULL OR purchase_price >= 0),
    currency_code VARCHAR(3) REFERENCES currencies(code),
    product_url VARCHAR(500),
    notes VARCHAR(2000),
    archived_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_warranty_expiry CHECK (is_lifetime OR expires_on IS NOT NULL),
    CONSTRAINT chk_warranty_expiry_after_purchase
        CHECK (expires_on IS NULL OR expires_on >= purchase_date),
    CONSTRAINT chk_warranty_price_currency
        CHECK ((purchase_price IS NULL) = (currency_code IS NULL))
);

-- The list, the widget and the reminder cron all read a user's unarchived rows
-- by expiry.
CREATE INDEX idx_warranties_user_status
    ON warranties(user_id, archived_at, expires_on);
CREATE INDEX idx_warranties_transaction ON warranties(transaction_id);
CREATE INDEX idx_warranties_payee ON warranties(payee_id);

CREATE TRIGGER update_warranties_updated_at
  BEFORE UPDATE ON warranties
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- The claims made against one warranty. A claim never changes the warranty's
-- status; it is a log the owner keeps.
CREATE TABLE warranty_claims (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    warranty_id UUID NOT NULL REFERENCES warranties(id) ON DELETE CASCADE,
    claim_date DATE NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'approved', 'denied', 'resolved')),
    description VARCHAR(2000),
    resolution VARCHAR(2000),
    resolved_on DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_warranty_claims_warranty ON warranty_claims(warranty_id);

-- A warranty's documents live in transaction_attachments (its second parent;
-- see that table). The column is declared there; the foreign key is added
-- here because warranties is defined after it. The name is the one PostgreSQL
-- gives an inline REFERENCES, which is how the migration adds it.
ALTER TABLE transaction_attachments ADD CONSTRAINT transaction_attachments_warranty_id_fkey
    FOREIGN KEY (warranty_id) REFERENCES warranties(id) ON DELETE CASCADE;

CREATE TRIGGER update_warranty_claims_updated_at
  BEFORE UPDATE ON warranty_claims
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ---------------------------------------------------------------------------
-- Delivery tracking (docs/specs/delivery-tracking.md section 3)
--
-- One package of one transaction (`deliveries`) and the observations of its
-- status (`delivery_events`), read from a stored email or entered by a person.
-- A delivery never moves money and never changes a transaction: it is a record
-- beside one, and dies with it (ON DELETE CASCADE). Deleting the stored email
-- keeps the event (ON DELETE SET NULL). An email event with no delivery is
-- unmatched; a manual event always has one
-- (chk_delivery_events_manual_has_delivery).
--
-- A delivery's `status` is the furthest of what its events count as
-- (docs/specs/pickup-orders.md section 3) and `status_at` the earliest time that
-- status was reached (INV-DELIVERY-001); one email yields at most one event
-- (uq_delivery_events_email_receipt, INV-DELIVERY-002). The CHECK value lists
-- are the constants in backend/src/deliveries/delivery-status.ts, compared with
-- this file by delivery-status.contract.spec.ts.
-- ---------------------------------------------------------------------------

CREATE TABLE deliveries (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    tracking_number VARCHAR(60),
    carrier VARCHAR(40),
    status VARCHAR(20) NOT NULL,
    status_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_deliveries_transaction_tracking
        UNIQUE NULLS NOT DISTINCT (transaction_id, tracking_number),
    CONSTRAINT chk_deliveries_status
        CHECK (status IN ('order_received', 'ready_to_ship', 'picked_up',
                          'in_transit', 'out_for_delivery', 'delivered',
                          'ready_for_pickup', 'collected'))
);

-- The report and the widget read a user's deliveries. A transaction's own
-- deliveries (the register, the edit form, the transaction cascade) are served
-- by uq_deliveries_transaction_tracking, which leads with transaction_id.
CREATE INDEX idx_deliveries_user ON deliveries(user_id);

CREATE TRIGGER update_deliveries_updated_at
  BEFORE UPDATE ON deliveries
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TABLE delivery_events (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    delivery_id UUID REFERENCES deliveries(id) ON DELETE CASCADE,
    email_receipt_id UUID REFERENCES email_receipts(id) ON DELETE SET NULL,
    status VARCHAR(20) NOT NULL,
    occurred_at TIMESTAMPTZ NOT NULL,
    source VARCHAR(10) NOT NULL,
    detected_by VARCHAR(10) NOT NULL,
    match_kind VARCHAR(20),
    tracking_number VARCHAR(60),
    carrier VARCHAR(40),
    dismissed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_delivery_events_status
        CHECK (status IN ('order_received', 'ready_to_ship', 'picked_up',
                          'in_transit', 'out_for_delivery', 'delivered',
                          'ready_for_pickup', 'collected')),
    CONSTRAINT chk_delivery_events_source
        CHECK (source IN ('email', 'manual')),
    CONSTRAINT chk_delivery_events_detected_by
        CHECK (detected_by IN ('rules', 'ai', 'manual')),
    CONSTRAINT chk_delivery_events_match_kind
        CHECK (match_kind IS NULL
               OR match_kind IN ('tracking', 'receipt', 'reference',
                                 'payee_domain', 'manual')),
    CONSTRAINT chk_delivery_events_manual_has_delivery
        CHECK (source = 'email' OR delivery_id IS NOT NULL)
);

-- A delivery's events (and the delivery cascade).
CREATE INDEX idx_delivery_events_delivery ON delivery_events(delivery_id);
-- One event per email; also serves the email's ON DELETE SET NULL.
CREATE UNIQUE INDEX uq_delivery_events_email_receipt
    ON delivery_events(email_receipt_id) WHERE email_receipt_id IS NOT NULL;
-- The rematch and the unmatched list: a user's unmatched, undismissed events
-- by date.
CREATE INDEX idx_delivery_events_unmatched
    ON delivery_events(user_id, occurred_at)
    WHERE delivery_id IS NULL AND dismissed_at IS NULL;

-- ---------------------------------------------------------------------------
-- Payroll deduction rules (docs/specs/payroll-deductions.md): a yearly maximum
-- per deduction category on one payroll scheduled bill. Read when an
-- occurrence posts (the deduction line is reduced to the room left under the
-- maximum) and when the cash-flow forecast is drawn; never writes the ledger
-- (INV-PAYROLL-001).
-- ---------------------------------------------------------------------------
CREATE TABLE payroll_deduction_rules (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scheduled_transaction_id UUID NOT NULL REFERENCES scheduled_transactions(id) ON DELETE CASCADE,
    category_id UUID NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    -- The most the category collects in one period, as a magnitude in the
    -- bill's account currency.
    yearly_maximum NUMERIC(24,8) NOT NULL CHECK (yearly_maximum >= 0),
    reset_period VARCHAR(20) NOT NULL DEFAULT 'YEARLY' CHECK (reset_period IN ('YEARLY')),
    -- The anchor: a period runs from one anniversary of this day to the day
    -- before the next.
    reset_date DATE NOT NULL,
    -- Read only when the bill carries no split line for the category; the
    -- line's own magnitude is the expected amount otherwise.
    expected_per_paycheque NUMERIC(24,8) CHECK (expected_per_paycheque IS NULL OR expected_per_paycheque >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_payroll_deduction_rule_line UNIQUE (scheduled_transaction_id, category_id)
);

CREATE INDEX idx_payroll_deduction_rules_user ON payroll_deduction_rules(user_id);
CREATE INDEX idx_payroll_deduction_rules_scheduled ON payroll_deduction_rules(scheduled_transaction_id);
CREATE INDEX idx_payroll_deduction_rules_category ON payroll_deduction_rules(category_id);

CREATE TRIGGER update_payroll_deduction_rules_updated_at
  BEFORE UPDATE ON payroll_deduction_rules
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- A rule's figures per period (docs/specs/payroll-deductions.md section 11):
-- the period starting on period_start uses the row with the greatest
-- period_start at or before it; a rule with no such row reads its own columns.
CREATE TABLE payroll_deduction_rule_periods (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    rule_id UUID NOT NULL REFERENCES payroll_deduction_rules(id) ON DELETE CASCADE,
    -- The first day of the period these figures apply from.
    period_start DATE NOT NULL,
    yearly_maximum NUMERIC(24,8) NOT NULL CHECK (yearly_maximum >= 0),
    -- Read only when the bill carries no split line for the category.
    expected_per_paycheque NUMERIC(24,8) CHECK (expected_per_paycheque IS NULL OR expected_per_paycheque >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_payroll_deduction_rule_period UNIQUE (rule_id, period_start)
);

CREATE INDEX idx_payroll_deduction_rule_periods_user ON payroll_deduction_rule_periods(user_id);

CREATE TRIGGER update_payroll_deduction_rule_periods_updated_at
  BEFORE UPDATE ON payroll_deduction_rule_periods
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ---------------------------------------------------------------------------
-- Retirement plans (docs/specs/retirement-accounts.md section 6; migration
-- 20261215003305): a registered plan's accounts, limits, contribution kinds
-- and yearly figures, read by the Taxes tool and the Tax Summary; never
-- writes the ledger (RA-1). Every reference to a user-owned row is a
-- composite foreign key with user_id, same-owner by construction; a kind's
-- limit is keyed on (limit_id, plan_id), so it is a limit of its own plan,
-- and its line on (tax_form_line_id, tax_form_id), so the line belongs to its
-- form. One account's date ranges never overlapping across the owner's plans
-- is a service check under the plan lock (spec 6.2), not a constraint.
-- ---------------------------------------------------------------------------
CREATE TABLE retirement_plans (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    -- Whose plan it is, such as a spouse's; free text.
    holder_name VARCHAR(255),
    -- What the plan's figures are converted to and shown in.
    currency_code VARCHAR(3) NOT NULL REFERENCES currencies(code),
    -- The default deadline of year N: this month and day in calendar year
    -- N + deadline_year_offset, the day clamped to the month's length.
    deadline_month SMALLINT NOT NULL DEFAULT 12,
    deadline_day SMALLINT NOT NULL DEFAULT 31,
    deadline_year_offset SMALLINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_retirement_plans_user_name UNIQUE (user_id, name),
    -- The target of every child table's (plan_id, user_id) key.
    CONSTRAINT uq_retirement_plans_id_user UNIQUE (id, user_id),
    CONSTRAINT chk_retirement_plans_deadline_month
        CHECK (deadline_month BETWEEN 1 AND 12),
    CONSTRAINT chk_retirement_plans_deadline_day
        CHECK (deadline_day BETWEEN 1 AND 31),
    CONSTRAINT chk_retirement_plans_deadline_year_offset
        CHECK (deadline_year_offset IN (0, 1))
);

CREATE TRIGGER update_retirement_plans_updated_at
  BEFORE UPDATE ON retirement_plans
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- The accounts a plan holds (6.2), each from valid_from through valid_to,
-- both inclusive; NULL is open-ended.
CREATE TABLE retirement_plan_accounts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    plan_id UUID NOT NULL,
    account_id UUID NOT NULL,
    valid_from DATE,
    valid_to DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_retirement_plan_accounts_valid_range
        CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_from <= valid_to),
    CONSTRAINT fk_retirement_plan_accounts_plan_owner
        FOREIGN KEY (plan_id, user_id) REFERENCES retirement_plans(id, user_id) ON DELETE CASCADE,
    CONSTRAINT fk_retirement_plan_accounts_account_owner
        FOREIGN KEY (account_id, user_id) REFERENCES accounts(id, user_id) ON DELETE CASCADE
);

CREATE INDEX idx_retirement_plan_accounts_user ON retirement_plan_accounts(user_id);
CREATE INDEX idx_retirement_plan_accounts_plan ON retirement_plan_accounts(plan_id);
CREATE INDEX idx_retirement_plan_accounts_account ON retirement_plan_accounts(account_id);

CREATE TRIGGER update_retirement_plan_accounts_updated_at
  BEFORE UPDATE ON retirement_plan_accounts
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- A plan's limits (6.3). TOTAL: a year's room is its entered figure.
-- CUMULATIVE: the room carries the unused figures of every earlier year.
CREATE TABLE retirement_plan_limits (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    plan_id UUID NOT NULL,
    name VARCHAR(255) NOT NULL,
    -- The order the plan's limits are listed in, from 0.
    position SMALLINT NOT NULL DEFAULT 0,
    room_mode VARCHAR(20) NOT NULL DEFAULT 'TOTAL',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_retirement_plan_limits_plan_name UNIQUE (plan_id, name),
    -- The target of a kind's (limit_id, plan_id) key: a limit of its own plan.
    CONSTRAINT uq_retirement_plan_limits_id_plan UNIQUE (id, plan_id),
    -- The target of a limit year's (limit_id, user_id) key.
    CONSTRAINT uq_retirement_plan_limits_id_user UNIQUE (id, user_id),
    CONSTRAINT chk_retirement_plan_limits_room_mode
        CHECK (room_mode IN ('TOTAL', 'CUMULATIVE')),
    CONSTRAINT fk_retirement_plan_limits_plan_owner
        FOREIGN KEY (plan_id, user_id) REFERENCES retirement_plans(id, user_id) ON DELETE CASCADE
);

-- plan_id lookups use uq_retirement_plan_limits_plan_name's leading column.
CREATE INDEX idx_retirement_plan_limits_user ON retirement_plan_limits(user_id);

CREATE TRIGGER update_retirement_plan_limits_updated_at
  BEFORE UPDATE ON retirement_plan_limits
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- What counts as a contribution to a plan (6.4), tried in position order, the
-- first match winning (RA-2). A kind with no category, no payee and
-- match_transfers_in false counts nothing. Deleting its category, payee,
-- limit, form or line clears only that column.
CREATE TABLE retirement_plan_kinds (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    plan_id UUID NOT NULL,
    name VARCHAR(255) NOT NULL,
    position SMALLINT NOT NULL DEFAULT 0,
    -- The limit this kind's rows count against; NULL counts against none.
    limit_id UUID,
    category_id UUID,
    payee_id UUID,
    match_transfers_in BOOLEAN NOT NULL DEFAULT false,
    -- How the Tax Summary reports this kind's rows; NULL leaves them under
    -- their categories.
    tax_treatment VARCHAR(20),
    tax_form_id UUID,
    -- A line of tax_form_id, never of another form.
    tax_form_line_id UUID,
    -- Which copy of the form, such as "2"; free text.
    tax_form_copy VARCHAR(50),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_retirement_plan_kinds_plan_name UNIQUE (plan_id, name),
    CONSTRAINT chk_retirement_plan_kinds_tax_treatment
        CHECK (tax_treatment IN ('DEDUCTIBLE', 'CREDIT', 'INFORMATIONAL')),
    -- A form, line or copy only with a treatment (spec 6.4).
    CONSTRAINT chk_retirement_plan_kinds_tax_fields_need_treatment
        CHECK (tax_treatment IS NOT NULL
               OR (tax_form_id IS NULL AND tax_form_line_id IS NULL AND tax_form_copy IS NULL)),
    -- A line without a form is refused. The composite foreign key below is
    -- MATCH SIMPLE, so on its own it would accept a line beside a NULL form.
    CONSTRAINT chk_retirement_plan_kinds_tax_line_needs_form
        CHECK (tax_form_line_id IS NULL OR tax_form_id IS NOT NULL),
    CONSTRAINT fk_retirement_plan_kinds_plan_owner
        FOREIGN KEY (plan_id, user_id) REFERENCES retirement_plans(id, user_id) ON DELETE CASCADE,
    CONSTRAINT fk_retirement_plan_kinds_limit
        FOREIGN KEY (limit_id, plan_id) REFERENCES retirement_plan_limits(id, plan_id)
        ON DELETE SET NULL (limit_id),
    CONSTRAINT fk_retirement_plan_kinds_category_owner
        FOREIGN KEY (category_id, user_id) REFERENCES categories(id, user_id)
        ON DELETE SET NULL (category_id),
    CONSTRAINT fk_retirement_plan_kinds_payee_owner
        FOREIGN KEY (payee_id, user_id) REFERENCES payees(id, user_id)
        ON DELETE SET NULL (payee_id),
    CONSTRAINT fk_retirement_plan_kinds_tax_form_owner
        FOREIGN KEY (tax_form_id, user_id) REFERENCES tax_forms(id, user_id)
        ON DELETE SET NULL (tax_form_id),
    CONSTRAINT fk_retirement_plan_kinds_tax_form_line
        FOREIGN KEY (tax_form_line_id, tax_form_id) REFERENCES tax_form_lines(id, tax_form_id)
        ON DELETE SET NULL (tax_form_line_id)
);

-- plan_id lookups use uq_retirement_plan_kinds_plan_name's leading column.
CREATE INDEX idx_retirement_plan_kinds_user ON retirement_plan_kinds(user_id);
CREATE INDEX idx_retirement_plan_kinds_limit ON retirement_plan_kinds(limit_id);
CREATE INDEX idx_retirement_plan_kinds_category ON retirement_plan_kinds(category_id);
CREATE INDEX idx_retirement_plan_kinds_payee ON retirement_plan_kinds(payee_id);
CREATE INDEX idx_retirement_plan_kinds_tax_form ON retirement_plan_kinds(tax_form_id);
CREATE INDEX idx_retirement_plan_kinds_tax_form_line ON retirement_plan_kinds(tax_form_line_id);

CREATE TRIGGER update_retirement_plan_kinds_updated_at
  BEFORE UPDATE ON retirement_plan_kinds
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- A kind whose form becomes NULL (a form delete's SET NULL, or a write)
-- loses its line with it. The two foreign-key actions of a form delete run in
-- an order the schema cannot choose, and
-- chk_retirement_plan_kinds_tax_line_needs_form would refuse the form's SET
-- NULL while the line was still set.
CREATE OR REPLACE FUNCTION retirement_plan_kinds_clear_tax_line_without_form() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF NEW.tax_form_id IS NULL THEN
        NEW.tax_form_line_id := NULL;
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER trg_retirement_plan_kinds_clear_tax_line_without_form
    BEFORE UPDATE OF tax_form_id ON retirement_plan_kinds
    FOR EACH ROW EXECUTE FUNCTION retirement_plan_kinds_clear_tax_line_without_form();

-- A plan year's own deadline (6.5); NULL uses the plan's default.
CREATE TABLE retirement_plan_years (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    plan_id UUID NOT NULL,
    tax_year SMALLINT NOT NULL,
    deadline DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_retirement_plan_years_plan_year UNIQUE (plan_id, tax_year),
    CONSTRAINT chk_retirement_plan_years_tax_year
        CHECK (tax_year BETWEEN 1900 AND 2100),
    CONSTRAINT fk_retirement_plan_years_plan_owner
        FOREIGN KEY (plan_id, user_id) REFERENCES retirement_plans(id, user_id) ON DELETE CASCADE
);

-- plan_id lookups use uq_retirement_plan_years_plan_year's leading column.
CREATE INDEX idx_retirement_plan_years_user ON retirement_plan_years(user_id);

CREATE TRIGGER update_retirement_plan_years_updated_at
  BEFORE UPDATE ON retirement_plan_years
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- A limit's figure for one year (6.6), in the plan's currency.
CREATE TABLE retirement_plan_limit_years (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    limit_id UUID NOT NULL,
    tax_year SMALLINT NOT NULL,
    amount NUMERIC(24,8) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_retirement_plan_limit_years_limit_year UNIQUE (limit_id, tax_year),
    CONSTRAINT chk_retirement_plan_limit_years_tax_year
        CHECK (tax_year BETWEEN 1900 AND 2100),
    CONSTRAINT chk_retirement_plan_limit_years_amount
        CHECK (amount >= 0),
    CONSTRAINT fk_retirement_plan_limit_years_limit_owner
        FOREIGN KEY (limit_id, user_id) REFERENCES retirement_plan_limits(id, user_id) ON DELETE CASCADE
);

-- limit_id lookups use uq_retirement_plan_limit_years_limit_year's leading column.
CREATE INDEX idx_retirement_plan_limit_years_user ON retirement_plan_limit_years(user_id);

CREATE TRIGGER update_retirement_plan_limit_years_updated_at
  BEFORE UPDATE ON retirement_plan_limit_years
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ---------------------------------------------------------------------------
-- Mortgage fees (docs/specs/mortgage-fees.md): insurance, tax or other fees
-- collected with a mortgage payment. Each is a category line of the payment
-- template, priced per installment from its own terms (INV-LOAN-011).
-- ---------------------------------------------------------------------------
CREATE TABLE loan_fees (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    -- The category of the fee's template line: how the loan pricing
    -- identifies that line, so one fee per category per mortgage.
    category_id UUID NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    -- Written as the fee line's memo.
    name VARCHAR(100) NOT NULL,
    calculation VARCHAR(30) NOT NULL,
    basis VARCHAR(20) NOT NULL DEFAULT 'PER_PAYMENT',
    -- A FIXED fee's money, in the mortgage's currency.
    amount NUMERIC(24,8),
    -- A percentage fee's rate, in percent of its base.
    rate NUMERIC(10,6),
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_loan_fees_calculation CHECK (calculation IN ('FIXED', 'PERCENT_CURRENT_BALANCE', 'PERCENT_ORIGINAL_BALANCE')),
    CONSTRAINT chk_loan_fees_basis CHECK (basis IN ('PER_PAYMENT', 'ANNUAL')),
    CONSTRAINT chk_loan_fees_value CHECK (
        (calculation = 'FIXED' AND amount IS NOT NULL AND amount > 0 AND rate IS NULL)
        OR (calculation <> 'FIXED' AND rate IS NOT NULL AND rate > 0 AND rate <= 100 AND amount IS NULL)
    ),
    CONSTRAINT uq_loan_fees_account_category UNIQUE (account_id, category_id)
);

CREATE INDEX idx_loan_fees_user ON loan_fees(user_id);
CREATE INDEX idx_loan_fees_category ON loan_fees(category_id);

-- Category type triggers and the FIT backstop (migration 20261126214741_category_type_transfer.sql).
-- After every table they read.
-- Whether a category row, or a setting a later write copies onto one, holds the
-- category. A transfer row accepts any category, so it is not a holder. An
-- override counts only while it can still post (original_date on or after the
-- schedule's next_due_date), as the account-delete count reads them.
CREATE OR REPLACE FUNCTION category_held_by_category_row(p_category_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM transactions
      WHERE category_id = p_category_id AND is_transfer IS NOT TRUE
    UNION ALL SELECT 1 FROM transaction_splits
      WHERE category_id = p_category_id AND transfer_account_id IS NULL
    UNION ALL SELECT 1 FROM scheduled_transactions
      WHERE category_id = p_category_id AND is_transfer IS NOT TRUE
    UNION ALL SELECT 1 FROM scheduled_transaction_splits
      WHERE category_id = p_category_id AND transfer_account_id IS NULL
    UNION ALL SELECT 1 FROM scheduled_transaction_overrides o
      JOIN scheduled_transactions s ON s.id = o.scheduled_transaction_id
      WHERE s.is_transfer IS NOT TRUE AND o.original_date >= s.next_due_date
        AND (o.category_id = p_category_id
             OR (jsonb_typeof(o.splits) = 'array' AND EXISTS (
                  SELECT 1 FROM jsonb_array_elements(o.splits) e
                   WHERE e->>'categoryId' = p_category_id::text
                     AND COALESCE(e->>'transferAccountId', '') = '')))
    UNION ALL SELECT 1 FROM payees WHERE default_category_id = p_category_id
    UNION ALL SELECT 1 FROM accounts
      WHERE asset_category_id = p_category_id OR interest_category_id = p_category_id
    UNION ALL SELECT 1 FROM payroll_deduction_rules WHERE category_id = p_category_id
    UNION ALL SELECT 1 FROM loan_fees WHERE category_id = p_category_id
  );
$$;

REVOKE ALL ON FUNCTION category_held_by_category_row(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION categories_sync_type() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE parent_type text;
BEGIN
    -- A child takes its parent's type on insert and on a move.
    IF NEW.parent_id IS NOT NULL
       AND (TG_OP = 'INSERT' OR NEW.parent_id IS DISTINCT FROM OLD.parent_id) THEN
        SELECT p.category_type INTO parent_type FROM categories p WHERE p.id = NEW.parent_id;
        IF parent_type IS NOT NULL THEN
            NEW.category_type := parent_type;
        END IF;
    END IF;

    -- A type change must not strand a holder that takes only some types.
    -- Exclusive against every shared holder of the owner's lock.
    IF TG_OP = 'UPDATE' AND OLD.category_type IS DISTINCT FROM NEW.category_type THEN
        PERFORM pg_advisory_xact_lock(10, hashtext(NEW.user_id::text));
        -- A category that becomes a Transfer one must not be held by a category row.
        IF NEW.category_type = 'transfer' AND category_held_by_category_row(NEW.id) THEN
            RAISE EXCEPTION 'category % is held by a row that takes only an Income or Expense category', NEW.id
                USING ERRCODE = '23514', CONSTRAINT = 'category_type_held', TABLE = 'categories';
        END IF;
        -- One a charge line holds stays an Expense category.
        IF NEW.category_type <> 'expense' AND category_held_as_investment_charge(NEW.id) THEN
            RAISE EXCEPTION 'category % is held by an investment charge line, which takes only an Expense category', NEW.id
                USING ERRCODE = '23514', CONSTRAINT = 'category_type_held', TABLE = 'categories';
        END IF;
        -- One a distribution holds stays an Income category.
        IF NEW.category_type <> 'income' AND category_held_as_investment_income(NEW.id) THEN
            RAISE EXCEPTION 'category % is held by an investment distribution, which takes only an Income category', NEW.id
                USING ERRCODE = '23514', CONSTRAINT = 'category_type_held', TABLE = 'categories';
        END IF;
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_categories_sync_type ON categories;
CREATE TRIGGER trg_categories_sync_type
    BEFORE INSERT OR UPDATE ON categories
    FOR EACH ROW EXECUTE FUNCTION categories_sync_type();

-- A type change or a move re-types the whole subtree. The BEFORE trigger of
-- each descendant checks its holders.
CREATE OR REPLACE FUNCTION categories_cascade_type() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    UPDATE categories SET category_type = NEW.category_type
     WHERE id IN (
         WITH RECURSIVE sub AS (
             SELECT id FROM categories WHERE parent_id = NEW.id
             UNION ALL
             SELECT c.id FROM categories c JOIN sub ON c.parent_id = sub.id
         ) SELECT id FROM sub)
       AND category_type IS DISTINCT FROM NEW.category_type;
    RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_categories_cascade_type ON categories;
CREATE TRIGGER trg_categories_cascade_type
    AFTER UPDATE ON categories
    FOR EACH ROW
    WHEN (OLD.category_type IS DISTINCT FROM NEW.category_type
          OR OLD.parent_id IS DISTINCT FROM NEW.parent_id)
    EXECUTE FUNCTION categories_cascade_type();

-- 3. The FIT backstop ---------------------------------------------------------
-- SECURITY DEFINER with a pinned search_path: under RLS the caller's scope would
-- hide a category it does not own and the check would pass silently. The lock is
-- shared: a type change takes it exclusive before it touches a category, and it
-- is re-entrant, so a path that took it first adds no second acquisition.
CREATE OR REPLACE FUNCTION assert_category_fits_category_row(p_category_id uuid, p_table text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE owner_id uuid; category_kind text;
BEGIN
    SELECT c.user_id INTO owner_id FROM categories c WHERE c.id = p_category_id;
    IF owner_id IS NULL THEN
        RETURN; -- the foreign key reports a missing category
    END IF;
    PERFORM pg_advisory_xact_lock_shared(10, hashtext(owner_id::text));
    -- Read under the lock: a type change that held it has committed by now.
    SELECT c.category_type INTO category_kind FROM categories c WHERE c.id = p_category_id;
    IF category_kind = 'transfer' THEN
        RAISE EXCEPTION 'a Transfer category goes only on a transfer'
            USING ERRCODE = '23514', CONSTRAINT = 'category_fits_row', TABLE = p_table;
    END IF;
END $$;

REVOKE ALL ON FUNCTION assert_category_fits_category_row(uuid, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION refuse_transfer_category_on_category_row() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    PERFORM assert_category_fits_category_row(NEW.category_id, TG_TABLE_NAME::text);
    RETURN NEW;
END $$;

-- An override's category belongs to its schedule: it is a category row when the
-- schedule is not a transfer. (The override's split JSON is held by the service.)
CREATE OR REPLACE FUNCTION refuse_transfer_category_on_override() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE schedule_is_transfer boolean;
BEGIN
    SELECT s.is_transfer INTO schedule_is_transfer
      FROM scheduled_transactions s WHERE s.id = NEW.scheduled_transaction_id;
    IF schedule_is_transfer IS NOT TRUE THEN
        PERFORM assert_category_fits_category_row(NEW.category_id, TG_TABLE_NAME::text);
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_transactions_category_fits_insert ON transactions;
CREATE TRIGGER trg_transactions_category_fits_insert
    BEFORE INSERT ON transactions
    FOR EACH ROW WHEN (NEW.category_id IS NOT NULL AND NEW.is_transfer IS NOT TRUE)
    EXECUTE FUNCTION refuse_transfer_category_on_category_row();

DROP TRIGGER IF EXISTS trg_transactions_category_fits_update ON transactions;
CREATE TRIGGER trg_transactions_category_fits_update
    BEFORE UPDATE OF category_id, is_transfer ON transactions
    FOR EACH ROW WHEN (NEW.category_id IS NOT NULL AND NEW.is_transfer IS NOT TRUE
        AND (OLD.category_id IS DISTINCT FROM NEW.category_id
             OR OLD.is_transfer IS DISTINCT FROM NEW.is_transfer))
    EXECUTE FUNCTION refuse_transfer_category_on_category_row();

DROP TRIGGER IF EXISTS trg_transaction_splits_category_fits_insert ON transaction_splits;
CREATE TRIGGER trg_transaction_splits_category_fits_insert
    BEFORE INSERT ON transaction_splits
    FOR EACH ROW WHEN (NEW.category_id IS NOT NULL AND NEW.transfer_account_id IS NULL)
    EXECUTE FUNCTION refuse_transfer_category_on_category_row();

DROP TRIGGER IF EXISTS trg_transaction_splits_category_fits_update ON transaction_splits;
CREATE TRIGGER trg_transaction_splits_category_fits_update
    BEFORE UPDATE OF category_id, transfer_account_id ON transaction_splits
    FOR EACH ROW WHEN (NEW.category_id IS NOT NULL AND NEW.transfer_account_id IS NULL
        AND (OLD.category_id IS DISTINCT FROM NEW.category_id
             OR OLD.transfer_account_id IS DISTINCT FROM NEW.transfer_account_id))
    EXECUTE FUNCTION refuse_transfer_category_on_category_row();

DROP TRIGGER IF EXISTS trg_scheduled_transactions_category_fits_insert ON scheduled_transactions;
CREATE TRIGGER trg_scheduled_transactions_category_fits_insert
    BEFORE INSERT ON scheduled_transactions
    FOR EACH ROW WHEN (NEW.category_id IS NOT NULL AND NEW.is_transfer IS NOT TRUE)
    EXECUTE FUNCTION refuse_transfer_category_on_category_row();

DROP TRIGGER IF EXISTS trg_scheduled_transactions_category_fits_update ON scheduled_transactions;
CREATE TRIGGER trg_scheduled_transactions_category_fits_update
    BEFORE UPDATE OF category_id, is_transfer ON scheduled_transactions
    FOR EACH ROW WHEN (NEW.category_id IS NOT NULL AND NEW.is_transfer IS NOT TRUE
        AND (OLD.category_id IS DISTINCT FROM NEW.category_id
             OR OLD.is_transfer IS DISTINCT FROM NEW.is_transfer))
    EXECUTE FUNCTION refuse_transfer_category_on_category_row();

DROP TRIGGER IF EXISTS trg_scheduled_splits_category_fits_insert ON scheduled_transaction_splits;
CREATE TRIGGER trg_scheduled_splits_category_fits_insert
    BEFORE INSERT ON scheduled_transaction_splits
    FOR EACH ROW WHEN (NEW.category_id IS NOT NULL AND NEW.transfer_account_id IS NULL)
    EXECUTE FUNCTION refuse_transfer_category_on_category_row();

DROP TRIGGER IF EXISTS trg_scheduled_splits_category_fits_update ON scheduled_transaction_splits;
CREATE TRIGGER trg_scheduled_splits_category_fits_update
    BEFORE UPDATE OF category_id, transfer_account_id ON scheduled_transaction_splits
    FOR EACH ROW WHEN (NEW.category_id IS NOT NULL AND NEW.transfer_account_id IS NULL
        AND (OLD.category_id IS DISTINCT FROM NEW.category_id
             OR OLD.transfer_account_id IS DISTINCT FROM NEW.transfer_account_id))
    EXECUTE FUNCTION refuse_transfer_category_on_category_row();

DROP TRIGGER IF EXISTS trg_sched_overrides_category_fits_insert ON scheduled_transaction_overrides;
CREATE TRIGGER trg_sched_overrides_category_fits_insert
    BEFORE INSERT ON scheduled_transaction_overrides
    FOR EACH ROW WHEN (NEW.category_id IS NOT NULL)
    EXECUTE FUNCTION refuse_transfer_category_on_override();

DROP TRIGGER IF EXISTS trg_sched_overrides_category_fits_update ON scheduled_transaction_overrides;
CREATE TRIGGER trg_sched_overrides_category_fits_update
    BEFORE UPDATE OF category_id ON scheduled_transaction_overrides
    FOR EACH ROW WHEN (NEW.category_id IS NOT NULL
        AND OLD.category_id IS DISTINCT FROM NEW.category_id)
    EXECUTE FUNCTION refuse_transfer_category_on_override();

CREATE TRIGGER update_loan_fees_updated_at
  BEFORE UPDATE ON loan_fees
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ---------------------------------------------------------------------------
-- Investment charge lines and income categories
-- (migration 20261201213205_investment_charges.sql, docs/specs/investment-charges.md).
-- ---------------------------------------------------------------------------
CREATE TRIGGER update_investment_transaction_charges_updated_at
  BEFORE UPDATE ON investment_transaction_charges
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- 3. commission is the sum of the lines ---------------------------------------

-- The actions that take charge lines: every action whose base is BUY, SELL,
-- DIVIDEND, INTEREST, CAPITAL_GAIN, REINVEST, RETURN_OF_CAPITAL or
-- MISC_EXPENSE (migrations 20261211184117_money_activities_take_charges.sql
-- and 20261220193027_option_trade_actions_take_charges.sql).
-- actionTakesChargeLines (backend/src/securities/investment-charges.util.ts)
-- is the same list; a guard spec compares the two in both directions.
CREATE OR REPLACE FUNCTION investment_action_takes_charges(p_action text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT p_action IN (
    'BUY',
    'SELL',
    'REDEEM',
    'DIVIDEND',
    'INTEREST',
    'CAPITAL_GAIN',
    'CAPITAL_GAIN_SHORT',
    'CAPITAL_GAIN_LONG',
    'REINVEST',
    'REINVEST_INTEREST',
    'REINVEST_CAPITAL_GAIN_SHORT',
    'REINVEST_CAPITAL_GAIN_LONG',
    'RETURN_OF_CAPITAL',
    'SHORT_SELL',
    'BUY_TO_COVER',
    'CAPITAL_GAIN_MEDIUM',
    'REINVEST_CAPITAL_GAIN_MEDIUM',
    'MISC_INCOME',
    'MISC_EXPENSE',
    'BUY_TO_OPEN',
    'SELL_TO_CLOSE',
    'SELL_TO_OPEN',
    'BUY_TO_CLOSE'
  );
$$;

-- SECURITY DEFINER with a pinned search_path: the check reads the row and its
-- lines whatever scope the writer holds.
CREATE OR REPLACE FUNCTION assert_investment_commission_is_charge_sum() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_ids uuid[];
    v_id uuid;
    v_action text;
    v_commission numeric;
    v_sum numeric;
    v_count integer;
BEGIN
    IF TG_TABLE_NAME = 'investment_transactions' THEN
        -- Decided here and not in a WHEN clause: a trigger definition that
        -- names a column refuses any later ALTER COLUMN ... TYPE of it. A row
        -- inserted with no commission owns no line yet (a line inserted for it
        -- later is checked by the trigger on the lines), and an update that
        -- moves neither figure cannot break the equality.
        IF TG_OP = 'INSERT' THEN
            IF COALESCE(NEW.commission, 0) = 0 THEN
                RETURN NULL;
            END IF;
        ELSIF OLD.commission IS NOT DISTINCT FROM NEW.commission
              AND OLD.action IS NOT DISTINCT FROM NEW.action THEN
            RETURN NULL;
        END IF;
        v_ids := ARRAY[NEW.id];
    ELSIF TG_OP = 'DELETE' THEN
        v_ids := ARRAY[OLD.investment_transaction_id];
    ELSIF TG_OP = 'UPDATE' THEN
        v_ids := ARRAY[OLD.investment_transaction_id, NEW.investment_transaction_id];
    ELSE
        v_ids := ARRAY[NEW.investment_transaction_id];
    END IF;

    FOREACH v_id IN ARRAY v_ids LOOP
        SELECT t.action::text, COALESCE(t.commission, 0)
          INTO v_action, v_commission
          FROM investment_transactions t WHERE t.id = v_id;
        -- Gone by commit: the row was deleted and its lines went with it.
        CONTINUE WHEN NOT FOUND;

        SELECT COALESCE(SUM(c.amount), 0), COUNT(*)
          INTO v_sum, v_count
          FROM investment_transaction_charges c WHERE c.investment_transaction_id = v_id;

        IF investment_action_takes_charges(v_action) THEN
            -- A negative commission is a rebate a file import recorded. A line's
            -- amount is never negative, so no line can state it: such a row keeps
            -- the figure, read as it always was, and owns no line.
            IF v_commission <> v_sum AND NOT (v_commission < 0 AND v_count = 0) THEN
                RAISE EXCEPTION 'investment transaction % has a commission of % and charge lines totalling %', v_id, v_commission, v_sum
                    USING ERRCODE = '23514', CONSTRAINT = 'investment_commission_is_charge_sum', TABLE = 'investment_transactions';
            END IF;
        ELSIF v_count > 0 THEN
            RAISE EXCEPTION 'investment transaction % has action %, which takes no charge lines, and owns %', v_id, v_action, v_count
                USING ERRCODE = '23514', CONSTRAINT = 'investment_commission_is_charge_sum', TABLE = 'investment_transaction_charges';
        END IF;
    END LOOP;
    RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION assert_investment_commission_is_charge_sum() FROM PUBLIC;

-- Checked at commit, because a row and its lines are written by separate
-- statements. Installed by 20261208033446_investment_commission_check_triggers
-- .sql, the release after the one that shipped the lines, once no pod of a
-- release that writes a commission without its line was left to refuse.
DROP TRIGGER IF EXISTS trg_investment_transactions_charge_sum ON investment_transactions;
CREATE CONSTRAINT TRIGGER trg_investment_transactions_charge_sum
    AFTER INSERT OR UPDATE ON investment_transactions
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION assert_investment_commission_is_charge_sum();

DROP TRIGGER IF EXISTS trg_investment_transaction_charges_charge_sum ON investment_transaction_charges;
CREATE CONSTRAINT TRIGGER trg_investment_transaction_charges_charge_sum
    AFTER INSERT OR UPDATE OR DELETE ON investment_transaction_charges
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION assert_investment_commission_is_charge_sum();

-- 4. The category type rule ---------------------------------------------------

-- SECURITY DEFINER with a pinned search_path, and the category owner's lock
-- taken shared before the type is read, for the reasons
-- assert_category_fits_category_row gives.
CREATE OR REPLACE FUNCTION assert_category_has_type(p_category_id uuid, p_required text, p_table text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE owner_id uuid; category_kind text;
BEGIN
    SELECT c.user_id INTO owner_id FROM categories c WHERE c.id = p_category_id;
    IF owner_id IS NULL THEN
        RETURN; -- the foreign key reports a missing category
    END IF;
    PERFORM pg_advisory_xact_lock_shared(10, hashtext(owner_id::text));
    -- Read under the lock: a type change that held it has committed by now.
    SELECT c.category_type INTO category_kind FROM categories c WHERE c.id = p_category_id;
    IF category_kind IS DISTINCT FROM p_required THEN
        RAISE EXCEPTION 'a category of type % is required here, and this one is of type %', p_required, category_kind
            USING ERRCODE = '23514', CONSTRAINT = 'category_type_fits_investment', TABLE = p_table;
    END IF;
END $$;

REVOKE ALL ON FUNCTION assert_category_has_type(uuid, text, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION require_expense_category_on_investment_charge() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    PERFORM assert_category_has_type(NEW.category_id, 'expense', TG_TABLE_NAME::text);
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION require_income_category_on_investment_income() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    PERFORM assert_category_has_type(NEW.income_category_id, 'income', TG_TABLE_NAME::text);
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_investment_charges_category_type_insert ON investment_transaction_charges;
CREATE TRIGGER trg_investment_charges_category_type_insert
    BEFORE INSERT ON investment_transaction_charges
    FOR EACH ROW WHEN (NEW.category_id IS NOT NULL)
    EXECUTE FUNCTION require_expense_category_on_investment_charge();

DROP TRIGGER IF EXISTS trg_investment_charges_category_type_update ON investment_transaction_charges;
CREATE TRIGGER trg_investment_charges_category_type_update
    BEFORE UPDATE OF category_id ON investment_transaction_charges
    FOR EACH ROW WHEN (NEW.category_id IS NOT NULL
        AND OLD.category_id IS DISTINCT FROM NEW.category_id)
    EXECUTE FUNCTION require_expense_category_on_investment_charge();

DROP TRIGGER IF EXISTS trg_investment_income_category_type_insert ON investment_transactions;
CREATE TRIGGER trg_investment_income_category_type_insert
    BEFORE INSERT ON investment_transactions
    FOR EACH ROW WHEN (NEW.income_category_id IS NOT NULL)
    EXECUTE FUNCTION require_income_category_on_investment_income();

DROP TRIGGER IF EXISTS trg_investment_income_category_type_update ON investment_transactions;
CREATE TRIGGER trg_investment_income_category_type_update
    BEFORE UPDATE OF income_category_id ON investment_transactions
    FOR EACH ROW WHEN (NEW.income_category_id IS NOT NULL
        AND OLD.income_category_id IS DISTINCT FROM NEW.income_category_id)
    EXECUTE FUNCTION require_income_category_on_investment_income();

-- Whether a charge line, or a distribution, holds the category: the two
-- questions a type change asks.
CREATE OR REPLACE FUNCTION category_held_as_investment_charge(p_category_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM investment_transaction_charges WHERE category_id = p_category_id
  ) OR EXISTS (
    SELECT 1 FROM scheduled_investment_charges WHERE category_id = p_category_id
  );
$$;

REVOKE ALL ON FUNCTION category_held_as_investment_charge(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION category_held_as_investment_income(p_category_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM investment_transactions WHERE income_category_id = p_category_id
  ) OR EXISTS (
    SELECT 1 FROM scheduled_transactions WHERE investment_income_category_id = p_category_id
  ) OR EXISTS (
    SELECT 1 FROM scheduled_transaction_splits WHERE investment_income_category_id = p_category_id
  );
$$;

REVOKE ALL ON FUNCTION category_held_as_investment_income(uuid) FROM PUBLIC;

-- Scheduled investment trades (migration
-- 20261202105349_scheduled_investment_charges.sql, docs/specs/investment-charges.md 2.4).
CREATE TRIGGER update_scheduled_investment_charges_updated_at
  BEFORE UPDATE ON scheduled_investment_charges
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- A template line takes an Expense category: the function the posted line's
-- trigger calls, which reads NEW.category_id.
DROP TRIGGER IF EXISTS trg_scheduled_investment_charges_category_type_insert ON scheduled_investment_charges;
CREATE TRIGGER trg_scheduled_investment_charges_category_type_insert
    BEFORE INSERT ON scheduled_investment_charges
    FOR EACH ROW WHEN (NEW.category_id IS NOT NULL)
    EXECUTE FUNCTION require_expense_category_on_investment_charge();

DROP TRIGGER IF EXISTS trg_scheduled_investment_charges_category_type_update ON scheduled_investment_charges;
CREATE TRIGGER trg_scheduled_investment_charges_category_type_update
    BEFORE UPDATE OF category_id ON scheduled_investment_charges
    FOR EACH ROW WHEN (NEW.category_id IS NOT NULL
        AND OLD.category_id IS DISTINCT FROM NEW.category_id)
    EXECUTE FUNCTION require_expense_category_on_investment_charge();

-- A scheduled distribution takes an Income category; the column is named
-- investment_income_category_id on both schedule tables.
CREATE OR REPLACE FUNCTION require_income_category_on_scheduled_investment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    PERFORM assert_category_has_type(NEW.investment_income_category_id, 'income', TG_TABLE_NAME::text);
    RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION require_income_category_on_scheduled_investment() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_scheduled_investment_income_category_type_insert ON scheduled_transactions;
CREATE TRIGGER trg_scheduled_investment_income_category_type_insert
    BEFORE INSERT ON scheduled_transactions
    FOR EACH ROW WHEN (NEW.investment_income_category_id IS NOT NULL)
    EXECUTE FUNCTION require_income_category_on_scheduled_investment();

DROP TRIGGER IF EXISTS trg_scheduled_investment_income_category_type_update ON scheduled_transactions;
CREATE TRIGGER trg_scheduled_investment_income_category_type_update
    BEFORE UPDATE OF investment_income_category_id ON scheduled_transactions
    FOR EACH ROW WHEN (NEW.investment_income_category_id IS NOT NULL
        AND OLD.investment_income_category_id IS DISTINCT FROM NEW.investment_income_category_id)
    EXECUTE FUNCTION require_income_category_on_scheduled_investment();

DROP TRIGGER IF EXISTS trg_scheduled_split_investment_income_category_type_insert ON scheduled_transaction_splits;
CREATE TRIGGER trg_scheduled_split_investment_income_category_type_insert
    BEFORE INSERT ON scheduled_transaction_splits
    FOR EACH ROW WHEN (NEW.investment_income_category_id IS NOT NULL)
    EXECUTE FUNCTION require_income_category_on_scheduled_investment();

DROP TRIGGER IF EXISTS trg_scheduled_split_investment_income_category_type_update ON scheduled_transaction_splits;
CREATE TRIGGER trg_scheduled_split_investment_income_category_type_update
    BEFORE UPDATE OF investment_income_category_id ON scheduled_transaction_splits
    FOR EACH ROW WHEN (NEW.investment_income_category_id IS NOT NULL
        AND OLD.investment_income_category_id IS DISTINCT FROM NEW.investment_income_category_id)
    EXECUTE FUNCTION require_income_category_on_scheduled_investment();

-- The backfill of the schedules written before template lines existed (spec
-- 11.5). Migration 20261202105349_scheduled_investment_charges.sql ran it over
-- every schedule once; a restore of an older backup runs it for the schedules
-- it inserted (backend/src/backup/restore-legacy-normalizations.ts).
CREATE OR REPLACE FUNCTION backfill_scheduled_investment_charge_lines(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
BEGIN
    -- 4a. A trade's commission becomes its one FEE template line, so the
    -- schedule posts the commission it posted before. A schedule that already
    -- owns a line is skipped, so a second run writes nothing.
    INSERT INTO scheduled_investment_charges
        (user_id, scheduled_transaction_id, kind, amount, sort_order)
    SELECT st.user_id, st.id, 'FEE', st.investment_commission, 0
      FROM scheduled_transactions st
     WHERE st.is_investment = true
       AND (p_user_id IS NULL OR st.user_id = p_user_id)
       AND COALESCE(st.investment_commission, 0) > 0
       AND st.investment_action IN ('BUY', 'SELL', 'REDEEM', 'REINVEST', 'REINVEST_INTEREST',
                                    'REINVEST_CAPITAL_GAIN_SHORT', 'REINVEST_CAPITAL_GAIN_LONG')
       AND NOT EXISTS (
           SELECT 1 FROM scheduled_investment_charges c
            WHERE c.scheduled_transaction_id = st.id
              AND c.scheduled_transaction_split_id IS NULL)
    -- Idempotent by the NOT EXISTS above; the clause is the one the migration
    -- lint asks every INSERT for.
    ON CONFLICT DO NOTHING;

    -- 4b. A cash distribution's commission was never passed to the posted row:
    -- the schedule's total was the deposit. Kept, it would now be a charge
    -- taken off every future deposit, so it is cleared and gets no line.
    UPDATE scheduled_transactions st
       SET investment_commission = 0
     WHERE st.is_investment = true
       AND (p_user_id IS NULL OR st.user_id = p_user_id)
       AND COALESCE(st.investment_commission, 0) <> 0
       AND st.investment_action IN ('DIVIDEND', 'INTEREST', 'CAPITAL_GAIN', 'CAPITAL_GAIN_SHORT',
                                    'CAPITAL_GAIN_LONG', 'RETURN_OF_CAPITAL')
       AND NOT EXISTS (
           SELECT 1 FROM scheduled_investment_charges c
            WHERE c.scheduled_transaction_id = st.id
              AND c.scheduled_transaction_split_id IS NULL);
END $fn$;

-- Step 5a of the backfill below, on its own: one FEE line per commission on
-- an investment row that owns none (spec 11.2 and 11.3), and nothing about a
-- schedule. The settlement that installs the commit check runs this alone
-- (settle_investment_charge_lines): a scheduled split line's commission is by
-- then the sum of its template lines, which step 5b would clear.
CREATE OR REPLACE FUNCTION backfill_investment_row_charge_lines(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
BEGIN
    -- 5a. One FEE line per commission (spec 11.2 and 11.3). Each rule reads a
    -- column; none guesses a row's source. Rows that already own a line are
    -- skipped, so a second run writes nothing.
    WITH legacy AS (
        SELECT it.id,
               it.user_id,
               it.commission,
               it.total_amount,
               it.action::text IN ('DIVIDEND', 'INTEREST', 'CAPITAL_GAIN', 'CAPITAL_GAIN_SHORT',
                                   'CAPITAL_GAIN_LONG', 'RETURN_OF_CAPITAL') AS is_cash_distribution,
               EXISTS (
                   SELECT 1
                     FROM email_receipts r
                     JOIN ai_review_requests q ON q.email_receipt_id = r.id
                    WHERE r.investment_transaction_id = it.id
                      AND r.user_id = it.user_id
                      AND q.kind = 'email_trade'
                      AND q.status = 'applied'
               ) AS email_booked,
               -- The KMyMoney shape: the cash row is the net and the total the gross.
               (t.id IS NOT NULL
                AND t.amount = ROUND((it.total_amount - it.commission) * it.exchange_rate,
                                     GREATEST(4, LEAST(8, COALESCE(cur.decimal_places, 2))))
                AND t.amount <> ROUND(it.total_amount * it.exchange_rate,
                                      GREATEST(4, LEAST(8, COALESCE(cur.decimal_places, 2))))
               ) AS cash_is_net
          FROM investment_transactions it
          LEFT JOIN transactions t ON t.id = it.transaction_id
          LEFT JOIN currencies cur ON cur.code = t.currency_code
         WHERE COALESCE(it.commission, 0) > 0
           AND (p_user_id IS NULL OR it.user_id = p_user_id)
           AND investment_action_takes_charges(it.action::text)
           AND NOT EXISTS (
               SELECT 1 FROM investment_transaction_charges c
                WHERE c.investment_transaction_id = it.id)
    ), netted AS (
        UPDATE investment_transactions it
           SET total_amount = it.total_amount - it.commission
          FROM legacy
         WHERE it.id = legacy.id
           AND legacy.is_cash_distribution
           AND NOT legacy.email_booked
           AND legacy.cash_is_net
        RETURNING it.id
    )
    INSERT INTO investment_transaction_charges
        (user_id, investment_transaction_id, kind, amount, sort_order, needs_review)
    SELECT legacy.user_id,
           legacy.id,
           'FEE',
           legacy.commission,
           0,
           legacy.is_cash_distribution AND NOT legacy.email_booked AND NOT legacy.cash_is_net
      FROM legacy
    -- Idempotent by the NOT EXISTS in `legacy` (a row that owns a line is
    -- skipped). The clause below guards nothing by itself: the migration lint
    -- asks every INSERT for one and cannot see a guard inside a CTE.
    ON CONFLICT DO NOTHING;
END $fn$;

-- The backfill of the rows written before charge lines existed (spec sections
-- 11.2 to 11.4). Migration 20261201213205_investment_charges.sql ran it over
-- every row once; a restore of an older backup runs it for the rows it
-- inserted (backend/src/backup/restore-legacy-normalizations.ts).
CREATE OR REPLACE FUNCTION backfill_investment_charge_lines(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
BEGIN
    -- 5a. One FEE line per commission (spec 11.2 and 11.3), on the investment
    -- rows: backfill_investment_row_charge_lines.
    PERFORM backfill_investment_row_charge_lines(p_user_id);

    -- 5b. A commission on a scheduled split line that is a cash distribution
    -- (spec 11.5). Posting never applied it: the line's amount was its gross.
    -- A distribution's cash is now its gross less its commission, so a
    -- commission left on such a line (one typed for a trade before the line's
    -- action changed) would lower every future deposit. It is cleared, on the
    -- schedule's own lines and in an occurrence override's lines, so a schedule
    -- posts what it posted before. A single (non-split) distribution schedule
    -- never passes its commission to the posted row and is left as it is.
    UPDATE scheduled_transaction_splits s
       SET investment_commission = 0
      FROM scheduled_transactions st
     WHERE st.id = s.scheduled_transaction_id
       AND (p_user_id IS NULL OR st.user_id = p_user_id)
       AND s.kind = 'investment'
       AND COALESCE(s.investment_commission, 0) <> 0
       AND s.investment_action IN ('DIVIDEND', 'INTEREST', 'CAPITAL_GAIN', 'CAPITAL_GAIN_SHORT',
                                   'CAPITAL_GAIN_LONG', 'RETURN_OF_CAPITAL');

    UPDATE scheduled_transaction_overrides o
       SET splits = (
               SELECT jsonb_agg(
                          CASE WHEN line.value #>> '{investment,action}' IN (
                                        'DIVIDEND', 'INTEREST', 'CAPITAL_GAIN', 'CAPITAL_GAIN_SHORT',
                                        'CAPITAL_GAIN_LONG', 'RETURN_OF_CAPITAL')
                                    AND jsonb_typeof(line.value #> '{investment,commission}') = 'number'
                                    AND (line.value #>> '{investment,commission}')::numeric <> 0
                               THEN jsonb_set(line.value, '{investment,commission}', '0'::jsonb)
                               ELSE line.value
                          END
                          ORDER BY line.ordinality)
                 FROM jsonb_array_elements(o.splits) WITH ORDINALITY AS line(value, ordinality))
      FROM scheduled_transactions st
     WHERE st.id = o.scheduled_transaction_id
       AND (p_user_id IS NULL OR st.user_id = p_user_id)
       AND jsonb_typeof(o.splits) = 'array'
       AND EXISTS (
               SELECT 1
                 FROM jsonb_array_elements(o.splits) AS line(value)
                WHERE line.value #>> '{investment,action}' IN (
                          'DIVIDEND', 'INTEREST', 'CAPITAL_GAIN', 'CAPITAL_GAIN_SHORT',
                          'CAPITAL_GAIN_LONG', 'RETURN_OF_CAPITAL')
                  AND jsonb_typeof(line.value #> '{investment,commission}') = 'number'
                  AND (line.value #>> '{investment,commission}')::numeric <> 0);
END $fn$;

-- Settle what a pod of the release before the charge lines wrote (INV-CHARGE-001,
-- #2916), for one user's rows or (NULL) every row. The commission is the
-- figure every cost basis, proceeds and gain reads, so it is kept and the
-- lines are brought to it; no total, no cash row and no balance moves, except
-- the backfill's own netting of a distribution whose cash row is already the
-- net. In order:
-- 1. a commission with no line gets its one FEE line, by the backfill's
--    investment-row step (backfill_investment_row_charge_lines), never its
--    scheduled-line step;
-- 2. a line on a row whose action takes none (an edit that changed the action)
--    is removed, the commission kept as the legacy figure spec 11.2 keeps;
-- 3. a row whose commission its lines do not come to:
--    a. a commission of zero or less: the lines are removed (a negative one is
--       a rebate no line can state, which the check admits with none);
--    b. several lines above the commission: which of them the edit lowered
--       cannot be known, so the lines after the first are removed and the
--       first is settled as a row with one line is (c);
--    c. one line: it becomes the commission, keeping its kind, category and
--       memo, as resolveChargePlan settles such a row on a write;
--    d. several lines below the commission: one uncategorized FEE line of the
--       difference is added after them, or, on a row already holding the
--       limit of 20, the difference goes on its last line.
-- Each step finds nothing to do once the rows agree, so a second run writes
-- nothing. Migration 20261208033446_investment_commission_check_triggers.sql
-- ran it over every row before it installed the commit check; a restore of a
-- backup taken before that runs it for the rows it inserted
-- (backend/src/backup/restore-legacy-normalizations.ts).
CREATE OR REPLACE FUNCTION settle_investment_charge_lines(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
BEGIN
    -- 1. A commission with no line, on the investment rows alone: the full
    -- backfill would also clear a scheduled split line's commission, which is
    -- by now the sum of its template lines.
    PERFORM backfill_investment_row_charge_lines(p_user_id);

    -- 2. Lines on an action that takes none.
    DELETE FROM investment_transaction_charges c
     USING investment_transactions it
     WHERE it.id = c.investment_transaction_id
       AND (p_user_id IS NULL OR it.user_id = p_user_id)
       AND NOT investment_action_takes_charges(it.action::text);

    -- 3a. No commission, or a rebate: no line.
    DELETE FROM investment_transaction_charges c
     USING investment_transactions it
     WHERE it.id = c.investment_transaction_id
       AND (p_user_id IS NULL OR it.user_id = p_user_id)
       AND investment_action_takes_charges(it.action::text)
       AND COALESCE(it.commission, 0) <= 0;

    -- 3b. Several lines above the commission: the first is kept.
    WITH disagreeing AS (
        SELECT it.id
          FROM investment_transactions it
          JOIN investment_transaction_charges c ON c.investment_transaction_id = it.id
         WHERE (p_user_id IS NULL OR it.user_id = p_user_id)
           AND investment_action_takes_charges(it.action::text)
         GROUP BY it.id, it.commission
        HAVING COUNT(*) > 1
           AND COALESCE(it.commission, 0) < SUM(c.amount)
    ), ranked AS (
        SELECT c.id,
               ROW_NUMBER() OVER (PARTITION BY c.investment_transaction_id
                                  ORDER BY c.sort_order, c.id) AS position
          FROM investment_transaction_charges c
          JOIN disagreeing ON disagreeing.id = c.investment_transaction_id
    )
    DELETE FROM investment_transaction_charges c
     USING ranked
     WHERE c.id = ranked.id
       AND ranked.position > 1;

    -- 3c. One line, resized to the commission.
    WITH disagreeing AS (
        SELECT it.id, COALESCE(it.commission, 0) AS commission
          FROM investment_transactions it
          JOIN investment_transaction_charges c ON c.investment_transaction_id = it.id
         WHERE (p_user_id IS NULL OR it.user_id = p_user_id)
           AND investment_action_takes_charges(it.action::text)
         GROUP BY it.id, it.commission
        HAVING COUNT(*) = 1
           AND COALESCE(it.commission, 0) <> SUM(c.amount)
    )
    UPDATE investment_transaction_charges c
       SET amount = disagreeing.commission
      FROM disagreeing
     WHERE c.investment_transaction_id = disagreeing.id;

    -- 3d. Several lines below the commission, on a row at the limit: the
    -- difference on its last line.
    WITH disagreeing AS (
        SELECT it.id, COALESCE(it.commission, 0) - SUM(c.amount) AS difference
          FROM investment_transactions it
          JOIN investment_transaction_charges c ON c.investment_transaction_id = it.id
         WHERE (p_user_id IS NULL OR it.user_id = p_user_id)
           AND investment_action_takes_charges(it.action::text)
         GROUP BY it.id, it.commission
        HAVING COUNT(*) >= 20
           AND COALESCE(it.commission, 0) > SUM(c.amount)
    ), last_line AS (
        SELECT DISTINCT ON (c.investment_transaction_id)
               c.id, disagreeing.difference
          FROM investment_transaction_charges c
          JOIN disagreeing ON disagreeing.id = c.investment_transaction_id
         ORDER BY c.investment_transaction_id, c.sort_order DESC, c.id DESC
    )
    UPDATE investment_transaction_charges c
       SET amount = c.amount + last_line.difference
      FROM last_line
     WHERE c.id = last_line.id;

    -- 3d. Below the limit: the difference as one more line.
    WITH disagreeing AS (
        SELECT it.id, it.user_id,
               COALESCE(it.commission, 0) - SUM(c.amount) AS difference,
               MAX(c.sort_order) + 1 AS next_order
          FROM investment_transactions it
          JOIN investment_transaction_charges c ON c.investment_transaction_id = it.id
         WHERE (p_user_id IS NULL OR it.user_id = p_user_id)
           AND investment_action_takes_charges(it.action::text)
         GROUP BY it.id, it.user_id, it.commission
        HAVING COALESCE(it.commission, 0) > SUM(c.amount)
    )
    INSERT INTO investment_transaction_charges
        (user_id, investment_transaction_id, kind, amount, sort_order, needs_review)
    SELECT disagreeing.user_id, disagreeing.id, 'FEE', disagreeing.difference,
           disagreeing.next_order, false
      FROM disagreeing
    -- Idempotent by the HAVING in `disagreeing` (a row whose lines come to
    -- its commission is skipped). The clause below guards nothing by itself:
    -- the migration lint asks every INSERT for one and cannot see a guard
    -- inside a CTE.
    ON CONFLICT DO NOTHING;
END $fn$;

-- The Income category an import stored on a distribution's linked cash row,
-- moved to income_category_id (spec section 11.4). Migration
-- 20261202054350_investment_income_category_from_cash_row.sql ran it over
-- every row once; a restore of an older backup runs it for the rows it
-- inserted (backend/src/backup/restore-legacy-normalizations.ts).
CREATE OR REPLACE FUNCTION move_investment_cash_row_income_categories(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
BEGIN
    WITH moved AS (
        UPDATE investment_transactions it
           SET income_category_id = t.category_id
          FROM transactions t
          JOIN categories c ON c.id = t.category_id
         WHERE t.id = it.transaction_id
           AND (p_user_id IS NULL OR it.user_id = p_user_id)
           AND it.income_category_id IS NULL
           AND it.action::text IN ('DIVIDEND', 'INTEREST', 'CAPITAL_GAIN',
                                   'CAPITAL_GAIN_SHORT', 'CAPITAL_GAIN_LONG')
           AND c.user_id = it.user_id
           AND c.category_type = 'income'
        RETURNING it.transaction_id
    )
    UPDATE transactions t
       SET category_id = NULL
      FROM moved
     WHERE t.id = moved.transaction_id;
END $fn$;

-- ---------------------------------------------------------------------------
-- Off-machine backup destinations (docs/specs/backup-off-machine.md section 9).
--
-- One row per user: which destinations a completed automatic backup is copied
-- to. s3_access_key_id and s3_secret_access_key hold AES-256-GCM ciphertext
-- produced by EncryptionService under this instance's ENCRYPTION_KEY; the
-- settings API reports whether a secret is set, never its value, and neither
-- column travels in a backup artifact. A user may hold a deployment-default
-- destination (s3_mode = 'deployment', the operator's bucket and credentials,
-- so every s3_* column here stays NULL) or their own (s3_mode = 'own'); 'off'
-- is the default. The email destination is independent of the S3 one -- both
-- may be enabled, and neither loosens the rules for the other. The lengths are
-- CHECK constraints rather than VARCHAR(n) so the bound is stated once beside
-- the column it bounds.
-- ---------------------------------------------------------------------------
CREATE TABLE backup_offsite_settings (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    s3_mode TEXT NOT NULL DEFAULT 'off',
    s3_bucket TEXT,
    s3_region TEXT,
    s3_prefix TEXT,
    s3_endpoint TEXT,
    s3_force_path_style BOOLEAN NOT NULL DEFAULT false,
    s3_access_key_id TEXT,
    s3_secret_access_key TEXT,
    email_enabled BOOLEAN NOT NULL DEFAULT false,
    email_to TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_backup_offsite_settings_s3_mode
        CHECK (s3_mode IN ('off', 'deployment', 'own')),
    CONSTRAINT ck_backup_offsite_settings_s3_bucket_length
        CHECK (s3_bucket IS NULL OR char_length(s3_bucket) <= 255),
    CONSTRAINT ck_backup_offsite_settings_s3_region_length
        CHECK (s3_region IS NULL OR char_length(s3_region) <= 64),
    CONSTRAINT ck_backup_offsite_settings_s3_prefix_length
        CHECK (s3_prefix IS NULL OR char_length(s3_prefix) <= 512),
    CONSTRAINT ck_backup_offsite_settings_s3_endpoint_length
        CHECK (s3_endpoint IS NULL OR char_length(s3_endpoint) <= 2048),
    CONSTRAINT ck_backup_offsite_settings_s3_access_key_id_length
        CHECK (s3_access_key_id IS NULL OR char_length(s3_access_key_id) <= 4096),
    CONSTRAINT ck_backup_offsite_settings_s3_secret_access_key_length
        CHECK (s3_secret_access_key IS NULL OR char_length(s3_secret_access_key) <= 4096),
    CONSTRAINT ck_backup_offsite_settings_email_to_length
        CHECK (email_to IS NULL OR char_length(email_to) <= 320)
);

-- ---------------------------------------------------------------------------
-- One row per (user, destination, object key): the durable, attributable state
-- EXT-001/EXT-003 require for an off-machine copy. A failed upload is a
-- findable row carrying its egress digest, never a silent success. The UNIQUE
-- constraint is that natural key, and it is what makes a re-dispatch of the
-- same bytes land on the same row rather than a second one (the key carries the
-- digest, spec section 6). Moving `status` 'pending' -> 'uploading' is a
-- conditional UPDATE on the current status, so when two replicas dispatch the
-- same artifact exactly one claims it and the other writes nothing.
-- ---------------------------------------------------------------------------
CREATE TABLE backup_offsite_uploads (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    destination TEXT NOT NULL,
    object_key TEXT NOT NULL,
    tier TEXT NOT NULL,
    digest CHAR(64) NOT NULL,
    size_bytes BIGINT NOT NULL,
    status TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    claimed_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_backup_offsite_uploads_user_dest_key
        UNIQUE (user_id, destination, object_key),
    CONSTRAINT ck_backup_offsite_uploads_destination
        CHECK (destination IN ('s3', 'email')),
    CONSTRAINT ck_backup_offsite_uploads_object_key_length
        CHECK (char_length(object_key) <= 1024),
    CONSTRAINT ck_backup_offsite_uploads_tier
        CHECK (tier IN ('daily', 'weekly', 'monthly')),
    CONSTRAINT ck_backup_offsite_uploads_size_bytes
        CHECK (size_bytes >= 0),
    CONSTRAINT ck_backup_offsite_uploads_status
        CHECK (status IN ('pending', 'uploading', 'uploaded', 'failed',
                          'conflict', 'skipped-unencrypted', 'skipped-too-large'))
);

-- The reaper's sweep: the rows it re-attempts are selected by status and aged
-- by updated_at.
CREATE INDEX idx_backup_offsite_uploads_status_updated ON backup_offsite_uploads(status, updated_at);

-- The per-user status list on the backup settings surface, newest first.
CREATE INDEX idx_backup_offsite_uploads_user_created ON backup_offsite_uploads(user_id, created_at DESC);

-- ===========================================================================
-- Row-Level Security policies
--
-- Mirrored from database/migrations/112_rls_policies_direct.sql,
-- 113_rls_policies_indirect.sql and 114_rls_policies_special.sql so a
-- fresh db-init produces the same catalog as a migrated database.
--
-- These policies are INERT until ALTER TABLE ... ENABLE ROW LEVEL SECURITY
-- ships separately (task M3 / flip B of the rollout). Nothing below changes a
-- query result on its own.
--
-- Adding a table? It must land in exactly one of four buckets -- direct,
-- indirect, bespoke owner column, or the documented exemption list at the
-- bottom of this section. The catalog-driven integration spec fails on any
-- table that is in none of them.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Direct ownership (user_id column)
-- ---------------------------------------------------------------------------

DO $$
DECLARE
    t text;
    direct_tables text[] := ARRAY[
        'account_statements',
        'action_history',
        'attachment_blob_tombstones',
        'ai_insights',
        'dashboard_trivia',
        'ai_provider_configs',
        'ai_relay_actions',
        'ai_relay_agents',
        'ai_relay_attachments',
        'ai_relay_prompts',
        'ai_review_requests',
        'ai_usage_logs',
        'auto_backup_settings',
        'backup_offsite_settings',
        'backup_offsite_uploads',
        'bank_sync_accounts',
        'bank_sync_connections',
        'bank_sync_credentials',
        'bank_sync_decision_log',
        'bank_sync_provider_requests',
        'bank_sync_simplefin_reads',
        'bank_sync_imported_transactions',
        'bank_sync_last_downloads',
        'bank_sync_waiting_rows',
        'budgets',
        'calendar_day_notes',
        'custom_reports',
        'deliveries',
        'delivery_events',
        'email_receipt_links',
        'email_receipt_mailboxes',
        'email_receipt_parsers',
        'email_receipts',
        'gem_strategies',
        'gem_strategy_accounts',
        'gem_strategy_assets',
        'gem_strategy_signals',
        'import_column_mappings',
        'import_jobs',
        'import_source_accounts',
        'import_staged_files',
        'institutions',
        'investment_reports',
        'investment_transaction_charges',
        'investment_transactions',
        'job_claims',
        'kmy_sync_entities',
        'kmy_sync_files',
        'kmy_sync_transaction_rows',
        'kmy_sync_transactions',
        'loan_fees',
        'loan_rate_changes',
        'loan_scenarios',
        'monte_carlo_scenarios',
        'notification_portfolio_state',
        'notification_preferences',
        'notification_reminders',
        'notifications',
        'payee_aliases',
        'payee_lookup_settings',
        'payee_lookup_usage',
        'payroll_deduction_rule_periods',
        'payroll_deduction_rules',
        'push_subscriptions',
        'restore_runs',
        'retirement_plan_accounts',
        'retirement_plan_kinds',
        'retirement_plan_limit_years',
        'retirement_plan_limits',
        'retirement_plan_years',
        'retirement_plans',
        'scheduled_investment_charges',
        'scheduled_transactions',
        'securities',
        'transaction_attachments',
        'transaction_rule_applications',
        'transaction_rules',
        'user_currency_preferences',
        'warranties',
        'warranty_claims'
    ];
BEGIN
    FOREACH t IN ARRAY direct_tables LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_isolation', t);
        EXECUTE format(
            'CREATE POLICY %I ON %I
               USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
               WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))',
            t || '_isolation', t
        );
    END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- transactions -- direct ownership plus a delegate READ arm (migration 132).
--
-- Rows in an account covered by an active can_read grant are visible to the
-- delegate's own session (app.real_user_id), which is what lets a cross-owner
-- transfer counterpart -- and the acting delegate's linkedTransaction join --
-- load under enforcement. WITH CHECK stays owner-only: cross-owner writes run
-- under the audited withSystemContext bypass after in-code authorization.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS transactions_isolation ON transactions;
CREATE POLICY transactions_isolation ON transactions
  USING (user_id = (SELECT app_current_user_id())
      OR (SELECT app_bypass_rls())
      OR EXISTS (SELECT 1 FROM account_delegate_grants g
                 JOIN account_delegates d ON d.id = g.delegation_id
                 WHERE g.account_id = transactions.account_id
                   AND g.can_read AND d.status = 'active'
                   AND d.delegate_user_id = (SELECT app_real_user_id())))
  WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

-- ---------------------------------------------------------------------------
-- Joint-account native reads (migration 134): the same delegate READ arm as
-- transactions, on the other tables a grantee's own-context session touches.
-- WITH CHECK stays owner-only everywhere; grantee writes run under the
-- audited withSystemContext bypass after in-code authorization.
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS accounts_isolation ON accounts;
CREATE POLICY accounts_isolation ON accounts
  USING (user_id = (SELECT app_current_user_id())
      OR (SELECT app_bypass_rls())
      OR EXISTS (SELECT 1 FROM account_delegate_grants g
                 JOIN account_delegates d ON d.id = g.delegation_id
                 WHERE g.account_id = accounts.id
                   AND g.can_read AND d.status = 'active'
                   AND d.delegate_user_id = (SELECT app_real_user_id())))
  WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS monthly_account_balances_isolation ON monthly_account_balances;
CREATE POLICY monthly_account_balances_isolation ON monthly_account_balances
  USING (user_id = (SELECT app_current_user_id())
      OR (SELECT app_bypass_rls())
      OR EXISTS (SELECT 1 FROM account_delegate_grants g
                 JOIN account_delegates d ON d.id = g.delegation_id
                 WHERE g.account_id = monthly_account_balances.account_id
                   AND g.can_read AND d.status = 'active'
                   AND d.delegate_user_id = (SELECT app_real_user_id())))
  WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

-- categories / payees / tags: delegation-scoped read arms. Not account-scoped
-- tables, so the arm is gated on ANY active delegation from the row's owner.
-- This widens nothing the app layer does not already grant: an acting
-- delegate reads the owner's entire reference lists today, and the native
-- surface serves them only through the grant-gated reference-data endpoint.
DROP POLICY IF EXISTS categories_isolation ON categories;
CREATE POLICY categories_isolation ON categories
  USING (user_id = (SELECT app_current_user_id())
      OR (SELECT app_bypass_rls())
      OR EXISTS (SELECT 1 FROM account_delegates d
                 WHERE d.owner_user_id = categories.user_id
                   AND d.status = 'active'
                   AND d.delegate_user_id = (SELECT app_real_user_id())))
  WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS payees_isolation ON payees;
CREATE POLICY payees_isolation ON payees
  USING (user_id = (SELECT app_current_user_id())
      OR (SELECT app_bypass_rls())
      OR EXISTS (SELECT 1 FROM account_delegates d
                 WHERE d.owner_user_id = payees.user_id
                   AND d.status = 'active'
                   AND d.delegate_user_id = (SELECT app_real_user_id())))
  WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS tags_isolation ON tags;
CREATE POLICY tags_isolation ON tags
  USING (user_id = (SELECT app_current_user_id())
      OR (SELECT app_bypass_rls())
      OR EXISTS (SELECT 1 FROM account_delegates d
                 WHERE d.owner_user_id = tags.user_id
                   AND d.status = 'active'
                   AND d.delegate_user_id = (SELECT app_real_user_id())))
  WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

-- category_groups / tax_forms / tax_form_lines: the categories' delegation read
-- arm (migration 20261211195328), so a joint-account grantee reads the owner's
-- groups, forms and lines as it reads the owner's categories (CT-9).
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

-- category_tax_lines: the same delegation read arm (migration 20261213151046).
DROP POLICY IF EXISTS category_tax_lines_isolation ON category_tax_lines;
CREATE POLICY category_tax_lines_isolation ON category_tax_lines
  USING (user_id = (SELECT app_current_user_id())
      OR (SELECT app_bypass_rls())
      OR EXISTS (SELECT 1 FROM account_delegates d
                 WHERE d.owner_user_id = category_tax_lines.user_id
                   AND d.status = 'active'
                   AND d.delegate_user_id = (SELECT app_real_user_id())))
  WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

-- category_tax_line_tags: the same delegation read arm (migration 20261213174131).
DROP POLICY IF EXISTS category_tax_line_tags_isolation ON category_tax_line_tags;
CREATE POLICY category_tax_line_tags_isolation ON category_tax_line_tags
  USING (user_id = (SELECT app_current_user_id())
      OR (SELECT app_bypass_rls())
      OR EXISTS (SELECT 1 FROM account_delegates d
                 WHERE d.owner_user_id = category_tax_line_tags.user_id
                   AND d.status = 'active'
                   AND d.delegate_user_id = (SELECT app_real_user_id())))
  WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

-- category_tax_line_payees: the same delegation read arm (migration 20261214201024).
DROP POLICY IF EXISTS category_tax_line_payees_isolation ON category_tax_line_payees;
CREATE POLICY category_tax_line_payees_isolation ON category_tax_line_payees
  USING (user_id = (SELECT app_current_user_id())
      OR (SELECT app_bypass_rls())
      OR EXISTS (SELECT 1 FROM account_delegates d
                 WHERE d.owner_user_id = category_tax_line_payees.user_id
                   AND d.status = 'active'
                   AND d.delegate_user_id = (SELECT app_real_user_id())))
  WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

-- ---------------------------------------------------------------------------
-- Group B: keyed by the AUTHENTICATED user (4 tables)
--
-- These four also have a user_id column, but the id stored in it is the
-- *authenticated* identity, not the effective one. Under delegation those
-- differ, so the uniform Group A predicate would silently return zero rows for
-- the acting delegate -- inside normal request scope, where nothing throws and
-- nothing logs. Verified against the call sites rather than assumed; see the
-- per-table notes below.
--
-- Adding the app_real_user_id() arm cannot widen isolation: app.real_user_id
-- only ever holds the id the JWT layer authenticated, so the arm exposes the
-- caller's own rows and never a third party's. Outside delegation the two GUCs
-- are equal and the arm is redundant.
-- ---------------------------------------------------------------------------

-- refresh_tokens: user_id is ALWAYS the real authenticated user; when a
-- delegate acts, the owner is carried separately in acting_as_user_id
-- (see backend/src/auth/token.service.ts -- "sub is ALWAYS the real
-- authenticated user"). POST /auth/switch-context is @AllowDelegate and both
-- revokes and inserts delegate-keyed rows while the request context names the
-- owner, so the real arm is load-bearing.
--
-- The acting_as_user_id arm covers the inverse direction: an owner deleting
-- their account purges the delegate sessions opened against their data
-- (users.service.ts: delete({ actingAsUserId })). Those rows have another
-- user's user_id, so without this arm the purge would silently no-op and leave
-- live delegate sessions pointing at deleted data.
DROP POLICY IF EXISTS refresh_tokens_isolation ON refresh_tokens;
CREATE POLICY refresh_tokens_isolation ON refresh_tokens
  USING (user_id = (SELECT app_current_user_id())
      OR user_id = (SELECT app_real_user_id())
      OR acting_as_user_id = (SELECT app_current_user_id())
      OR (SELECT app_bypass_rls()))
  WITH CHECK (user_id = (SELECT app_current_user_id())
      OR user_id = (SELECT app_real_user_id())
      OR acting_as_user_id = (SELECT app_current_user_id())
      OR (SELECT app_bypass_rls()));

-- oidc_step_up_claims (migration 155): written on the authenticated request
-- that spends the proof, so the ordinary per-user policy applies.
DROP POLICY IF EXISTS oidc_step_up_claims_isolation ON oidc_step_up_claims;
CREATE POLICY oidc_step_up_claims_isolation ON oidc_step_up_claims
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
  WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

-- trusted_devices: uniformly real-user keyed. Every authenticated route that
-- reads or writes it (list / revoke / revoke-all trusted devices, disable 2FA,
-- change password) passes req.user.realUserId, and those routes ARE
-- @AllowDelegate -- so a delegate reaches their own devices while acting.
DROP POLICY IF EXISTS trusted_devices_isolation ON trusted_devices;
CREATE POLICY trusted_devices_isolation ON trusted_devices
  USING (user_id = (SELECT app_current_user_id())
      OR user_id = (SELECT app_real_user_id())
      OR (SELECT app_bypass_rls()))
  WITH CHECK (user_id = (SELECT app_current_user_id())
      OR user_id = (SELECT app_real_user_id())
      OR (SELECT app_bypass_rls()));

-- personal_access_tokens: the CRUD routes pass req.user.id but PatController
-- carries no @AllowDelegate, so the delegate guard rejects acting tokens and
-- the two ids coincide today. changePassword already revokes by realUserId.
-- The real arm makes the policy correct under either keying, so adding
-- @AllowDelegate later cannot turn into a silent zero-rows bug.
DROP POLICY IF EXISTS personal_access_tokens_isolation ON personal_access_tokens;
CREATE POLICY personal_access_tokens_isolation ON personal_access_tokens
  USING (user_id = (SELECT app_current_user_id())
      OR user_id = (SELECT app_real_user_id())
      OR (SELECT app_bypass_rls()))
  WITH CHECK (user_id = (SELECT app_current_user_id())
      OR user_id = (SELECT app_real_user_id())
      OR (SELECT app_bypass_rls()));

-- user_preferences: mostly effective-user keyed (locale, timezone, currency
-- display -- a delegate sees the owner's), but the 2FA endpoints
-- (confirm-setup, disable, is-enabled) are @AllowDelegate and read/write the
-- DELEGATE's own preferences row via req.user.realUserId. Both arms required.
DROP POLICY IF EXISTS user_preferences_isolation ON user_preferences;
CREATE POLICY user_preferences_isolation ON user_preferences
  USING (user_id = (SELECT app_current_user_id())
      OR user_id = (SELECT app_real_user_id())
      OR (SELECT app_bypass_rls()))
  WITH CHECK (user_id = (SELECT app_current_user_id())
      OR user_id = (SELECT app_real_user_id())
      OR (SELECT app_bypass_rls()));

-- ---------------------------------------------------------------------------
-- Indirect ownership (resolved through a parent row)
-- ---------------------------------------------------------------------------

-- transaction_splits / transaction_tags additionally carry the joint-account
-- delegate READ arm (migration 134): the indirect predicate restates
-- ownership, so they do not inherit the transactions policy's arm.
DROP POLICY IF EXISTS transaction_splits_isolation ON transaction_splits;
CREATE POLICY transaction_splits_isolation ON transaction_splits
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM transactions t
    WHERE t.id = transaction_splits.transaction_id
      AND t.user_id = (SELECT app_current_user_id()))
      OR EXISTS (
    SELECT 1 FROM transactions t
    JOIN account_delegate_grants g ON g.account_id = t.account_id
    JOIN account_delegates d ON d.id = g.delegation_id
    WHERE t.id = transaction_splits.transaction_id
      AND g.can_read AND d.status = 'active'
      AND d.delegate_user_id = (SELECT app_real_user_id())))
  WITH CHECK ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM transactions t
    WHERE t.id = transaction_splits.transaction_id
      AND t.user_id = (SELECT app_current_user_id())));

-- transaction_tags -> transactions.user_id
DROP POLICY IF EXISTS transaction_tags_isolation ON transaction_tags;
CREATE POLICY transaction_tags_isolation ON transaction_tags
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM transactions t
    WHERE t.id = transaction_tags.transaction_id
      AND t.user_id = (SELECT app_current_user_id()))
      OR EXISTS (
    SELECT 1 FROM transactions t
    JOIN account_delegate_grants g ON g.account_id = t.account_id
    JOIN account_delegates d ON d.id = g.delegation_id
    WHERE t.id = transaction_tags.transaction_id
      AND g.can_read AND d.status = 'active'
      AND d.delegate_user_id = (SELECT app_real_user_id())))
  WITH CHECK ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM transactions t
    WHERE t.id = transaction_tags.transaction_id
      AND t.user_id = (SELECT app_current_user_id())));

-- Owner-only DELETE on every table whose policy carries a second-party read
-- arm (migration 20261212144756). DELETE consults only USING, so without these
-- RESTRICTIVE policies the read arm let a delegate's own session delete the
-- owner's rows. ANDed with the permissive policies; reads, writes and row
-- locks are unchanged.
DROP POLICY IF EXISTS accounts_owner_delete ON accounts;
CREATE POLICY accounts_owner_delete ON accounts
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS transactions_owner_delete ON transactions;
CREATE POLICY transactions_owner_delete ON transactions
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS monthly_account_balances_owner_delete ON monthly_account_balances;
CREATE POLICY monthly_account_balances_owner_delete ON monthly_account_balances
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS categories_owner_delete ON categories;
CREATE POLICY categories_owner_delete ON categories
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS payees_owner_delete ON payees;
CREATE POLICY payees_owner_delete ON payees
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS tags_owner_delete ON tags;
CREATE POLICY tags_owner_delete ON tags
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS category_groups_owner_delete ON category_groups;
CREATE POLICY category_groups_owner_delete ON category_groups
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS tax_forms_owner_delete ON tax_forms;
CREATE POLICY tax_forms_owner_delete ON tax_forms
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS tax_form_lines_owner_delete ON tax_form_lines;
CREATE POLICY tax_form_lines_owner_delete ON tax_form_lines
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS category_tax_lines_owner_delete ON category_tax_lines;
CREATE POLICY category_tax_lines_owner_delete ON category_tax_lines
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS category_tax_line_tags_owner_delete ON category_tax_line_tags;
CREATE POLICY category_tax_line_tags_owner_delete ON category_tax_line_tags
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS category_tax_line_payees_owner_delete ON category_tax_line_payees;
CREATE POLICY category_tax_line_payees_owner_delete ON category_tax_line_payees
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS transaction_splits_owner_delete ON transaction_splits;
CREATE POLICY transaction_splits_owner_delete ON transaction_splits
  AS RESTRICTIVE FOR DELETE
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM transactions t
    WHERE t.id = transaction_splits.transaction_id
      AND t.user_id = (SELECT app_current_user_id())));

DROP POLICY IF EXISTS transaction_tags_owner_delete ON transaction_tags;
CREATE POLICY transaction_tags_owner_delete ON transaction_tags
  AS RESTRICTIVE FOR DELETE
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM transactions t
    WHERE t.id = transaction_tags.transaction_id
      AND t.user_id = (SELECT app_current_user_id())));

-- transaction_split_tags -> transaction_splits -> transactions.user_id (two-hop)
DROP POLICY IF EXISTS transaction_split_tags_isolation ON transaction_split_tags;
CREATE POLICY transaction_split_tags_isolation ON transaction_split_tags
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM transaction_splits ts
    JOIN transactions t ON t.id = ts.transaction_id
    WHERE ts.id = transaction_split_tags.transaction_split_id
      AND t.user_id = (SELECT app_current_user_id())))
  WITH CHECK ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM transaction_splits ts
    JOIN transactions t ON t.id = ts.transaction_id
    WHERE ts.id = transaction_split_tags.transaction_split_id
      AND t.user_id = (SELECT app_current_user_id())));

-- ai_relay_attachment_blobs -> ai_relay_attachments.user_id, the same shape
-- attachment_blobs uses one block below.
DROP POLICY IF EXISTS ai_relay_attachment_blobs_isolation
  ON ai_relay_attachment_blobs;
CREATE POLICY ai_relay_attachment_blobs_isolation ON ai_relay_attachment_blobs
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM ai_relay_attachments a
    WHERE a.id = ai_relay_attachment_blobs.attachment_id
      AND a.user_id = (SELECT app_current_user_id())))
  WITH CHECK ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM ai_relay_attachments a
    WHERE a.id = ai_relay_attachment_blobs.attachment_id
      AND a.user_id = (SELECT app_current_user_id())));

-- attachment_blobs -> transaction_attachments.user_id
-- (transaction_attachments is itself a direct table -- see 112.)
DROP POLICY IF EXISTS attachment_blobs_isolation ON attachment_blobs;
CREATE POLICY attachment_blobs_isolation ON attachment_blobs
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM transaction_attachments ta
    WHERE ta.id = attachment_blobs.attachment_id
      AND ta.user_id = (SELECT app_current_user_id())))
  WITH CHECK ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM transaction_attachments ta
    WHERE ta.id = attachment_blobs.attachment_id
      AND ta.user_id = (SELECT app_current_user_id())));

-- ---------------------------------------------------------------------------
-- Scheduled transactions family
-- ---------------------------------------------------------------------------

-- scheduled_transaction_splits -> scheduled_transactions.user_id
DROP POLICY IF EXISTS scheduled_transaction_splits_isolation ON scheduled_transaction_splits;
CREATE POLICY scheduled_transaction_splits_isolation ON scheduled_transaction_splits
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM scheduled_transactions st
    WHERE st.id = scheduled_transaction_splits.scheduled_transaction_id
      AND st.user_id = (SELECT app_current_user_id())))
  WITH CHECK ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM scheduled_transactions st
    WHERE st.id = scheduled_transaction_splits.scheduled_transaction_id
      AND st.user_id = (SELECT app_current_user_id())));

-- scheduled_transaction_split_tags -> scheduled_transaction_splits
--   -> scheduled_transactions.user_id (two-hop)
DROP POLICY IF EXISTS scheduled_transaction_split_tags_isolation ON scheduled_transaction_split_tags;
CREATE POLICY scheduled_transaction_split_tags_isolation ON scheduled_transaction_split_tags
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM scheduled_transaction_splits sts
    JOIN scheduled_transactions st ON st.id = sts.scheduled_transaction_id
    WHERE sts.id = scheduled_transaction_split_tags.scheduled_transaction_split_id
      AND st.user_id = (SELECT app_current_user_id())))
  WITH CHECK ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM scheduled_transaction_splits sts
    JOIN scheduled_transactions st ON st.id = sts.scheduled_transaction_id
    WHERE sts.id = scheduled_transaction_split_tags.scheduled_transaction_split_id
      AND st.user_id = (SELECT app_current_user_id())));

-- scheduled_transaction_overrides -> scheduled_transactions.user_id
DROP POLICY IF EXISTS scheduled_transaction_overrides_isolation ON scheduled_transaction_overrides;
CREATE POLICY scheduled_transaction_overrides_isolation ON scheduled_transaction_overrides
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM scheduled_transactions st
    WHERE st.id = scheduled_transaction_overrides.scheduled_transaction_id
      AND st.user_id = (SELECT app_current_user_id())))
  WITH CHECK ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM scheduled_transactions st
    WHERE st.id = scheduled_transaction_overrides.scheduled_transaction_id
      AND st.user_id = (SELECT app_current_user_id())));

-- scheduled_transaction_postings -> scheduled_transactions.user_id (migration 140)
DROP POLICY IF EXISTS scheduled_transaction_postings_isolation ON scheduled_transaction_postings;
CREATE POLICY scheduled_transaction_postings_isolation ON scheduled_transaction_postings
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM scheduled_transactions st
    WHERE st.id = scheduled_transaction_postings.scheduled_transaction_id
      AND st.user_id = (SELECT app_current_user_id())))
  WITH CHECK ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM scheduled_transactions st
    WHERE st.id = scheduled_transaction_postings.scheduled_transaction_id
      AND st.user_id = (SELECT app_current_user_id())));

-- ---------------------------------------------------------------------------
-- Securities family
--
-- securities is per-user (symbol is unique per user), so a security's price
-- history and tags belong to exactly one user despite looking like reference
-- data. holdings hang off the account, not the security.
-- ---------------------------------------------------------------------------

-- security_documents carries its own user_id (migration 118)
DROP POLICY IF EXISTS security_documents_isolation ON security_documents;
CREATE POLICY security_documents_isolation ON security_documents
  USING (
    user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls())
  )
  WITH CHECK (
    user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls())
  );

-- security_splits carries its own user_id
DROP POLICY IF EXISTS security_splits_isolation ON security_splits;
CREATE POLICY security_splits_isolation ON security_splits
  USING (
    user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls())
  )
  WITH CHECK (
    user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls())
  );

-- term_deposits carries its own user_id
DROP POLICY IF EXISTS term_deposits_isolation ON term_deposits;
CREATE POLICY term_deposits_isolation ON term_deposits
  USING (
    user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls())
  )
  WITH CHECK (
    user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls())
  );

-- budget_wizard_drafts carries its own user_id
DROP POLICY IF EXISTS budget_wizard_drafts_isolation ON budget_wizard_drafts;
CREATE POLICY budget_wizard_drafts_isolation ON budget_wizard_drafts
  USING (
    user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls())
  )
  WITH CHECK (
    user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls())
  );

-- saved_filters carries its own user_id
DROP POLICY IF EXISTS saved_filters_isolation ON saved_filters;
CREATE POLICY saved_filters_isolation ON saved_filters
  USING (
    user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls())
  )
  WITH CHECK (
    user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls())
  );

-- security_prices -> securities.user_id
DROP POLICY IF EXISTS security_prices_isolation ON security_prices;
CREATE POLICY security_prices_isolation ON security_prices
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM securities s
    WHERE s.id = security_prices.security_id
      AND s.user_id = (SELECT app_current_user_id())))
  WITH CHECK ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM securities s
    WHERE s.id = security_prices.security_id
      AND s.user_id = (SELECT app_current_user_id())));

-- security_tags -> securities.user_id
DROP POLICY IF EXISTS security_tags_isolation ON security_tags;
CREATE POLICY security_tags_isolation ON security_tags
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM securities s
    WHERE s.id = security_tags.security_id
      AND s.user_id = (SELECT app_current_user_id())))
  WITH CHECK ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM securities s
    WHERE s.id = security_tags.security_id
      AND s.user_id = (SELECT app_current_user_id())));

-- holdings -> accounts.user_id
DROP POLICY IF EXISTS holdings_isolation ON holdings;
CREATE POLICY holdings_isolation ON holdings
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM accounts a
    WHERE a.id = holdings.account_id
      AND a.user_id = (SELECT app_current_user_id())))
  WITH CHECK ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM accounts a
    WHERE a.id = holdings.account_id
      AND a.user_id = (SELECT app_current_user_id())));

-- ---------------------------------------------------------------------------
-- Budgets family
-- ---------------------------------------------------------------------------

-- budget_categories -> budgets.user_id
DROP POLICY IF EXISTS budget_categories_isolation ON budget_categories;
CREATE POLICY budget_categories_isolation ON budget_categories
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM budgets b
    WHERE b.id = budget_categories.budget_id
      AND b.user_id = (SELECT app_current_user_id())))
  WITH CHECK ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM budgets b
    WHERE b.id = budget_categories.budget_id
      AND b.user_id = (SELECT app_current_user_id())));

-- budget_periods -> budgets.user_id
DROP POLICY IF EXISTS budget_periods_isolation ON budget_periods;
CREATE POLICY budget_periods_isolation ON budget_periods
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM budgets b
    WHERE b.id = budget_periods.budget_id
      AND b.user_id = (SELECT app_current_user_id())))
  WITH CHECK ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM budgets b
    WHERE b.id = budget_periods.budget_id
      AND b.user_id = (SELECT app_current_user_id())));

-- budget_period_categories -> budget_periods -> budgets.user_id (two-hop)
DROP POLICY IF EXISTS budget_period_categories_isolation ON budget_period_categories;
CREATE POLICY budget_period_categories_isolation ON budget_period_categories
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM budget_periods bp
    JOIN budgets b ON b.id = bp.budget_id
    WHERE bp.id = budget_period_categories.budget_period_id
      AND b.user_id = (SELECT app_current_user_id())))
  WITH CHECK ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM budget_periods bp
    JOIN budgets b ON b.id = bp.budget_id
    WHERE bp.id = budget_period_categories.budget_period_id
      AND b.user_id = (SELECT app_current_user_id())));

-- budget_buckets -> budgets.user_id (migration 20261114231741)
DROP POLICY IF EXISTS budget_buckets_isolation ON budget_buckets;
CREATE POLICY budget_buckets_isolation ON budget_buckets
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM budgets b
    WHERE b.id = budget_buckets.budget_id
      AND b.user_id = (SELECT app_current_user_id())))
  WITH CHECK ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM budgets b
    WHERE b.id = budget_buckets.budget_id
      AND b.user_id = (SELECT app_current_user_id())));

-- budget_period_buckets -> budget_periods -> budgets.user_id (two-hop)
DROP POLICY IF EXISTS budget_period_buckets_isolation ON budget_period_buckets;
CREATE POLICY budget_period_buckets_isolation ON budget_period_buckets
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM budget_periods bp
    JOIN budgets b ON b.id = bp.budget_id
    WHERE bp.id = budget_period_buckets.budget_period_id
      AND b.user_id = (SELECT app_current_user_id())))
  WITH CHECK ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM budget_periods bp
    JOIN budgets b ON b.id = bp.budget_id
    WHERE bp.id = budget_period_buckets.budget_period_id
      AND b.user_id = (SELECT app_current_user_id())));

-- budget_category_months -> budget_categories -> budgets.user_id (two-hop,
-- migration 20261217145211)
DROP POLICY IF EXISTS budget_category_months_isolation ON budget_category_months;
CREATE POLICY budget_category_months_isolation ON budget_category_months
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM budget_categories bc
    JOIN budgets b ON b.id = bc.budget_id
    WHERE bc.id = budget_category_months.budget_category_id
      AND b.user_id = (SELECT app_current_user_id())))
  WITH CHECK ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM budget_categories bc
    JOIN budgets b ON b.id = bc.budget_id
    WHERE bc.id = budget_category_months.budget_category_id
      AND b.user_id = (SELECT app_current_user_id())));

-- ---------------------------------------------------------------------------
-- Monte Carlo
-- ---------------------------------------------------------------------------

-- monte_carlo_cash_flows -> monte_carlo_scenarios.user_id
DROP POLICY IF EXISTS monte_carlo_cash_flows_isolation ON monte_carlo_cash_flows;
CREATE POLICY monte_carlo_cash_flows_isolation ON monte_carlo_cash_flows
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM monte_carlo_scenarios s
    WHERE s.id = monte_carlo_cash_flows.scenario_id
      AND s.user_id = (SELECT app_current_user_id())))
  WITH CHECK ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM monte_carlo_scenarios s
    WHERE s.id = monte_carlo_cash_flows.scenario_id
      AND s.user_id = (SELECT app_current_user_id())));

-- ---------------------------------------------------------------------------
-- Delegation grants
--
-- account_delegate_grants -> account_delegates, which has no user_id either:
-- it is owner_user_id / delegate_user_id keyed. The parent predicate therefore
-- mirrors the account_delegates policy in 114 -- visible to the owner through
-- app.current_user_id and to the delegate through app.real_user_id, so a
-- delegate can still read which of the owner's accounts they were granted
-- while acting (current = owner, real = delegate).
-- ---------------------------------------------------------------------------

-- A grant's account must belong to the delegation's owner. The grants WITH
-- CHECK cannot read accounts under RLS (the accounts policy reads
-- account_delegate_grants: "infinite recursion detected in policy"), so this
-- reads both rows as the definer. EXECUTE stays with PUBLIC: a policy
-- expression runs with the caller's privileges (A26-M06).
CREATE OR REPLACE FUNCTION delegation_grant_account_is_owners(
  p_delegation_id UUID,
  p_account_id UUID
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM account_delegates ad
      JOIN accounts a ON a.user_id = ad.owner_user_id
     WHERE ad.id = p_delegation_id
       AND a.id = p_account_id
  )
$$;

COMMENT ON FUNCTION delegation_grant_account_is_owners(UUID, UUID) IS
  'True when the account belongs to the owner of the delegation. SECURITY '
  'DEFINER because the account_delegate_grants WITH CHECK cannot read accounts '
  'under RLS: the accounts policy reads account_delegate_grants (a policy cycle).';

DROP POLICY IF EXISTS account_delegate_grants_isolation ON account_delegate_grants;
CREATE POLICY account_delegate_grants_isolation ON account_delegate_grants
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM account_delegates ad
    WHERE ad.id = account_delegate_grants.delegation_id
      AND (ad.owner_user_id = (SELECT app_current_user_id())
        OR ad.delegate_user_id = (SELECT app_real_user_id()))))
  WITH CHECK ((SELECT app_bypass_rls()) OR (EXISTS (
    SELECT 1 FROM account_delegates ad
    WHERE ad.id = account_delegate_grants.delegation_id
      AND ad.owner_user_id = (SELECT app_current_user_id())
      AND ad.owner_user_id = (SELECT app_real_user_id()))
    AND delegation_grant_account_is_owners(
      account_delegate_grants.delegation_id,
      account_delegate_grants.account_id)));

-- ---------------------------------------------------------------------------
-- Bespoke owner columns, and the documented exemptions
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS users_self ON users;
CREATE POLICY users_self ON users
  USING (id = (SELECT app_current_user_id())
      OR id = (SELECT app_real_user_id())
      OR (SELECT app_bypass_rls()))
  WITH CHECK (id = (SELECT app_current_user_id())
      OR id = (SELECT app_real_user_id())
      OR (SELECT app_bypass_rls()));

-- ---------------------------------------------------------------------------
-- account_delegates -- visible from both sides of the delegation.
--
-- The owner reaches it through app.current_user_id (managing who they share
-- with). The delegate reaches it through app.real_user_id, which works both in
-- their own session (current = real = delegate) and while acting for the owner
-- (current = owner, real = delegate) -- the latter is what lets the delegate
-- guard resolve its own grant row on every acting request. Those are read arms:
-- WITH CHECK admits only the owner's own session (current = real = owner), so
-- no delegate-side statement can issue itself a delegation (A26-M06).
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS account_delegates_isolation ON account_delegates;
CREATE POLICY account_delegates_isolation ON account_delegates
  USING (owner_user_id = (SELECT app_current_user_id())
      OR delegate_user_id = (SELECT app_real_user_id())
      OR (SELECT app_bypass_rls()))
  WITH CHECK ((owner_user_id = (SELECT app_current_user_id())
               AND owner_user_id = (SELECT app_real_user_id()))
      OR (SELECT app_bypass_rls()));

-- ---------------------------------------------------------------------------
-- delegate_account_favourites -- belongs to the delegate personally.
--
-- Keyed by the delegate's own identity even while they act as the owner
-- (current = owner, real = delegate), so this is the one table scoped by
-- app.real_user_id alone. Matching app.current_user_id as well would let an
-- owner read the private favourites of the delegates they share with.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS delegate_account_favourites_isolation ON delegate_account_favourites;
CREATE POLICY delegate_account_favourites_isolation ON delegate_account_favourites
  USING (delegate_user_id = (SELECT app_real_user_id())
      OR (SELECT app_bypass_rls()))
  WITH CHECK (delegate_user_id = (SELECT app_real_user_id())
      OR (SELECT app_bypass_rls()));

-- delegate_net_worth_exclusions -- same shape and rationale as
-- delegate_account_favourites: the grantee's private per-account overlay
-- (migration 133), never readable by the owner.
DROP POLICY IF EXISTS delegate_net_worth_exclusions_isolation ON delegate_net_worth_exclusions;
CREATE POLICY delegate_net_worth_exclusions_isolation ON delegate_net_worth_exclusions
  USING (delegate_user_id = (SELECT app_real_user_id())
      OR (SELECT app_bypass_rls()))
  WITH CHECK (delegate_user_id = (SELECT app_real_user_id())
      OR (SELECT app_bypass_rls()));

-- ---------------------------------------------------------------------------
-- emergency_access_settings / emergency_access_contacts -- owner-keyed only.
--
-- The authenticated surface (emergency-access.controller.ts, class-guarded by
-- AuthGuard('jwt') + StepUpGuard, no @AllowDelegate) is entirely owner-keyed:
-- every service call passes req.user.id as the owner and every query filters
-- owner_user_id. There is no "who named me as an emergency contact" lookup, so
-- no grantee-side arm is needed (audited in task C4).
--
-- The grantee-facing side is the public claim flow, which identifies the
-- grantee by emailed claim token rather than by user id and runs entirely under
-- withSystemContext -- the bypass arm.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS emergency_access_settings_isolation ON emergency_access_settings;
CREATE POLICY emergency_access_settings_isolation ON emergency_access_settings
  USING (owner_user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
  WITH CHECK (owner_user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS emergency_access_contacts_isolation ON emergency_access_contacts;
CREATE POLICY emergency_access_contacts_isolation ON emergency_access_contacts
  USING (owner_user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
  WITH CHECK (owner_user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

-- ---------------------------------------------------------------------------
-- RLS exemptions: tables deliberately NOT policied, and therefore never
-- enabled by 123_rls_enable.sql.
--
-- The rationale for each entry -- and the boundary each one does NOT authorize
-- -- is docs/row-level-security-contract.md. That document is canonical: this
-- block is the machine-readable set, not a second copy of the reasoning.
--
-- The `rls-exempt:` lines below are parsed by
-- backend/src/common/db/rls-exempt-tables.spec.ts, which checks them against
-- RLS_EXEMPT_TABLES in backend/src/common/db/rls-exempt-tables.ts in both
-- directions and throws if this marker block goes missing. That constant is
-- what the two RLS integration specs import, so the list exists once.
--
-- Adding a table here is a deliberate decision that needs a contract entry: a
-- table in neither a policy migration nor this list fails
-- backend/test/integration/rls-enforcement.integration.spec.ts.
--
-- rls-exempt: auth_attempt_counters
-- rls-exempt: auto_backup_policy
-- rls-exempt: benchmark_series
-- rls-exempt: benchmark_values
-- rls-exempt: bond_instruments
-- rls-exempt: bond_period_rates
-- rls-exempt: bond_programs
-- rls-exempt: bond_terms_versions
-- rls-exempt: currencies
-- rls-exempt: exchange_rate_coverage
-- rls-exempt: exchange_rates
-- rls-exempt: fetch_sync
-- rls-exempt: google_places_instance_usage
-- rls-exempt: http_throttle_counters
-- rls-exempt: market_index_prices
-- rls-exempt: market_index_sync
-- rls-exempt: oauth_instance_config
-- rls-exempt: oauth_payloads
-- rls-exempt: provider_health
-- rls-exempt: push_chart_artifacts
-- rls-exempt: push_instance_config
-- rls-exempt: schema_migrations
-- rls-exempt: single_use_tokens
-- rls-exempt: update_check_state
-- ---------------------------------------------------------------------------

-- Verification helper (run manually; not part of the migration's effect):
--   SELECT tablename, policyname FROM pg_policies
--    WHERE schemaname = 'public' ORDER BY tablename;
-- Expected: 64 policies -- 26 direct + 4 real-user-keyed (112),
--           15 indirect (113), 5 special (114),
--           2 direct for the .mny import's staging + job tables (117),
--           1 direct for security_documents (118),
--           4 direct for the GEM strategy tables (124, 125),
--           2 direct for job_claims and attachment_blob_tombstones,
--           1 indirect for scheduled_transaction_postings (133),
--           1 direct for the OIDC step-up claim ledger (155),
--           1 direct for push_subscriptions (178),
--           1 direct for notification_preferences (180),
--           1 direct for notification_reminders (182),
--           1 direct for notification_portfolio_state (185), and
--           2 direct for the off-machine backup destination tables
--             (20260914203903_backup_offsite.sql).

-- ---------------------------------------------------------------------------
-- Enable row-level security (migration 123).
--
-- Mirrors 123_rls_enable.sql. Keep this block LAST in the RLS section: it
-- enforces whatever is policied at the moment it runs, so a CREATE POLICY
-- appended below it would create a policied-but-unenforced table on every fresh
-- install.
--
-- Enabling RLS does not affect the table owner, and at RLS_MODE=off -- the
-- default, and where every deployment starts -- the app connects as the owner.
-- So this is inert for a new install and stays inert until an operator moves
-- the app onto the unprivileged monize_app role. FORCE ROW LEVEL SECURITY is
-- deliberately not used: it would apply policies to the owner as well and break
-- db-init, db-migrate and backup restore.
--
-- Derived from pg_policies, never from a hard-coded list -- enabling RLS on a
-- table with no policy is a deny-all outage, and the four exempt tables above
-- have no policy and are therefore never touched. A new user-owned table must
-- ship its policy AND its enable; see database/CLAUDE.md.
-- ---------------------------------------------------------------------------

DO $$
DECLARE
    t text;
BEGIN
    FOR t IN
        SELECT DISTINCT tablename
          FROM pg_policies
         WHERE schemaname = 'public'
         ORDER BY tablename
    LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    END LOOP;
END $$;

-- -------------------------------------------------------------------------
-- One global answer to "is this currency code still referenced?" (migration 136).
--
-- `currencies` is shared reference data, and columns across most of the
-- financial tables point at `currencies(code)`. Deleting a row any of them still
-- holds either aborts with a foreign-key violation or -- for
-- `user_currency_preferences`, the one FK that cascades -- silently removes
-- another user's activation.
--
-- The two callers that used to decide this each got it wrong: the currencies
-- service enumerated only some of the columns, and the backup restore's
-- cleanup enumerated all of them but ran inside the restoring user's transaction,
-- where RLS hides the other users' rows the `NOT EXISTS` clauses were looking
-- for. So the predicate lives here and both call it.
--
-- SECURITY DEFINER is what makes it global: policies are evaluated against
-- `current_user`, which inside a definer function is this function's owner, and
-- the owner is not subject to its own policies (FORCE ROW LEVEL SECURITY is
-- deliberately unused -- see the RLS notes at the end of this file). It runs in
-- the caller's transaction, so the check and the delete it guards stay one
-- read-modify-write, which a separate system-context connection could not be.
--
-- The privilege is one VARCHAR in, one boolean out: no row contents leave the
-- function and the caller cannot influence which tables are consulted.
-- `search_path` is pinned so `public` cannot be shadowed. EXECUTE is revoked
-- from PUBLIC and re-granted to the runtime role by db-init (a GRANT naming that
-- role cannot live in SQL that runs before the role exists).
--
-- `currency-references.spec.ts` fails when a FK to `currencies(code)` is not
-- consulted below, so a migration adding one cannot leave this behind.
-- Definitions follow the shared journal tables at the end of this file.

-- SimpleFIN request reservations are direct user-owned instance state.
ALTER TABLE bank_sync_provider_requests ENABLE ROW LEVEL SECURITY;
-- Stored SimpleFIN downloads are direct user-owned instance state.
ALTER TABLE bank_sync_simplefin_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank_sync_waiting_rows ENABLE ROW LEVEL SECURITY;
-- The log of decisions an assistant proposed.
ALTER TABLE bank_sync_decision_log ENABLE ROW LEVEL SECURITY;

-- Shared expense journal and private financial projections.
-- Shared expenses: independent group journal, authenticated memberships and
-- private ledger projections. Policies and deferred sum constraints ship with
-- the tables. Existing account/transaction shapes remain valid during rollout.

CREATE TABLE IF NOT EXISTS shared_groups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ownership_request_id UUID,
    ownership_candidate_id UUID,
    -- Erasure must transfer/detach ownership before removing the user.
    owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    name VARCHAR(120) NOT NULL CHECK (char_length(btrim(name)) > 0),
    description TEXT CHECK (description IS NULL OR char_length(description) <= 750),
    currency_code VARCHAR(3) NOT NULL REFERENCES currencies(code),
    financial_revision INTEGER NOT NULL DEFAULT 0 CHECK (financial_revision >= 0),
    revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
    split_template JSONB,
    is_detached_copy BOOLEAN NOT NULL DEFAULT false,
    archived_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS shared_participants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id UUID NOT NULL REFERENCES shared_groups(id) ON DELETE CASCADE,
    name VARCHAR(80) NOT NULL CHECK (char_length(btrim(name)) > 0),
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (id, group_id)
);

CREATE TABLE IF NOT EXISTS shared_memberships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ownership_accepted_request_id UUID,
    notification_since TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    group_id UUID NOT NULL REFERENCES shared_groups(id) ON DELETE CASCADE,
    participant_id UUID NOT NULL,
    -- Keep participant history until the explicit membership erasure step.
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    role VARCHAR(10) NOT NULL DEFAULT 'EDITOR' CHECK (role IN ('OWNER', 'EDITOR', 'VIEWER')),
    muted BOOLEAN NOT NULL DEFAULT false,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (participant_id, group_id) REFERENCES shared_participants(id, group_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_shared_member_user ON shared_memberships(group_id, user_id) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_shared_member_participant ON shared_memberships(participant_id) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_shared_member_owner ON shared_memberships(group_id) WHERE revoked_at IS NULL AND role = 'OWNER';

CREATE TABLE IF NOT EXISTS shared_people (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(80) NOT NULL CHECK (char_length(btrim(name)) > 0),
    payee_id UUID REFERENCES payees(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (id, user_id)
);

CREATE TABLE IF NOT EXISTS shared_person_links (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    person_id UUID NOT NULL,
    group_id UUID NOT NULL REFERENCES shared_groups(id) ON DELETE CASCADE,
    participant_id UUID NOT NULL,
    FOREIGN KEY (person_id, user_id) REFERENCES shared_people(id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (participant_id, group_id) REFERENCES shared_participants(id, group_id) ON DELETE CASCADE,
    UNIQUE (user_id, participant_id),
    UNIQUE (person_id, group_id)
);

CREATE TABLE IF NOT EXISTS shared_invitations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id UUID NOT NULL REFERENCES shared_groups(id) ON DELETE CASCADE,
    participant_id UUID NOT NULL,
    role VARCHAR(10) NOT NULL CHECK (role IN ('EDITOR', 'VIEWER')),
    token_hash VARCHAR(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
    target_email VARCHAR(254),
    group_name VARCHAR(120) NOT NULL,
    participant_name VARCHAR(80) NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    consumed_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (participant_id, group_id) REFERENCES shared_participants(id, group_id)
);

CREATE TABLE IF NOT EXISTS shared_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id UUID NOT NULL REFERENCES shared_groups(id) ON DELETE CASCADE,
    created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    type VARCHAR(12) NOT NULL CHECK (type IN ('EXPENSE', 'REFUND', 'INCOME', 'REPAYMENT')),
    state VARCHAR(10) NOT NULL DEFAULT 'POSTED' CHECK (state IN ('DRAFT', 'POSTED', 'REVERSED')),
    draft_reason VARCHAR(20) CHECK (draft_reason IS NULL OR draft_reason IN ('FUTURE_DATE', 'MISSING_RATE')),
    title VARCHAR(120) NOT NULL CHECK (char_length(btrim(title)) > 0),
    note TEXT CHECK (note IS NULL OR char_length(note) <= 750),
    category_label VARCHAR(60),
    entry_date DATE NOT NULL,
    original_amount NUMERIC(20,4) NOT NULL CHECK (original_amount > 0 AND original_amount <= 999999999999),
    original_currency_code VARCHAR(3) NOT NULL REFERENCES currencies(code),
    group_amount NUMERIC(20,4) CHECK (group_amount >= 0 AND group_amount <= 999999999999),
    fx_rate NUMERIC(20,10) CHECK (fx_rate > 0),
    fx_rate_date DATE,
    fx_source VARCHAR(30),
    split_mode VARCHAR(10) NOT NULL DEFAULT 'EQUAL' CHECK (split_mode IN ('EQUAL', 'EXACT', 'PERCENT', 'WEIGHT')),
    rounding_seed VARCHAR(64) NOT NULL,
    allocation_version INTEGER NOT NULL DEFAULT 1 CHECK (allocation_version = 1),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
    financial_revision INTEGER NOT NULL DEFAULT 1 CHECK (financial_revision > 0),
    source_entry_id UUID,
    from_participant_id UUID,
    to_participant_id UUID,
    reversal_reason TEXT CHECK (reversal_reason IS NULL OR char_length(reversal_reason) <= 750),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (id, group_id),
    FOREIGN KEY (source_entry_id, group_id) REFERENCES shared_entries(id, group_id) DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY (from_participant_id, group_id) REFERENCES shared_participants(id, group_id),
    FOREIGN KEY (to_participant_id, group_id) REFERENCES shared_participants(id, group_id),
    CHECK ((type = 'REFUND') = (source_entry_id IS NOT NULL)),
    CHECK ((type = 'REPAYMENT' AND from_participant_id IS NOT NULL AND to_participant_id IS NOT NULL AND from_participant_id <> to_participant_id)
        OR (type <> 'REPAYMENT' AND from_participant_id IS NULL AND to_participant_id IS NULL)),
    CHECK (state <> 'POSTED' OR (group_amount IS NOT NULL AND fx_rate IS NOT NULL AND draft_reason IS NULL)),
    CHECK ((group_amount IS NULL) = (fx_rate IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_shared_entries_group_date ON shared_entries(group_id, entry_date DESC, created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_shared_entries_refund ON shared_entries(source_entry_id) WHERE source_entry_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS shared_allocations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id UUID NOT NULL REFERENCES shared_groups(id) ON DELETE CASCADE,
    entry_id UUID NOT NULL,
    participant_id UUID NOT NULL,
    kind VARCHAR(12) NOT NULL CHECK (kind IN ('SHARE', 'CONTRIBUTION')),
    original_amount NUMERIC(20,4) NOT NULL CHECK (original_amount >= 0),
    group_amount NUMERIC(20,4) CHECK (group_amount >= 0),
    instruction_value VARCHAR(32),
    FOREIGN KEY (entry_id, group_id) REFERENCES shared_entries(id, group_id) ON DELETE CASCADE,
    FOREIGN KEY (participant_id, group_id) REFERENCES shared_participants(id, group_id),
    UNIQUE (entry_id, participant_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_shared_allocations_person ON shared_allocations(participant_id, entry_id);

CREATE TABLE IF NOT EXISTS shared_activity (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id UUID NOT NULL REFERENCES shared_groups(id) ON DELETE CASCADE,
    entry_id UUID,
    actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    actor_name VARCHAR(80) NOT NULL,
    action VARCHAR(40) NOT NULL,
    detail JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (entry_id, group_id) REFERENCES shared_entries(id, group_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_shared_activity_group_date ON shared_activity(group_id, created_at DESC, id);

CREATE TABLE IF NOT EXISTS shared_integrations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    group_id UUID NOT NULL REFERENCES shared_groups(id) ON DELETE RESTRICT,
    participant_id UUID NOT NULL,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (participant_id, group_id) REFERENCES shared_participants(id, group_id),
    UNIQUE (user_id, group_id),
    UNIQUE (account_id),
    UNIQUE (id, user_id)
);

CREATE TABLE IF NOT EXISTS shared_postings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    group_id UUID NOT NULL REFERENCES shared_groups(id) ON DELETE RESTRICT,
    entry_id UUID NOT NULL,
    integration_id UUID NOT NULL,
    accepted_revision INTEGER NOT NULL CHECK (accepted_revision > 0),
    input_fingerprint VARCHAR(64) NOT NULL,
    accepted_snapshot JSONB NOT NULL,
    category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    payee_id UUID REFERENCES payees(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (entry_id, group_id) REFERENCES shared_entries(id, group_id),
    FOREIGN KEY (integration_id, user_id) REFERENCES shared_integrations(id, user_id),
    UNIQUE (user_id, entry_id),
    UNIQUE (id, user_id)
);

CREATE TABLE IF NOT EXISTS shared_ledger_links (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    posting_id UUID NOT NULL,
    transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE RESTRICT,
    kind VARCHAR(12) NOT NULL CHECK (kind IN ('BANK', 'COST', 'COUNTERPART', 'FX')),
    created_by_bridge BOOLEAN NOT NULL DEFAULT false,
    before_shape JSONB,
    allocated_amount NUMERIC(20,4) NOT NULL,
    FOREIGN KEY (posting_id, user_id) REFERENCES shared_postings(id, user_id) ON DELETE CASCADE,
    UNIQUE (transaction_id)
);

CREATE TABLE IF NOT EXISTS shared_commands (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    group_id UUID NOT NULL REFERENCES shared_groups(id) ON DELETE CASCADE,
    payload_hash VARCHAR(64) NOT NULL,
    result JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Narrow RLS predicates read as the table owner to avoid group/membership
-- recursion. They derive the principal from the scoped GUC, never a caller ID.
-- PUBLIC execution is needed by policies; the result is only this principal's role.
CREATE OR REPLACE FUNCTION shared_group_role(p_group_id UUID) RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN g.owner_user_id = app_current_user_id() THEN 'OWNER'
    ELSE (SELECT m.role FROM shared_memberships m WHERE m.group_id = g.id
      AND m.user_id = app_current_user_id() AND m.revoked_at IS NULL LIMIT 1) END
  FROM shared_groups g WHERE g.id = p_group_id
    AND app_current_user_id() = app_real_user_id()
$$;

CREATE OR REPLACE FUNCTION shared_group_writable(p_group_id UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM shared_groups g WHERE g.id = p_group_id
    AND (g.archived_at IS NULL OR (current_setting('app.preserve_timestamps', true) = 'on' AND g.owner_user_id = app_current_user_id())) AND shared_group_role(g.id) IN ('OWNER', 'EDITOR'))
$$;

CREATE OR REPLACE FUNCTION shared_entry_writable(p_entry_id UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM shared_entries e WHERE e.id = p_entry_id
    AND shared_group_writable(e.group_id)
    AND (shared_group_role(e.group_id) = 'OWNER' OR e.created_by_user_id = app_current_user_id()))
$$;

-- The invitation hash is a transaction-local capability set only after JWT auth.
-- Knowing a group UUID grants nothing. Targeted invites also bind verified email.
CREATE OR REPLACE FUNCTION shared_invitation_allows(p_group_id UUID, p_participant_id UUID, p_role TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM shared_invitations i JOIN users u ON u.id = app_current_user_id()
    JOIN shared_groups g ON g.id = i.group_id
    WHERE i.group_id = p_group_id AND i.participant_id = p_participant_id AND i.role = p_role
      AND i.token_hash = NULLIF(current_setting('app.shared_invitation_hash', true), '')
      AND i.revoked_at IS NULL AND i.consumed_at IS NULL AND i.expires_at > CURRENT_TIMESTAMP
      AND g.archived_at IS NULL AND u.is_active AND app_current_user_id() = app_real_user_id()
      AND (i.target_email IS NULL OR (u.email_verified AND lower(u.email) = lower(i.target_email))))
$$;

DROP POLICY IF EXISTS shared_groups_read ON shared_groups;
CREATE POLICY shared_groups_read ON shared_groups FOR SELECT USING ((SELECT app_bypass_rls()) OR shared_group_role(id) IS NOT NULL OR EXISTS (SELECT 1 FROM shared_invitations i WHERE i.group_id = shared_groups.id AND shared_invitation_allows(i.group_id, i.participant_id, i.role)));
DROP POLICY IF EXISTS shared_groups_insert ON shared_groups;
CREATE POLICY shared_groups_insert ON shared_groups FOR INSERT WITH CHECK ((SELECT app_bypass_rls()) OR (owner_user_id = (SELECT app_current_user_id()) AND owner_user_id = (SELECT app_real_user_id())));
DROP POLICY IF EXISTS shared_groups_update ON shared_groups;
CREATE POLICY shared_groups_update ON shared_groups FOR UPDATE USING ((SELECT app_bypass_rls()) OR shared_group_role(id) IN ('OWNER', 'EDITOR')) WITH CHECK ((SELECT app_bypass_rls()) OR shared_group_role(id) IN ('OWNER', 'EDITOR'));
DROP POLICY IF EXISTS shared_groups_delete ON shared_groups;
CREATE POLICY shared_groups_delete ON shared_groups FOR DELETE USING ((SELECT app_bypass_rls()) OR (owner_user_id = (SELECT app_current_user_id()) AND owner_user_id = (SELECT app_real_user_id())));

DROP POLICY IF EXISTS shared_memberships_read ON shared_memberships;
CREATE POLICY shared_memberships_read ON shared_memberships FOR SELECT USING ((SELECT app_bypass_rls()) OR shared_group_role(group_id) IS NOT NULL);
DROP POLICY IF EXISTS shared_memberships_insert ON shared_memberships;
CREATE POLICY shared_memberships_insert ON shared_memberships FOR INSERT WITH CHECK ((SELECT app_bypass_rls()) OR (user_id = (SELECT app_current_user_id()) AND user_id = (SELECT app_real_user_id()) AND (shared_group_role(group_id) = 'OWNER' OR shared_invitation_allows(group_id, participant_id, role))));
DROP POLICY IF EXISTS shared_memberships_update ON shared_memberships;
CREATE POLICY shared_memberships_update ON shared_memberships FOR UPDATE USING ((SELECT app_bypass_rls()) OR shared_group_role(group_id) = 'OWNER' OR (user_id = (SELECT app_current_user_id()) AND user_id = (SELECT app_real_user_id()))) WITH CHECK ((SELECT app_bypass_rls()) OR shared_group_role(group_id) = 'OWNER' OR (user_id = (SELECT app_current_user_id()) AND user_id = (SELECT app_real_user_id())));
DROP POLICY IF EXISTS shared_memberships_delete ON shared_memberships;
CREATE POLICY shared_memberships_delete ON shared_memberships FOR DELETE USING ((SELECT app_bypass_rls()) OR shared_group_role(group_id) = 'OWNER');

DROP POLICY IF EXISTS shared_participants_read ON shared_participants;
CREATE POLICY shared_participants_read ON shared_participants FOR SELECT USING ((SELECT app_bypass_rls()) OR shared_group_role(group_id) IS NOT NULL);
DROP POLICY IF EXISTS shared_participants_write ON shared_participants;
CREATE POLICY shared_participants_write ON shared_participants USING ((SELECT app_bypass_rls()) OR shared_group_role(group_id) = 'OWNER') WITH CHECK ((SELECT app_bypass_rls()) OR shared_group_role(group_id) = 'OWNER');
DROP POLICY IF EXISTS shared_invitations_read ON shared_invitations;
CREATE POLICY shared_invitations_read ON shared_invitations FOR SELECT USING ((SELECT app_bypass_rls()) OR shared_group_role(group_id) = 'OWNER' OR token_hash = NULLIF(current_setting('app.shared_invitation_hash', true), ''));
DROP POLICY IF EXISTS shared_invitations_insert ON shared_invitations;
CREATE POLICY shared_invitations_insert ON shared_invitations FOR INSERT WITH CHECK ((SELECT app_bypass_rls()) OR shared_group_role(group_id) = 'OWNER');
DROP POLICY IF EXISTS shared_invitations_update ON shared_invitations;
CREATE POLICY shared_invitations_update ON shared_invitations FOR UPDATE USING ((SELECT app_bypass_rls()) OR shared_group_role(group_id) = 'OWNER' OR token_hash = NULLIF(current_setting('app.shared_invitation_hash', true), '')) WITH CHECK ((SELECT app_bypass_rls()) OR shared_group_role(group_id) = 'OWNER' OR (token_hash = NULLIF(current_setting('app.shared_invitation_hash', true), '') AND consumed_by_user_id = (SELECT app_current_user_id())));
DROP POLICY IF EXISTS shared_invitations_delete ON shared_invitations;
CREATE POLICY shared_invitations_delete ON shared_invitations FOR DELETE USING ((SELECT app_bypass_rls()) OR shared_group_role(group_id) = 'OWNER');

DROP POLICY IF EXISTS shared_entries_read ON shared_entries;
CREATE POLICY shared_entries_read ON shared_entries FOR SELECT USING ((SELECT app_bypass_rls()) OR shared_group_role(group_id) IS NOT NULL);
DROP POLICY IF EXISTS shared_entries_insert ON shared_entries;
CREATE POLICY shared_entries_insert ON shared_entries FOR INSERT WITH CHECK ((SELECT app_bypass_rls()) OR (shared_group_writable(group_id) AND created_by_user_id = (SELECT app_current_user_id())));
DROP POLICY IF EXISTS shared_entries_update ON shared_entries;
CREATE POLICY shared_entries_update ON shared_entries FOR UPDATE USING ((SELECT app_bypass_rls()) OR shared_entry_writable(id)) WITH CHECK ((SELECT app_bypass_rls()) OR shared_entry_writable(id));
DROP POLICY IF EXISTS shared_entries_delete ON shared_entries;
CREATE POLICY shared_entries_delete ON shared_entries FOR DELETE USING ((SELECT app_bypass_rls()) OR shared_group_role(group_id) = 'OWNER');

DROP POLICY IF EXISTS shared_allocations_read ON shared_allocations;
CREATE POLICY shared_allocations_read ON shared_allocations FOR SELECT USING ((SELECT app_bypass_rls()) OR shared_group_role(group_id) IS NOT NULL);
DROP POLICY IF EXISTS shared_allocations_insert ON shared_allocations;
CREATE POLICY shared_allocations_insert ON shared_allocations FOR INSERT WITH CHECK ((SELECT app_bypass_rls()) OR shared_entry_writable(entry_id));
DROP POLICY IF EXISTS shared_allocations_update ON shared_allocations;
CREATE POLICY shared_allocations_update ON shared_allocations FOR UPDATE USING ((SELECT app_bypass_rls()) OR shared_entry_writable(entry_id)) WITH CHECK ((SELECT app_bypass_rls()) OR shared_entry_writable(entry_id));
DROP POLICY IF EXISTS shared_allocations_delete ON shared_allocations;
CREATE POLICY shared_allocations_delete ON shared_allocations FOR DELETE USING ((SELECT app_bypass_rls()) OR shared_entry_writable(entry_id));

DROP POLICY IF EXISTS shared_activity_read ON shared_activity;
CREATE POLICY shared_activity_read ON shared_activity FOR SELECT USING ((SELECT app_bypass_rls()) OR shared_group_role(group_id) IS NOT NULL);
DROP POLICY IF EXISTS shared_activity_insert ON shared_activity;
CREATE POLICY shared_activity_insert ON shared_activity FOR INSERT WITH CHECK ((SELECT app_bypass_rls()) OR (actor_user_id = (SELECT app_current_user_id()) AND (shared_group_role(group_id) IN ('OWNER', 'EDITOR') OR (shared_group_role(group_id) = 'VIEWER' AND action IN ('MEMBER_JOINED', 'MEMBER_LEFT')))) OR (shared_group_role(group_id) = 'OWNER' AND current_setting('app.preserve_timestamps', true) = 'on'));
DROP POLICY IF EXISTS shared_activity_delete ON shared_activity;
CREATE POLICY shared_activity_delete ON shared_activity FOR DELETE USING ((SELECT app_bypass_rls()) OR shared_group_role(group_id) = 'OWNER');

DO $$
DECLARE
  t TEXT;
  private_tables TEXT[] := ARRAY['shared_people', 'shared_person_links', 'shared_integrations', 'shared_postings', 'shared_ledger_links', 'shared_commands'];
BEGIN
  FOREACH t IN ARRAY private_tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_isolation', t);
    EXECUTE format('CREATE POLICY %I ON %I USING ((user_id = (SELECT app_current_user_id()) AND user_id = (SELECT app_real_user_id())) OR (SELECT app_bypass_rls())) WITH CHECK ((user_id = (SELECT app_current_user_id()) AND user_id = (SELECT app_real_user_id())) OR (SELECT app_bypass_rls()))', t || '_isolation', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

ALTER TABLE shared_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE shared_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE shared_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE shared_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE shared_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE shared_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE shared_activity ENABLE ROW LEVEL SECURITY;

-- Parent and principal identities are immutable; moving a child between journals
-- would invalidate both authorization and the deferred conservation check.
CREATE OR REPLACE FUNCTION shared_protect_identity() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE col TEXT;
BEGIN
  FOREACH col IN ARRAY TG_ARGV LOOP
    IF to_jsonb(NEW)->col IS DISTINCT FROM to_jsonb(OLD)->col THEN
      RAISE EXCEPTION 'Shared journal identity cannot be reassigned' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS shared_participants_identity ON shared_participants;
CREATE TRIGGER shared_participants_identity BEFORE UPDATE ON shared_participants FOR EACH ROW EXECUTE FUNCTION shared_protect_identity('id', 'group_id');
DROP TRIGGER IF EXISTS shared_memberships_identity ON shared_memberships;
CREATE TRIGGER shared_memberships_identity BEFORE UPDATE ON shared_memberships FOR EACH ROW EXECUTE FUNCTION shared_protect_identity('id', 'group_id', 'participant_id', 'user_id');
DROP TRIGGER IF EXISTS shared_entries_identity ON shared_entries;
CREATE TRIGGER shared_entries_identity BEFORE UPDATE ON shared_entries FOR EACH ROW EXECUTE FUNCTION shared_protect_identity('id', 'group_id', 'type', 'source_entry_id', 'rounding_seed');
DROP TRIGGER IF EXISTS shared_allocations_identity ON shared_allocations;
CREATE TRIGGER shared_allocations_identity BEFORE UPDATE ON shared_allocations FOR EACH ROW EXECUTE FUNCTION shared_protect_identity('id', 'group_id', 'entry_id', 'participant_id', 'kind');
DROP TRIGGER IF EXISTS shared_invitations_identity ON shared_invitations;
CREATE TRIGGER shared_invitations_identity BEFORE UPDATE ON shared_invitations FOR EACH ROW EXECUTE FUNCTION shared_protect_identity('id', 'group_id', 'participant_id', 'role', 'token_hash', 'target_email', 'expires_at', 'group_name', 'participant_name');

CREATE OR REPLACE FUNCTION shared_protect_membership() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT app_bypass_rls() AND app_current_user_id() IS NOT NULL THEN
    IF NEW.ownership_accepted_request_id IS DISTINCT FROM OLD.ownership_accepted_request_id
      AND app_current_user_id() IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'Only the recipient may accept an ownership request' USING ERRCODE = '42501';
    END IF;
    IF shared_group_role(OLD.group_id) <> 'OWNER'
      AND ((to_jsonb(NEW) - ARRAY['muted', 'revoked_at', 'notification_since', 'ownership_accepted_request_id']) IS DISTINCT FROM
           (to_jsonb(OLD) - ARRAY['muted', 'revoked_at', 'notification_since', 'ownership_accepted_request_id'])
        OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at)) THEN
      RAISE EXCEPTION 'Only the owner may change membership grants' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS shared_memberships_protect ON shared_memberships;
CREATE TRIGGER shared_memberships_protect BEFORE UPDATE ON shared_memberships FOR EACH ROW EXECUTE FUNCTION shared_protect_membership();

CREATE OR REPLACE FUNCTION shared_protect_invitation() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.consumed_at IS NOT NULL AND (NEW.consumed_at IS DISTINCT FROM OLD.consumed_at OR NEW.consumed_by_user_id IS DISTINCT FROM OLD.consumed_by_user_id) THEN
    RAISE EXCEPTION 'A claimed invitation cannot be reused' USING ERRCODE = '23514';
  END IF;
  IF NOT app_bypass_rls() AND app_current_user_id() IS NOT NULL AND shared_group_role(OLD.group_id) IS DISTINCT FROM 'OWNER'
    AND (NEW.revoked_at IS DISTINCT FROM OLD.revoked_at OR OLD.revoked_at IS NOT NULL OR OLD.expires_at <= CURRENT_TIMESTAMP
      OR NEW.consumed_at IS NULL OR NEW.consumed_by_user_id IS DISTINCT FROM app_current_user_id()) THEN
    RAISE EXCEPTION 'An invitation may only be claimed by its recipient' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS shared_invitations_protect ON shared_invitations;
CREATE TRIGGER shared_invitations_protect BEFORE UPDATE ON shared_invitations FOR EACH ROW EXECUTE FUNCTION shared_protect_invitation();

CREATE OR REPLACE FUNCTION shared_protect_group() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT app_bypass_rls() AND app_current_user_id() IS NOT NULL AND NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id
    AND NOT EXISTS (SELECT 1 FROM shared_memberships member JOIN shared_participants participant ON participant.id = member.participant_id
      WHERE member.group_id = OLD.id AND member.participant_id = OLD.ownership_candidate_id
        AND member.user_id = NEW.owner_user_id AND member.revoked_at IS NULL AND participant.is_active
        AND member.ownership_accepted_request_id = OLD.ownership_request_id) THEN
    RAISE EXCEPTION 'Ownership transfer requires recipient consent' USING ERRCODE = '42501';
  END IF;
  IF NEW.currency_code <> OLD.currency_code AND (EXISTS (SELECT 1 FROM shared_entries WHERE group_id = OLD.id) OR EXISTS (SELECT 1 FROM shared_integrations WHERE group_id = OLD.id)) THEN
    RAISE EXCEPTION 'The group currency is fixed after its first entry' USING ERRCODE = '23514';
  END IF;
  IF NOT app_bypass_rls() AND app_current_user_id() IS NOT NULL AND shared_group_role(OLD.id) = 'EDITOR'
    AND (to_jsonb(NEW) - ARRAY['financial_revision', 'revision', 'updated_at']) IS DISTINCT FROM
        (to_jsonb(OLD) - ARRAY['financial_revision', 'revision', 'updated_at']) THEN
    RAISE EXCEPTION 'Only the owner may change group settings' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS shared_groups_protect ON shared_groups;
CREATE TRIGGER shared_groups_protect BEFORE UPDATE ON shared_groups FOR EACH ROW EXECUTE FUNCTION shared_protect_group();

-- A deferred constraint sees the final entry and allocations in the transaction,
-- including replacing an allocation set. No session flag disables conservation.
CREATE OR REPLACE FUNCTION shared_validate_entry_allocations() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE entry_key UUID; e shared_entries%ROWTYPE; k TEXT; a NUMERIC; b NUMERIC; unknowns INTEGER; n INTEGER;
BEGIN
  IF TG_TABLE_NAME = 'shared_entries' THEN entry_key := COALESCE(NEW.id, OLD.id);
  ELSE entry_key := COALESCE(NEW.entry_id, OLD.entry_id); END IF;
  SELECT * INTO e FROM shared_entries WHERE id = entry_key;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF e.type = 'REPAYMENT' THEN
    IF EXISTS (SELECT 1 FROM shared_allocations WHERE entry_id = e.id) THEN
      RAISE EXCEPTION 'A repayment has no beneficiary allocation' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
  END IF;
  FOREACH k IN ARRAY ARRAY['SHARE', 'CONTRIBUTION'] LOOP
    SELECT count(*), COALESCE(sum(original_amount), 0), COALESCE(sum(group_amount), 0), count(*) FILTER (WHERE group_amount IS NULL)
      INTO n, a, b, unknowns FROM shared_allocations WHERE entry_id = e.id AND kind = k;
    IF n = 0 OR a <> e.original_amount OR
       (e.group_amount IS NOT NULL AND (unknowns > 0 OR b <> e.group_amount)) OR
       (e.group_amount IS NULL AND unknowns <> n) THEN
      RAISE EXCEPTION 'Shared allocations must preserve the entry total' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS shared_entries_sum ON shared_entries;
CREATE CONSTRAINT TRIGGER shared_entries_sum AFTER INSERT OR UPDATE ON shared_entries DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION shared_validate_entry_allocations();
DROP TRIGGER IF EXISTS shared_allocations_sum ON shared_allocations;
CREATE CONSTRAINT TRIGGER shared_allocations_sum AFTER INSERT OR UPDATE OR DELETE ON shared_allocations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION shared_validate_entry_allocations();

DROP TRIGGER IF EXISTS shared_groups_updated ON shared_groups;
CREATE TRIGGER shared_groups_updated BEFORE UPDATE ON shared_groups FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
DROP TRIGGER IF EXISTS shared_entries_updated ON shared_entries;
CREATE TRIGGER shared_entries_updated BEFORE UPDATE ON shared_entries FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
DROP TRIGGER IF EXISTS shared_postings_updated ON shared_postings;
CREATE TRIGGER shared_postings_updated BEFORE UPDATE ON shared_postings FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Shared settlement ledger protections.
-- Managed settlement accounts are private ledger projections. The journal does
-- not write them when a peer edits a shared entry.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'accounts_shared_purpose_check') THEN
    ALTER TABLE accounts ADD CONSTRAINT accounts_shared_purpose_check CHECK (
      (managed_purpose IS NULL AND shared_expense_group_id IS NULL) OR
      (managed_purpose = 'SHARED_SETTLEMENT' AND shared_expense_group_id IS NOT NULL
        AND account_type = 'OTHER' AND opening_balance = 0 AND linked_account_id IS NULL));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'accounts_shared_group_fk') THEN
    ALTER TABLE accounts ADD CONSTRAINT accounts_shared_group_fk FOREIGN KEY (shared_expense_group_id) REFERENCES shared_groups(id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transactions_shared_posting_fk') THEN
    ALTER TABLE transactions ADD CONSTRAINT transactions_shared_posting_fk FOREIGN KEY (shared_expense_posting_id, user_id) REFERENCES shared_postings(id, user_id) ON DELETE RESTRICT;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_transactions_shared_posting ON transactions(shared_expense_posting_id) WHERE shared_expense_posting_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_accounts_shared_group ON accounts(user_id, shared_expense_group_id) WHERE shared_expense_group_id IS NOT NULL;

-- Every generic writer (UI, bulk, import, rules, AI, MCP and undo) reaches these
-- triggers. The bridge sets a posting-specific GUC inside withScopedDb only.
-- The existing authenticated restore scope may rebuild the user's whole ledger.
CREATE OR REPLACE FUNCTION shared_protect_ledger_transaction() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE posting UUID; target_account UUID; managed_group UUID; allowed_posting TEXT;
BEGIN
  IF current_setting('app.preserve_timestamps', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN posting := OLD.shared_expense_posting_id; target_account := OLD.account_id;
  ELSE posting := COALESCE(NEW.shared_expense_posting_id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.shared_expense_posting_id END); target_account := NEW.account_id; END IF;
  SELECT shared_expense_group_id INTO managed_group FROM accounts WHERE id = target_account;
  allowed_posting := NULLIF(current_setting('app.shared_posting_id', true), '');
  IF posting IS NOT NULL AND allowed_posting = posting::text THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND posting IS NOT NULL AND NEW.status <> 'VOID' AND OLD.status <> 'VOID'
    AND (to_jsonb(NEW) - ARRAY['status', 'reconciled_date', 'description', 'payee_name', 'payee_id', 'updated_at']) =
        (to_jsonb(OLD) - ARRAY['status', 'reconciled_date', 'description', 'payee_name', 'payee_id', 'updated_at']) THEN
    RETURN NEW;
  END IF;
  IF posting IS NOT NULL OR managed_group IS NOT NULL THEN
    RAISE EXCEPTION 'Review or unlink this row in Shared expenses before changing its financial values' USING ERRCODE = 'PSE01';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
DROP TRIGGER IF EXISTS shared_transactions_protect ON transactions;
CREATE TRIGGER shared_transactions_protect BEFORE INSERT OR UPDATE OR DELETE ON transactions FOR EACH ROW EXECUTE FUNCTION shared_protect_ledger_transaction();

CREATE OR REPLACE FUNCTION shared_protect_ledger_split() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE parent_id UUID; posting UUID; target UUID; managed_group UUID;
BEGIN
  IF current_setting('app.preserve_timestamps', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN parent_id := OLD.transaction_id; target := OLD.transfer_account_id;
  ELSE parent_id := NEW.transaction_id; target := NEW.transfer_account_id; END IF;
  SELECT shared_expense_posting_id INTO posting FROM transactions WHERE id = parent_id;
  IF TG_OP = 'UPDATE' AND OLD.transaction_id <> NEW.transaction_id AND EXISTS (
    SELECT 1 FROM transactions WHERE id = OLD.transaction_id AND shared_expense_posting_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Unlink the original shared booking before moving a split' USING ERRCODE = 'PSE01';
  END IF;
  SELECT shared_expense_group_id INTO managed_group FROM accounts WHERE id = target;
  IF posting IS NOT NULL AND current_setting('app.shared_posting_id', true) = posting::text THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF posting IS NOT NULL OR managed_group IS NOT NULL THEN
    RAISE EXCEPTION 'Review or unlink this row in Shared expenses before changing its financial values' USING ERRCODE = 'PSE01';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
DROP TRIGGER IF EXISTS shared_splits_protect ON transaction_splits;
CREATE TRIGGER shared_splits_protect BEFORE INSERT OR UPDATE OR DELETE ON transaction_splits FOR EACH ROW EXECUTE FUNCTION shared_protect_ledger_split();

CREATE OR REPLACE FUNCTION shared_protect_ledger_account() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE group_key UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN group_key := OLD.shared_expense_group_id;
  ELSE group_key := COALESCE(NEW.shared_expense_group_id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.shared_expense_group_id END); END IF;
  IF TG_OP <> 'DELETE' AND NEW.source_account_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM accounts WHERE id = NEW.source_account_id AND managed_purpose = 'SHARED_SETTLEMENT') THEN
    RAISE EXCEPTION 'A shared settlement account is not a payment source' USING ERRCODE = 'PSE01';
  END IF;
  IF group_key IS NULL OR current_setting('app.preserve_timestamps', true) = 'on'
    OR current_setting('app.shared_group_id', true) = group_key::text THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  -- Balance recomputation, naming and display preferences are allowed. Opening
  -- balance, identity, type, currency and closure remain bridge-managed.
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - ARRAY['current_balance', 'updated_at', 'name', 'description', 'is_favourite', 'favourite_sort_order', 'exclude_from_net_worth']) =
      (to_jsonb(OLD) - ARRAY['current_balance', 'updated_at', 'name', 'description', 'is_favourite', 'favourite_sort_order', 'exclude_from_net_worth']) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Manage this settlement account from Shared expenses' USING ERRCODE = 'PSE01';
END $$;
DROP TRIGGER IF EXISTS shared_accounts_protect ON accounts;
CREATE TRIGGER shared_accounts_protect BEFORE INSERT OR UPDATE OR DELETE ON accounts FOR EACH ROW EXECUTE FUNCTION shared_protect_ledger_account();

-- A future manual posting must not target the managed clearing ledger either.
CREATE OR REPLACE FUNCTION shared_protect_scheduled_target() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM jsonb_each_text(to_jsonb(NEW)) f JOIN accounts a ON a.id = CASE WHEN f.key IN ('account_id', 'transfer_account_id', 'investment_funding_account_id', 'settlement_account_id') THEN f.value::uuid END
      WHERE f.key IN ('account_id', 'transfer_account_id', 'investment_funding_account_id', 'settlement_account_id')
        AND f.value IS NOT NULL AND a.managed_purpose = 'SHARED_SETTLEMENT') THEN
    RAISE EXCEPTION 'Schedule real cash movements on a bank account, not the shared settlement account' USING ERRCODE = 'PSE01';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS shared_schedule_target ON scheduled_transactions;
CREATE TRIGGER shared_schedule_target BEFORE INSERT OR UPDATE ON scheduled_transactions FOR EACH ROW EXECUTE FUNCTION shared_protect_scheduled_target();
DROP TRIGGER IF EXISTS shared_schedule_split_target ON scheduled_transaction_splits;
CREATE TRIGGER shared_schedule_split_target BEFORE INSERT OR UPDATE ON scheduled_transaction_splits FOR EACH ROW EXECUTE FUNCTION shared_protect_scheduled_target();
DROP TRIGGER IF EXISTS shared_schedule_override_target ON scheduled_transaction_overrides;
CREATE TRIGGER shared_schedule_override_target BEFORE INSERT OR UPDATE ON scheduled_transaction_overrides FOR EACH ROW EXECUTE FUNCTION shared_protect_scheduled_target();

-- Shared document parents and access.
-- One attachment pipeline, four explicit parent kinds. A shared copy owns new
-- bytes; no shared row points to a private source document.
-- The matching migration installs these FKs even when entity sync made the columns.
ALTER TABLE transaction_attachments ADD CONSTRAINT transaction_attachments_shared_group_id_fkey
  FOREIGN KEY (shared_group_id) REFERENCES shared_groups(id) ON DELETE CASCADE;
ALTER TABLE transaction_attachments ADD CONSTRAINT transaction_attachments_shared_entry_id_fkey
  FOREIGN KEY (shared_entry_id) REFERENCES shared_entries(id) ON DELETE CASCADE;
-- chk_attachment_one_parent is declared with the table, over all six parent
-- columns (the account parents came later, migration 20261218162002).
CREATE INDEX IF NOT EXISTS idx_attachments_shared_group ON transaction_attachments(shared_group_id) WHERE shared_group_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_attachments_shared_entry ON transaction_attachments(shared_entry_id) WHERE shared_entry_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_attachments_upload_request ON transaction_attachments(user_id, upload_request_id) WHERE upload_request_id IS NOT NULL;

CREATE OR REPLACE FUNCTION shared_document_group(p_group UUID, p_entry UUID) RETURNS UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE(p_group, (SELECT group_id FROM shared_entries WHERE id = p_entry))
$$;

-- The old user_id read arm deliberately excludes shared documents. Otherwise an
-- uploader whose membership was revoked could still read their shared copies.
DROP POLICY IF EXISTS transaction_attachments_isolation ON transaction_attachments;
DROP POLICY IF EXISTS shared_attachments_read ON transaction_attachments;
CREATE POLICY shared_attachments_read ON transaction_attachments FOR SELECT USING (
  (SELECT app_bypass_rls()) OR
  (shared_group_id IS NULL AND shared_entry_id IS NULL AND user_id = (SELECT app_current_user_id())) OR
  shared_group_role(shared_document_group(shared_group_id, shared_entry_id)) IS NOT NULL);
DROP POLICY IF EXISTS shared_attachments_insert ON transaction_attachments;
CREATE POLICY shared_attachments_insert ON transaction_attachments FOR INSERT WITH CHECK (
  (SELECT app_bypass_rls()) OR (user_id = (SELECT app_current_user_id()) AND
    ((shared_group_id IS NULL AND shared_entry_id IS NULL) OR
     (shared_group_id IS NOT NULL AND shared_group_writable(shared_group_id)) OR
     (shared_entry_id IS NOT NULL AND shared_entry_writable(shared_entry_id)))));
DROP POLICY IF EXISTS shared_attachments_update ON transaction_attachments;
CREATE POLICY shared_attachments_update ON transaction_attachments FOR UPDATE USING (
  (SELECT app_bypass_rls()) OR
  (shared_group_id IS NULL AND shared_entry_id IS NULL AND user_id = (SELECT app_current_user_id())) OR
  (shared_group_writable(shared_document_group(shared_group_id, shared_entry_id)) AND
    (user_id = (SELECT app_current_user_id()) OR shared_group_role(shared_document_group(shared_group_id, shared_entry_id)) = 'OWNER'))
) WITH CHECK (
  (SELECT app_bypass_rls()) OR
  (shared_group_id IS NULL AND shared_entry_id IS NULL AND user_id = (SELECT app_current_user_id())) OR
  (shared_group_writable(shared_document_group(shared_group_id, shared_entry_id)) AND
    (user_id = (SELECT app_current_user_id()) OR shared_group_role(shared_document_group(shared_group_id, shared_entry_id)) = 'OWNER')));
DROP POLICY IF EXISTS shared_attachments_delete ON transaction_attachments;
CREATE POLICY shared_attachments_delete ON transaction_attachments FOR DELETE USING (
  (SELECT app_bypass_rls()) OR
  (shared_group_id IS NULL AND shared_entry_id IS NULL AND user_id = (SELECT app_current_user_id())) OR
  (shared_group_writable(shared_document_group(shared_group_id, shared_entry_id)) AND
    (user_id = (SELECT app_current_user_id()) OR shared_group_role(shared_document_group(shared_group_id, shared_entry_id)) = 'OWNER')));

-- The existing owner-only write policy stays; membership adds a SELECT arm.
DROP POLICY IF EXISTS shared_attachment_blobs_read ON attachment_blobs;
CREATE POLICY shared_attachment_blobs_read ON attachment_blobs FOR SELECT USING (
  EXISTS (SELECT 1 FROM transaction_attachments a WHERE a.id = attachment_blobs.attachment_id
    AND (a.shared_group_id IS NOT NULL OR a.shared_entry_id IS NOT NULL)));

ALTER TABLE transaction_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE attachment_blobs ENABLE ROW LEVEL SECURITY;

-- A scan pair has one parent and one uploader. Deferred because the primary and
-- original can be restored in either order, then checked together at commit.
CREATE OR REPLACE FUNCTION check_attachment_pair_parent() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM transaction_attachments a JOIN transaction_attachments p ON p.id = a.original_of_attachment_id
    WHERE (a.id = NEW.id OR p.id = NEW.id) AND
      (a.user_id <> p.user_id OR a.transaction_id IS DISTINCT FROM p.transaction_id
       OR a.warranty_id IS DISTINCT FROM p.warranty_id OR a.shared_group_id IS DISTINCT FROM p.shared_group_id
       OR a.shared_entry_id IS DISTINCT FROM p.shared_entry_id
       OR a.account_id IS DISTINCT FROM p.account_id
       OR a.account_statement_id IS DISTINCT FROM p.account_statement_id
       OR a.document_kind <> p.document_kind
       OR p.original_of_attachment_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'A scanned document and its original must have the same parent and uploader' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS attachment_pair_parent ON transaction_attachments;
CREATE CONSTRAINT TRIGGER attachment_pair_parent AFTER INSERT OR UPDATE ON transaction_attachments DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_attachment_pair_parent();

-- Publication uses new bytes. A visible shared document can move only within
-- its current group, including its scan original in the same transaction.
CREATE OR REPLACE FUNCTION shared_protect_document_parent() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.transaction_id IS DISTINCT FROM OLD.transaction_id
    OR NEW.warranty_id IS DISTINCT FROM OLD.warranty_id
    OR shared_document_group(OLD.shared_group_id, OLD.shared_entry_id) IS NULL
    OR shared_document_group(NEW.shared_group_id, NEW.shared_entry_id) IS DISTINCT FROM
       shared_document_group(OLD.shared_group_id, OLD.shared_entry_id) THEN
    RAISE EXCEPTION 'Publish a new copy to change document visibility' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS shared_attachment_parent_identity ON transaction_attachments;
CREATE TRIGGER shared_attachment_parent_identity BEFORE UPDATE ON transaction_attachments FOR EACH ROW
WHEN (OLD.shared_group_id IS NOT NULL OR OLD.shared_entry_id IS NOT NULL OR NEW.shared_group_id IS NOT NULL OR NEW.shared_entry_id IS NOT NULL)
EXECUTE FUNCTION shared_protect_document_parent();

-- A private reference between a shared entry and one of the reader's own
-- transactions (SE-013 to SE-015). Deleting either record deletes only the link;
-- the insert check needs a role in the group, reading and deleting do not.
CREATE TABLE IF NOT EXISTS shared_transaction_links (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    group_id UUID NOT NULL REFERENCES shared_groups(id) ON DELETE CASCADE,
    entry_id UUID NOT NULL,
    transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_shared_transaction_links_transaction UNIQUE (transaction_id),
    CONSTRAINT fk_shared_transaction_links_entry FOREIGN KEY (entry_id, group_id)
        REFERENCES shared_entries(id, group_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_shared_transaction_links_entry
    ON shared_transaction_links (user_id, entry_id);
ALTER TABLE shared_transaction_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS shared_transaction_links_isolation ON shared_transaction_links;
CREATE POLICY shared_transaction_links_isolation ON shared_transaction_links USING (
    (SELECT app_bypass_rls()) OR (user_id = (SELECT app_current_user_id()) AND user_id = (SELECT app_real_user_id()))
) WITH CHECK (
    (SELECT app_bypass_rls()) OR (user_id = (SELECT app_current_user_id()) AND user_id = (SELECT app_real_user_id())
        AND shared_group_role(group_id) IS NOT NULL)
);

-- Shared notification delivery.
-- Activity is the durable notification source. Delivery receipts survive a
-- user's dismissal/deletion of the bell row, so reading does not recreate it.
CREATE TABLE IF NOT EXISTS shared_delivery_receipts (
    activity_id UUID NOT NULL REFERENCES shared_activity(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (activity_id, user_id)
);
ALTER TABLE shared_delivery_receipts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS shared_delivery_receipts_isolation ON shared_delivery_receipts;
CREATE POLICY shared_delivery_receipts_isolation ON shared_delivery_receipts USING (
    (SELECT app_bypass_rls()) OR (user_id = (SELECT app_current_user_id()) AND user_id = (SELECT app_real_user_id()))
) WITH CHECK (
    (SELECT app_bypass_rls()) OR (user_id = (SELECT app_current_user_id()) AND user_id = (SELECT app_real_user_id()))
);

-- Narrow fan-out projection: identifiers only, for a group this principal can
-- read, or their own backlog. Other users' notification bodies remain private.
CREATE OR REPLACE FUNCTION shared_pending_notifications(p_group UUID)
RETURNS TABLE (activity_id UUID, recipient_id UUID, group_id UUID, revoked BOOLEAN)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT a.id, m.user_id, a.group_id, m.revoked_at IS NOT NULL
  FROM shared_activity a JOIN shared_memberships m ON m.group_id = a.group_id
  JOIN users u ON u.id = m.user_id AND u.is_active
  JOIN shared_groups g ON g.id = a.group_id
  WHERE app_current_user_id() = app_real_user_id() AND NOT g.is_detached_copy
    AND ((p_group IS NULL AND m.user_id = app_current_user_id())
      OR (p_group = a.group_id AND shared_group_role(p_group) IS NOT NULL))
    AND m.user_id IS DISTINCT FROM a.actor_user_id AND NOT m.muted
    AND a.created_at >= m.notification_since AND a.created_at >= CURRENT_TIMESTAMP - INTERVAL '30 days'
    AND (
      (m.revoked_at IS NULL AND
        ((a.action IN ('ENTRY_CREATED', 'ENTRY_REVERSED') OR (a.action = 'ENTRY_UPDATED' AND a.detail->>'financialChanged' = 'true'))
           AND a.detail->'affectedParticipantIds' ? m.participant_id::text
         OR a.action IN ('MEMBER_JOINED', 'MEMBER_LEFT', 'OWNER_TRANSFERRED')))
      OR (a.action IN ('MEMBER_UPDATED', 'MEMBER_REVOKED', 'REMINDER_SENT') AND a.detail->>'participantId' = m.participant_id::text
        AND (m.revoked_at IS NULL OR (a.action = 'MEMBER_REVOKED' AND a.created_at <= m.revoked_at)))
    )
    AND NOT EXISTS (SELECT 1 FROM shared_delivery_receipts r WHERE r.activity_id = a.id AND r.user_id = m.user_id)
    AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = m.user_id AND n.dedupe_key = 'shared:' || a.id::text)
  ORDER BY a.created_at, a.id, m.user_id LIMIT 250
$$;


-- Shared currencies in backup and liveness.
CREATE OR REPLACE FUNCTION currency_code_in_use_globally(p_code VARCHAR)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM shared_groups WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM shared_entries WHERE original_currency_code = p_code
    UNION ALL
    SELECT 1 FROM user_currency_preferences WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM exchange_rates
      WHERE from_currency = p_code OR to_currency = p_code
    UNION ALL SELECT 1 FROM exchange_rate_coverage
      WHERE from_currency = p_code OR to_currency = p_code
    UNION ALL SELECT 1 FROM accounts WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM transactions
      WHERE currency_code = p_code OR original_currency_code = p_code
    UNION ALL SELECT 1 FROM securities WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM bond_programs WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM bond_instruments WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM scheduled_transactions
      WHERE currency_code = p_code OR original_currency_code = p_code
    UNION ALL SELECT 1 FROM budgets WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM warranties WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM retirement_plans WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM user_preferences WHERE default_currency = p_code
  )
$$;

COMMENT ON FUNCTION currency_code_in_use_globally(VARCHAR) IS
  'True when any row anywhere still references currencies(code) = p_code. '
  'SECURITY DEFINER so the answer is genuinely global rather than the calling '
  'tenant''s view of it; runs in the caller''s transaction so the check and the '
  'delete it guards are one read-modify-write. Must consult every FK to '
  'currencies(code) -- enforced by currency-references.spec.ts.';

REVOKE ALL ON FUNCTION currency_code_in_use_globally(VARCHAR) FROM PUBLIC;

-- -------------------------------------------------------------------------
-- Does anything other than an activation reference a currency code?
--
-- The kind-change gate's question (INV-CRYPTO-001): every creator holds their
-- currency through a user_currency_preferences row, so the sibling above is
-- true from birth; this one counts every other reference column and ignores
-- activations. Same SECURITY DEFINER shape; held by currency-references.spec.ts.
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION currency_code_referenced_by_data(p_code VARCHAR)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM shared_groups WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM shared_entries WHERE original_currency_code = p_code
    UNION ALL SELECT 1 FROM exchange_rates
      WHERE from_currency = p_code OR to_currency = p_code
    UNION ALL SELECT 1 FROM exchange_rate_coverage
      WHERE from_currency = p_code OR to_currency = p_code
    UNION ALL SELECT 1 FROM accounts WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM transactions
      WHERE currency_code = p_code OR original_currency_code = p_code
    UNION ALL SELECT 1 FROM securities WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM bond_programs WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM bond_instruments WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM scheduled_transactions
      WHERE currency_code = p_code OR original_currency_code = p_code
    UNION ALL SELECT 1 FROM budgets WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM warranties WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM retirement_plans WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM user_preferences WHERE default_currency = p_code
  )
$$;

COMMENT ON FUNCTION currency_code_referenced_by_data(VARCHAR) IS
  'True when any row anywhere other than a user_currency_preferences activation '
  'references currencies(code) = p_code. The kind-change gate: an activation is '
  'a list entry, not a use. SECURITY DEFINER so the answer is global; must '
  'consult every other FK to currencies(code) -- enforced by '
  'currency-references.spec.ts.';

REVOKE ALL ON FUNCTION currency_code_referenced_by_data(VARCHAR) FROM PUBLIC;

-- -------------------------------------------------------------------------
-- The fewest decimal places every stored amount in a currency fits.
--
-- The decimal-places lowering gate's question (INV-MONEY-001), global rather
-- than the editing user's RLS view: a single pass over the amount columns of
-- every user's rows in the currency. Same SECURITY DEFINER shape; held by
-- currency-references.spec.ts.
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION currency_min_decimal_places_in_use(p_code VARCHAR)
RETURNS smallint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(MAX(scale(trim_scale(amounts.amount))), 0)::smallint
  FROM (
    SELECT t.amount AS amount
      FROM transactions t JOIN accounts a ON a.id = t.account_id
      WHERE a.currency_code = p_code
    UNION ALL SELECT t.original_amount
      FROM transactions t
      WHERE t.original_currency_code = p_code
    UNION ALL SELECT s.amount
      FROM transaction_splits s
      JOIN transactions t ON t.id = s.transaction_id
      JOIN accounts a ON a.id = t.account_id
      WHERE a.currency_code = p_code
    UNION ALL SELECT v.amount
      FROM accounts a
      CROSS JOIN LATERAL (VALUES
        (a.opening_balance), (a.current_balance), (a.credit_limit),
        (a.low_balance_threshold), (a.high_balance_threshold)
      ) AS v(amount)
      WHERE a.currency_code = p_code
    UNION ALL SELECT ast.statement_balance
      FROM account_statements ast JOIN accounts a ON a.id = ast.account_id
      WHERE a.currency_code = p_code
    UNION ALL SELECT st.amount
      FROM scheduled_transactions st JOIN accounts a ON a.id = st.account_id
      WHERE a.currency_code = p_code
    UNION ALL SELECT st.original_amount
      FROM scheduled_transactions st
      WHERE st.original_currency_code = p_code
    UNION ALL SELECT ss.amount
      FROM scheduled_transaction_splits ss
      JOIN scheduled_transactions st ON st.id = ss.scheduled_transaction_id
      JOIN accounts a ON a.id = st.account_id
      WHERE a.currency_code = p_code
    UNION ALL SELECT so.amount
      FROM scheduled_transaction_overrides so
      JOIN scheduled_transactions st ON st.id = so.scheduled_transaction_id
      JOIN accounts a ON a.id = st.account_id
      WHERE a.currency_code = p_code
    UNION ALL SELECT rly.amount
      FROM retirement_plan_limit_years rly
      JOIN retirement_plan_limits rl ON rl.id = rly.limit_id
      JOIN retirement_plans rp ON rp.id = rl.plan_id
      WHERE rp.currency_code = p_code
  ) AS amounts
$$;

COMMENT ON FUNCTION currency_min_decimal_places_in_use(VARCHAR) IS
  'The smallest number of decimal places (0..8) that every stored amount in '
  'currency p_code fits without losing a digit, across every user: '
  'transactions, their splits, account balances and thresholds, account '
  'statement balances, scheduled transactions, their splits and overrides, '
  'and retirement plan limit figures. 0 when nothing is stored. '
  'SECURITY DEFINER so the answer is global rather than the calling tenant''s '
  'view of it; the decimal-places lowering gate (INV-MONEY-001) runs it in '
  'its transaction after locking the currency row. Held to the referencing '
  'columns by currency-references.spec.ts.';

REVOKE ALL ON FUNCTION currency_min_decimal_places_in_use(VARCHAR) FROM PUBLIC;

-- Whether any user other than the given one activates a currency code or holds
-- data in it: the first-price-symbol gate of CurrenciesService.update
-- (migration 20261111133530; docs/specs/crypto-accounts.md section 5).
CREATE OR REPLACE FUNCTION currency_code_used_by_other_users(p_code VARCHAR, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM user_currency_preferences
      WHERE currency_code = p_code AND user_id <> p_user_id
    UNION ALL SELECT 1 FROM user_preferences
      WHERE default_currency = p_code AND user_id <> p_user_id
    UNION ALL SELECT 1 FROM accounts
      WHERE currency_code = p_code AND user_id <> p_user_id
    UNION ALL SELECT 1 FROM transactions
      WHERE (currency_code = p_code OR original_currency_code = p_code)
        AND user_id <> p_user_id
    UNION ALL SELECT 1 FROM securities
      WHERE currency_code = p_code AND user_id <> p_user_id
    UNION ALL SELECT 1 FROM scheduled_transactions
      WHERE (currency_code = p_code OR original_currency_code = p_code)
        AND user_id <> p_user_id
    UNION ALL SELECT 1 FROM budgets
      WHERE currency_code = p_code AND user_id <> p_user_id
    UNION ALL SELECT 1 FROM warranties
      WHERE currency_code = p_code AND user_id <> p_user_id
    UNION ALL SELECT 1 FROM retirement_plans
      WHERE currency_code = p_code AND user_id <> p_user_id
    UNION ALL SELECT 1 FROM shared_groups g
      WHERE g.currency_code = p_code
        AND (g.owner_user_id <> p_user_id OR EXISTS (
          SELECT 1 FROM shared_memberships m
           WHERE m.group_id = g.id AND m.revoked_at IS NULL
             AND m.user_id IS DISTINCT FROM p_user_id))
    UNION ALL SELECT 1 FROM shared_entries e
      JOIN shared_groups g ON g.id = e.group_id
      WHERE e.original_currency_code = p_code
        AND (g.owner_user_id <> p_user_id OR EXISTS (
          SELECT 1 FROM shared_memberships m
           WHERE m.group_id = g.id AND m.revoked_at IS NULL
             AND m.user_id IS DISTINCT FROM p_user_id))
  )
$$;

COMMENT ON FUNCTION currency_code_used_by_other_users(VARCHAR, uuid) IS
  'True when any user other than p_user_id activates currencies(code) = p_code '
  'or holds data in it, including a shared group or entry with another '
  'participant. The first-price-symbol gate: a coin''s creator may price a coin '
  'only they use. SECURITY DEFINER so the answer sees other tenants; must consult '
  'every FK to currencies(code) whose table has an owner -- enforced by '
  'currency-references.spec.ts.';

REVOKE ALL ON FUNCTION currency_code_used_by_other_users(VARCHAR, uuid) FROM PUBLIC;

-- -------------------------------------------------------------------------
-- Which currency codes does one user reference?
--
-- The companion to `currency_code_in_use_globally` (migration 136), and a
-- separate question: that one asks whether *anybody* still holds a code, this
-- one asks which codes a single user holds. Both enumerate the columns that
-- reference `currencies(code)`, which is precisely the list that has drifted
-- before, so both live in SQL beside each other and
-- `currency-references.spec.ts` checks each against the schema.
--
-- Two callers ask it in two slightly different ways, so it is two functions --
-- one list, derived twice, rather than the list written twice:
--
--   * `currency_codes_referenced_by_user_data` -- the codes this user's *data*
--     is denominated in. What the delete gate needs: deleting a currency the
--     caller still has a budget or an account in has to be refused.
--   * `currency_codes_referenced_by_user` -- the above plus the user's own
--     activation row. What the backup export needs: a currency the user
--     activated but has not spent anything in yet must still travel with the
--     backup, or the restore has a preference row pointing at a definition that
--     is not in the file.
--
-- The composite calls the data function rather than repeating its branches. The
-- delete gate could not use the composite: it runs *before* deleting the
-- caller's own preference row, so the activation it is about to remove would
-- always answer "in use" and no currency could ever be deleted.
--
-- The backup export needs this because it selected currencies by
-- `created_by_user_id`. Currencies are shared -- any user may activate a code
-- another user created -- so a user whose accounts are denominated in somebody
-- else's custom currency exported the references without the definition, and a
-- restore onto a fresh instance invented name, symbol and decimal places from a
-- fallback. A currency defined as `PTS / Family Points / * / 0 decimals` came
-- back as `PTS / PTS / PTS / 2 decimals`: the stored amounts were unchanged, but
-- a balance of 7 rendered as `PTS 7.00` instead of `*7`.
--
-- The delete gate needs it because `CurrenciesService.isInUse` was a third
-- hand-written spelling of the same list and was missing `budgets.currency_code`
-- -- so a user with a budget denominated in a custom currency was told the code
-- was not "in use by your accounts, securities, or other records", had their
-- activation deleted, and was left with a budget in a currency they could no
-- longer see or reactivate.
--
-- Both are deliberately SECURITY INVOKER, unlike their sibling in 133. They must
-- answer for the calling tenant only, and under RLS the caller's own policies
-- give exactly that -- so the ordinary rules apply and no privilege is granted.
--
-- `exchange_rates` is absent on purpose: it is global reference data with no
-- `user_id`, so it cannot contribute to a per-user answer. The guard test knows
-- this rule (a referencing table with no `user_id` column is exempt here) rather
-- than carrying an exception list.

-- NULLs are filtered once here rather than per branch: three of the columns are
-- nullable, and a NULL in the result set turns a caller's `NOT IN` into a
-- silently empty answer.
CREATE OR REPLACE FUNCTION currency_codes_referenced_by_user_data(p_user_id uuid)
RETURNS SETOF varchar
LANGUAGE sql
STABLE
AS $$
  SELECT code FROM (
    SELECT currency_code AS code FROM shared_groups WHERE id IN (SELECT g.id FROM shared_groups g WHERE g.owner_user_id = p_user_id OR EXISTS (SELECT 1 FROM shared_memberships m WHERE m.group_id = g.id AND m.user_id = p_user_id AND m.revoked_at IS NULL))
    UNION SELECT original_currency_code FROM shared_entries WHERE group_id IN (SELECT g.id FROM shared_groups g WHERE g.owner_user_id = p_user_id OR EXISTS (SELECT 1 FROM shared_memberships m WHERE m.group_id = g.id AND m.user_id = p_user_id AND m.revoked_at IS NULL))
    UNION SELECT default_currency AS code FROM user_preferences WHERE user_id = p_user_id
    UNION SELECT currency_code FROM accounts WHERE user_id = p_user_id
    UNION SELECT currency_code FROM transactions WHERE user_id = p_user_id
    UNION SELECT original_currency_code FROM transactions WHERE user_id = p_user_id
    UNION SELECT currency_code FROM securities WHERE user_id = p_user_id
    UNION SELECT currency_code FROM scheduled_transactions WHERE user_id = p_user_id
    UNION SELECT original_currency_code FROM scheduled_transactions WHERE user_id = p_user_id
    UNION SELECT currency_code FROM budgets WHERE user_id = p_user_id
    UNION SELECT currency_code FROM warranties WHERE user_id = p_user_id
    UNION SELECT currency_code FROM retirement_plans WHERE user_id = p_user_id
  ) referenced
  WHERE code IS NOT NULL
$$;

COMMENT ON FUNCTION currency_codes_referenced_by_user_data(uuid) IS
  'The currency codes one user''s data is denominated in, excluding their own '
  'user_currency_preferences activation row. What the delete gate needs, since it '
  'runs before removing that row. SECURITY INVOKER: the answer is meant to be the '
  'calling tenant''s, which the caller''s own RLS policies already give. Must '
  'consult every FK to currencies(code) whose table has a user_id -- enforced by '
  'currency-references.spec.ts. exchange_rates is excluded: global reference data '
  'with no owner cannot contribute to a per-user answer.';

CREATE OR REPLACE FUNCTION currency_codes_referenced_by_user(p_user_id uuid)
RETURNS SETOF varchar
LANGUAGE sql
STABLE
AS $$
  SELECT currency_code FROM user_currency_preferences WHERE user_id = p_user_id
  UNION SELECT referenced.code
    FROM currency_codes_referenced_by_user_data(p_user_id) AS referenced(code)
$$;

COMMENT ON FUNCTION currency_codes_referenced_by_user(uuid) IS
  'Every currency code one user references: the codes their data is denominated '
  'in, plus the codes they have activated. What the backup export needs, so an '
  'activated-but-unused currency definition still travels with the backup. '
  'Derives from currency_codes_referenced_by_user_data rather than repeating its '
  'branches -- that list has drifted three times.';

-- A recipient explicitly accepts a particular ownership request before the owner completes it.
-- Consent is self-written, request-scoped, and not carried into detached backups.
ALTER TABLE shared_groups DROP CONSTRAINT IF EXISTS shared_groups_ownership_pair;
ALTER TABLE shared_groups ADD CONSTRAINT shared_groups_ownership_pair CHECK ((ownership_request_id IS NULL) = (ownership_candidate_id IS NULL));
ALTER TABLE shared_groups DROP CONSTRAINT IF EXISTS shared_groups_ownership_candidate_fk;
ALTER TABLE shared_groups ADD CONSTRAINT shared_groups_ownership_candidate_fk FOREIGN KEY (ownership_candidate_id) REFERENCES shared_participants(id) DEFERRABLE INITIALLY DEFERRED;

-- Deleted transactions audit (issue #777; migration 20261128164458_deleted_transactions_audit.sql,
-- docs/specs/deleted-transactions-audit.md). Policy and enable ship with the table.
CREATE TABLE IF NOT EXISTS deleted_transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    transaction_id UUID NOT NULL, -- the deleted row's id; no FK, the row is gone
    account_id UUID, -- no FK, the account may be deleted later
    account_name VARCHAR,
    transaction_date DATE NOT NULL,
    amount NUMERIC(24, 8) NOT NULL,
    currency_code VARCHAR(3) NOT NULL,
    payee_name VARCHAR,
    category_name VARCHAR,
    description TEXT,
    is_transfer BOOLEAN NOT NULL,
    snapshot JSONB NOT NULL, -- to_jsonb(OLD) plus "splits"
    deleted_by UUID, -- the authenticated user (a delegate's own id); NULL when unknown
    deleted_by_kind VARCHAR(10), -- 'self' | 'delegate' | 'other', decided at capture; NULL when deleted_by is
    deleted_via VARCHAR(20), -- request source; NULL when unknown
    deleted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    restored_at TIMESTAMPTZ,
    superseded_by UUID, -- the row that replaced this one in the same operation (no FK); NULL for a real deletion
    CONSTRAINT ck_deleted_transactions_kind
        CHECK (deleted_by_kind IN ('self', 'delegate', 'other')),
    CONSTRAINT ck_deleted_transactions_via
        CHECK (deleted_via IN ('app', 'api', 'mcp', 'assistant', 'import', 'bank_sync', 'system'))
);

CREATE INDEX IF NOT EXISTS idx_deleted_transactions_user_deleted
    ON deleted_transactions(user_id, deleted_at DESC);
CREATE INDEX IF NOT EXISTS idx_deleted_transactions_transaction
    ON deleted_transactions(transaction_id);

CREATE OR REPLACE FUNCTION capture_deleted_transaction() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_account_name VARCHAR;
    v_payee_name VARCHAR;
    v_category_name VARCHAR;
    v_splits JSONB;
    v_actor UUID;
    v_kind VARCHAR;
BEGIN
    IF current_setting('app.skip_delete_audit', true) = 'on' THEN
        RETURN OLD;
    END IF;

    SELECT a.name INTO v_account_name FROM accounts a WHERE a.id = OLD.account_id;
    SELECT p.name INTO v_payee_name FROM payees p WHERE p.id = OLD.payee_id;
    SELECT c.name INTO v_category_name FROM categories c WHERE c.id = OLD.category_id;
    SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY s.created_at, s.id), '[]'::jsonb)
      INTO v_splits
      FROM transaction_splits s
     WHERE s.transaction_id = OLD.id;

    -- The author's relation to the owner is decided now: a delegation row is
    -- hard-deleted on revoke, so it cannot be worked out later.
    v_actor := NULLIF(current_setting('app.audit_actor_id', true), '')::uuid;
    v_kind := CASE
        WHEN v_actor IS NULL THEN NULL
        WHEN v_actor = OLD.user_id THEN 'self'
        WHEN EXISTS (SELECT 1 FROM account_delegates ad
                      WHERE ad.owner_user_id = OLD.user_id
                        AND ad.delegate_user_id = v_actor) THEN 'delegate'
        ELSE 'other'
    END;

    -- migration-lint-disable-next-line insert-without-on-conflict: inside a trigger function body, runs per delete and never at migration time
    INSERT INTO deleted_transactions (
        user_id, transaction_id, account_id, account_name, transaction_date,
        amount, currency_code, payee_name, category_name, description,
        is_transfer, snapshot, deleted_by, deleted_by_kind, deleted_via
    ) VALUES (
        OLD.user_id, OLD.id, OLD.account_id, v_account_name, OLD.transaction_date,
        OLD.amount, OLD.currency_code, COALESCE(v_payee_name, OLD.payee_name),
        v_category_name, OLD.description, COALESCE(OLD.is_transfer, false),
        to_jsonb(OLD) || jsonb_build_object('splits', v_splits),
        v_actor,
        v_kind,
        NULLIF(current_setting('app.request_source', true), '')
    );
    RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION mark_deleted_transaction_restored() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    UPDATE deleted_transactions
       SET restored_at = now()
     WHERE id = (
        SELECT d.id
          FROM deleted_transactions d
         WHERE d.transaction_id = NEW.id AND d.user_id = NEW.user_id
           AND d.restored_at IS NULL
         ORDER BY d.deleted_at DESC
         LIMIT 1
     );
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_capture_deleted_transaction ON transactions;
CREATE TRIGGER trg_capture_deleted_transaction
    BEFORE DELETE ON transactions
    FOR EACH ROW EXECUTE FUNCTION capture_deleted_transaction();

DROP TRIGGER IF EXISTS trg_mark_deleted_transaction_restored ON transactions;
CREATE TRIGGER trg_mark_deleted_transaction_restored
    AFTER INSERT ON transactions
    FOR EACH ROW EXECUTE FUNCTION mark_deleted_transaction_restored();

ALTER TABLE deleted_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS deleted_transactions_isolation ON deleted_transactions;
CREATE POLICY deleted_transactions_isolation ON deleted_transactions
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

-- Legacy icon values to Lucide names (docs/specs/icon-library.md
-- section 3): the 16 hand-drawn icons Lucide names differently and the
-- seeds' emoji. Migration 20261204145327_lucide_icon_names.sql ran it over
-- every user once; a restore of an older backup runs it for the restoring
-- user (backend/src/backup/restore-legacy-normalizations.ts).
CREATE OR REPLACE FUNCTION rename_legacy_icon_names(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
DECLARE
    -- Position i of v_old became position i of v_new.
    v_old text[] := ARRAY[
        -- The hand-drawn set.
        'academic-cap',
        'airplane',
        'bolt',
        'building-bank',
        'cash',
        'chart-bar',
        'cog',
        'computer',
        'currency-dollar',
        'device-mobile',
        'document-chart-bar',
        'duplicate',
        'exclamation-triangle',
        'home',
        'receipt-percent',
        'refresh',
        -- The seeds' emoji, matched with U+FE0F removed.
        U&'\+01F4B0',
        U&'\+01F4BC',
        U&'\+01F4C8',
        U&'\+01F4B5',
        U&'\+01F3E0',
        U&'\+01F697',
        U&'\+01F37D',
        U&'\+01F6CD',
        U&'\+01F3AC',
        U&'\2695',
        U&'\+01F4DA',
        U&'\+01F487',
        U&'\+01F4C4',
        U&'\+01F9FE',
        U&'\+01F381',
        U&'\2708',
        U&'\+01F4CC'
    ];
    v_new text[] := ARRAY[
        -- The hand-drawn set.
        'graduation-cap',
        'plane',
        'zap',
        'landmark',
        'banknote',
        'chart-column',
        'settings',
        'monitor',
        'circle-dollar-sign',
        'smartphone',
        'file-chart-column',
        'copy',
        'triangle-exclamation-point',
        'house',
        'receipt',
        'refresh-cw',
        -- The seeds' emoji, matched with U+FE0F removed.
        'wallet',
        'briefcase',
        'trending-up',
        'banknote',
        'house',
        'car',
        'utensils',
        'shopping-bag',
        'clapperboard',
        'stethoscope',
        'book-open',
        'scissors',
        'file-text',
        'receipt',
        'gift',
        'plane',
        'pin'
    ];
BEGIN
    UPDATE categories t SET icon = r.new_icon
      FROM unnest(v_old, v_new) AS r(old_icon, new_icon)
     WHERE replace(t.icon, U&'\FE0F', '') = r.old_icon
       AND (p_user_id IS NULL OR t.user_id = p_user_id);

    UPDATE tags t SET icon = r.new_icon
      FROM unnest(v_old, v_new) AS r(old_icon, new_icon)
     WHERE replace(t.icon, U&'\FE0F', '') = r.old_icon
       AND (p_user_id IS NULL OR t.user_id = p_user_id);

    UPDATE custom_reports t SET icon = r.new_icon
      FROM unnest(v_old, v_new) AS r(old_icon, new_icon)
     WHERE replace(t.icon, U&'\FE0F', '') = r.old_icon
       AND (p_user_id IS NULL OR t.user_id = p_user_id);

    UPDATE investment_reports t SET icon = r.new_icon
      FROM unnest(v_old, v_new) AS r(old_icon, new_icon)
     WHERE replace(t.icon, U&'\FE0F', '') = r.old_icon
       AND (p_user_id IS NULL OR t.user_id = p_user_id);
END;
$fn$;

-- The cash side of an imported investment entry in the format from before issue
-- #2436, and of one an edit has doubled since (issue #3318). Migration
-- 20261226235838_heal_restored_investment_cash_legs.sql ran it over every row
-- once and describes both shapes; a restore runs it for the rows it inserted
-- (backend/src/backup/restore-imported-cash-legs.ts). It answers one row per
-- entry it matched: 'repaired', or why it was left ('attached', 'void',
-- 'reconciled', 'rate').
CREATE OR REPLACE FUNCTION heal_imported_investment_cash_legs(p_user_id uuid)
RETURNS TABLE (investment_id uuid, outcome text)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
DECLARE
    h RECORD;
    v_kept transactions%ROWTYPE;
    v_gone transactions%ROWTYPE;
    v_owner uuid;
    v_today date;
    v_void_kept boolean;
    v_category uuid;
    v_category_type text;
BEGIN
    FOR h IN
        SELECT it.id AS trade_id,
               it.user_id AS owner_id,
               it.status = 'VOID' AS trade_void,
               named.account_id <> it.account_id AS doubled,
               s.currency_code AS security_currency,
               COALESCE(s.currency_code, a.currency_code) AS trade_currency,
               named AS named_row,
               other AS other_row
          FROM investment_transactions it
          JOIN accounts a ON a.id = it.account_id
          JOIN transactions named ON named.id = it.transaction_id
          JOIN transactions other ON other.id = named.linked_transaction_id
          LEFT JOIN securities s ON s.id = it.security_id
         WHERE (p_user_id IS NULL OR it.user_id = p_user_id)
           AND a.account_sub_type = 'INVESTMENT_BROKERAGE'
           AND a.shared_expense_group_id IS NULL
           AND other.linked_transaction_id = named.id
           AND CASE WHEN named.account_id = it.account_id
                    THEN other.account_id = a.linked_account_id
                         AND other.account_id <> it.account_id
                    WHEN other.account_id = named.account_id
                    THEN true
                    -- The sides of a real transfer have opposite signs, and a
                    -- Money import can have a trade name one of them.
                    ELSE named.amount <> 0
                         AND sign(named.amount) = sign(other.amount)
               END
           AND named.user_id = it.user_id
           AND named.is_transfer = true
           AND COALESCE(named.is_split, false) = false
           AND named.parent_transaction_id IS NULL
           AND named.shared_expense_posting_id IS NULL
           AND other.user_id = it.user_id
           AND other.is_transfer = true
           AND COALESCE(other.is_split, false) = false
           AND other.parent_transaction_id IS NULL
           AND other.shared_expense_posting_id IS NULL
           AND NOT EXISTS (
               SELECT 1 FROM accounts ca
                WHERE ca.id IN (named.account_id, other.account_id)
                  AND ca.shared_expense_group_id IS NOT NULL)
           -- One investment row per pair.
           AND NOT EXISTS (
               SELECT 1 FROM investment_transactions o
                WHERE o.id <> it.id
                  AND o.transaction_id IN (named.id, other.id))
         ORDER BY it.user_id, it.id
           FOR UPDATE OF it, named, other
    LOOP
        investment_id := h.trade_id;
        -- Old format: the other row is the cash row and stays. Doubled: the
        -- named row is the one the edit moved and stays.
        IF h.doubled THEN
            v_kept := h.named_row;
            v_gone := h.other_row;
        ELSE
            v_kept := h.other_row;
            v_gone := h.named_row;
        END IF;

        -- Deleting the row would destroy or orphan something attached to it.
        IF EXISTS (SELECT 1 FROM transaction_attachments x WHERE x.transaction_id = v_gone.id)
           OR EXISTS (SELECT 1 FROM warranties x WHERE x.transaction_id = v_gone.id)
           OR EXISTS (SELECT 1 FROM email_receipts x WHERE x.transaction_id = v_gone.id)
           OR EXISTS (SELECT 1 FROM deliveries x WHERE x.transaction_id = v_gone.id)
           OR EXISTS (SELECT 1 FROM scheduled_transaction_postings x WHERE x.transaction_id = v_gone.id)
           OR EXISTS (SELECT 1 FROM bank_sync_imported_transactions x WHERE x.transaction_id = v_gone.id)
           OR EXISTS (SELECT 1 FROM kmy_sync_transaction_rows x WHERE x.transaction_id = v_gone.id)
           OR EXISTS (SELECT 1 FROM transaction_splits x
                       WHERE x.transaction_id = v_gone.id OR x.linked_transaction_id = v_gone.id)
           OR EXISTS (SELECT 1 FROM transactions x
                       WHERE x.parent_transaction_id = v_gone.id
                          OR (x.linked_transaction_id = v_gone.id AND x.id <> v_kept.id))
           OR EXISTS (SELECT 1 FROM shared_ledger_links x WHERE x.transaction_id = v_gone.id)
           OR EXISTS (SELECT 1 FROM shared_transaction_links x WHERE x.transaction_id = v_gone.id)
        THEN
            outcome := 'attached';
            RETURN NEXT;
            CONTINUE;
        END IF;

        -- An active trade over a VOID cash row: the rows do not say whether the
        -- person meant to void the trade or only its cash. In a doubled entry
        -- the edit wrote the trade's status on the kept row, so either
        -- disagreement was made by hand afterwards.
        IF (v_kept.status = 'VOID' AND NOT h.trade_void)
           OR (h.doubled AND h.trade_void AND v_kept.status IS DISTINCT FROM 'VOID')
        THEN
            outcome := 'void';
            RETURN NEXT;
            CONTINUE;
        END IF;

        -- Voiding or deleting a reconciled cash row would change a balance the
        -- person has reconciled. A reconciled brokerage-side row is the
        -- phantom itself and goes.
        v_void_kept := h.trade_void AND v_kept.status IS DISTINCT FROM 'VOID';
        IF (v_void_kept AND v_kept.status = 'RECONCILED') OR (h.doubled AND v_gone.status = 'RECONCILED') THEN
            outcome := 'reconciled';
            RETURN NEXT;
            CONTINUE;
        END IF;

        -- The old importer kept the conversion rate on the cash row alone, so
        -- an edit that named none wrote the amount unconverted, at 1. The
        -- original is then the only row that knows a rate. 1 is the real rate
        -- when the security is in the cash row's currency, as after an edit that
        -- changed the security. An entry with no security does not say what its
        -- amount was in: the original's rate decides, or for rows in two
        -- currencies, which share none, the brokerage's currency.
        IF h.doubled AND v_kept.exchange_rate = 1
           AND h.security_currency IS DISTINCT FROM v_kept.currency_code
           AND (CASE WHEN v_kept.currency_code = v_gone.currency_code
                     THEN v_gone.exchange_rate <> 1
                     ELSE v_kept.currency_code <> h.trade_currency
                END)
        THEN
            outcome := 'rate';
            RETURN NEXT;
            CONTINUE;
        END IF;

        -- The owner's today, as users-by-timezone.util.ts resolves it: the
        -- preference, else the last client zone, else UTC (an unknown zone
        -- name also reads as UTC).
        IF v_owner IS DISTINCT FROM h.owner_id THEN
            v_owner := h.owner_id;
            SELECT (now() AT TIME ZONE COALESCE(
                       (SELECT n.name
                          FROM pg_timezone_names n
                         WHERE n.name = COALESCE(
                                   NULLIF(NULLIF(btrim(p.timezone), ''), 'browser'),
                                   NULLIF(NULLIF(btrim(p.last_client_timezone), ''), 'browser'))
                         LIMIT 1),
                       'UTC'))::date
              INTO v_today
              FROM (SELECT 1) one
              LEFT JOIN user_preferences p ON p.user_id = h.owner_id;
        END IF;

        -- The investment row names the kept row before the other goes, so the
        -- foreign key's ON DELETE SET NULL has nothing left to clear.
        UPDATE investment_transactions t
           SET transaction_id = v_kept.id
         WHERE t.id = h.trade_id
           AND t.transaction_id IS DISTINCT FROM v_kept.id;

        INSERT INTO transaction_tags (transaction_id, tag_id)
        SELECT v_kept.id, tt.tag_id
          FROM transaction_tags tt
         WHERE tt.transaction_id = v_gone.id
        ON CONFLICT DO NOTHING;

        -- Before the update below: external_id is unique in an account, and
        -- means nothing in another one, where it may name a different row.
        DELETE FROM transactions t WHERE t.id = v_gone.id;

        -- What a person set on the row that goes stays where the other has
        -- none, as an edit in place keeps it. A Transfer category goes only on
        -- a transfer (trg_transactions_category_fits_update), which the kept
        -- row stops being; the Income category of a distribution is the
        -- investment row's (move_investment_cash_row_income_categories).
        v_category := NULL;
        v_category_type := NULL;
        SELECT c.id, c.category_type INTO v_category, v_category_type
          FROM categories c
         WHERE c.id IN (v_kept.category_id, v_gone.category_id)
           AND c.category_type <> 'transfer'
         ORDER BY c.id = v_kept.category_id DESC NULLS LAST
         LIMIT 1;
        IF v_category_type = 'income' THEN
            UPDATE investment_transactions t
               SET income_category_id = v_category
             WHERE t.id = h.trade_id
               AND t.income_category_id IS NULL
               AND t.action::text IN ('DIVIDEND', 'INTEREST', 'CAPITAL_GAIN',
                                      'CAPITAL_GAIN_SHORT', 'CAPITAL_GAIN_LONG');
            IF FOUND THEN
                v_category := NULL;
            END IF;
        END IF;

        UPDATE transactions t
           SET is_transfer = false,
               linked_transaction_id = NULL,
               status = CASE WHEN v_void_kept THEN 'VOID' ELSE t.status END,
               category_id = v_category,
               payee_id = COALESCE(t.payee_id, v_gone.payee_id),
               reference_number = COALESCE(t.reference_number, v_gone.reference_number),
               external_id = COALESCE(t.external_id,
                                      CASE WHEN v_gone.account_id = v_kept.account_id
                                           THEN v_gone.external_id END)
         WHERE t.id = v_kept.id;

        -- The deleted-transactions audit shows a replaced row as replaced, not
        -- as something the person deleted.
        UPDATE deleted_transactions d
           SET superseded_by = v_kept.id
         WHERE d.transaction_id = v_gone.id
           AND d.user_id = h.owner_id
           AND d.superseded_by IS NULL;

        -- A row is in its account's balance unless it is VOID or dated after
        -- its owner's today (deletionBalanceEffect).
        IF v_gone.status IS DISTINCT FROM 'VOID' AND v_gone.transaction_date <= v_today AND v_gone.amount <> 0 THEN
            UPDATE accounts acc
               SET current_balance = acc.current_balance - v_gone.amount
             WHERE acc.id = v_gone.account_id;
        END IF;
        IF v_void_kept AND v_kept.transaction_date <= v_today AND v_kept.amount <> 0 THEN
            UPDATE accounts acc
               SET current_balance = acc.current_balance - v_kept.amount
             WHERE acc.id = v_kept.account_id;
        END IF;

        -- Derived; NetWorthService rebuilds them on the next read.
        DELETE FROM monthly_account_balances mab
         WHERE mab.account_id = v_gone.account_id
            OR (v_void_kept AND mab.account_id = v_kept.account_id);

        outcome := 'repaired';
        RETURN NEXT;
    END LOOP;
END $fn$;

-- The months whose ledger changed since a person's closed budget periods were
-- last recalculated (docs/specs/budget-closed-period-recalculation.md).
-- Insert-only for the writers, and with no unique index on purpose: a writer
-- never waits for another one, nor for the recalculation that deletes the rows.
CREATE TABLE IF NOT EXISTS budget_ledger_changes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    month DATE NOT NULL, -- the first day of the month
    txid BIGINT NOT NULL DEFAULT txid_current(), -- the transaction that changed it, so it marks a month once
    rates_seen BIGINT -- NULL: to recalculate. Else recalculated while an exchange rate was missing, with this many stored for the month; due again once that number changes
);

CREATE INDEX IF NOT EXISTS idx_budget_ledger_changes_user_month
    ON budget_ledger_changes(user_id, month);

ALTER TABLE budget_ledger_changes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS budget_ledger_changes_isolation ON budget_ledger_changes;
CREATE POLICY budget_ledger_changes_isolation ON budget_ledger_changes
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

-- Marks each (person, month) pair, both arrays read in step. Only for a person
-- with a budget period over the month, and only once per transaction: a mark of
-- ANOTHER transaction never stands in for this one's, because a recalculation
-- may be deleting it while this change is still uncommitted.
--
-- SECURITY DEFINER with a pinned search_path: the row's owner is not always the
-- caller (a cross-owner transfer), and neither the periods nor the insert may
-- depend on the caller's RLS scope. The join on users keeps an account erasure's
-- cascade from marking a person who is already gone.
CREATE OR REPLACE FUNCTION mark_budget_ledger_changes(p_user_ids uuid[], p_months date[])
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    -- migration-lint-disable-next-line insert-without-on-conflict: inside a function body, runs per ledger change and never at migration time
    INSERT INTO budget_ledger_changes (user_id, month)
    SELECT DISTINCT c.user_id, c.month
      FROM unnest(p_user_ids, p_months) AS c(user_id, month)
      JOIN users u ON u.id = c.user_id
     WHERE EXISTS (
               SELECT 1
                 FROM budget_periods p
                 JOIN budgets b ON b.id = p.budget_id
                WHERE b.user_id = c.user_id
                  AND p.period_start < (c.month + INTERVAL '1 month')
                  AND p.period_end >= c.month)
       AND NOT EXISTS (
               SELECT 1
                 FROM budget_ledger_changes q
                WHERE q.user_id = c.user_id
                  AND q.month = c.month
                  AND q.txid = txid_current());
$$;

REVOKE ALL ON FUNCTION mark_budget_ledger_changes(uuid[], date[]) FROM PUBLIC;

-- transactions. An update marks only when a column a budget actual reads
-- changed. A transfer leg is read through its partner (account and amount), so
-- a changed leg marks the partner's month as well: the row it links to, and the
-- rows that link to it (a split parent's legs name it, and it names none).
--
-- EXECUTE, here and in the three below: a plain statement's plan is kept for the
-- connection, and a join of the two row sets planned for a one-row update is a
-- nested loop that takes minutes on a bulk one.
CREATE OR REPLACE FUNCTION mark_budget_months_of_transactions() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_users uuid[];
    v_months date[];
BEGIN
    IF TG_OP = 'INSERT' THEN
        SELECT array_agg(x.user_id), array_agg(x.month) INTO v_users, v_months
          FROM (SELECT DISTINCT n.user_id, date_trunc('month', n.transaction_date)::date AS month
                  FROM new_rows n) x;
    ELSIF TG_OP = 'DELETE' THEN
        SELECT array_agg(x.user_id), array_agg(x.month) INTO v_users, v_months
          FROM (SELECT DISTINCT o.user_id, date_trunc('month', o.transaction_date)::date AS month
                  FROM old_rows o) x;
    ELSE
        EXECUTE $changed$
        WITH changed AS (
            SELECT n.id, o.user_id AS old_user, n.user_id AS new_user,
                   o.transaction_date AS old_date, n.transaction_date AS new_date,
                   o.linked_transaction_id AS old_link, n.linked_transaction_id AS new_link
              FROM old_rows o
              JOIN new_rows n ON n.id = o.id
             WHERE (o.user_id, o.account_id, o.transaction_date, o.category_id,
                    o.amount, o.currency_code, o.exchange_rate,
                    o.original_currency_code, o.original_amount, o.is_split,
                    o.is_transfer, o.linked_transaction_id, o.amount_is_provisional,
                    o.status = 'VOID')
                   IS DISTINCT FROM
                   (n.user_id, n.account_id, n.transaction_date, n.category_id,
                    n.amount, n.currency_code, n.exchange_rate,
                    n.original_currency_code, n.original_amount, n.is_split,
                    n.is_transfer, n.linked_transaction_id, n.amount_is_provisional,
                    n.status = 'VOID')
        )
        SELECT array_agg(x.user_id), array_agg(x.month)
          FROM (SELECT c.old_user AS user_id, date_trunc('month', c.old_date)::date AS month FROM changed c
                UNION
                SELECT c.new_user, date_trunc('month', c.new_date)::date FROM changed c
                UNION
                SELECT l.user_id, date_trunc('month', l.transaction_date)::date
                  FROM changed c JOIN transactions l ON l.id IN (c.old_link, c.new_link)
                UNION
                SELECT l.user_id, date_trunc('month', l.transaction_date)::date
                  FROM changed c JOIN transactions l ON l.linked_transaction_id = c.id) x
        $changed$ INTO v_users, v_months;
    END IF;
    IF v_users IS NOT NULL THEN
        PERFORM mark_budget_ledger_changes(v_users, v_months);
    END IF;
    RETURN NULL;
END;
$$;

-- transaction_splits: a line's month is its parent's. A parent deleted with its
-- lines is marked by its own trigger.
CREATE OR REPLACE FUNCTION mark_budget_months_of_splits() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_parents uuid[];
    v_users uuid[];
    v_months date[];
BEGIN
    IF TG_OP = 'INSERT' THEN
        SELECT array_agg(DISTINCT n.transaction_id) INTO v_parents FROM new_rows n;
    ELSIF TG_OP = 'DELETE' THEN
        SELECT array_agg(DISTINCT o.transaction_id) INTO v_parents FROM old_rows o;
    ELSE
        EXECUTE $changed$
        SELECT array_agg(DISTINCT p.id)
          FROM old_rows o
          JOIN new_rows n ON n.id = o.id
         CROSS JOIN LATERAL (VALUES (o.transaction_id), (n.transaction_id)) AS p(id)
         WHERE (o.transaction_id, o.kind, o.category_id, o.transfer_account_id,
                o.linked_transaction_id, o.amount)
               IS DISTINCT FROM
               (n.transaction_id, n.kind, n.category_id, n.transfer_account_id,
                n.linked_transaction_id, n.amount)
        $changed$ INTO v_parents;
    END IF;
    IF v_parents IS NULL THEN
        RETURN NULL;
    END IF;
    SELECT array_agg(x.user_id), array_agg(x.month) INTO v_users, v_months
      FROM (SELECT DISTINCT t.user_id, date_trunc('month', t.transaction_date)::date AS month
              FROM transactions t WHERE t.id = ANY(v_parents)) x;
    IF v_users IS NOT NULL THEN
        PERFORM mark_budget_ledger_changes(v_users, v_months);
    END IF;
    RETURN NULL;
END;
$$;

-- investment_transactions: a distribution's income and every charge line reach
-- a budget through the row, and a row decides whether its cash leg is counted.
CREATE OR REPLACE FUNCTION mark_budget_months_of_investments() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_users uuid[];
    v_months date[];
BEGIN
    IF TG_OP = 'INSERT' THEN
        SELECT array_agg(x.user_id), array_agg(x.month) INTO v_users, v_months
          FROM (SELECT DISTINCT n.user_id, date_trunc('month', n.transaction_date)::date AS month
                  FROM new_rows n) x;
    ELSIF TG_OP = 'DELETE' THEN
        SELECT array_agg(x.user_id), array_agg(x.month) INTO v_users, v_months
          FROM (SELECT DISTINCT o.user_id, date_trunc('month', o.transaction_date)::date AS month
                  FROM old_rows o) x;
    ELSE
        EXECUTE $changed$
        SELECT array_agg(x.user_id), array_agg(x.month)
          FROM (SELECT DISTINCT d.user_id, date_trunc('month', d.day)::date AS month
                  FROM old_rows o
                  JOIN new_rows n ON n.id = o.id
                 CROSS JOIN LATERAL (VALUES (o.user_id, o.transaction_date),
                                            (n.user_id, n.transaction_date)) AS d(user_id, day)
                 WHERE (o.user_id, o.account_id, o.transaction_id, o.transaction_split_id,
                        o.linked_transaction_id, o.security_id, o.action, o.transaction_date,
                        o.quantity, o.price, o.commission, o.total_amount, o.exchange_rate,
                        o.income_category_id, o.status = 'VOID')
                       IS DISTINCT FROM
                       (n.user_id, n.account_id, n.transaction_id, n.transaction_split_id,
                        n.linked_transaction_id, n.security_id, n.action, n.transaction_date,
                        n.quantity, n.price, n.commission, n.total_amount, n.exchange_rate,
                        n.income_category_id, n.status = 'VOID')) x
        $changed$ INTO v_users, v_months;
    END IF;
    IF v_users IS NOT NULL THEN
        PERFORM mark_budget_ledger_changes(v_users, v_months);
    END IF;
    RETURN NULL;
END;
$$;

-- investment_transaction_charges: a line's month is its row's.
CREATE OR REPLACE FUNCTION mark_budget_months_of_charges() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_parents uuid[];
    v_users uuid[];
    v_months date[];
BEGIN
    IF TG_OP = 'INSERT' THEN
        SELECT array_agg(DISTINCT n.investment_transaction_id) INTO v_parents FROM new_rows n;
    ELSIF TG_OP = 'DELETE' THEN
        SELECT array_agg(DISTINCT o.investment_transaction_id) INTO v_parents FROM old_rows o;
    ELSE
        EXECUTE $changed$
        SELECT array_agg(DISTINCT p.id)
          FROM old_rows o
          JOIN new_rows n ON n.id = o.id
         CROSS JOIN LATERAL (VALUES (o.investment_transaction_id), (n.investment_transaction_id)) AS p(id)
         WHERE (o.investment_transaction_id, o.category_id, o.amount)
               IS DISTINCT FROM
               (n.investment_transaction_id, n.category_id, n.amount)
        $changed$ INTO v_parents;
    END IF;
    IF v_parents IS NULL THEN
        RETURN NULL;
    END IF;
    -- Every status, includes VOID rows: a mark says "read this month again", not what counts in it.
    SELECT array_agg(x.user_id), array_agg(x.month) INTO v_users, v_months
      FROM (SELECT DISTINCT it.user_id, date_trunc('month', it.transaction_date)::date AS month
              FROM investment_transactions it WHERE it.id = ANY(v_parents)) x;
    IF v_users IS NOT NULL THEN
        PERFORM mark_budget_ledger_changes(v_users, v_months);
    END IF;
    RETURN NULL;
END;
$$;

-- One trigger per event: a trigger with a transition table takes only one.
DROP TRIGGER IF EXISTS trg_transactions_budget_months_insert ON transactions;
CREATE TRIGGER trg_transactions_budget_months_insert
    AFTER INSERT ON transactions
    REFERENCING NEW TABLE AS new_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_transactions();

DROP TRIGGER IF EXISTS trg_transactions_budget_months_update ON transactions;
CREATE TRIGGER trg_transactions_budget_months_update
    AFTER UPDATE ON transactions
    REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_transactions();

DROP TRIGGER IF EXISTS trg_transactions_budget_months_delete ON transactions;
CREATE TRIGGER trg_transactions_budget_months_delete
    AFTER DELETE ON transactions
    REFERENCING OLD TABLE AS old_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_transactions();

DROP TRIGGER IF EXISTS trg_transaction_splits_budget_months_insert ON transaction_splits;
CREATE TRIGGER trg_transaction_splits_budget_months_insert
    AFTER INSERT ON transaction_splits
    REFERENCING NEW TABLE AS new_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_splits();

DROP TRIGGER IF EXISTS trg_transaction_splits_budget_months_update ON transaction_splits;
CREATE TRIGGER trg_transaction_splits_budget_months_update
    AFTER UPDATE ON transaction_splits
    REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_splits();

DROP TRIGGER IF EXISTS trg_transaction_splits_budget_months_delete ON transaction_splits;
CREATE TRIGGER trg_transaction_splits_budget_months_delete
    AFTER DELETE ON transaction_splits
    REFERENCING OLD TABLE AS old_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_splits();

DROP TRIGGER IF EXISTS trg_investment_transactions_budget_months_insert ON investment_transactions;
CREATE TRIGGER trg_investment_transactions_budget_months_insert
    AFTER INSERT ON investment_transactions
    REFERENCING NEW TABLE AS new_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_investments();

DROP TRIGGER IF EXISTS trg_investment_transactions_budget_months_update ON investment_transactions;
CREATE TRIGGER trg_investment_transactions_budget_months_update
    AFTER UPDATE ON investment_transactions
    REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_investments();

DROP TRIGGER IF EXISTS trg_investment_transactions_budget_months_delete ON investment_transactions;
CREATE TRIGGER trg_investment_transactions_budget_months_delete
    AFTER DELETE ON investment_transactions
    REFERENCING OLD TABLE AS old_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_investments();

DROP TRIGGER IF EXISTS trg_investment_transaction_charges_budget_months_insert ON investment_transaction_charges;
CREATE TRIGGER trg_investment_transaction_charges_budget_months_insert
    AFTER INSERT ON investment_transaction_charges
    REFERENCING NEW TABLE AS new_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_charges();

DROP TRIGGER IF EXISTS trg_investment_transaction_charges_budget_months_update ON investment_transaction_charges;
CREATE TRIGGER trg_investment_transaction_charges_budget_months_update
    AFTER UPDATE ON investment_transaction_charges
    REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_charges();

DROP TRIGGER IF EXISTS trg_investment_transaction_charges_budget_months_delete ON investment_transaction_charges;
CREATE TRIGGER trg_investment_transaction_charges_budget_months_delete
    AFTER DELETE ON investment_transaction_charges
    REFERENCING OLD TABLE AS old_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_charges();
