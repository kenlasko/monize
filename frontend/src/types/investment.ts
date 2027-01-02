import { Tag } from './tag';
import { TransactionStatus, type SearchInterpretation } from './transaction';
import type { PeriodResultReason } from './net-worth';
import type { AssetClassKey } from '@/lib/asset-classes';
import type { SerializedFxSubtotal } from '@/lib/currency-total';
import type { InvestmentRowRateParts } from '@/lib/fx-conversion';
import type {
  TermDepositCompounding,
  TermDepositDayCount,
  TermDepositPaymentDay,
  TermDepositPaymentFrequency,
} from '@/lib/term-deposit';

export type InvestmentAction =
  | 'BUY'
  | 'SELL'
  | 'DIVIDEND'
  | 'INTEREST'
  | 'CAPITAL_GAIN'
  | 'SPLIT'
  | 'TRANSFER_IN'
  | 'TRANSFER_OUT'
  | 'REINVEST'
  | 'ADD_SHARES'
  | 'REMOVE_SHARES'
  // Microsoft Money's full distribution vocabulary (issue #1149). Each is a
  // refinement of a base action -- same share and cash behaviour, distinct
  // income kind -- normalized through `baseInvestmentAction`
  // (@/lib/investment-actions) wherever behaviour, not labelling, is decided.
  | 'REINVEST_INTEREST'
  | 'REINVEST_CAPITAL_GAIN_SHORT'
  | 'REINVEST_CAPITAL_GAIN_LONG'
  | 'CAPITAL_GAIN_SHORT'
  | 'CAPITAL_GAIN_LONG'
  | 'REDEEM'
  // Return of capital (issue #1800): a base action of its own. Its cash arrives
  // like a dividend's and no shares move, but it is not income -- it pays back
  // part of the cost, so the server takes it off the position's cost basis.
  | 'RETURN_OF_CAPITAL'
  // Microsoft Money's remaining activities (issue #2975,
  // docs/specs/money-investment-activities.md). Five refinements, which move
  // shares and cash exactly as their base does ...
  | 'SHORT_SELL'
  | 'BUY_TO_COVER'
  | 'CAPITAL_GAIN_MEDIUM'
  | 'REINVEST_CAPITAL_GAIN_MEDIUM'
  | 'MISC_INCOME'
  // ... an expense of a security paid out of the cash account, whose amount is
  // its charge lines ...
  | 'MISC_EXPENSE'
  // ... and the employee stock option events, which record history and move
  // neither cash nor shares.
  | 'OPTION_GRANT'
  | 'OPTION_VEST'
  | 'OPTION_EXERCISE'
  | 'OPTION_EXPIRE'
  // Traded options (docs/specs/stock-options.md, 6.2). Four refinements, which
  // move shares and cash exactly as their base does: Buy to Open is a BUY, Sell
  // to Close a SELL, Sell to Open a SHORT_SELL and Buy to Close a BUY_TO_COVER.
  | 'BUY_TO_OPEN'
  | 'SELL_TO_CLOSE'
  | 'SELL_TO_OPEN'
  | 'BUY_TO_CLOSE'
  // Closes a whole traded-option position that ran out (spec section 7): no
  // quantity, price or cash; the server reads the position as of the date.
  | 'EXPIRATION'
  // An exercise of a long option, or an assignment of a written one: closes
  // units of the position and the server writes the linked purchase or sale of
  // the underlying at the strike (spec section 3, decision 2).
  | 'EXERCISE'
  | 'ASSIGNMENT'
  // A dated correction of what a position cost (docs/specs/adjust-cost-basis.md):
  // a base action of its own that moves the cost basis and nothing else.
  | 'ADJUST_COST_BASIS';

export type QuoteProviderName = 'yahoo' | 'msn' | 'lse' | 'deutsche_boerse' | 'html_table';

/** What `POST /quote-tables/preview` read from a page: the newest rows first. */
export interface QuoteTablePreview {
  columns: Partial<Record<'date' | 'close' | 'open' | 'high' | 'low' | 'volume', string>>;
  currencyCode: string | null;
  totalRows: number;
  skippedRows: number;
  firstDate: string;
  lastDate: string;
  rows: Array<{
    date: string;
    open: number | null;
    high: number | null;
    low: number | null;
    close: number;
    volume: number | null;
  }>;
}


export interface Security {
  id: string;
  symbol: string;
  name: string;
  securityType: string | null;
  exchange: string | null;
  currencyCode: string;
  description?: string | null;
  tags?: Tag[];
  isActive: boolean;
  isFavourite: boolean;
  priceAlertPercent?: number | null;
  priceChartEnabled?: boolean;
  skipPriceUpdates: boolean;
  sector: string | null;
  industry: string | null;
  sectorWeightings: { sector: string; weight: number }[] | null;
  /** Manual ETF/fund country breakdown; weight is a decimal 0-1 (like sectorWeightings). */
  countryWeightings: { name: string; weight: number }[] | null;
  /** Manual ETF/fund asset-class breakdown (free-text names); weight is a decimal 0-1. */
  assetWeightings: { name: string; weight: number }[] | null;
  /** The issuer's or product's page; auto-filled from Yahoo for shares. */
  website: string | null;
  /** The investor-relations page; manual, no provider supplies one. */
  irWebsite: string | null;
  /**
   * ISIN (ISO 6166). Not unique: it names the instrument, not the listing.
   * Optional because a backend that predates the column sends nothing.
   */
  isin?: string | null;
  quoteProvider: QuoteProviderName | null;
  msnInstrumentId: string | null;
  /** The page whose price table the `html_table` provider reads. */
  quoteUrl?: string | null;
  /**
   * The bond program (`GET /bonds/programs`) this security is linked to, or
   * null. A linked security is priced by the bond engine only; its currency
   * equals the program's. Optional for the rolling-deploy reason `lastPrice`
   * is: a backend that predates the column sends nothing, and absent means
   * "not linked" to every reader.
   */
  bondProgramId?: string | null;
  /** Fetch every new series of the linked program automatically; absent means off. */
  bondAutoFetch?: boolean;
  /**
   * Where and when the instrument trades, as reported by the provider. The
   * session times are local to `marketTimezone` ("HH:mm:ss"). All three are
   * null until a price refresh reports them, and for providers that do not.
   */
  marketTimezone?: string | null;
  marketOpenTime?: string | null;
  marketCloseTime?: string | null;
  /** Source of the most recent price row for this security (e.g. "yahoo_finance", "msn_finance", "manual"), or null if no prices exist. */
  lastPriceSource?: string | null;
  /**
   * The close on that same most recent price row, in this security's own
   * `currencyCode` -- so a position's worth is `quantity * lastPrice` with no
   * exchange rate involved, and none that can be missing.
   *
   * `null` when the security has no prices at all, which is a gap and not a
   * price of zero: `securityPositionValue` (`@/lib/security-value`) is the one
   * place that turns the pair into a figure, and it returns `null` rather than
   * report a held position as worthless.
   *
   * Optional for the rolling-deploy reason the portfolio flags are: a backend
   * that predates the field sends nothing, and absent means "no information".
   */
  lastPrice?: number | null;
  /**
   * A person recorded a close of 0 for this security, so a `lastPrice` of 0 is
   * its value and not a missing price. Absent means no information.
   */
  isWrittenOff?: boolean;
  /**
   * Option details (docs/specs/stock-options.md, 6.1). Present only on an
   * `OPTION` or `EMPLOYEE_OPTION` security and null on every other; optional
   * for the rolling-deploy reason `lastPrice` is.
   */
  underlyingSecurityId?: string | null;
  optionRight?: OptionRight | null;
  strikePrice?: number | null;
  /** `YYYY-MM-DD`. */
  expirationDate?: string | null;
  /** Units of the underlying per contract. */
  contractSize?: number | null;
  /** Employee options only, `YYYY-MM-DD`. */
  grantDate?: string | null;
  /** Employee options only. */
  optionTaxKind?: OptionTaxKind | null;
  /**
   * The contract terms of a GIC, null when none are stored. Sent with one
   * security (`getSecurity`, `getSecurityDetail`), never with the list: absent
   * means "not read", which is not "no terms".
   */
  termDeposit?: TermDeposit | null;
  createdAt: string;
  updatedAt: string;
}

/** What a GIC's contract states (docs/specs/term-deposits.md); null is not stated. */
export interface TermDepositTerms {
  contractNumber: string | null;
  /** Percent: 3.5 is 3.5%. */
  annualRate: number | null;
  /** `YYYY-MM-DD`. */
  issueDate: string | null;
  /** `YYYY-MM-DD`. */
  maturityDate: string | null;
  paymentFrequency: TermDepositPaymentFrequency | null;
  /** For interest paid during the term only. */
  paymentDay: TermDepositPaymentDay | null;
  compounding: TermDepositCompounding | null;
  dayCount: TermDepositDayCount | null;
}

export interface TermDeposit extends TermDepositTerms {
  id: string;
  /** The term this one renews, and the terms that renew it. */
  previousId: string | null;
  nextIds: string[];
}

export type OptionRight = 'CALL' | 'PUT';
export type OptionTaxKind = 'NSO' | 'ISO';

export interface SectorWeightingItem {
  sector: string;
  directValue: number;
  etfValue: number;
  totalValue: number;
  percentage: number;
}

/**
 * Completeness of a weighting result. Optional for the rolling-deploy reason
 * `lastPrice` is: absent means no information, and every reader tests
 * `valuationComplete === false`.
 */
export interface WeightingCompleteness {
  /** Value of the holdings that were priced and converted; the base of every percentage. */
  knownSubtotal?: number;
  valuationComplete?: boolean;
  pricesComplete?: boolean;
  fxComplete?: boolean;
  unpricedSecurityIds?: string[];
  unpricedSymbols?: string[];
  /** "SEC->REPORTING" pairs with no rate. */
  missingRatePairs?: string[];
}

export interface SectorWeightingResult extends WeightingCompleteness {
  items: SectorWeightingItem[];
  /** null while `valuationComplete` is false; percentages are then over `knownSubtotal`. */
  totalPortfolioValue: number | null;
  totalDirectValue: number;
  totalEtfValue: number;
  unclassifiedValue: number;
  /** `unclassifiedValue`'s share, divided on the server from the unrounded sums. */
  unclassifiedPercentage?: number;
}

export interface CountryWeightingItem {
  /** Names the slice in a link to the Asset Allocation report; absent from an older server. */
  id?: string;
  /** A country, or the user's own name for a region or group. */
  country: string;
  /** `cash` for uninvested account cash, translated by `useCountryLabel`. */
  countryKey?: 'cash' | null;
  directValue: number;
  etfValue: number;
  totalValue: number;
  percentage: number;
}

export interface CountryWeightingResult extends WeightingCompleteness {
  items: CountryWeightingItem[];
  /** null while `valuationComplete` is false; percentages are then over `knownSubtotal`. */
  totalPortfolioValue: number | null;
  totalDirectValue: number;
  totalEtfValue: number;
  unclassifiedValue: number;
  /** `unclassifiedValue`'s share, divided on the server from the unrounded sums. */
  unclassifiedPercentage?: number;
}

export interface AssetClassWeightingItem {
  /** Names the slice in a link to the Asset Allocation report; absent from an older server. */
  id?: string;
  /** English name of a canonical class, or the user's own spelling. */
  assetClass: string;
  /** The canonical class, translated by `useAssetClassLabel`; null for a typed name. */
  assetClassKey: AssetClassKey | null;
  directValue: number;
  etfValue: number;
  totalValue: number;
  percentage: number;
}

export interface AssetClassWeightingResult extends WeightingCompleteness {
  items: AssetClassWeightingItem[];
  /** null while `valuationComplete` is false; percentages are then over `knownSubtotal`. */
  totalPortfolioValue: number | null;
  totalDirectValue: number;
  totalEtfValue: number;
  /**
   * Value with no asset-class classification: fund value beyond the manual
   * weightings plus securities whose type says nothing definite. Rendered as
   * the "Other" slice.
   */
  unclassifiedValue: number;
  /** `unclassifiedValue`'s share, divided on the server from the unrounded sums. */
  unclassifiedPercentage?: number;
}

export interface Holding {
  id: string;
  accountId: string;
  securityId: string;
  quantity: number;
  averageCost: number | null;
  security: Security;
  createdAt: string;
  updatedAt: string;
}

export interface HoldingWithMarketValue {
  id: string;
  accountId: string;
  securityId: string;
  symbol: string;
  name: string;
  securityType: string;
  /**
   * Option holdings (docs/specs/stock-options.md, section 7). `quantity` is in
   * units of the underlying; `contractSize` turns it into the contracts a
   * person reads. All optional: absent from a backend that predates them, and
   * absent is no information.
   */
  contractSize?: number | null;
  /** `YYYY-MM-DD`: when a traded option expires. */
  expirationDate?: string | null;
  /**
   * A traded option still open past its expiry date. The position is reported
   * as missing a current price (the Price cell says why) until an Expire,
   * Exercise or Assignment closes it.
   */
  expiredOpenOption?: boolean;
  currencyCode: string;
  quantity: number;
  averageCost: number;
  /** Cost basis in the security's native currency. */
  costBasis: number;
  /**
   * Cost basis in the holding account's currency, calculated using the
   * historical exchange rates stored on the original BUY transactions.
   *
   * `null` when no exchange rate exists for the pair, so the basis in this
   * currency is unknown. It must not render as a measured zero, and must not be
   * subtracted from a market value to produce a gain -- the server used to send
   * the unconverted figure here, an implicit 1:1 (audit P5-009).
   */
  costBasisAccountCurrency: number | null;
  currentPrice: number | null;
  marketValue: number | null;
  /**
   * `marketValue` converted into the holding account's currency by the SAME
   * server valuation that produced the account and portfolio totals, so a row
   * and the total it belongs to share one FX snapshot. Reading it, rather than
   * re-converting `marketValue` with the client's live `getRate`, is what keeps
   * the rows summing to the account total (a second client-side rate made the
   * rows disagree with the summary by the FX drift between the two snapshots).
   *
   * `null` when the pair had no rate -- unknown, not the unconverted figure and
   * never an implicit 1:1. Optional for the rolling-deploy reason
   * `costBasisAccountCurrency` gives: absent is no information, so a foreign
   * holding's account-currency line stays absent rather than reaching for a
   * second rate.
   */
  marketValueAccountCurrency?: number | null;
  /**
   * `marketValue` converted into the user's default (reporting) currency by the
   * same server valuation that produced `totalPortfolioValue`, so the share of
   * the portfolio has one numerator and denominator in one currency from one
   * snapshot. `null`/absent read as unknown, exactly as above.
   */
  marketValueDefaultCurrency?: number | null;
  gainLoss: number | null;
  gainLossPercent: number | null;
}

export interface AccountHoldings {
  accountId: string;
  accountName: string;
  currencyCode: string;
  cashAccountId: string | null;
  cashBalance: number;
  holdings: HoldingWithMarketValue[];
  totalCostBasis: number;
  /**
   * Sum of the priced holdings only -- a subtotal, not a total, whenever
   * `unpricedHoldingsCount` is non-zero.
   */
  totalMarketValue: number;
  /**
   * `totalMarketValue` unrounded, which a page adding accounts folds so its
   * total is read once (INV-REPORT-005); absent from an older backend.
   */
  unroundedMarketValue?: number;
  /**
   * How many of this account's holdings have no price, and so are missing from
   * `totalMarketValue`. Non-zero means the account's market value is unknown,
   * so any total built on it is unknown too (see `buildLogicalAccounts`).
   */
  unpricedHoldingsCount: number;
  /**
   * Value less cost over the holdings that have a value (`gainCostBasis` is
   * their cost), so the cost of an unpriced holding is not charged against a
   * value that never included it. A partial figure while `valuationComplete`
   * is `false`.
   */
  totalGainLoss: number;
  /** Over `gainCostBasis`; 0 when that is 0. */
  totalGainLossPercent: number;
  /**
   * Cost of the holdings `totalGainLoss` is over. Optional for the
   * rolling-deploy reason `fxComplete` gives: absent is no information.
   */
  gainCostBasis?: number;
  /** Cost of the holdings the gain leaves out because they have no value. */
  unpricedCostBasis?: number;
  netInvested: number;
  /**
   * `cashBalance` plus `totalMarketValue`, read once on the server from their
   * exact sum (INV-REPORT-005); like `totalMarketValue`, the known part while
   * `valuationComplete` is false. Absent from an older backend mid-deploy:
   * read it through `accountValueWithCash`.
   */
  valueWithCash?: number;
  /** `cashBalance` plus `totalCostBasis`, read once the same way. */
  costBasisWithCash?: number;
  /**
   * Whether every component of *this account's* totals is known. The totals above
   * are in the account's own currency, which is a different conversion from the
   * summary's, so a portfolio can be complete overall while one account is not.
   *
   * The API has always sent these; the type omitted them, so the account list
   * rendered a known subtotal as the account's value and gain (recheck RR4-002).
   * Check `valuationComplete` before presenting any of the four totals as final.
   *
   * Declared optional deliberately: during a rolling deploy this payload can
   * come from an older backend without these fields, and absent means "no
   * information" -- not "incomplete". The optional type makes the compiler
   * force the defensive read (`=== false`, never `!flag`) that a required
   * declaration would let a consumer skip (review #1133).
   */
  fxComplete?: boolean;
  /** `"EUR->JPY"` for each pair with no rate into this account's currency. */
  missingRatePairs?: string[];
  /** False when a position held here has no current price. */
  pricesComplete?: boolean;
  /** Securities held here with no current price. */
  unpricedSecurityIds?: string[];
  /** `fxComplete && pricesComplete` -- gate this account's totals on this. */
  valuationComplete?: boolean;
}

/** One security with no usable close over a run of days of the window. */
export interface ReturnDiagnosticPrice {
  securityId: string;
  symbol: string;
  name: string;
  start: string;
  end: string;
}

/** One currency pair with no rate over a run of days. */
export interface ReturnDiagnosticRate {
  /** `"USD->PLN"`, as the server names the pair. */
  pair: string;
  start: string;
  end: string;
}

/** One cash account that produced no balance over a run of days. */
export interface ReturnDiagnosticCash {
  accountId: string;
  name: string;
  start: string;
  end: string;
}

/**
 * Why the portfolio's returns are withheld, in the form a reader can act on.
 *
 * "Withholding a figure is only honest if the reader learns why": the marker
 * beside the figure names a kind of repair, and this names the thing to repair
 * and the days it covers (`docs/frontend/financial-figures.md`).
 */
export interface ReturnDiagnostics {
  /** The baseline close the returns are measured from; null for no window. */
  since: string | null;
  prices: ReturnDiagnosticPrice[];
  rates: ReturnDiagnosticRate[];
  cash: ReturnDiagnosticCash[];
  /** Per cause: true when runs older than the ones listed were dropped. */
  truncated: { prices: boolean; rates: boolean; cash: boolean };
}

/**
 * The summary's figures in the accounts' own shared currency. Each `known*`
 * figure is the part that was priced and converted, the whole figure only
 * while `valuationComplete` is true.
 */
export interface AccountCurrencyTotals {
  currencyCode: string;
  valuationComplete: boolean;
  knownCashValue: number;
  knownHoldingsValue: number;
  knownCostBasis: number;
  knownNetInvested: number;
  knownPortfolioValue: number;
  knownGainLoss: number;
  gainCostBasis: number;
  knownGainLossPercent: number;
  knownGainOverNetInvested: number;
}

/**
 * Each `total*` is `null` unless every component of it is known; the sum of
 * what is known is the `known*Subtotal` beside it. The subtotals are optional:
 * an older backend mid-deploy sends neither them nor a null total, and absent
 * is no information. Read a figure with `totalOrSubtotal` and label it partial.
 */
export interface PortfolioSummary {
  totalCashValue: number | null;
  knownCashValueSubtotal?: number;
  totalHoldingsValue: number | null;
  knownHoldingsValueSubtotal?: number;
  /**
   * The securities of the accounts that count towards net worth, without those
   * excluded from it: what a net worth surface shows as invested, never
   * `totalHoldingsValue`. Absent from an older backend, which leaves the
   * figure unknown.
   */
  netWorthHoldings?: {
    /** null when one of these holdings is unpriced or has no rate. */
    totalValue: number | null;
    knownValueSubtotal: number;
    missingRatePairs: string[];
    unpricedSecurityIds: string[];
  };
  totalCostBasis: number | null;
  knownCostBasisSubtotal?: number;
  totalNetInvested: number | null;
  knownNetInvestedSubtotal?: number;
  totalPortfolioValue: number | null;
  knownPortfolioValueSubtotal?: number;
  /**
   * `totalPortfolioValue` less `totalNetInvested`, the Total Gain, worked out
   * on the server before either is rounded, so it is one rounding rather than
   * a difference of two. Optional: an older backend mid-deploy sends none, and
   * the card then takes the difference itself.
   */
  totalGainOverNetInvested?: number | null;
  knownGainOverNetInvestedSubtotal?: number;
  /**
   * Value less cost over the holdings that have a value; `null` while
   * `valuationComplete` is `false`, when `knownGainLossSubtotal` is the partial
   * figure `PartialTotal` marks.
   */
  totalGainLoss: number | null;
  knownGainLossSubtotal?: number;
  /** Over `gainCostBasis`; 0 when that is 0. */
  totalGainLossPercent: number | null;
  /** The percent over the known holdings while `totalGainLossPercent` is null. */
  knownGainLossPercentSubtotal?: number;
  /** Cost of the holdings `totalGainLoss` is over. Optional: absent is no information. */
  gainCostBasis?: number;
  /** Cost of the holdings the gain leaves out because they have no value. */
  unpricedCostBasis?: number;
  /**
   * The invested part's time-weighted return since the portfolio's first
   * transaction, from the same server measure "Portfolio performance" reports
   * (INV-PORTRESULT-002). `null` is withheld, never zero, and
   * `timeWeightedReturnReasons` says which repair it points at.
   */
  timeWeightedReturn: number | null;
  /**
   * Why the return is withheld; empty when it is known.
   *
   * Optional for the rolling-deploy reason the completeness flags below give:
   * an older backend's payload has none, and absent is no information rather
   * than "nothing was withheld".
   */
  timeWeightedReturnReasons?: PeriodResultReason[];
  /** The baseline close it is measured from, or null when there is no window. */
  timeWeightedReturnSince?: string | null;
  /**
   * The same measure's second figure: the annualised money-weighted return
   * (XIRR) of the invested part since the first transaction -- the rate the
   * reader's own money earned, each purchase, sale and distribution weighted by
   * when it happened. `null` is withheld, never zero.
   */
  moneyWeightedReturn?: number | null;
  /**
   * Why the money-weighted return is withheld; empty when it is known. Optional
   * for the rolling-deploy reason the flags below give: an older backend's
   * payload has none, and absent is no information.
   */
  moneyWeightedReturnReasons?: PeriodResultReason[];
  /**
   * What the two withheld returns are waiting for, named and dated by the
   * server: which security has no close over which run of days, which pair has
   * no rate, which cash account has no balance.
   *
   * The card has no series of its own to fold, so these arrive resolved --
   * symbols and account names, never bare ids. Optional for the rolling-deploy
   * reason the flags below give: absent is no information, not "nothing is
   * missing".
   */
  returnDiagnostics?: ReturnDiagnostics;
  cagr: number | null;
  /**
   * Whether every currency conversion behind the summary succeeded. Summary-wide:
   * a gap in one aggregate (a cost rate) makes it false while the other figures
   * stay known, so read a figure's own `total*` for null, not this flag.
   *
   * Optional for the same rolling-deploy reason as on `AccountHoldings`: an
   * older backend's payload has none of these, absent means "no information",
   * and the optional type is what makes the compiler enforce the `=== false`
   * defensive read (review #1133).
   */
  fxComplete?: boolean;
  /** `"EUR->USD"` for each pair with no available rate; empty when complete. */
  missingRatePairs?: string[];
  /** The pairs behind `totalPortfolioValue` alone (cash and holdings value), i.e. what the allocation misses. */
  portfolioValueMissingRatePairs?: string[];
  /** The pairs behind each other total alone: what a figure marked partial should name. */
  cashMissingRatePairs?: string[];
  holdingsValueMissingRatePairs?: string[];
  costBasisMissingRatePairs?: string[];
  netInvestedMissingRatePairs?: string[];
  /** False when a held position has no current price. */
  pricesComplete?: boolean;
  /** Securities held in a non-zero quantity with no current price. */
  unpricedSecurityIds?: string[];
  /**
   * The single flag to gate a `total*` field on: every component of every total is
   * known. `fxComplete && pricesComplete`.
   *
   * Dropping these from the type meant the summary card rendered a subtotal under
   * a "Total Portfolio Value" label while the server knew it was incomplete
   * (recheck RR4-002).
   */
  valuationComplete?: boolean;
  holdings: HoldingWithMarketValue[];
  holdingsByAccount: AccountHoldings[];
  /**
   * The accounts folded in their shared currency, each figure read once on the
   * server from their exact sums (INV-REPORT-005); `null` over several
   * currencies, absent from an older backend. The foreign-account view reads it.
   */
  accountCurrencyTotals?: AccountCurrencyTotals | null;
  allocation: AllocationItem[];  // Included to avoid duplicate API call
}

/**
 * The summary without the figures only a since-inception walk can answer: what
 * the portfolio is worth now. A separate shape, because `null` on a return
 * means withheld, not "this response did not work it out".
 */
export type PortfolioValuation = Omit<
  PortfolioSummary,
  | 'timeWeightedReturn'
  | 'timeWeightedReturnReasons'
  | 'timeWeightedReturnSince'
  | 'moneyWeightedReturn'
  | 'moneyWeightedReturnReasons'
  | 'returnDiagnostics'
  | 'cagr'
>;

/** The ways the Asset Allocation report cuts a portfolio. */
export type AllocationView = 'security' | 'assetClass' | 'country';

/** Why part of a security belongs to no class or country. */
export type UnclassifiedReason =
  | 'noBreakdown'
  | 'partialBreakdown'
  | 'typeHasNoClass'
  | 'noCountryForExchange'
  | 'typeHasNoCountry';

/** One security, account or cash account inside a slice. */
export interface AllocationBreakdownItem {
  kind: 'security' | 'account' | 'cashAccount';
  id: string;
  symbol: string | null;
  name: string;
  /** The portion that counts toward the slice; the items sum to the slice. */
  value: number;
  /** The whole security or balance the portion is part of. */
  fullValue: number;
  /** The portion's percentage of `fullValue`. */
  weightPercent: number;
  /** null when the slice is zero or less. */
  percentageOfSlice: number | null;
  percentageOfPortfolio: number;
  reason?: UnclassifiedReason;
}

export interface AllocationBreakdownSlice {
  id: string;
  name: string;
  /** The security's symbol, by security only. */
  symbol: string | null;
  /** The canonical class to translate, `cash` for account cash; null otherwise. */
  key: string | null;
  value: number;
  percentage: number;
  items: AllocationBreakdownItem[];
}

export interface AllocationBreakdown extends WeightingCompleteness {
  by: AllocationView;
  currencyCode: string;
  /** null while `valuationComplete` is false; percentages are then over `knownSubtotal`. */
  totalPortfolioValue: number | null;
  /** Every slice, largest first. */
  slices: AllocationBreakdownSlice[];
  unclassified: AllocationBreakdownSlice | null;
  /** The net account cash debt no slice shows, as a positive amount. */
  undrawnCashDebt: number | null;
  /** Short positions the by-security view leaves out. */
  undrawnSymbols: string[];
}

export interface AllocationItem {
  /** The security a "security" item is; absent from an older server. */
  securityId?: string;
  /** The slice's id in the Asset Allocation report, where it has one. */
  sliceId?: string;
  name: string;
  symbol: string | null;
  type: 'cash' | 'security' | 'tag' | 'untagged' | 'country' | 'assetClass' | 'other';
  value: number;
  percentage: number;
  color?: string;
  currencyCode?: string;
}

export interface AssetAllocation {
  allocation: AllocationItem[];
  /** null while `valuationComplete` is false; percentages are then over `knownSubtotal`. */
  totalValue: number | null;
  /** What could be valued: the base the percentages are measured against. */
  knownSubtotal?: number;
  /** Flags are optional: absent (an older backend) is no information, read as `=== false`. */
  valuationComplete?: boolean;
  fxComplete?: boolean;
  pricesComplete?: boolean;
  missingRatePairs?: string[];
  unpricedSecurityIds?: string[];
  /** The symbols of `unpricedSecurityIds`, from the server: what to name, never an id. */
  unpricedSymbols?: string[];
}

/**
 * What the portfolio's held securities are tagged with (`GET /portfolio/tag-keys`).
 *
 * `keys` are the distinct KEY:VALUE namespaces, case-folded and sorted, for the
 * aggregate-by-key chart. `hasTaggedHoldings` is a separate question: a
 * portfolio tagged only with plain labels has no keys but still has a by-tag
 * grouping worth offering, and the chart decides whether to show that toggle
 * from this rather than from the by-tag allocation it no longer fetches on
 * mount.
 */
export interface PortfolioTagSummary {
  keys: string[];
  hasTaggedHoldings: boolean;
}

/** One fee or tax of an investment transaction, in the security's currency. */
export interface InvestmentTransactionCharge {
  id: string;
  kind: 'FEE' | 'TAX';
  amount: number;
  categoryId: string | null;
  category: { id: string; name: string } | null;
  memo: string | null;
  sortOrder: number;
  /** Recorded before a distribution's charges reduced its amount; not yet reviewed. */
  needsReview: boolean;
}

export interface InvestmentTransaction {
  id: string;
  accountId: string;
  securityId: string | null;
  fundingAccountId: string | null;
  action: InvestmentAction;
  transactionDate: string;
  quantity: number | null;
  price: number | null;
  commission: number | null;
  totalAmount: number;
  /**
   * The row's fees and taxes, in line order; `commission` is their sum. Absent
   * on a backend that predates charge lines, which means no information.
   */
  charges?: InvestmentTransactionCharge[];
  /** The Income category a distribution's gross is reported under. */
  incomeCategoryId?: string | null;
  incomeCategory?: { id: string; name: string } | null;
  /**
   * What a cash distribution paid before its fees and taxes: `totalAmount`
   * (the net that was deposited) plus `commission`. Null for every other
   * action, where it does not apply.
   */
  grossAmount?: number | null;
  // Accrued interest paid out with a REDEEM, read from its linked INTEREST
  // transaction. `totalAmount` stays proceeds; the cash movement is the two
  // added (`redemptionTotalWithInterest`). Absent on a backend that predates
  // the field, which means no information -- not zero interest.
  accruedInterest?: number;
  exchangeRate: number;
  /**
   * The unit each money field above is in. `price`, `commission` and
   * `totalAmount` are stored in the SECURITY's currency, never the account's
   * and never the reader's: deriving the label from the account is what printed
   * a EUR trade and a USD trade with the same symbol and summed them into one
   * "total volume" (issue #1394).
   *
   * A row that names no security is not unknown: the server denominates it in
   * the investment account's currency when it writes it and stamps that here.
   * `null` is unknown -- neither a security nor an account was loaded -- and
   * renders as unknown rather than falling back to anything.
   *
   * Optional for the rolling-deploy reason the portfolio flags are: a backend
   * that predates the field sends nothing, and a path that does not load the
   * relations sends nothing either. `security.currencyCode` is the same fact
   * from the same row and is the only accepted fallback.
   */
  amountCurrencyCode?: string | null;
  priceCurrencyCode?: string | null;
  commissionCurrencyCode?: string | null;
  /** Currency the row's cash leg settles in (funding account, else the account). */
  settlementCurrencyCode?: string | null;
  /**
   * The server's factors taking `totalAmount` (in `amountCurrencyCode`) into
   * the reader's reporting currency and into the row's own account's currency,
   * at the row's own settled rate or the market rate on its own date (issue
   * #2106). `null` is a row no admissible rate reaches; absent is a backend
   * that predates them.
   */
  reportingCurrencyCode?: string;
  reportingRate?: number | null;
  accountRate?: number | null;
  /** The same factor into every account currency on the page, by code. */
  ratesInto?: Record<string, number | null>;
  /** Original FX factors, for totals that must retain the full conversion. */
  ratePartsInto?: Record<string, InvestmentRowRateParts | null>;
  description: string | null;
  // Same enum as regular transactions. A VOID row moves no shares and no
  // cash; the register strikes it through and excludes it from balances.
  status: TransactionStatus;
  // Set on security-transfer legs; points at the paired TRANSFER_IN/OUT leg.
  // On an EXERCISE or ASSIGNMENT it points at the stock row it wrote, and that
  // BUY or SELL row points back.
  linkedTransactionId: string | null;
  /**
   * An amount that joins the cost basis and moves no cash, in the security's
   * currency. On an ADJUST_COST_BASIS row it is the signed change of the
   * position's total cost (`docs/specs/adjust-cost-basis.md`). On the stock row
   * of an exercise or assignment it is the premium carried from the option it
   * closed (`docs/specs/stock-options.md` 6.3), where `null` is unknown (the
   * option's basis is). Null or absent on every other row, or from a server
   * that predates the column. `rowBasisAdjustment` (`@/lib/basis-adjustment`)
   * tells them apart.
   */
  basisAdjustment?: number | null;
  /**
   * A row an exercise or assignment wrote beside its option row (the stock
   * BUY or SELL, or an employee sell to cover's withholding MISC_EXPENSE),
   * stated by the server. It, not `linkedTransactionId`, decides a stock row
   * (`isOptionStockLegRow`): an imported BUY or SELL is also linked to its
   * accrued-interest companion. Absent on a server that predates the column.
   */
  exerciseLeg?: boolean;
  // The series (`GET /bonds/instruments` id) a share-moving row of a
  // program-linked security acts on; null when the row names none.
  bondInstrumentId?: string | null;
  // Set when this row is embedded inside a split transaction. The parent
  // split transaction owns the row's status; the form disables the status
  // field and the backend refuses a direct change.
  transactionSplitId?: string | null;
  /**
   * The account an embedded row's cash settles in: its split's own. Absent on
   * a row in no split, and on a server that predates it.
   */
  splitParentAccount?: { id: string; currencyCode: string } | null;
  security: Security | null;
  /**
   * The row's own account, joined by the list endpoint. `isClosed` disables
   * the register's status cell: a closed account's rows keep their status
   * (issue #2681). Absent on a payload that does not join it.
   */
  account?: {
    id: string;
    name: string;
    isClosed?: boolean;
  } | null;
  fundingAccount: {
    id: string;
    name: string;
    isClosed?: boolean;
  } | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * One converted accumulation from the server: the total only when every
 * component converted, the part that did convert beside it, and the pairs that
 * stopped it. Read `fxComplete === false`; absent means no information.
 */
export interface InvestmentConvertedAggregate {
  total: number | null;
  knownSubtotal: number;
  missingPairs: string[];
  unknownCount: number;
  /** Rows left out of `knownSubtotal` by either cause. */
  excludedCount: number;
  fxComplete?: boolean;
}

export interface InvestmentTransactionActionSummary extends InvestmentConvertedAggregate {
  action: InvestmentAction;
  count: number;
}

/**
 * `GET /reports/investment-transactions/summary` -- the KPIs of the Investment
 * Transaction History report, over the whole filtered set rather than the pages
 * the client happened to fetch.
 */
export interface InvestmentTransactionSummary extends InvestmentConvertedAggregate {
  /** The currency `total` and `knownSubtotal` are in. */
  currencyCode: string;
  transactionCount: number;
  securitiesTraded: number;
  byAction: InvestmentTransactionActionSummary[];
  /**
   * Distinct currencies the filtered rows' amounts are in. More than one means
   * a table sorted by a raw amount compares across currencies, which the report
   * says out loud rather than doing silently.
   */
  amountCurrencies: string[];
  /** True when some row names no security, so its amount has no unit at all. */
  hasUnknownCurrency: boolean;
  /**
   * Rows converted at their OWN stored rate -- the rate the trade settled at,
   * which is the one the realized-gains report multiplies by. A row already in
   * the reporting currency is in neither count: nothing was converted.
   */
  transactionRateCount: number;
  /**
   * Rows with no usable rate of their own, converted at the market rate that
   * stood on their trade date. The report names this count.
   */
  marketRateCount: number;
  /**
   * Rows inside `transactionRateCount` whose own rate only reached their
   * settlement currency, carried onward at the market rate from there.
   */
  onwardMarketCount: number;
}

/**
 * Which rate converted one row: its own stored settlement rate, the market rate
 * on its trade date, or neither (nothing to convert). Mirrors the backend's
 * `InvestmentConversionBasis`.
 */
export type InvestmentConversionBasis = 'transaction' | 'market' | null;

export interface SecurityHistoryAccount {
  accountId: string;
  accountName: string;
  isClosed: boolean;
  currentQuantity: number;
}

export interface SecurityHistoryTransaction {
  id: string;
  transactionDate: string;
  accountId: string;
  accountName: string;
  action: InvestmentAction;
  quantity: number | null;
  price: number | null;
  commission: number;
  totalAmount: number;
  /**
   * The signed change an ADJUST_COST_BASIS row made to the position's cost
   * basis, in the security's currency; null on every other row. Absent from a
   * server that predates the action.
   */
  basisAdjustment?: number | null;
  description: string | null;
  // A VOID row is listed but moved no shares; the running balances skip it.
  status: TransactionStatus;
  runningQuantityAccount: number;
  runningQuantityAll: number;
}

export interface SecurityTransactionHistory {
  securityId: string;
  symbol: string;
  name: string;
  currencyCode: string;
  isActive: boolean;
  accounts: SecurityHistoryAccount[];
  transactions: SecurityHistoryTransaction[];
  currentQuantityAll: number;
}

/**
 * The position in one account holding a security.
 *
 * Every amount is in the **security's own currency** -- what its price and
 * average cost are quoted in -- except `costBasisAccountCurrency`, which is the
 * portfolio's historical-rate conversion and is named for it. Nullable
 * throughout: a position held in a closed account, or a dust residual, is known
 * to exist from the transaction history but has no figures in the portfolio
 * calculation, and a zero there would be a claim rather than an absence.
 */
export interface SecurityDetailAccountPosition {
  accountId: string;
  accountName: string;
  accountCurrencyCode: string | null;
  isClosed: boolean;
  quantity: number;
  /** Average cost per unit, in the security's currency. */
  averageCost: number | null;
  costBasis: number | null;
  costBasisAccountCurrency: number | null;
  marketValue: number | null;
  gainLoss: number | null;
  gainLossPercent: number | null;
}

/**
 * The aggregate position across every account, for the summary cards. All
 * amounts are in the security's currency.
 */
export interface SecurityDetailPosition {
  quantity: number;
  averageCost: number | null;
  currentPrice: number | null;
  costBasis: number | null;
  marketValue: number | null;
  gainLoss: number | null;
  gainLossPercent: number | null;
}

/** Lifetime totals for the Position info card, in the security's currency. */
export interface SecurityDetailActivity {
  firstTransactionDate: string | null;
  lastTransactionDate: string | null;
  /** Null when an acquiring row has no price to state its cost. */
  totalInvested: number | null;
  totalSold: number;
  /** Distributions at their gross: what the security paid. */
  dividends: number;
  /**
   * The same distributions as they arrived, a cash one net of its fees and
   * taxes: what a profit counts. Absent on a backend that predates it.
   */
  dividendsReceived?: number;
  fees: number;
  /**
   * Realized gain in `realizedGainCurrency` -- the holding account's currency,
   * which is how the canonical replay denominates it. Null when the security was
   * sold from accounts of more than one currency, because those gains cannot be
   * added into a single figure.
   */
  realizedGain: number | null;
  /**
   * `false` when a sale drew on shares of unknown cost, which is the other
   * reason `realizedGain` is null; read as `=== false`, absent means no
   * information.
   */
  realizedGainComplete?: boolean;
  /** The gains that are known, when `realizedGainComplete` is `false`. */
  realizedGainKnownSubtotal?: number | null;
  realizedGainCurrency: string | null;
  /** Currencies the security was sold from, for naming them when they differ. */
  realizedGainCurrencies: string[];
  /**
   * Sales the replay found. Distinguishes "never sold" (zero) from "sold across
   * currencies, so the gains cannot be added" -- both of which leave
   * `realizedGain` null.
   */
  realizedSaleCount: number;
  transactionCount: number;
}

/** One headline filed against a security. */
export interface SecurityNewsItem {
  id: string;
  title: string;
  publisher: string | null;
  link: string;
  /** ISO timestamp, or null when the provider gave none. */
  publishedAt: string | null;
  /** `STORY` or `VIDEO`. */
  type: string | null;
  /**
   * Path on our own API, never the publisher's CDN: the backend fetches the
   * image so the reader's browser does not have to contact a third party.
   */
  thumbnailUrl: string | null;
  /** Every symbol the item was filed under, which is more than just this one. */
  relatedTickers: string[];
}

export interface SecurityNewsResult {
  /**
   * Which provider supplied the headlines, or null when the security's quote
   * provider supplies none. Distinguishes "nothing published" from "cannot ask".
   */
  provider: QuoteProviderName | null;
  items: SecurityNewsItem[];
}

/** The kinds of document a security can carry. Mirrors the backend enum. */
export const SECURITY_DOCUMENT_TYPES = [
  'FACTSHEET',
  'KIID',
  'PROSPECTUS',
  'ANNUAL_REPORT',
  'SEMI_ANNUAL_REPORT',
  'TAX',
  'RESEARCH',
  'OTHER',
] as const;

export type SecurityDocumentType = (typeof SECURITY_DOCUMENT_TYPES)[number];

/** A document recorded against a security. */
export interface SecurityDocument {
  id: string;
  securityId: string;
  documentType: SecurityDocumentType;
  name: string;
  /** The date on the document, not when it was recorded. Null where it has none. */
  documentDate: string | null;
  url: string;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSecurityDocumentData {
  documentType?: SecurityDocumentType;
  name: string;
  /**
   * Explicit `null` clears the stored date on an edit. `undefined` omits the
   * field, which on a PATCH means "leave it alone" -- the difference is what
   * makes clearing possible at all.
   */
  documentDate?: string | null;
  url: string;
  notes?: string | null;
}

/** Where a split history entry came from. Mirrors the backend enum. */
export type SecuritySplitSource = 'MANUAL' | 'MICROSOFT_MONEY';

/**
 * One split in a security's history: `newShares` held for every `oldShares`
 * before it. A record only; no holding is multiplied by it. A split that
 * changes shares is an investment transaction with the SPLIT action.
 */
export interface SecuritySplit {
  id: string;
  securityId: string;
  splitDate: string;
  newShares: number;
  oldShares: number;
  source: SecuritySplitSource;
  createdAt: string;
  updatedAt: string;
}

export interface SecuritySplitData {
  splitDate: string;
  newShares: number;
  oldShares: number;
}

export interface SecurityDetail {
  security: Security;
  position: SecurityDetailPosition;
  accounts: SecurityDetailAccountPosition[];
  activity: SecurityDetailActivity;
  hasTransactions: boolean;
  isPositionClosed: boolean;
  /** The server's daily move (`resolveDailyPriceChange`); null when it refuses one. */
  dailyChange?: {
    currentPrice: number;
    previousPrice: number;
    dailyChange: number;
    dailyChangePercent: number;
    priceDate: string;
  } | null;
}

/** `GET /holdings/basis-at`: a position just before a place in its history. */
export interface PositionBasisAt {
  quantity: number;
  /** In `currencyCode`; null is unknown, which is not a cost of zero. */
  costBasis: number | null;
  /** The date of the entry that made the basis unknown; null when none is named. */
  basisUnknownSince: string | null;
  currencyCode: string;
}

export interface CreateInvestmentTransactionData {
  accountId: string;
  securityId?: string;
  fundingAccountId?: string | null;
  /**
   * EXERCISE and ASSIGNMENT only: the investment account the stock settles in
   * (the server's default is `accountId`). Never sent with another action: an
   * older server rejects the unknown field.
   */
  settlementAccountId?: string;
  action: InvestmentAction;
  transactionDate: string;
  /**
   * Null clears a stored figure on an update: an option event's count and
   * strike are optional, so an emptied field says so.
   */
  quantity?: number | null;
  price?: number | null;
  /**
   * What the trade actually came to, in the security's currency: commission
   * included on an acquisition, deducted on a disposal, accrued interest left
   * out. Sent, it is the fact -- the server stores it as given and derives the
   * price from it (INV-TRADE-001). Omitted, the total comes from the price.
   */
  totalAmount?: number;
  commission?: number;
  /**
   * The row's fees and taxes. On an update the array replaces the stored
   * lines and an empty one removes them; omitted, the lines are left alone.
   */
  charges?: {
    kind: 'FEE' | 'TAX';
    amount: number;
    categoryId?: string | null;
    memo?: string | null;
  }[];
  /** The Income category of a distribution's gross; null clears it. */
  incomeCategoryId?: string | null;
  /** REDEEM only. Recorded as a linked INTEREST transaction, not a second cash entry. */
  accruedInterest?: number;
  /**
   * ADJUST_COST_BASIS only, and exactly one of the two: the signed change of
   * the position's cost basis, or the cost basis the statement shows, which the
   * server turns into a change. In the security's currency. Never sent with
   * another action: an older server rejects the unknown field.
   */
  basisAdjustment?: number;
  targetCostBasis?: number;
  exchangeRate?: number;
  /**
   * The bond series a share-moving row of a program-linked security acts on.
   * Null (or omitted) lets the server infer it from the date (an acquisition)
   * or take the oldest lots first (a removal).
   */
  bondInstrumentId?: string | null;
  description?: string;
  status?: TransactionStatus;
}

export interface TopMover {
  securityId: string;
  symbol: string;
  name: string;
  currencyCode: string;
  currentPrice: number;
  previousPrice: number;
  dailyChange: number;
  dailyChangePercent: number;
  marketValue: number | null;
  /**
   * What the day's move did to the position held: `dailyChange * quantity`, in
   * the security's own currency. The server derives it so no surface multiplies
   * a price change by a share count of its own; convert before ranking it
   * against a holding priced in another currency.
   */
  dailyValueChange: number | null;
  /**
   * The session the change is for: the calendar day of the newer close the
   * server measured it from. A Friday close read on a Saturday is still the
   * day's move; captioning it with its own date is what keeps it from claiming
   * to be today's.
   */
  priceDate: string;
}

export interface SecurityPrice {
  id: number;
  securityId: string;
  priceDate: string;
  openPrice: number | null;
  highPrice: number | null;
  lowPrice: number | null;
  closePrice: number;
  /**
   * Split- and dividend-adjusted close, i.e. the total-return series. Stored by
   * the backend from provider data and returned by the prices endpoint; null for
   * a security whose provider does not supply it (MSN today).
   *
   * Keep `closePrice` for anything that shows the quote itself.
   *
   * **A return is not computed from a per-row fallback.** `adjustedClose` is
   * nullable per row and only the provider backfill writes it, so a
   * transaction-derived price, an import or a seed lands raw beside it: reading
   * `adjustedClose ?? closePrice` row by row splices raw rows into an adjusted
   * series, which around a split is a several-hundred-percent return that never
   * happened. The basis is chosen once per series over the window being read --
   * `backend/src/common/time-series/price-series.util.ts` is the one place that
   * decides it, and `GET /investments/performance/comparison` is how a
   * percentage series reaches this app. See `docs/time-series-contract.md`
   * rule 1.
   */
  adjustedClose: number | null;
  volume: number | null;
  source: string | null;
  /**
   * The instant the provider says this quote was struck. Distinct from
   * `priceDate` (the calendar day) and from `createdAt` (when the row was
   * first written -- a same-day refresh updates it in place, so createdAt does
   * not advance). Null for manual entries, rows derived from transactions, and
   * anything stored before the column existed.
   */
  quotedAt: string | null;
  createdAt: string;
}

export interface CreateSecurityPriceData {
  priceDate: string;
  closePrice: number;
  openPrice?: number;
  highPrice?: number;
  lowPrice?: number;
  volume?: number;
}

export interface CreateSecurityData {
  symbol: string;
  name: string;
  securityType?: string;
  /** `null` clears a stored exchange (the backend's IsOptional lets it through). */
  exchange?: string | null;
  currencyCode: string;
  description?: string;
  /** Empty string clears the stored address; the backend normalises the rest. */
  website?: string | null;
  irWebsite?: string | null;
  /** `null` clears a stored ISIN. */
  isin?: string | null;
  tagIds?: string[];
  quoteProvider?: QuoteProviderName | null;
  msnInstrumentId?: string;
  /** Empty string clears the stored page address. */
  quoteUrl?: string | null;
  /** A bond program id, or null to unlink; the currency must match the program's. */
  bondProgramId?: string | null;
  /** Fetch every new series of the linked program automatically. */
  bondAutoFetch?: boolean;
  isFavourite?: boolean;
  priceAlertPercent?: number | null;
  priceChartEnabled?: boolean;
  /** Turns off automatic price fetching; omitted means "leave as stored". */
  skipPriceUpdates?: boolean;
  /** Manual ETF/fund country breakdown; weight is a decimal 0-1 (like sectorWeightings). */
  countryWeightings?: { name: string; weight: number }[];
  /** Manual ETF/fund asset-class breakdown (free-text names); weight is a decimal 0-1. */
  assetWeightings?: { name: string; weight: number }[];
  /** Option details; null for a type that is not an option (the server stores NULL). */
  underlyingSecurityId?: string | null;
  optionRight?: OptionRight | null;
  strikePrice?: number | null;
  expirationDate?: string | null;
  contractSize?: number | null;
  /** Employee options only. */
  grantDate?: string | null;
  optionTaxKind?: OptionTaxKind | null;
  /** GIC terms: an omitted field is unchanged, null clears it; null for the whole removes them. */
  termDeposit?: Partial<TermDepositTerms> | null;
}

/** A favourite security decorated with its latest price and daily change. */
export interface FavouriteSecurityQuote {
  securityId: string;
  symbol: string;
  name: string;
  currencyCode: string;
  currentPrice: number | null;
  previousPrice: number | null;
  /**
   * The day's move, or `null` when the stored prices describe no current daily
   * move (fewer than two closes, or a newest close that is no longer the
   * current session). Never 0 for those: a security that held its price is a
   * different fact from one nobody has a move for.
   */
  dailyChange: number | null;
  dailyChangePercent: number | null;
  /** The session the change is for, or `null` when there is no change. */
  priceDate: string | null;
}

export interface InvestmentTransactionPaginationInfo {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
}

export interface PaginatedInvestmentTransactions {
  data: InvestmentTransaction[];
  pagination: InvestmentTransactionPaginationInfo;
  /**
   * How the server read the search string, term by term; present only when a
   * search was sent. Optional, so an older backend reads as "nothing to show".
   */
  searchInterpretation?: SearchInterpretation;
}

/**
 * What a brokerage register's filter pickers offer: the actions and symbols its
 * own rows use -- the actions in the vocabulary's order, the symbols
 * alphabetical.
 *
 * A household brokerage uses four of the twenty-odd actions, so offering all of
 * them to narrow a handful of rows is a list to read rather than a filter. The
 * symbols answer a sharper question than length: built from current holdings,
 * the picker omitted every position sold in full, whose trades are exactly what
 * somebody filtering by symbol tends to be looking for.
 */
export interface InvestmentRegisterFilterOptions {
  actions: string[];
  symbols: string[];
  /**
   * Each security the rows trade, with its name, sorted by symbol and then
   * name: what the Symbol picker offers and narrows by id. Absent from an
   * older backend.
   */
  securities?: InvestmentRegisterFilterSecurity[];
}

/** A security the brokerage register's Symbol picker offers. */
export interface InvestmentRegisterFilterSecurity {
  id: string;
  symbol: string;
  name: string;
}

export interface RealizedGainEntry {
  transactionId: string;
  transactionDate: string;
  accountId: string;
  accountName: string | null;
  accountCurrencyCode: string | null;
  securityId: string;
  symbol: string | null;
  securityName: string | null;
  securityCurrencyCode: string | null;
  /**
   * The row that realized the gain. A RETURN_OF_CAPITAL realizes what it paid
   * beyond the cost basis with no shares sold, so its `quantity` and `price`
   * are 0 and mean nothing (issue #1800).
   */
  action: InvestmentAction;
  quantity: number;
  price: number;
  commission: number;
  proceeds: number;
  /**
   * `null` when the position held shares of unknown cost (added with no price,
   * or an unpriced acquisition): what was sold cost an unknown amount, so the
   * gain is unknown too. The proceeds stay known.
   */
  costBasis: number | null;
  realizedGain: number | null;
  /**
   * Why `costBasis` and `realizedGain` are null: the basis holds a lot of
   * unknown cost, or amounts in two currencies that could not be converted
   * (`mixed_basis_currency`). `null` when they are figures.
   */
  basisGap?: string | null;
  /**
   * The same disposal in the reader's reporting currency, from the server's
   * fold with every position in it: proceeds at the sale's own rate or date,
   * the basis at each purchase's (issue #2106). Null where unknown.
   */
  inReportingCurrency?: {
    currency: string;
    proceeds: number | null;
    costBasis: number | null;
    realizedGain: number | null;
    /** `"USD->CAD"` for each rate the server could not resolve for this sale. */
    missingRatePairs?: string[];
  };
}

/**
 * Per-(account, security, month) capital gain entry combining realized SELL
 * gains with the unrealized mark-to-market change on the position. All values
 * are in the holding account's currency.
 */
type CapitalGainExactSums = Record<
  'startValue' | 'endValue' | 'totalCapitalGain',
  SerializedFxSubtotal | null
>;

export interface CapitalGainEntry {
  month: string;
  accountId: string;
  accountName: string | null;
  accountCurrencyCode: string | null;
  securityId: string;
  symbol: string | null;
  securityName: string | null;
  securityCurrencyCode: string | null;
  startQuantity: number;
  endQuantity: number;
  /**
   * Period-boundary market values in the account's currency, and the gains
   * derived from them. `null` when the security's currency could not be
   * converted into the account's: the value at each boundary is unknown, so a
   * gain measured between them is too -- never 0, never the native amount
   * relabelled. `buys`, `sells` and `realizedGain` stay known: they come from
   * the exchange rate stored on each transaction.
   */
  startValue: number | null;
  endValue: number | null;
  buys: number;
  sells: number;
  /**
   * `null` when the gain rests on a basis carrying an unpriced acquisition:
   * unknown, never the proceeds measured against a zero basis.
   */
  realizedGain: number | null;
  /** False when a disposal this period drew on a basis of unknown cost. Read as `=== false`. */
  realizedGainComplete?: boolean;
  /** The gains that are known, when `realizedGainComplete` is false. */
  realizedGainKnownSubtotal?: number | null;
  unrealizedGain: number | null;
  totalCapitalGain: number | null;
  /** Unrounded period figures for reports that sum several positions. */
  exactSums?: CapitalGainExactSums;
  /**
   * The same figures in the reader's reporting currency, from the server's
   * fold in that currency: each boundary at its own date's rate, each flow at
   * its own, and the realized gain each sale's as Realized Gains states it
   * (issues #2106, #2130). Null where unknown.
   */
  inReportingCurrency?: {
    currency: string;
    startValue: number | null;
    endValue: number | null;
    realizedGain: number | null;
    realizedGainKnownSubtotal: number | null;
    unrealizedGain: number | null;
    totalCapitalGain: number | null;
    exactSums?: CapitalGainExactSums;
  };
}

// --- Performance comparison (Security Performance report) -------------------
//
// The wire shape of `GET /investments/performance/comparison`. Several of these
// fields exist only to make a refusal visible, so dropping one turns a stated
// gap into a silent zero -- `docs/security-benchmark-comparison.md` is the
// contract, and `backend/src/securities/performance-comparison.types.ts` is the
// half of it these mirror.

/** Whether a plotted line is one of the user's instruments or a benchmark. */
export type PerformanceSeriesKind = 'SECURITY' | 'INDEX';

/** Which price series answered, decided once per instrument. */
export type PerformanceBasis = 'ADJUSTED' | 'RAW';

/** Why an instrument the user selected is not drawn. */
export type PerformanceExclusionReason =
  | 'NO_PRICE_HISTORY'
  | 'NO_PRICE_AT_WINDOW_START'
  | 'NON_POSITIVE_BASE'
  | 'SINGLE_OBSERVATION';

export interface PerformanceSeriesRef {
  /** `sec:<uuid>` or `idx:<code>`; also the key inside `values` and `totals`. */
  key: string;
  kind: PerformanceSeriesKind;
  id: string;
  label: string;
  name: string;
  /**
   * The currency the underlying closes are quoted in. Nothing is converted, so
   * this is not the currency of the percentage -- it is what tells the reader
   * which market's money the line was measured in.
   */
  currencyCode: string;
  basis: PerformanceBasis;
}

export interface PerformanceExclusion {
  key: string;
  kind: PerformanceSeriesKind;
  id: string;
  label: string;
  reason: PerformanceExclusionReason;
}

export interface PerformanceGap {
  key: string;
  from: string;
  to: string;
}

export interface PerformancePoint {
  date: string;
  /** Percent return since the window start; null where it is not known. */
  values: Record<string, number | null>;
}

export interface PerformanceComparison {
  window: { start: string; end: string };
  sampling: 'day' | 'week' | 'month';
  series: PerformanceSeriesRef[];
  points: PerformancePoint[];
  /** Return over the whole window; null where the series does not reach its end. */
  totals: Record<string, number | null>;
  gaps: PerformanceGap[];
  excluded: PerformanceExclusion[];
  status: 'complete' | 'incomplete';
}

/** Where an index's stored history begins and ends. */
export interface MarketIndexCoverage {
  earliestDate: string | null;
  latestDate: string | null;
}

/** A benchmark the report can overlay, with what we actually hold for it. */
export interface MarketIndex {
  code: string;
  yahooSymbol: string;
  defaultName: string;
  currencyCode: string;
  region: 'NORTH_AMERICA' | 'EUROPE' | 'ASIA_PACIFIC' | 'AFRICA_MIDDLE_EAST' | 'LATIN_AMERICA';
  /** Exchanges this index is the natural benchmark for. */
  exchanges: string[];
  coverage: MarketIndexCoverage;
}

/**
 * Why a day's market movement could not be reported.
 *
 * `notTradingDay` is a THIRD state, not a kind of unknown: nothing happened, the
 * cell is blank, and there is nothing for the reader to fix. Every other reason
 * shows the unknown marker and names a repair, and the two renderings never
 * overlap.
 */
export type DailyMovementReason =
  | 'notTradingDay'
  | 'unpricedHolding'
  | 'missingRate'
  | 'flowIncomplete'
  | 'cashIncomplete'
  | 'noPriorValue'
  | 'zeroBaseline';

/** One day of GET /portfolio/daily-movements. */
export interface DailyMovementPoint {
  date: string;
  isTradingDay: boolean;
  /**
   * The day's market movement in the response's currency. Also non-null on a
   * `zeroBaseline` day, where the money moved is known and only the percentage
   * is not; the cell still renders blank, because it reads `complete`.
   */
  movement: number | null;
  movementPercent: number | null;
  /** Render the cell from THIS, never by re-deriving the reasons. */
  complete: boolean;
  reasons: DailyMovementReason[];
}

export interface DailyMovementsResponse {
  currencyCode: string;
  /** The server's financial today; nothing after it was evaluated. */
  today: string;
  days: DailyMovementPoint[];
}

/** One security's contribution to a day's movement. */
export interface SecurityDayMove {
  securityId: string;
  symbol: string;
  name: string;
  /** The security's own currency, which the prices below are in. */
  currencyCode: string;
  quantity: number;
  close: number;
  previousClose: number;
  /** The date the previous close was struck on, which need not be the day before. */
  previousCloseDate: string;
  /** `close - previousClose`, in the security's currency, at price precision. */
  priceChange: number;
  changePercent: number | null;
  /** The money it moved, in the reporting currency; null when no rate was known. */
  change: number | null;
}

/** GET /portfolio/daily-movements/detail: one day, broken down by security. */
export interface DailyMovementDetailResponse {
  date: string;
  currencyCode: string;
  movement: number | null;
  movementPercent: number | null;
  complete: boolean;
  reasons: DailyMovementReason[];
  /** Already sorted by the money each row moved, largest first. Do not re-sort. */
  gains: SecurityDayMove[];
  losses: SecurityDayMove[];
  unchangedCount: number;
  /**
   * The part of the day's move no per-security close explains: a dividend, a
   * position first priced that day, cash interest. `null` when any component is
   * unknown, so a popup that shows it can be trusted to reconcile.
   */
  remainder: number | null;
}
