import {
  TableRules,
  drop,
  jsonb,
  keep,
  mask,
  scale,
} from "./support-backup-rule-kinds";

/**
 * The de-identification rules of `securities` and `term_deposits`, kept apart from
 * `support-backup-rules.ts`, which the option terms of
 * `docs/specs/stock-options.md` section 6.1 would have pushed past the
 * repository's 800-line ceiling. Merged back into the one `RULES` map, so the
 * golden test still reads a single registry and a column with no rule is still
 * dropped.
 */
export const SECURITY_RULES: Record<string, TableRules> = {
  securities: {
    id: keep,
    user_id: keep,
    symbol: mask,
    name: mask,
    security_type: keep,
    exchange: keep,
    currency_code: keep,
    description: drop,
    is_active: keep,
    is_favourite: keep,
    skip_price_updates: keep,
    price_alert_percent: keep,
    price_chart_enabled: keep,
    sector: keep,
    industry: keep,
    sector_weightings: keep, // public weightings
    country_weightings: keep,
    asset_weightings: jsonb("assetWeightings"), // free-text class names
    sector_data_updated_at: keep,
    quote_provider: keep,
    // The exchange's regular session, from the provider. Public reference data
    // about the venue, not the holder, and far too coarse to undo the symbol
    // mask -- 09:30-16:00 America/New_York names an exchange, not an instrument.
    market_timezone: keep,
    market_open_time: keep,
    market_close_time: keep,
    website: drop, // a public URL names the instrument the masked symbol hides
    ir_website: drop,
    isin: drop, // names the instrument the masked symbol hides
    msn_instrument_id: drop, // would identify a masked ticker
    quote_url: drop, // the quote page names the instrument the masked symbol hides
    historical_backfill_attempted_at: keep,
    // The id is derived from the program, so keeping it would name the bond the
    // masked symbol hides, and the copy's quantities are scaled by a fractional
    // multiplier, which the bond engine refuses. The copy is not valued by the
    // engine; any bond_engine price rows it carries stay as static prices.
    bond_program_id: drop,
    bond_auto_fetch: keep, // a flag, like is_favourite: it re-identifies nobody
    // Option terms (stock-options spec 6.1): a foreign key, enums, dates and a
    // per-unit price, structure like the security_prices rows kept beside it.
    underlying_security_id: keep,
    option_right: keep,
    strike_price: keep,
    expiration_date: keep,
    contract_size: keep,
    grant_date: keep,
    option_tax_kind: keep,
    created_at: keep,
    updated_at: keep,
  },
  // A deposit's contract (docs/specs/term-deposits.md section 4): dates, enums
  // and an offered rate, structure like a loan's terms.
  term_deposits: {
    id: keep,
    user_id: keep,
    security_id: keep,
    account_id: keep,
    previous_id: keep,
    contract_number: drop, // the institution's number for it identifies the holder
    principal: scale,
    closed_on: keep,
    annual_rate: keep, // like loan_rate_changes.annual_rate
    issue_date: keep,
    maturity_date: keep,
    payment_frequency: keep,
    payment_day: keep,
    compounding: keep,
    day_count: keep,
    created_at: keep,
    updated_at: keep,
  },
};
