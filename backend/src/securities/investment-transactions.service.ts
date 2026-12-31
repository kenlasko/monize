import {
  HttpException,
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  Logger,
  Inject,
  forwardRef,
} from "@nestjs/common";
import {
  beginBondWriteGuard,
  BondWriteGuard,
  createBondWriteGuard,
} from "../bonds/bond-write-guard";
import {
  programOfSecurity,
  resolveTransactionSeries,
  seriesCodeOf,
} from "../bonds/bond-series-resolver";
import { BondHoldingsService } from "../bonds/bond-holdings.service";
import {
  applyRedemptionSplit,
  FilledRedemption,
} from "./bond-redemption-fill.util";
import { tr } from "../i18n/translate";
import { DataSource, EntityManager } from "typeorm";
import { getActiveScopedManager, withScopedDb } from "../common/db/scoped-db";
import {
  lockTransactionRow,
  lockTransactionRows,
  lockInvestmentTransactionRow,
  lockHoldingScope,
  LockedInvestmentTransactionRow,
} from "../common/db/locks";
import { lockUnchangedInvestmentRow } from "./investment-row-lock.util";
import {
  hideUnreadableFundingAccounts,
  missingLinkedHalves,
} from "./investment-scope.util";
import {
  applyVoidTransitionToMirrorLeg,
  assertInvestmentCashLegsNotSplit,
  assertMirrorLegVoidTransitionMutable,
} from "../transactions/void-status-transition.util";
import { assertStatusChangeAccountsOpen } from "../transactions/closed-account-status.util";
import { beginClosedLedgerGuard } from "./closed-ledger-guard";
import { assertReconciledRowsMutable } from "../transactions/reconciled-lock.util";
import { investmentRowHasEffect } from "./investment-row-effects.util";
import { resolveInvestmentCashLegText } from "./investment-cash-payee.util";
import { isDescriptionCashPayeeEnabled } from "./investment-cash-payee-preference";
import { attachInvestmentRowCurrencies } from "./investment-transaction-currencies.util";
import {
  InvestmentTransaction,
  InvestmentAction,
} from "./entities/investment-transaction.entity";
import { Security } from "./entities/security.entity";
import {
  actionRequiresSecurity,
  applyActionToQuantity,
  baseInvestmentAction,
  incomeKind,
  INVESTMENT_REPLAY_ORDER,
  investmentIncomeAmount,
  isBasisAdjustment,
  isExerciseOrAssignment,
  isExerciseStockLeg,
  storedShareAdditionPrice,
} from "./investment-replay.util";
import {
  disposalCashAmount,
  isAccruedInterestCompanion,
  supportsAccruedInterest,
} from "./accrued-interest.util";
import { CreateInvestmentTransactionDto } from "./dto/create-investment-transaction.dto";
import { UpdateInvestmentTransactionDto } from "./dto/update-investment-transaction.dto";
import { TransferSecurityDto } from "./dto/transfer-security.dto";
import { AccountsService } from "../accounts/accounts.service";
import { TransactionsService } from "../transactions/transactions.service";
import {
  applyInvestmentSearch,
  SearchInterpretation,
  searchInterpretation,
} from "../transactions/apply-transaction-search";
import { HoldingsService, HoldingScope } from "./holdings.service";
import {
  PortfolioCalculationService,
  RealizedGainEntry,
  CapitalGainEntry,
} from "./portfolio-calculation.service";
import { SecuritiesService } from "./securities.service";
import {
  assertSecuritiesActiveIn,
  assertSecurityActive,
} from "./inactive-security.util";
import { SecurityPriceService } from "./security-price.service";
import { NetWorthService } from "../net-worth/net-worth.service";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import { resolveUserDefaultCurrency } from "../common/default-currency.util";
import { roundFxRate } from "../common/fx-entry.util";
import { attachSplitParentAccounts } from "./split-parent-account.util";
import { attachInvestmentRowReportingRates } from "./investment-row-reporting-rates";
import { CurrenciesService } from "../currencies/currencies.service";
import {
  FIAT_MONEY_DECIMALS,
  MONEY_SCALE,
  moneyUnits,
  roundToDecimals,
  roundMoney,
  sumMoney,
} from "../common/round.util";
import { stripHtml } from "../common/sanitization.util";
import {
  BulkCreateResult,
  BulkCreateSkip,
  bulkSkipReason,
} from "../common/bulk-create.types";
import {
  buildPaginationMeta,
  clampPagination,
  PaginatedResult,
} from "../common/dto/pagination-query.dto";
import {
  Transaction,
  TransactionStatus,
} from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import { SplitKind } from "../transactions/entities/split-kind.enum";
import { Account, AccountSubType } from "../accounts/entities/account.entity";
import { isTransactionInFuture, todayYMD } from "../common/date-utils";
import { deletionBalanceEffect } from "../common/deletion-balance.util";
import { ActionHistoryService } from "../action-history/action-history.service";
import {
  computeInvestmentCashImpact,
  investmentSplitCashAmount,
  isInvestmentActionAllowedInSplit,
} from "./cash-impact.util";
import {
  INVESTMENT_PRICE_DECIMALS,
  resolveEditedInvestmentAmounts,
  resolveInvestmentAmounts,
} from "./investment-amount.util";
import {
  assertChargesWithinGross,
  ChargeLineInput,
  ChargePlan,
  ChargeRefusalFormat,
  investmentGrossAmount,
  resolveChargePlan,
  resolveIncomeCategoryId,
  StoredChargeLine,
} from "./investment-charges.util";
import {
  investmentChargePreviewFields,
  investmentChargeWriteFields,
  InvestmentChargePreviewLine,
  nameInvestmentChargePreview,
  resolveToolInvestmentCharges,
  ToolChargeLineInput,
} from "./investment-tool-charges";
import {
  attachInvestmentCharges,
  chargeRefusalFormatFor,
  fitInvestmentCategories,
  InvestmentChargeView,
  loadStoredChargeLines,
  writeInvestmentCharges,
} from "./investment-charge-lines";
import { InvestmentChargeKind } from "./entities/investment-transaction-charge.entity";
import {
  AiActionPreviewRow,
  BatchUpdateInvestmentTransactionRow,
  BatchDeleteInvestmentTransactionRow,
  BondRedemptionSplitPreview,
} from "../ai/actions/ai-action.types";
import {
  applyInvestmentRegisterOrder,
  DEFAULT_INVESTMENT_TRANSACTION_SORT,
  InvestmentTransactionSort,
} from "./investment-register-order";
import {
  isExpirationAction,
  resolveExpirationWrite,
} from "./option-expiration-write";
import {
  assertExercisePairEdit,
  assertExerciseRequestExtras,
  assertSameExercise,
  ExerciseWrite,
  resolveExerciseWrite,
} from "./option-exercise-write";
import { exerciseLegAccountIds } from "./option-exercise-basis";
import {
  assertBasisAdjustmentAction,
  assertBasisAdjustmentRestorable,
  basisAdjustmentPreviewFields,
  type BasisAdjustmentFigures,
  type BasisAdjustmentStatement,
  basisAdjustmentWriteFields,
  resolveBasisAdjustmentWrite,
  resolveEditedBasisAdjustment,
  statesBasisAdjustment,
} from "./basis-adjustment-write";
import {
  assertOptionEventSecurity,
  employeeExerciseEditLocked,
  findEmployeeExerciseGroup,
} from "./employee-option-write";
import { keptPriceCurrency, RecordedPrice } from "./trade-price-currency.util";
import { beginGrantExerciseGuard } from "./employee-option-over-exercise";

export type LlmInvestmentTxGroupBy = "account" | "date" | "security" | "action";

/** A security the register's Symbol picker offers. */
export interface RegisterFilterSecurity {
  id: string;
  symbol: string;
  name: string;
}

/** What the investment register's filter can be narrowed by. */
export interface RegisterFilterOptions {
  actions: InvestmentAction[];
  /** Kept for a client that predates `securities`. */
  symbols: string[];
  securities: RegisterFilterSecurity[];
}

/** The register's filters beyond the positional ones of `findAll`. */
export interface RegisterNarrowing {
  /** Rows of any of these securities. */
  securityIds?: string[];
  /** The search box's string, read by `applyInvestmentSearch`. */
  search?: string;
}

export type LlmCapitalGainsGroupBy = "month" | "security" | "account";

export interface LlmCapitalGainsEntry {
  month: string | null;
  accountName: string | null;
  symbol: string | null;
  securityName: string | null;
  /** The reader's default currency: every figure is converted into it. */
  currency: string;
  /**
   * `null` when any row folded into this entry had an unknown boundary value --
   * a security whose currency could not be converted into its account's. An
   * unknown component makes the sum unknown; the partial sum is not returned
   * under a field a caller would read as complete
   * (docs/financial-calculation-contract.md section 1). `realizedGain` is
   * `null` when a folded row's realized gain rests on a basis carrying an
   * unpriced acquisition -- a gain against an unknown basis is unknown.
   */
  startValue: number | null;
  endValue: number | null;
  realizedGain: number | null;
  /** False when `realizedGain` is null for want of a basis. Read as `=== false`. */
  realizedGainComplete: boolean;
  /** The gains that are known, when `realizedGainComplete` is false; otherwise null. */
  realizedGainKnownSubtotal: number | null;
  unrealizedGain: number | null;
  totalCapitalGain: number | null;
}

export interface LlmCapitalGainsResult {
  startDate: string;
  endDate: string;
  totals: {
    /** `null` when any row's realized gain rests on an unknown basis. */
    realizedGain: number | null;
    realizedGainComplete: boolean;
    /** The gains that are known, when `realizedGainComplete` is false; otherwise null. */
    realizedGainKnownSubtotal: number | null;
    /** The currency every total is in (the reader's default). */
    currency: string;
    /** False when a pair had no rate; the affected figures are null. Read as `=== false`. */
    fxComplete: boolean;
    /** `"USD->CAD"` for each pair with no rate; empty when `fxComplete`. */
    missingRatePairs: string[];
    /**
     * `null` when any row in the window had an unconvertible boundary value.
     * A total that silently omitted those rows would read as complete.
     */
    unrealizedGain: number | null;
    totalCapitalGain: number | null;
  };
  groupedBy: LlmCapitalGainsGroupBy;
  entries: LlmCapitalGainsEntry[];
  entryCount: number;
  truncatedEntryList: boolean;
}

/** The currency a row's income is in: the security's, else the account's. */
function llmIncomeCurrency(row: InvestmentTransaction): string | null {
  return row.security?.currencyCode ?? row.account?.currencyCode ?? null;
}

/** Adds a row's income, in ten-thousandths, under the currency it is in. */
function addIncomeScaled(
  byCurrency: Map<string, number>,
  row: InvestmentTransaction,
): void {
  const scaled = moneyUnits(investmentIncomeAmount(row), FIAT_MONEY_DECIMALS);
  if (scaled === 0) return;
  const currency = llmIncomeCurrency(row) ?? "";
  byCurrency.set(currency, (byCurrency.get(currency) ?? 0) + scaled);
}

function incomeByCurrencyOf(
  scaledByCurrency: Map<string, number>,
): Record<string, number> {
  return Object.fromEntries(
    [...scaledByCurrency.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([currency, scaled]) => [currency, roundMoney(scaled / 10000)]),
  );
}

/** Rows whose charge lines one statement reads for the LLM list. */
const LLM_CHARGE_LOOKUP_CHUNK = 1000;

/** A row's charge lines, under the currency they are in (the row's commission's). */
interface LlmChargeRow {
  currency: string;
  lines: readonly InvestmentChargeView[];
}

function llmChargeRow(row: InvestmentTransaction): LlmChargeRow {
  return { currency: llmIncomeCurrency(row) ?? "", lines: row.charges ?? [] };
}

/**
 * `LlmChargeSubtotals` of these rows: each kind summed per currency, exactly,
 * never across currencies, as `incomeByCurrency` is.
 */
function chargeSubtotalsOf(rows: readonly LlmChargeRow[]): LlmChargeSubtotals {
  const of = (kind: InvestmentChargeKind): Record<string, number> => {
    const byCurrency = new Map<string, number[]>();
    for (const row of rows) {
      for (const line of row.lines) {
        if (line.kind !== kind) continue;
        const amounts = byCurrency.get(row.currency) ?? [];
        amounts.push(Number(line.amount));
        byCurrency.set(row.currency, amounts);
      }
    }
    return Object.fromEntries(
      [...byCurrency.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        // At the lines' own scale: a coin's fee carries up to eight places,
        // which four would round away.
        .map(([currency, amounts]) => [
          currency,
          sumMoney(amounts, MONEY_SCALE),
        ]),
    );
  };
  return {
    feesByCurrency: of(InvestmentChargeKind.FEE),
    taxesByCurrency: of(InvestmentChargeKind.TAX),
  };
}

export interface LlmInvestmentTxRow {
  /**
   * The row's id: what `manage_investment_transactions` takes back as
   * `transactionId` to update or delete it, on both the assistant and MCP.
   */
  id: string;
  transactionDate: string;
  action: string;
  accountName: string | null;
  symbol: string | null;
  securityName: string | null;
  quantity: number | null;
  price: number | null;
  commission: number;
  totalAmount: number;
  /**
   * ADJUST_COST_BASIS only: the signed change of the holding's total cost, in
   * `chargeCurrency` (the security's); absent on every other row.
   */
  basisAdjustment?: number;
  /**
   * The dividend, interest or capital-gain distribution this row records, paid
   * in cash or reinvested in shares; 0 for a row that records none. A reinvest
   * created in the app stores no total, so this is where its distribution shows.
   */
  incomeAmount: number;
  /** The currency `incomeAmount` is in: the security's, else the account's. */
  incomeCurrency: string | null;
  currency: string | null;
  description: string | null;
  /**
   * A VOID row is listed so the model can see the record exists, but it moved
   * no money or shares and is excluded from every total and group sum.
   */
  status: string;
  /** The row's fees and taxes; `commission` is their sum (INV-CHARGE-001). */
  charges: LlmInvestmentChargeLine[];
  /**
   * The currency `charges`, `commission` and `grossAmount` are in: the
   * security's, else the account's (`currency` is the account's).
   */
  chargeCurrency: string | null;
  /** A distribution's Income category, by name; null for none. */
  incomeCategoryName: string | null;
  /** A cash distribution's gross, `totalAmount + commission`; null for any other action. */
  grossAmount: number | null;
}

export interface LlmInvestmentChargeLine {
  kind: string;
  amount: number;
  categoryName: string | null;
  memo: string | null;
}

/**
 * The FEE and the TAX lines of some rows, summed apart and per the currency
 * they are in (the security's, else the account's), never across currencies.
 * A commission held in no line (a file's rebate, or a legacy figure on an
 * action that takes none) is in `totalCommission` and in neither of these.
 */
export interface LlmChargeSubtotals {
  feesByCurrency: Record<string, number>;
  taxesByCurrency: Record<string, number>;
}

export interface LlmInvestmentTxGroup extends LlmChargeSubtotals {
  key: string;
  transactionCount: number;
  totalQuantity: number;
  totalAmount: number;
  totalCommission: number;
  /** The rows' `incomeAmount`, summed per `incomeCurrency`. */
  incomeByCurrency: Record<string, number>;
}

export interface LlmInvestmentTransactionsResult extends LlmChargeSubtotals {
  transactionCount: number;
  totalAmount: number;
  totalCommission: number;
  /**
   * Dividends, interest and capital-gain distributions, cash and reinvested,
   * summed per currency they are in. Never added across currencies: nothing
   * here is converted, so a single figure would be in no currency at all.
   */
  incomeByCurrency: Record<string, number>;
  totalQuantity: number;
  actionCounts: Record<string, number>;
  groupedBy: LlmInvestmentTxGroupBy | null;
  groups: LlmInvestmentTxGroup[] | null;
  transactions: LlmInvestmentTxRow[];
  truncatedTransactionList: boolean;
}

/** One account a security has been transacted in (including closed ones). */
export interface SecurityHistoryAccount {
  accountId: string;
  accountName: string;
  isClosed: boolean;
  /** Exact (un-snapped) current share balance in this account. */
  currentQuantity: number;
}

/** A single transaction in a security's history, with running share balances. */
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
   * The signed change an ADJUST_COST_BASIS row makes to the position's cost
   * basis, in the security's currency; null on every other row.
   */
  basisAdjustment: number | null;
  description: string | null;
  /** The other leg of a security transfer; null when this row has none. */
  linkedTransactionId: string | null;
  /** A VOID row is listed but moved no shares; the running balances skip it. */
  status: TransactionStatus;
  /** Running share balance within this transaction's own account. */
  runningQuantityAccount: number;
  /** Running share balance across all accounts the security is held in. */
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
  /** Exact (un-snapped) total current shares across all accounts. */
  currentQuantityAll: number;
}

/**
 * Resolved, validated preview of a proposed investment transaction -- the
 * dry-run shape shared by the AI Assistant confirmation flow and the MCP
 * `create_investment_transaction` tool. Mirrors exactly what `create()` would
 * persist: quantities/prices/commission are rounded to their column scale, the
 * total and exchange rate use the same math as the real write, and the cash
 * fields describe the linked cash movement so a confirmation card can show it.
 */
export interface CreateInvestmentTransactionPreview extends BasisAdjustmentFigures {
  accountId: string;
  accountName: string;
  accountCurrency: string;
  action: InvestmentAction;
  transactionDate: string;
  securityId: string | null;
  symbol: string | null;
  securityName: string | null;
  securityCurrency: string | null;
  quantity: number | null;
  price: number | null;
  commission: number;
  /** Accrued interest riding on the same cash movement (REDEEM only). */
  accruedInterest: number;
  /** Magnitude of the transaction in the security's currency (stored totalAmount). */
  totalAmount: number;
  /** Rate converting the security's currency into the cash account's currency. */
  exchangeRate: number;
  fundingAccountId: string | null;
  /**
   * Account whose cash balance moves (an explicit funding account, or the
   * brokerage's linked cash sleeve). Null when the action moves no cash.
   */
  cashAccountName: string | null;
  cashCurrency: string | null;
  /** Signed cash impact in the cash account's currency (negative = cash out). */
  cashAmount: number | null;
  description: string | null;
  /**
   * The bond series of a program-linked security as it will be stored
   * (INV-BOND-007): the one given, or inferred from the date; null otherwise.
   */
  bondInstrumentId: string | null;
  /** Its code (`EDO1036`), for the confirmation card. */
  bondSeriesCode: string | null;
  /**
   * REDEEM of a bond-linked security: what the redemption pays, split into
   * principal and interest, and where the row's price and accrued interest came
   * from (INV-BOND-009). Null for any other row, or when the caller stated both
   * figures and the split could not be worked out.
   */
  redemptionSplit: BondRedemptionSplitPreview | null;
  /**
   * The charge lines the commit will write, in order, or `null` when it leaves
   * the row's stored lines as they are. `commission` above is their sum, by
   * the resolution the commit uses (`resolveChargePlan`).
   */
  charges: ChargePlan["lines"];
  /** The income category the row will hold; null for none. */
  incomeCategoryId: string | null;
  /**
   * What a cash distribution pays before its charges, `totalAmount +
   * commission`; `null` for every other action (INV-CHARGE-002).
   */
  grossAmount: number | null;
  /**
   * The lines the row will hold once the commit is written, the stored ones
   * when it leaves them alone, each with its category's name: what the
   * confirmation card shows (spec section 13).
   */
  chargeLines: InvestmentChargePreviewLine[];
  /** The name of `incomeCategoryId`; null for none. */
  incomeCategoryName: string | null;
  /**
   * The `charges` the commit states, present only when this request stated
   * lines: the lines as resolved above. Absent, the commit states only
   * `commission` and resolves it against the row's lines exactly as this
   * preview did (spec 7.2), so a line the request did not mention keeps its
   * review marker.
   */
  statedCharges?: ChargeLineInput[];
  /** The income category the commit states, present only when this request named one or cleared it. */
  statedIncomeCategoryId?: string | null;
  /**
   * EXERCISE and ASSIGNMENT only: the investment account the stock trade
   * settles in, which the commit states; absent for every other action. The
   * card's cash, commission and total are the stock trade's
   * (docs/specs/stock-options.md section 6.3).
   */
  settlementAccountId?: string;
  /** Its name, for the card. */
  settlementAccountName?: string;
}

/**
 * Resolved preview of an edit to an existing investment transaction. Carries
 * the full resulting state (computed exactly like a create) plus the id being
 * edited, so the confirmation card matches the create flow and the signed
 * descriptor can apply an idempotent overwrite.
 */
export interface UpdateInvestmentTransactionPreview extends CreateInvestmentTransactionPreview {
  transactionId: string;
}

/**
 * One create row for the unified `manage_investment_transactions` tool, carrying
 * NAMES (resolved internally) so neither tool surface has to look up account or
 * security IDs first.
 */
export interface InvestmentCreateRowInput extends BasisAdjustmentStatement {
  accountName: string;
  action: InvestmentAction;
  date: string;
  securityQuery?: string;
  quantity?: number;
  price?: number;
  commission?: number;
  /** REDEEM only; recorded as the linked INTEREST companion. */
  accruedInterest?: number;
  fundingAccountName?: string;
  /** EXERCISE / ASSIGNMENT: the investment account the stock settles in, by name. */
  settlementAccountName?: string;
  /** Optional FX rate (security currency -> cash currency) to pin the cash posting. */
  exchangeRate?: number;
  description?: string;
  /** The bond series of a program-linked security: its code (`EDO1036`) or id. */
  bondSeriesCode?: string;
  /** The row's fees and taxes, each category by name or id; see `resolveToolInvestmentCharges`. */
  charges?: ToolChargeLineInput[];
  /** A distribution's Income category, by name or id. */
  incomeCategory?: string | null;
}

/** One edit row for `manage_investment_transactions` (id + optional fields). */
export interface InvestmentUpdateRowInput extends BasisAdjustmentStatement {
  transactionId: string;
  action?: InvestmentAction;
  date?: string;
  securityQuery?: string;
  quantity?: number;
  price?: number;
  commission?: number;
  /** REDEEM only; recorded as the linked INTEREST companion. */
  accruedInterest?: number;
  /** Optional FX rate (security currency -> cash currency) to pin the cash posting. */
  exchangeRate?: number;
  description?: string;
  /** The bond series of a program-linked security: its code (`EDO1036`) or id. */
  bondSeriesCode?: string;
  /** Replaces the row's fees and taxes; `[]` removes them. Each category by name or id. */
  charges?: ToolChargeLineInput[];
  /** A distribution's Income category, by name or id; `null` clears it. */
  incomeCategory?: string | null;
}

/**
 * Bulk preview of investment creates: the resolved previews that will be
 * created (`okPreviews`, mapped into the signed descriptor in order) plus the
 * full display table (`previewRows`, every row valid or flagged) and the
 * best-effort `skipped` reasons.
 */
export interface PrepareInvestmentCreateBulkResult {
  okPreviews: CreateInvestmentTransactionPreview[];
  okIndex: number[];
  previewRows: AiActionPreviewRow[];
  skipped: BulkCreateSkip[];
}

/** Bulk preview of investment edits mapped to batch rows + a display table. */
export interface PrepareInvestmentUpdateBulkResult {
  okRows: BatchUpdateInvestmentTransactionRow[];
  okIndex: number[];
  previewRows: AiActionPreviewRow[];
  skipped: BulkCreateSkip[];
}

/** Bulk preview of investment deletions mapped to batch rows + a display table. */
export interface PrepareInvestmentDeleteBulkResult {
  okRows: BatchDeleteInvestmentTransactionRow[];
  okIndex: number[];
  previewRows: AiActionPreviewRow[];
  skipped: BulkCreateSkip[];
}

/** Display-only preview of a proposed investment-transaction deletion. */
export interface DeleteInvestmentTransactionPreview {
  transactionId: string;
  accountName: string;
  action: InvestmentAction;
  transactionDate: string;
  symbol: string | null;
  securityName: string | null;
  securityCurrency: string | null;
  quantity: number | null;
  price: number | null;
  commission: number;
  totalAmount: number;
  /** ADJUST_COST_BASIS only: the signed change the deletion takes back. */
  basisAdjustment?: number;
  description: string | null;
}

/**
 * Whether an edit leaves the bond series of a row alone: it names none that
 * differs from the stored one (a form resends the stored value on every save)
 * and changes nothing the series depends on -- the security, the action, the
 * date. Then the stored value is kept as it is, NULL included, and never
 * inferred or refused (INV-BOND-007).
 */
function keepsStoredSeries(
  stored: {
    securityId: string | null;
    action: string;
    transactionDate: string;
    bondInstrumentId: string | null;
  },
  dto: {
    securityId?: string | null;
    action?: string;
    transactionDate?: string;
    bondInstrumentId?: string | null;
  },
): boolean {
  const same = (a: string | null | undefined, b: string | null | undefined) =>
    (a ?? null)?.toLowerCase() === (b ?? null)?.toLowerCase();
  return (
    (dto.bondInstrumentId === undefined ||
      same(dto.bondInstrumentId, stored.bondInstrumentId)) &&
    (dto.securityId === undefined || same(dto.securityId, stored.securityId)) &&
    (dto.action === undefined || dto.action === stored.action) &&
    (dto.transactionDate === undefined ||
      String(dto.transactionDate).slice(0, 10) ===
        String(stored.transactionDate).slice(0, 10))
  );
}

@Injectable()
export class InvestmentTransactionsService {
  private readonly logger = new Logger(InvestmentTransactionsService.name);

  constructor(
    private dataSource: DataSource,
    @Inject(forwardRef(() => AccountsService))
    private accountsService: AccountsService,
    @Inject(forwardRef(() => TransactionsService))
    private transactionsService: TransactionsService,
    // forwardRef: HoldingsService sits on a require cycle back to this file, so
    // its reflected parameter type is `undefined` under some load orders --
    // see `src/module-graph.spec.ts`.
    @Inject(forwardRef(() => HoldingsService))
    private holdingsService: HoldingsService,
    private portfolioCalculationService: PortfolioCalculationService,
    private securitiesService: SecuritiesService,
    private securityPriceService: SecurityPriceService,
    private netWorthService: NetWorthService,
    private actionHistoryService: ActionHistoryService,
    private exchangeRateService: ExchangeRateService,
    private currenciesService: CurrenciesService,
    private bondHoldingsService: BondHoldingsService,
  ) {}

  /**
   * Actions whose cost basis *is* the price they carry.
   *
   * For these an omitted price is not a free purchase, it is a missing fact,
   * and the two must not be stored as the same thing. `price` is nullable
   * precisely so the replay can tell them apart -- but `create` collapsed the
   * distinction on the way in (`createDto.price ?? 0`), so by the time the
   * replay looked there was nothing left to distinguish: the units joined the
   * position, no cost joined the basis, the quantity reconciliation passed
   * because the units did add up, and an incomplete import came out as a
   * confident gain and a confident tax bill.
   *
   * `ADD_SHARES` is the action for units arriving without a cost, and it says
   * so: the replay marks the basis unknown rather than guessing. `TRANSFER_IN`
   * carries its basis from the paired `TRANSFER_OUT`, not from a price of its
   * own. Neither belongs here.
   */
  private static readonly PRICED_ACQUISITIONS: ReadonlySet<InvestmentAction> =
    new Set(
      Object.values(InvestmentAction).filter((action) =>
        [InvestmentAction.BUY, InvestmentAction.REINVEST].includes(
          baseInvestmentAction(action) as InvestmentAction,
        ),
      ),
    );

  /** The actions whose row writes a transaction-derived price, refinements included. */
  private static readonly PRICE_ACTIONS: ReadonlySet<InvestmentAction> =
    new Set(
      Object.values(InvestmentAction).filter((action) =>
        [
          InvestmentAction.BUY,
          InvestmentAction.SELL,
          InvestmentAction.REINVEST,
          InvestmentAction.TRANSFER_IN,
          InvestmentAction.TRANSFER_OUT,
        ].includes(baseInvestmentAction(action) as InvestmentAction),
      ),
    );

  /**
   * Trigger net worth recalc for the given account and its linked cash account.
   * Investment transactions affect both the brokerage (holdings) and the linked
   * cash account (cash balance), so both need their snapshots updated.
   */
  triggerRecalcWithCashAccount(
    accountId: string,
    userId: string,
    fundingAccountId?: string | null,
  ): void {
    this.netWorthService.triggerDebouncedRecalc(accountId, userId);

    if (fundingAccountId) {
      this.netWorthService.triggerDebouncedRecalc(fundingAccountId, userId);
    } else {
      this.accountsService
        .findOne(userId, accountId)
        .then((account) => {
          if (
            account.accountSubType === AccountSubType.INVESTMENT_BROKERAGE &&
            account.linkedAccountId
          ) {
            this.netWorthService.triggerDebouncedRecalc(
              account.linkedAccountId,
              userId,
            );
          }
        })
        .catch((err) =>
          this.logger.warn(
            `Failed to trigger cash account recalc for ${accountId}: ${err.message}`,
          ),
        );
    }
  }

  /**
   * The account an investment's cash actually lands in: the explicit funding
   * account when one is named, otherwise the brokerage's linked cash account
   * (or the account itself when it is not a linked brokerage).
   *
   * This is the single definition of "which account settles", and both the
   * currency pair below and {@link resolveSettlementAccountId} read it -- the
   * account and its currency must never be able to disagree.
   */
  private async resolveSettlementAccount(
    userId: string,
    accountId: string,
    fundingAccountId: string | null | undefined,
  ): Promise<Account> {
    return fundingAccountId
      ? this.accountsService.findOne(userId, fundingAccountId)
      : this.findCashAccount(userId, accountId);
  }

  /**
   * The id of the account an investment's cash lands in.
   *
   * Exposed because a balance projection has to charge the occurrence to the
   * account that actually pays for it: a scheduled investment's `accountId` is
   * the brokerage, so an account-level forecast keyed on that column charged the
   * wrong account and the funding account's own chart omitted the outflow
   * entirely (issue #1247).
   */
  async resolveSettlementAccountId(
    userId: string,
    accountId: string,
    fundingAccountId: string | null | undefined,
  ): Promise<string> {
    return (
      await this.resolveSettlementAccount(userId, accountId, fundingAccountId)
    ).id;
  }

  private async findCashAccount(
    userId: string,
    accountId: string,
  ): Promise<Account> {
    const account = await this.accountsService.findOne(userId, accountId);

    if (
      account.accountSubType === AccountSubType.INVESTMENT_BROKERAGE &&
      account.linkedAccountId
    ) {
      return this.accountsService.findOne(userId, account.linkedAccountId);
    }

    return account;
  }

  /**
   * The currency pair an investment cash posting converts across:
   * `from` = the source currency (the security's currency, or -- for a
   * security-less action -- the investment account's currency); `to` = the
   * settlement/cash account's currency (the explicit funding account when one is
   * named, otherwise the brokerage's linked cash account).
   *
   * This is the single definition of that pair. `resolveCashExchangeRate` below
   * consumes it so the rate it fetches and the pair a stored rate is validated
   * against (the scheduled-investment provenance check, issue #1167) can never
   * drift apart. Same-currency pairs are reported as `{ X, X }`; the caller
   * decides what that means (a rate of 1, or a trivially-matching provenance).
   */
  async resolveSettlementCurrencyPair(
    userId: string,
    accountId: string,
    fundingAccountId: string | null | undefined,
    securityId: string | null | undefined,
  ): Promise<{ from: string; to: string }> {
    const cashAccount = await this.resolveSettlementAccount(
      userId,
      accountId,
      fundingAccountId,
    );

    let from: string;
    if (securityId) {
      const security = await this.securitiesService.findOne(userId, securityId);
      from = security.currencyCode;
    } else {
      const investmentAccount = await this.accountsService.findOne(
        userId,
        accountId,
      );
      from = investmentAccount.currencyCode;
    }

    return { from, to: cashAccount.currencyCode };
  }

  /**
   * Resolve the exchange rate used to convert a transaction's total amount
   * (expressed in the security's currency) into the cash account's currency.
   *
   * Precedence:
   *  1. Explicit override (the user entered a rate in the form, or an MCP/AI
   *     caller supplied one from the broker's settlement data).
   *  2. The market rate as of the transaction's date (stored, or fetched from
   *     Yahoo for that date), not the latest snapshot -- a back-dated buy must
   *     convert at the historical rate. No transaction date means today. The
   *     rate is `getRateForDate`'s answer: the newest observation on or before
   *     the date within `FX_MAX_RATE_AGE_DAYS`, never one struck after it.
   *
   * For a genuine cross-currency pair with no determinable rate this throws
   * rather than silently returning 1.0: posting at 1.0 corrupts the cash
   * balance and cost basis by the size of the FX rate (see issue #744).
   */
  private async resolveCashExchangeRate(
    userId: string,
    accountId: string,
    fundingAccountId: string | null | undefined,
    securityId: string | null | undefined,
    dtoRate: number | undefined,
    transactionDate?: string | Date,
    options?: { fetchMissing?: boolean },
  ): Promise<number> {
    const rate = await this.resolveCashExchangeRateOrNull(
      userId,
      accountId,
      fundingAccountId,
      securityId,
      dtoRate,
      transactionDate,
      options,
    );
    if (rate === null) {
      // Posting cannot proceed without a rate for a genuine cross-currency pair:
      // 1.0 corrupts the cash balance and cost basis by the size of the FX rate
      // (issue #744). The forecast, which cannot supply one, calls the OrNull
      // variant instead and renders the projection as unknown (issue #1167).
      const { from, to } = await this.resolveSettlementCurrencyPair(
        userId,
        accountId,
        fundingAccountId,
        securityId,
      );
      throw new BadRequestException(
        tr(
          "errors.securities.exchangeRateUnavailable",
          `Could not determine an exchange rate for ${from} -> ${to} on the transaction date. Supply an explicit exchangeRate so the cash posting is correct.`,
          { from, to },
        ),
      );
    }
    return rate;
  }

  /**
   * The settlement-pair FX resolution as a `number | null`: the same pair
   * derivation and rate path as {@link resolveCashExchangeRate}, but a genuine
   * cross-currency pair with no determinable rate returns `null` instead of
   * throwing. Posting wraps this and turns `null` into a `BadRequestException`;
   * the forecast read model (issue #1167) uses `null` directly to mark an
   * occurrence's projected cash impact as unknown rather than posting -- or
   * displaying -- a stale or 1.0 rate. Same-currency is `1` by definition, so it
   * is never confused with a missing rate.
   */
  async resolveCashExchangeRateOrNull(
    userId: string,
    accountId: string,
    fundingAccountId: string | null | undefined,
    securityId: string | null | undefined,
    dtoRate: number | undefined,
    transactionDate?: string | Date,
    /**
     * `fetchMissing: false` reads only the stored history: no provider call.
     * For a caller inside someone else's transaction, where an HTTP round trip
     * would hold that transaction's locks and connection (A26-L18).
     */
    options?: { fetchMissing?: boolean },
  ): Promise<number | null> {
    let supplied: number | undefined;
    if (dtoRate !== undefined && dtoRate !== null) {
      // A supplied rate is trusted but still has to be a rate. Zero used to be
      // accepted here (the DTO allowed @Min(0)): the preview then multiplied the
      // cash impact by 0 and showed no cash movement, while the committed cash
      // transaction ran `Number(rate) || 1` and posted the full amount at 1.0. A
      // user could approve a zero-cash preview and receive a 1,000 debit
      // (audit P5-005). Negative is equally not a rate. This is a caller error,
      // not a missing rate, so it throws in both variants.
      supplied = Number(dtoRate);
      if (!Number.isFinite(supplied) || supplied <= 0) {
        throw new BadRequestException(
          tr(
            "errors.securities.exchangeRateNotPositive",
            "Exchange rate must be greater than zero",
          ),
        );
      }
    }

    // One derivation of the pair, shared with the provenance check (issue #1167).
    const { from: sourceCurrency, to: cashCurrency } =
      await this.resolveSettlementCurrencyPair(
        userId,
        accountId,
        fundingAccountId,
        securityId,
      );

    // Same-currency settlement is 1 by definition and DOMINATES an explicit rate
    // (issue #1167): a non-1 scalar supplied for -- or stored against -- an X->X
    // pair (e.g. a rate that was legitimate before a security's currency changed
    // to the cash currency, then explicitly re-entered) must never convert an
    // amount away from par. This is checked *before* honouring `supplied`, and
    // after deriving the pair rather than the previous early return on `dtoRate`,
    // so an explicit 1.50 CAD/CAD resolves to 1, not 1.50.
    if (sourceCurrency === cashCurrency) {
      return 1;
    }

    // Every rate this returns is at the rate column's ten places (`roundFxRate`):
    // a market rate read off the reverse pair is `1 / stored`, which carries
    // float noise past them. The preview, the signed AI/MCP descriptor and the
    // row then hold one figure, and the confirm-time `@IsFxRate()` check does
    // not refuse a rate the person approved but never typed (#3005).
    if (supplied !== undefined) {
      const rounded = roundFxRate(supplied);
      if (!(rounded > 0)) {
        throw new BadRequestException(
          tr(
            "errors.securities.exchangeRateNotPositive",
            "Exchange rate must be greater than zero",
          ),
        );
      }
      return rounded;
    }

    // The rate as of the transaction date (fetching from the provider chain for
    // that date when not already stored). There is no fallback to the latest
    // stored snapshot: a rate for another date is not this date's rate, and
    // "unknown" is the answer that makes the caller supply one.
    const onDate = transactionDate || todayYMD();
    const rate =
      options?.fetchMissing === false
        ? await this.exchangeRateService.getRateForDate(
            sourceCurrency,
            cashCurrency,
            onDate,
            { fetchMissing: false },
          )
        : await this.exchangeRateService.getRateForDate(
            sourceCurrency,
            cashCurrency,
            onDate,
          );

    // Unknown, not applicable: a zero/negative or absent rate is "no rate", as
    // is one too small for the column's ten places to hold.
    const rounded = rate === null ? null : roundFxRate(Number(rate));
    if (rounded === null || !(rounded > 0)) {
      return null;
    }

    return rounded;
  }

  // One computation for create and in-place update, so both write identical fields.
  private async computeCashLeg(
    manager: EntityManager,
    userId: string,
    cashAccount: Account,
    investmentTransaction: InvestmentTransaction,
    sourceAmount: number,
  ): Promise<{
    payeeName: string;
    description: string | null;
    exchangeRate: number;
    cashAmount: number;
  }> {
    let symbol: string | null = null;
    let sourceCurrency = cashAccount.currencyCode;
    if (investmentTransaction.securityId) {
      const security = await this.securitiesService.findOne(
        userId,
        investmentTransaction.securityId,
      );
      symbol = security.symbol;
      sourceCurrency = security.currencyCode;
    }

    // Payee name is rendered in the security's currency because the values
    // being displayed (price per share, totalAmount) are denominated there.
    const { payeeName, description } = resolveInvestmentCashLegText(
      {
        action: investmentTransaction.action,
        symbol,
        quantity: investmentTransaction.quantity,
        price: investmentTransaction.price,
        totalAmount: investmentTransaction.totalAmount,
        currencyCode: sourceCurrency,
      },
      investmentTransaction.description,
      await isDescriptionCashPayeeEnabled(manager, userId),
    );

    // A stored rate is validated positive on the way in, and is absent only for
    // a same-currency posting -- so `??` rather than `||`, which would also have
    // swallowed a stored 0 and posted the full amount unconverted.
    const storedRate = investmentTransaction.exchangeRate;
    const exchangeRate =
      storedRate === null || storedRate === undefined ? 1 : Number(storedRate);
    // Convert the signed source amount (security currency) into the cash
    // account's currency so balance updates reflect the correct amount.
    // Round to the cash account's currency precision (typically 2 decimals)
    // rather than 4, so sub-cent residue from quantity * price (e.g. 0.1985 *
    // 50.01 = 9.9270) doesn't accumulate as visible drift in the displayed
    // cash balance. Cash in the real world only moves in whole cents.
    const cashCurrency = await this.currenciesService.findOne(
      cashAccount.currencyCode,
    );
    const cashAmount = roundToDecimals(
      sourceAmount * exchangeRate,
      cashCurrency.decimalPlaces,
    );

    return { payeeName, description, exchangeRate, cashAmount };
  }

  private async createCashTransactionInTransaction(
    manager: EntityManager,
    userId: string,
    cashAccount: Account,
    investmentTransaction: InvestmentTransaction,
    sourceAmount: number,
  ): Promise<string> {
    const { payeeName, description, exchangeRate, cashAmount } =
      await this.computeCashLeg(
        manager,
        userId,
        cashAccount,
        investmentTransaction,
        sourceAmount,
      );

    // The cash leg is created with the investment row's status -- the two rows
    // describe one event, and a VOID trade's cash leg saying CLEARED would be
    // the pair describing two different events. Afterwards only the VOID
    // boundary stays shared; reconciliation states are per-ledger.
    const status =
      investmentTransaction.status ?? TransactionStatus.UNRECONCILED;

    const cashTransaction = manager.create(Transaction, {
      userId,
      accountId: cashAccount.id,
      transactionDate: investmentTransaction.transactionDate,
      amount: cashAmount,
      currencyCode: cashAccount.currencyCode,
      exchangeRate,
      payeeName,
      payeeId: null,
      description,
      status,
    });

    const saved = await manager.save(cashTransaction);

    // Defer the live balance update for future-dated cash entries -- the
    // hourly applyDueTransactionBalances cron rolls them into currentBalance
    // when the user's local date catches up. Crediting now would double-count
    // once the cron runs. A VOID leg records a movement that did not happen,
    // so it never moves the balance at all.
    if (
      status !== TransactionStatus.VOID &&
      !isTransactionInFuture(investmentTransaction.transactionDate)
    ) {
      await this.accountsService.updateBalance(cashAccount.id, cashAmount);
    }

    return saved.id;
  }

  /**
   * Update the linked cash row in place. An edit keeps the cash row's identity:
   * its tags, attachments, links and reconciliation survive (#2370). Returns
   * null when the row is gone, so the caller creates a fresh one.
   */
  private async updateCashTransactionInTransaction(
    manager: EntityManager,
    userId: string,
    cashAccount: Account,
    investmentTransaction: InvestmentTransaction,
    sourceAmount: number,
    cashTransactionId: string,
  ): Promise<string | null> {
    const row = await lockTransactionRow(manager, cashTransactionId, userId);
    if (!row) return null;
    const current = await manager.findOne(Transaction, {
      where: { id: cashTransactionId, userId },
    });
    if (!current) return null;

    const { payeeName, description, exchangeRate, cashAmount } =
      await this.computeCashLeg(
        manager,
        userId,
        cashAccount,
        investmentTransaction,
        sourceAmount,
      );
    const transactionDate = investmentTransaction.transactionDate;
    const isVoid = investmentTransaction.status === TransactionStatus.VOID;

    const moved =
      row.accountId !== cashAccount.id ||
      row.transactionDate !== transactionDate ||
      Number(row.amount) !== cashAmount ||
      current.currencyCode !== cashAccount.currencyCode;
    const voidChanged = (row.status === TransactionStatus.VOID) !== isVoid;
    // Reconciliation is per-ledger: it survives an edit that changes nothing financial.
    const status =
      moved || voidChanged
        ? (investmentTransaction.status ?? TransactionStatus.UNRECONCILED)
        : (row.status as TransactionStatus | null);

    const changes: Partial<Transaction> = {};
    if (row.accountId !== cashAccount.id) changes.accountId = cashAccount.id;
    if (current.currencyCode !== cashAccount.currencyCode) {
      changes.currencyCode = cashAccount.currencyCode;
    }
    if (row.transactionDate !== transactionDate) {
      changes.transactionDate = transactionDate;
    }
    if (Number(row.amount) !== cashAmount) changes.amount = cashAmount;
    if (Number(current.exchangeRate) !== exchangeRate) {
      changes.exchangeRate = exchangeRate;
    }
    if (current.payeeName !== payeeName) changes.payeeName = payeeName;
    if ((current.description ?? null) !== description) {
      changes.description = description;
    }
    if (status !== row.status) changes.status = status as TransactionStatus;

    if (Object.keys(changes).length === 0) return cashTransactionId;

    // Refuse before the first write: a rejected command must not already have written.
    await assertReconciledRowsMutable(manager, userId, [row]);

    if (moved || voidChanged) {
      const effect = deletionBalanceEffect(row);
      if (effect.delta !== 0) {
        await this.accountsService.updateBalance(row.accountId, effect.delta);
      }
      if (effect.needsRecalc) {
        await this.accountsService.recalculateCurrentBalance(
          userId,
          row.accountId,
        );
      }
    }

    await manager.update(
      Transaction,
      { id: cashTransactionId, userId },
      changes,
    );

    if (
      (moved || voidChanged) &&
      status !== TransactionStatus.VOID &&
      !isTransactionInFuture(transactionDate)
    ) {
      await this.accountsService.updateBalance(cashAccount.id, cashAmount);
    }
    return cashTransactionId;
  }

  private async deleteCashTransactionInTransaction(
    manager: EntityManager,
    userId: string,
    transactionId: string | null,
  ): Promise<void> {
    if (!transactionId) return;

    // Locked, and the reversal gated on the row the database actually removed:
    // reversing an amount whose row is already gone is the double-delete
    // corruption in P4-003.
    const cashTransaction = await lockTransactionRow(
      manager,
      transactionId,
      userId,
    );

    if (cashTransaction) {
      // The cash row an edit replaces or a delete removes is still a
      // reconciled row: the strict lock applies before the first delete.
      await assertReconciledRowsMutable(manager, userId, [cashTransaction]);
      const removed = await manager.delete(Transaction, {
        id: transactionId,
        userId,
      });
      if ((removed.affected ?? 0) === 0) return;
      // The one deletion-reversal rule, from the shared helper: a VOID or
      // future-dated row contributed nothing to the balance.
      const effect = deletionBalanceEffect(cashTransaction);
      if (effect.delta !== 0) {
        await this.accountsService.updateBalance(
          cashTransaction.accountId,
          effect.delta,
        );
      }
      if (effect.needsRecalc) {
        await this.accountsService.recalculateCurrentBalance(
          userId,
          cashTransaction.accountId,
        );
      }
    }
  }

  /**
   * Refuse an acquisition that does not say what it cost.
   *
   * One method rather than one check per entry point, because there are three
   * ways into this table -- `create`, `update` and `createEmbeddedForSplit` --
   * and a rule enforced by only one of them is not a rule. The first version
   * of this guard lived in `create` alone: the embedded-split path still wrote
   * `dto.price ?? 0`, and `update` would happily set an existing purchase's
   * price to zero, so a "free" acquisition could be created or edited into
   * existence and its cost, gain and tax were all reported as known.
   *
   * Zero is refused along with absent. A zero-cost purchase is not a concept
   * this application has; shares that arrived without a cost are `ADD_SHARES`,
   * which records that the cost is unknown rather than nil.
   */
  private assertAcquisitionPriced(
    action: InvestmentAction,
    price: number | null | undefined,
  ): void {
    if (!InvestmentTransactionsService.PRICED_ACQUISITIONS.has(action)) return;
    if (Number(price) > 0) return;
    throw new BadRequestException(
      tr(
        "errors.securities.acquisitionPriceRequired",
        `Price per share is required and must be greater than zero for ${action} transactions. Use ADD_SHARES for shares acquired without a known cost.`,
        { action },
      ),
    );
  }

  /**
   * Refuse accrued interest where it cannot be honoured, before anything is
   * written. REDEEM alone carries it (`ACCRUED_INTEREST_ACTIONS`), and an
   * embedded row cannot: the parent split's leg is already the cash side there,
   * so a companion would move money the parent has not accounted for.
   */
  private assertAccruedInterestAllowed(
    action: InvestmentAction,
    accruedInterest: number | null | undefined,
    isEmbedded: boolean,
  ): void {
    const amount = Number(accruedInterest ?? 0);
    if (!(amount > 0)) return;
    if (!supportsAccruedInterest(action)) {
      throw new BadRequestException(
        tr(
          "errors.securities.accruedInterestActionNotAllowed",
          `Accrued interest can only be recorded on a REDEEM transaction, not on ${action}.`,
          { action },
        ),
      );
    }
    if (isEmbedded) {
      throw new BadRequestException(
        tr(
          "errors.securities.accruedInterestNotAllowedInSplit",
          "Accrued interest cannot be recorded on an investment transaction inside a split. Record the interest as its own split line instead.",
        ),
      );
    }
  }

  /**
   * The INTEREST companion of a redemption, or null.
   *
   * `linked_transaction_id` also links transfer legs, so the pair is identified
   * by action rather than by the link alone (`isAccruedInterestCompanion`).
   */
  private async findAccruedInterestCompanion(
    manager: EntityManager,
    userId: string,
    redemption: Pick<
      InvestmentTransaction,
      "id" | "action" | "linkedTransactionId"
    >,
  ): Promise<InvestmentTransaction | null> {
    if (!redemption.linkedTransactionId) return null;
    if (!supportsAccruedInterest(redemption.action)) return null;

    // includes VOID rows: records read -- a VOID redemption's companion is VOID
    // too, and both are still loaded so an edit or delete reaches the pair.
    const companion = await manager
      .getRepository(InvestmentTransaction)
      .findOne({ where: { id: redemption.linkedTransactionId, userId } });

    return companion && isAccruedInterestCompanion(companion, redemption)
      ? companion
      : null;
  }

  /**
   * Make the companion match the redemption's accrued interest: create it,
   * re-amount it, or delete it when the interest goes to zero.
   *
   * The companion writes no cash row of its own (`transactionId` stays null) --
   * the redemption's single cash row already carries the interest, and a second
   * one would move the money twice. Its status is the redemption's, because the
   * two rows describe one event.
   */
  private async syncAccruedInterestCompanion(
    manager: EntityManager,
    userId: string,
    redemption: InvestmentTransaction,
    accruedInterest: number,
    /**
     * The companion as it was before this edit, resolved while the row still
     * had its stored action. Passed in rather than looked up here because an
     * edit that turns a REDEEM into something else must still be able to find
     * the companion it has to delete.
     */
    existing: InvestmentTransaction | null,
  ): Promise<void> {
    // includes VOID rows: records written -- the companion carries the
    // redemption's status, VOID included, so it is created and re-amounted
    // whatever that status is.
    const repo = manager.getRepository(InvestmentTransaction);
    const amount = roundMoney(Number(accruedInterest) || 0);

    if (!(amount > 0)) {
      if (existing) {
        // Break the link first so neither row's FK points at a row that is
        // about to disappear.
        await repo.update(redemption.id, { linkedTransactionId: null });
        redemption.linkedTransactionId = null;
        await repo.update(existing.id, { linkedTransactionId: null });
        await repo.delete({ id: existing.id, userId });
      }
      redemption.accruedInterest = 0;
      return;
    }

    if (existing) {
      // Quantity stays null and price carries the amount, so any recompute of
      // `totalAmount` for an INTEREST row lands on the same figure.
      existing.accountId = redemption.accountId;
      existing.securityId = redemption.securityId;
      existing.transactionDate = redemption.transactionDate;
      existing.status = redemption.status;
      existing.exchangeRate = redemption.exchangeRate;
      existing.price = amount;
      existing.totalAmount = amount;
      await repo.save(existing);
      redemption.accruedInterest = amount;
      return;
    }

    const companion = repo.create({
      userId,
      accountId: redemption.accountId,
      securityId: redemption.securityId,
      fundingAccountId: null,
      action: InvestmentAction.INTEREST,
      transactionDate: redemption.transactionDate,
      quantity: null,
      price: amount,
      commission: 0,
      totalAmount: amount,
      exchangeRate: redemption.exchangeRate,
      description: redemption.description,
      status: redemption.status,
      transactionId: null,
      linkedTransactionId: redemption.id,
    });
    const savedCompanion = await repo.save(companion);

    await repo.update(redemption.id, {
      linkedTransactionId: savedCompanion.id,
    });
    redemption.linkedTransactionId = savedCompanion.id;
    redemption.accruedInterest = amount;
  }

  /** Attach each redemption's accrued interest to the rows being returned. */
  private async attachAccruedInterest(
    manager: EntityManager,
    userId: string,
    rows: InvestmentTransaction[],
  ): Promise<void> {
    const redemptions = rows.filter(
      (row) => supportsAccruedInterest(row.action) && row.linkedTransactionId,
    );
    for (const row of rows) {
      if (supportsAccruedInterest(row.action)) row.accruedInterest = 0;
    }
    if (redemptions.length === 0) return;

    // includes VOID rows: records read -- a VOID redemption still shows what
    // its accrued interest was.
    const companions = await manager.getRepository(InvestmentTransaction).find({
      where: redemptions.map((row) => ({
        id: row.linkedTransactionId as string,
        userId,
      })),
    });
    const byId = new Map(companions.map((row) => [row.id, row]));

    for (const row of redemptions) {
      const companion = byId.get(row.linkedTransactionId as string);
      if (companion && isAccruedInterestCompanion(companion, row)) {
        row.accruedInterest = Number(companion.totalAmount);
      }
    }
  }

  /**
   * Run a charge rule that may refuse, spelling the amounts of its refusal in
   * the caller's own number format (spec 7.2). The preferences are read only
   * when the rule refuses: the rule runs once with the plain format, and a
   * refusal is raised again with the caller's.
   */
  private async withChargeRefusalFormat<T>(
    userId: string,
    manager: EntityManager | null,
    rule: (format?: ChargeRefusalFormat) => T,
  ): Promise<T> {
    try {
      return rule();
    } catch (error) {
      if (!(error instanceof BadRequestException)) throw error;
      const format = manager
        ? await chargeRefusalFormatFor(manager, userId)
        : await withScopedDb(this.dataSource, (m) =>
            chargeRefusalFormatFor(m, userId),
          );
      return rule(format);
    }
  }

  /**
   * The lines and the `commission` a write stores, or its refusal
   * (`resolveChargePlan`, spec 7.2): the one resolution `create`, `update`,
   * the embedded split line, the transfer edit and the previews all go
   * through (INV-CHARGE-003).
   */
  private planCharges(
    userId: string,
    manager: EntityManager | null,
    input: {
      action: InvestmentAction;
      storedLines: readonly StoredChargeLine[];
      storedCommission: number | string | null | undefined;
      charges?: readonly ChargeLineInput[] | null;
      commission?: number | string | null;
    },
  ): Promise<ChargePlan> {
    return this.withChargeRefusalFormat(userId, manager, (format) =>
      resolveChargePlan(input, format),
    );
  }

  async create(
    userId: string,
    createDto: CreateInvestmentTransactionDto,
    options: {
      deferBondRecompute?: boolean;
      /**
       * Runs first in the write's transaction, after the holdings lock and
       * before anything is written; a throw rolls the whole creation back.
       * How a confirmed AI review request is marked applied together with the
       * row it proposed.
       */
      beforeWrite?: (manager: EntityManager) => Promise<void>;
      /**
       * Runs last in the write's transaction, with the row's id; a throw rolls
       * the whole creation back. How a trade email records the row its
       * approval booked.
       */
      afterWrite?: (manager: EntityManager, id: string) => Promise<void>;
      /**
       * `false` when the caller records the history entry itself: a
       * scheduled posting, whose one entry also rewinds the schedule.
       */
      recordHistory?: boolean;
      /**
       * More accounts to take the holdings lock on, first statement of the
       * transaction with the row's own: an option exercise's stock leg also
       * writes the option's account (`createExercise`).
       */
      lockAccountIds?: readonly string[];
      /**
       * Set only by a caller whose own `withScopedDb` transaction this create
       * joins, writing several rows of one entry (an employee option
       * exercise, `EmployeeOptionsService.exercise`): the create skips its
       * post-commit side effects (recalculation, the transaction-derived
       * price, the bond recompute, the history entry), which the caller
       * dispatches once its transaction has committed.
       */
      outerWrite?: boolean;
      /**
       * The row's `created_at`, for a caller that writes several rows of one
       * date in one transaction and needs their replay order
       * (`INVESTMENT_REPLAY_ORDER`) to be the order it wrote them in: rows of
       * one transaction otherwise share the statement timestamp and fall back
       * to the random id.
       */
      createdAt?: Date;
    } = {},
  ): Promise<InvestmentTransaction> {
    // The column also holds what an exercise's stock leg carries, which only
    // the server derives: no other action may state it.
    assertBasisAdjustmentAction(createDto.action, createDto);

    // An exercise or assignment is two linked rows: the option leg and the
    // stock trade it writes (docs/specs/stock-options.md section 6.3).
    if (isExerciseOrAssignment(createDto.action)) {
      return this.createExercise(userId, createDto, options);
    }
    if (createDto.settlementAccountId) {
      throw new BadRequestException(
        tr(
          "errors.securities.settlementAccountOnlyForExercise",
          "Only an exercise or an assignment settles in another account. Choose the account on the transaction itself instead.",
        ),
      );
    }

    const account = await this.accountsService.findOne(
      userId,
      createDto.accountId,
    );

    if (account.accountType !== "INVESTMENT") {
      throw new BadRequestException(
        tr(
          "errors.securities.accountMustBeInvestment",
          "Account must be of type INVESTMENT",
        ),
      );
    }

    if (actionRequiresSecurity(createDto.action) && !createDto.securityId) {
      throw new BadRequestException(
        tr(
          "errors.securities.securityIdRequired",
          `Security ID is required for ${createDto.action} transactions`,
          { action: createDto.action },
        ),
      );
    }

    // The lines this row is created with and the commission they come to: a
    // request that states only the legacy `commission` becomes one FEE line
    // (spec 7.2). Refused here, before the transaction opens: nothing about a
    // new row's lines depends on stored state. Their categories are checked
    // inside the transaction.
    const chargePlan = await this.planCharges(userId, null, {
      action: createDto.action,
      storedLines: [],
      storedCommission: 0,
      charges: createDto.charges,
      commission: createDto.commission,
    });
    const commission = chargePlan.commission;
    const incomeCategoryId = resolveIncomeCategoryId({
      action: createDto.action,
      stored: null,
      requested: createDto.incomeCategoryId,
    });

    // The executed total is the fact and the price follows it, so the price
    // this write stores -- and the one the acquisition guard judges -- is the
    // resolved one, not the (possibly cent-rounded) figure the caller typed.
    const resolvedAmounts = resolveInvestmentAmounts({
      ...createDto,
      commission,
    });
    // An Add Shares' price is its cost basis when positive and unknown
    // otherwise: a `0` is stored as null, never as a free lot.
    const amounts = {
      ...resolvedAmounts,
      price:
        storedShareAdditionPrice(createDto.action, resolvedAmounts.price) ??
        null,
    };

    this.assertAcquisitionPriced(createDto.action, amounts.price);
    await this.withChargeRefusalFormat(userId, null, (format) =>
      assertChargesWithinGross(
        createDto.action,
        amounts.totalAmount,
        commission,
        format,
      ),
    );

    if (
      createDto.action === InvestmentAction.SPLIT &&
      (!createDto.quantity || Number(createDto.quantity) <= 0)
    ) {
      throw new BadRequestException(
        tr(
          "errors.securities.splitRatioRequired",
          "Split ratio (quantity) must be greater than zero",
        ),
      );
    }

    if (createDto.securityId) {
      await this.securitiesService.findOne(userId, createDto.securityId);
    }

    const suppliedInterest = roundMoney(Number(createDto.accruedInterest ?? 0));
    this.assertAccruedInterestAllowed(
      createDto.action,
      suppliedInterest,
      false,
    );

    // Resolve the rate that will convert totalAmount (security currency)
    // into the cash account's currency when we post the linked cash transaction.
    const exchangeRate = await this.resolveCashExchangeRate(
      userId,
      createDto.accountId,
      createDto.fundingAccountId ?? null,
      createDto.securityId ?? null,
      createDto.exchangeRate,
      createDto.transactionDate,
    );

    const savedId = await withScopedDb(this.dataSource, async (manager) => {
      // First statement of the transaction: advisory locks are taken before row
      // locks (see `common/db/locks.ts`), and the cash effects below row-lock
      // `accounts`. The rebuild at the end takes this same lock; an advisory
      // xact lock is re-entrant, so taking it here costs nothing and is what
      // keeps this path in the one order every holdings writer uses.
      await lockHoldingScope(manager, [
        createDto.accountId,
        ...(options.lockAccountIds ?? []),
        ...(await exerciseLegAccountIds(manager, userId, [createDto])),
      ]);
      const closedLedgers = await beginClosedLedgerGuard(manager, userId);

      // The categories the row names are the caller's own and of the type
      // their holder takes (INV-CHARGE-004), under the category owner's shared
      // lock: after the holdings lock, before any row lock (spec 7.5).
      await fitInvestmentCategories(manager, userId, {
        charges: chargePlan.lines,
        incomeCategoryId,
      });

      // A deactivated security takes no new rows until it is activated (#2323).
      await assertSecuritiesActiveIn(manager, userId, [createDto.securityId]);

      // An expiry closes the whole position on an OPTION security, and its
      // quantity is the server's (docs/specs/stock-options.md section 7):
      // refused here, before anything is written.
      const expiry = isExpirationAction(createDto.action)
        ? await resolveExpirationWrite(manager, userId, {
            securityId: createDto.securityId,
            accountId: createDto.accountId,
            transactionDate: createDto.transactionDate,
            quantity: createDto.quantity,
            price: createDto.price,
            commission,
            fundingAccountId: createDto.fundingAccountId,
          })
        : null;

      // An adjustment of the cost basis is judged against the position it
      // changes, and a statement's basis resolved to the change that gives it
      // (docs/specs/adjust-cost-basis.md section 4), before anything is written.
      const adjustment = isBasisAdjustment(createDto.action)
        ? await resolveBasisAdjustmentWrite(manager, userId, {
            securityId: createDto.securityId,
            accountId: createDto.accountId,
            transactionDate: createDto.transactionDate,
            basisAdjustment: createDto.basisAdjustment,
            targetCostBasis: createDto.targetCostBasis,
            quantity: createDto.quantity,
            price: createDto.price,
            commission,
            fundingAccountId: createDto.fundingAccountId,
          })
        : null;

      // The four employee option events live only on an EMPLOYEE_OPTION
      // security (docs/specs/stock-options.md section 6.2), and no exercise
      // is dated after the grant's expiry.
      await assertOptionEventSecurity(
        manager,
        userId,
        createDto.action,
        createDto.securityId,
        createDto.transactionDate,
      );

      await options.beforeWrite?.(manager);

      // A removal the account cannot cover (OVER_REMOVAL,
      // REMOVAL_EXCEEDS_SERIES) is refused after the mutation, in this
      // transaction, so nothing commits (INV-BOND-007).
      const bondGuard = await beginBondWriteGuard(manager, userId, [
        createDto.securityId,
      ]);
      // Nor may the row make an employee option grant's over-exercise worse
      // (docs/specs/stock-options.md 8): the grant's rows are read here,
      // before the write, and judged again after it.
      const grantGuard = await beginGrantExerciseGuard(manager, userId, [
        { securityId: createDto.securityId, accountId: createDto.accountId },
      ]);

      // The series of a program-linked security (INV-BOND-007): given and
      // checked, inferred from the date of a BUY or REINVEST, required of the
      // other acquisitions; refused before anything is written.
      const bondInstrumentId = await resolveTransactionSeries(manager, userId, {
        securityId: createDto.securityId,
        action: createDto.action,
        transactionDate: createDto.transactionDate,
        bondInstrumentId: createDto.bondInstrumentId,
        requested: true,
      });

      // A program-linked redemption that states no accrued interest is split
      // by the server, as the preview does (INV-BOND-009); a refused split
      // refuses the write, so interest is never booked as a capital gain.
      let { price, totalAmount } = amounts;
      let accruedInterest = suppliedInterest;
      if (
        createDto.action === InvestmentAction.REDEEM &&
        createDto.securityId &&
        !(suppliedInterest > 0)
      ) {
        const redemption = await this.fillBondRedemption(userId, {
          accountId: createDto.accountId,
          securityId: createDto.securityId,
          transactionDate: createDto.transactionDate,
          quantity: Number(createDto.quantity ?? 0),
          price:
            createDto.price !== undefined && createDto.price !== null
              ? roundToDecimals(
                  Number(createDto.price),
                  INVESTMENT_PRICE_DECIMALS,
                )
              : null,
          totalAmount: createDto.totalAmount,
          commission,
          accruedInterest: 0,
          series: {
            id: bondInstrumentId,
            code: await seriesCodeOf(manager, bondInstrumentId),
          },
          pinSeries: false,
          skipWhenSeriesUnresolved: true,
        });
        if (redemption) {
          ({ price, totalAmount } = resolveInvestmentAmounts({
            action: createDto.action,
            quantity: createDto.quantity ?? 0,
            price: redemption.filled.price,
            commission,
            totalAmount: redemption.filled.totalAmount,
          }));
          accruedInterest = redemption.filled.accruedInterest;
        }
      }

      const investmentTransaction = manager.create(InvestmentTransaction, {
        userId,
        accountId: createDto.accountId,
        securityId: createDto.securityId,
        bondInstrumentId,
        fundingAccountId: createDto.fundingAccountId || null,
        action: createDto.action,
        transactionDate: createDto.transactionDate,
        quantity: expiry ? expiry.quantity : (createDto.quantity ?? 0),
        // Null, not zero. The column is nullable so "no price was given" and
        // "it cost nothing" stay two different rows; `?? 0` made every
        // unpriced action indistinguishable from a free one downstream.
        price: expiry || adjustment ? null : price,
        commission,
        incomeCategoryId,
        totalAmount,
        exchangeRate,
        basisAdjustment: adjustment?.basisAdjustment ?? null,
        description: createDto.description,
        // Part of what the row is created WITH, so no path can apply an
        // active effect for a VOID event and fix the status up afterwards.
        status: createDto.status ?? TransactionStatus.UNRECONCILED,
        ...(options.createdAt ? { createdAt: options.createdAt } : {}),
      });

      const saved = await manager.save(investmentTransaction);

      // The lines, with the commission they sum to (INV-CHARGE-001).
      await writeInvestmentCharges(manager, userId, saved.id, chargePlan);

      // Before the effects: the cash row the effects create carries the
      // interest as well as the proceeds, and there is only one of them.
      await this.syncAccruedInterestCompanion(
        manager,
        userId,
        saved,
        accruedInterest,
        null,
      );

      await this.processTransactionEffectsInTransaction(
        manager,
        userId,
        saved,
        true,
        accruedInterest,
      );

      // The holding is re-derived from the ledger this row has just joined, in
      // this transaction and under the holdings lock. Insertion order is not
      // economic order: a back-dated trade entered last still has to settle
      // into the position where its date puts it.
      await this.holdingsService.rebuildScopesFromTransactions(
        userId,
        saved.securityId
          ? [{ accountId: saved.accountId, securityId: saved.securityId }]
          : [],
        manager,
      );

      // Refused inside the transaction, so a create that would oversell the
      // position at any date leaves nothing written.
      if (saved.securityId) {
        await this.holdingsService.validateNoNegativeHoldingsHistory(
          userId,
          manager,
          [saved.accountId],
          [saved.securityId],
        );
      }

      // An employee option exercise cannot spend options that had not
      // vested by its date, at any date (docs/specs/stock-options.md 8).
      await grantGuard.verify();

      await bondGuard.verify([saved.id]);

      await options.afterWrite?.(manager, saved.id);
      await closedLedgers.verify();

      return saved.id;
    });

    // The caller's transaction has not committed yet: it dispatches the side
    // effects below itself, once it has.
    if (options.outerWrite) return this.findOne(userId, savedId);

    // SPLIT mutations compound on the existing holding state, so a stray
    // residue from a bad import would survive an incremental update. Rebuild
    // holdings from the full transaction history to guarantee the user's
    // shares match what the ledger says.
    if (createDto.action === InvestmentAction.SPLIT) {
      await this.holdingsService
        .rebuildFromTransactions(userId)
        .catch((err) =>
          this.logger.warn(
            `Holdings rebuild after SPLIT create failed: ${err.message}`,
          ),
        );
    }

    this.triggerRecalcWithCashAccount(
      createDto.accountId,
      userId,
      createDto.fundingAccountId,
    );

    if (
      createDto.securityId &&
      createDto.status !== TransactionStatus.VOID &&
      InvestmentTransactionsService.PRICE_ACTIONS.has(createDto.action)
    ) {
      // A VOID trade's price is not a settled observation, so it contributes
      // no transaction-derived price row.
      this.securityPriceService
        .upsertTransactionPrice(createDto.securityId, createDto.transactionDate)
        .catch((err) =>
          this.logger.warn(
            `Failed to update transaction-derived price: ${err.message}`,
          ),
        );
    }

    // A trade on a bond-linked security changes its lots: the engine's prices
    // are recomputed now that the write has committed (a bulk caller recomputes
    // once per security at the end).
    if (!options.deferBondRecompute && createDto.status !== "VOID") {
      await this.securitiesService.recomputeBondPricesAfterWrite(userId, [
        createDto.securityId,
      ]);
    }

    const result = await this.findOne(userId, savedId);
    if (options.recordHistory === false) return result;

    // Capture linked cash transaction for redo support
    const afterData: Record<string, unknown> = { ...result };
    if (result.transactionId) {
      const cashTx = await withScopedDb(this.dataSource, (m) =>
        m.getRepository(Transaction).findOne({
          where: { id: result.transactionId!, userId },
        }),
      );
      if (cashTx) {
        afterData.linkedCashTransaction = { ...cashTx };
      }
    }

    this.actionHistoryService.record(userId, {
      entityType: "investment_transaction",
      entityId: result.id,
      action: "create",
      afterData,
      description: `Created ${createDto.action} transaction${createDto.securityId ? "" : ""}`,
      descriptionKey: "createdInvestmentTransaction",
      descriptionParams: { action: createDto.action },
    });

    return result;
  }

  /**
   * An EXERCISE or ASSIGNMENT (docs/specs/stock-options.md section 6.3,
   * SO-3): two linked rows in one transaction. The stock trade at the strike
   * is written by `create()` itself, the BUY/SELL write path with its cash,
   * charges, rate, holdings and oversell check; the option leg is written in
   * that same transaction (`afterWrite`) and the two point at each other.
   * Every refusal runs before the first write: the request's shape here, and
   * the option's terms, the accounts and the position inside the transaction
   * (`resolveExerciseWrite`, in `beforeWrite`). The stock leg's
   * `basis_adjustment` is derived by the holdings rebuild the option leg's
   * write ends with (SO-6, `syncExerciseBasisAdjustments`).
   */
  private async createExercise(
    userId: string,
    dto: CreateInvestmentTransactionDto,
    options: Parameters<InvestmentTransactionsService["create"]>[2] = {},
  ): Promise<InvestmentTransaction> {
    assertExerciseRequestExtras(dto);
    const request = {
      action: dto.action,
      securityId: dto.securityId,
      accountId: dto.accountId,
      settlementAccountId: dto.settlementAccountId,
      transactionDate: dto.transactionDate,
      quantity: dto.quantity,
      price: dto.price,
    };
    // Read before the transaction for the stock leg's request (its security,
    // action and price), and again inside it, under the lock, before any write.
    // The stock legs of the option's other exercises, in any account, are
    // read here too: the SO-6 sync in the rebuild may re-derive them, so the
    // create's opening lock takes their accounts (an unlocked read, as
    // `remove()`'s pre-read is).
    const { plan, legAccountIds } = await withScopedDb(
      this.dataSource,
      async (m) => ({
        plan: await resolveExerciseWrite(m, userId, request),
        legAccountIds: await exerciseLegAccountIds(m, userId, [
          { securityId: dto.securityId },
        ]),
      }),
    );
    this.assertExerciseTotal(plan, dto);

    let optionLegId: string | null = null;
    const stockLeg = await this.create(
      userId,
      {
        accountId: plan.settlementAccountId,
        action: plan.stockAction,
        transactionDate: dto.transactionDate,
        securityId: plan.underlyingSecurityId,
        quantity: plan.quantity,
        price: plan.strike,
        commission: dto.commission,
        charges: dto.charges,
        fundingAccountId: dto.fundingAccountId,
        exchangeRate: dto.exchangeRate,
        description: dto.description,
        status: dto.status,
      },
      {
        deferBondRecompute: options.deferBondRecompute,
        recordHistory: false,
        lockAccountIds: [dto.accountId, ...legAccountIds],
        beforeWrite: async (manager) => {
          await assertSecuritiesActiveIn(manager, userId, [dto.securityId]);
          assertSameExercise(
            plan,
            await resolveExerciseWrite(manager, userId, request),
          );
          await options.beforeWrite?.(manager);
        },
        afterWrite: async (manager, stockId) => {
          optionLegId = await this.writeExerciseOptionLeg(
            manager,
            userId,
            plan,
            {
              action: dto.action,
              accountId: dto.accountId,
              transactionDate: dto.transactionDate,
              description: dto.description ?? null,
              status: dto.status ?? TransactionStatus.UNRECONCILED,
            },
            { accountId: plan.settlementAccountId, id: stockId },
          );
          await options.afterWrite?.(manager, optionLegId);
        },
      },
    );

    this.triggerRecalcWithCashAccount(dto.accountId, userId);
    const result = await this.findOne(userId, optionLegId as unknown as string);
    if (options.recordHistory === false) return result;

    // The redo of this create feeds `afterData` into the delete's undo, so it
    // carries the stock leg in the same `linkedTransferLeg` shape as a delete,
    // with the cash row and the lines it owns. `create()` wrote and marked the
    // option leg in its own transaction (`afterWrite`) and read `stockLeg`
    // back after the commit, so it already carries `exerciseLeg`, the link
    // and the derived adjustment. The mark is still set here so the snapshot
    // the redo restores never depends on that read: an `outerWrite` create
    // reads the row before its caller commits.
    const linkedLeg: Record<string, unknown> = {
      ...stockLeg,
      exerciseLeg: true,
    };
    if (stockLeg.transactionId) {
      const cashTx = await withScopedDb(this.dataSource, (m) =>
        m.getRepository(Transaction).findOne({
          where: { id: stockLeg.transactionId!, userId },
        }),
      );
      if (cashTx) linkedLeg.linkedCashTransaction = { ...cashTx };
    }
    this.actionHistoryService.record(userId, {
      entityType: "investment_transaction",
      entityId: result.id,
      action: "create",
      afterData: { ...result, linkedTransferLeg: linkedLeg },
      description: `Created ${dto.action} transaction`,
      descriptionKey: "createdInvestmentTransaction",
      descriptionParams: { action: dto.action },
    });
    return result;
  }

  /**
   * A stated total on an exercise is the stock trade's, at the strike: refused
   * when it is anything else, since the strike is the fact here, not a
   * quotient of the total. Pure.
   */
  private assertExerciseTotal(
    plan: Pick<ExerciseWrite, "stockAction" | "quantity" | "strike">,
    dto: Pick<
      CreateInvestmentTransactionDto,
      "totalAmount" | "commission" | "charges"
    >,
  ): void {
    if (dto.totalAmount === undefined || dto.totalAmount === null) return;
    const stated = Number(dto.totalAmount);
    if (stated === 0) return;
    const commission =
      dto.commission !== undefined && dto.commission !== null
        ? Number(dto.commission)
        : sumMoney(
            (dto.charges ?? []).map((line) => Number(line.amount) || 0),
            FIAT_MONEY_DECIMALS,
          );
    const { totalAmount } = resolveInvestmentAmounts({
      action: plan.stockAction,
      quantity: plan.quantity,
      price: plan.strike,
      commission,
    });
    if (Math.abs(stated - Number(totalAmount)) > 0.00005) {
      throw new BadRequestException(
        tr(
          "errors.securities.exerciseTotalIsDerived",
          "An exercise or an assignment trades at the strike, so its total follows from the units, the strike and the fees. Leave the total empty.",
        ),
      );
    }
  }

  /**
   * The option leg of an exercise or assignment, in the stock leg's own
   * transaction: the action, the units, the strike as its price, total 0, no
   * cash, no funding account and no charges, linked both ways to the stock
   * leg. The holdings of both positions are then re-derived, the option's
   * exercises handing their stock legs what they relieved first (SO-6), and
   * the option position is held to the oversell check.
   */
  private async writeExerciseOptionLeg(
    manager: EntityManager,
    userId: string,
    plan: ExerciseWrite,
    leg: {
      action: InvestmentAction;
      accountId: string;
      transactionDate: string;
      description: string | null;
      status: TransactionStatus;
    },
    stock: { accountId: string; id: string },
  ): Promise<string> {
    const saved = await manager.save(
      manager.create(InvestmentTransaction, {
        userId,
        accountId: leg.accountId,
        securityId: plan.optionSecurityId,
        fundingAccountId: null,
        action: leg.action,
        transactionDate: leg.transactionDate,
        quantity: plan.quantity,
        price: plan.strike,
        commission: 0,
        totalAmount: 0,
        exchangeRate: 1,
        description: leg.description,
        status: leg.status,
        linkedTransactionId: stock.id,
      }),
    );
    await manager.update(
      InvestmentTransaction,
      { id: stock.id, userId },
      // The column, not the link, marks the stock leg (spec 6.3).
      { linkedTransactionId: saved.id, exerciseLeg: true },
    );
    await this.settleExercisePositions(
      manager,
      userId,
      [{ accountId: leg.accountId, securityId: plan.optionSecurityId }],
      { accountId: stock.accountId, securityId: plan.underlyingSecurityId },
    );
    return saved.id;
  }

  /**
   * Rebuild the option positions an exercise pair touched and the stock leg's
   * (whose link or adjustment just changed, so it is named even when the
   * adjustment did not move), then hold the option positions to the oversell
   * check: an EXERCISE never takes a long below zero, an ASSIGNMENT never
   * takes a written position above it.
   */
  private async settleExercisePositions(
    manager: EntityManager,
    userId: string,
    optionScopes: readonly HoldingScope[],
    stockScope: HoldingScope,
  ): Promise<void> {
    await this.holdingsService.rebuildScopesFromTransactions(
      userId,
      [...optionScopes, stockScope],
      manager,
    );
    await this.holdingsService.validateNoNegativeHoldingsHistory(
      userId,
      manager,
      [...new Set(optionScopes.map((scope) => scope.accountId))],
      [...new Set(optionScopes.map((scope) => scope.securityId))],
    );
  }

  /**
   * The two rows of an exercise or assignment `row` belongs to, or `null`
   * when it belongs to none. An option leg whose stock leg is gone is
   * refused: editing it alone would leave the pair's figures apart.
   */
  private async findExercisePair(
    userId: string,
    row: Pick<
      InvestmentTransaction,
      "action" | "linkedTransactionId" | "exerciseLeg"
    >,
  ): Promise<{
    option: InvestmentTransaction;
    stock: InvestmentTransaction;
  } | null> {
    const optionLeg = isExerciseOrAssignment(row.action);
    if (!optionLeg && !isExerciseStockLeg(row)) return null;
    const partner = row.linkedTransactionId
      ? await this.findOne(userId, row.linkedTransactionId).catch((err) => {
          if (err instanceof NotFoundException) return null;
          throw err;
        })
      : null;
    if (optionLeg) {
      if (!partner) {
        throw new ConflictException(
          tr(
            "errors.securities.exercisePairMissing",
            "This exercise's stock trade is missing. Delete the exercise and record it again instead of editing it.",
          ),
        );
      }
      return { option: row as InvestmentTransaction, stock: partner };
    }
    if (!partner || !isExerciseOrAssignment(partner.action)) return null;
    return { option: partner, stock: row as InvestmentTransaction };
  }

  /**
   * An edit of either leg of an exercise or assignment re-writes both
   * (docs/specs/stock-options.md section 6.3): the units, the date, the
   * accounts and the description move on both, the commission, charges,
   * funding account and rate are the stock trade's. The stock leg's security,
   * price and action follow the option and are never edited on their own
   * (`assertExercisePairEdit`). The stock leg goes through `update()`, the
   * BUY/SELL edit path, and the option leg is written in its transaction,
   * refused before the first write as a create is.
   */
  private async updateExercise(
    userId: string,
    edited: InvestmentTransaction,
    pair: { option: InvestmentTransaction; stock: InvestmentTransaction },
    dto: UpdateInvestmentTransactionDto,
  ): Promise<InvestmentTransaction> {
    const { option, stock } = pair;
    const editingOption = edited.id === option.id;
    assertExercisePairEdit(edited, dto, editingOption ? null : stock);

    const optionAccountId = editingOption
      ? (dto.accountId ?? option.accountId)
      : option.accountId;
    const stockAccountId = editingOption
      ? dto.settlementAccountId || undefined
      : dto.accountId;
    const quantity =
      dto.quantity !== undefined ? dto.quantity : Number(option.quantity);
    const transactionDate = dto.transactionDate ?? option.transactionDate;
    const statusChanged =
      dto.status !== undefined && dto.status !== option.status;
    // The stock leg's total is derived on an edit as on a create: a stated
    // total is accepted only as the one the edit already stores or the one
    // the new units, strike and fees come to.
    if (
      dto.totalAmount !== undefined &&
      dto.totalAmount !== null &&
      Math.abs(Number(dto.totalAmount) - Number(edited.totalAmount ?? 0)) >
        0.00005
    ) {
      this.assertExerciseTotal(
        {
          stockAction: stock.action as ExerciseWrite["stockAction"],
          quantity: Number(quantity),
          strike: Number(stock.price),
        },
        {
          totalAmount: dto.totalAmount,
          commission:
            dto.commission ??
            (dto.charges === undefined
              ? Number(stock.commission ?? 0)
              : undefined),
          charges: dto.charges,
        },
      );
    }

    const stockDto: UpdateInvestmentTransactionDto = {
      ...(stockAccountId !== undefined ? { accountId: stockAccountId } : {}),
      ...(dto.transactionDate !== undefined ? { transactionDate } : {}),
      ...(dto.quantity !== undefined ? { quantity: dto.quantity } : {}),
      ...(dto.commission !== undefined ? { commission: dto.commission } : {}),
      ...(dto.charges !== undefined ? { charges: dto.charges } : {}),
      ...(dto.fundingAccountId !== undefined
        ? { fundingAccountId: dto.fundingAccountId }
        : {}),
      ...(dto.exchangeRate !== undefined
        ? { exchangeRate: dto.exchangeRate }
        : {}),
      ...(dto.description !== undefined
        ? { description: dto.description }
        : {}),
      ...(dto.status !== undefined ? { status: dto.status } : {}),
    };

    // The stock legs of the option's exercises, in any account, which the
    // SO-6 sync in the rebuild may re-derive: locked with the pair's own
    // accounts by the edit's opening lock (an unlocked read, as `remove()`'s
    // pre-read is).
    const legAccountIds = await withScopedDb(this.dataSource, (m) =>
      exerciseLegAccountIds(m, userId, [option]),
    );
    let resolved: ExerciseWrite | null = null;
    await this.update(userId, stock.id, stockDto, {
      exercisePair: {
        lockAccountIds: [option.accountId, optionAccountId, ...legAccountIds],
        beforeWrite: async (manager) => {
          await lockUnchangedInvestmentRow(manager, userId, option);
          if (statusChanged) {
            await assertStatusChangeAccountsOpen(manager, [option.accountId]);
          }
          await assertSecuritiesActiveIn(manager, userId, [option.securityId]);
          resolved = await resolveExerciseWrite(manager, userId, {
            action: option.action,
            securityId: option.securityId,
            accountId: optionAccountId,
            settlementAccountId: stockAccountId ?? stock.accountId,
            transactionDate,
            quantity,
            rowId: option.id,
          });
          // The stock leg follows the option: an option whose terms moved
          // since the pair was written is re-entered, not edited.
          if (
            resolved.underlyingSecurityId !== stock.securityId ||
            resolved.stockAction !== stock.action
          ) {
            throw new ConflictException(
              tr(
                "errors.securities.exerciseUnderlyingChanged",
                "The option's underlying security or call/put changed after this exercise was recorded. Delete the exercise and record it again.",
              ),
            );
          }
        },
        afterWrite: async (manager) => {
          const next = resolved as unknown as ExerciseWrite;
          await manager.update(
            InvestmentTransaction,
            { id: option.id, userId },
            {
              accountId: optionAccountId,
              transactionDate,
              quantity: next.quantity,
              ...(dto.description !== undefined
                ? { description: dto.description }
                : {}),
              ...(dto.status !== undefined ? { status: dto.status } : {}),
            },
          );
          await this.settleExercisePositions(
            manager,
            userId,
            [
              {
                accountId: option.accountId,
                securityId: next.optionSecurityId,
              },
              { accountId: optionAccountId, securityId: next.optionSecurityId },
            ],
            {
              accountId: stockAccountId ?? stock.accountId,
              securityId: next.underlyingSecurityId,
            },
          );
        },
      },
    });

    this.triggerRecalcWithCashAccount(option.accountId, userId);
    if (optionAccountId !== option.accountId) {
      this.triggerRecalcWithCashAccount(optionAccountId, userId);
    }
    return this.findOne(userId, edited.id);
  }

  /**
   * The preview of an exercise or assignment, through the commit's own
   * resolution (`resolveExerciseWrite`) and the stock trade's own preview, so
   * the card shows the cash, commission, charges and total the stock leg will
   * store and is refused where the commit is. An edit starts from the pair as
   * stored: the stock leg's account, funding account, lines and rate.
   */
  private async previewExercise(
    userId: string,
    input: Parameters<
      InvestmentTransactionsService["previewCreateInvestmentTransaction"]
    >[1],
    account: Account,
    security: Security,
  ): Promise<CreateInvestmentTransactionPreview> {
    assertExerciseRequestExtras({
      accruedInterest: input.accruedInterest,
      incomeCategoryId: input.incomeCategoryId,
    });
    const editingRow = input.editing
      ? await this.findOne(userId, input.editing.transactionId)
      : null;
    const pair = editingRow
      ? await this.findExercisePair(userId, editingRow)
      : null;
    const stored = pair?.stock ?? null;
    const plan = await withScopedDb(this.dataSource, (m) =>
      resolveExerciseWrite(m, userId, {
        action: input.action,
        securityId: security.id,
        accountId: input.accountId,
        settlementAccountId: input.settlementAccountId ?? stored?.accountId,
        transactionDate: input.transactionDate,
        quantity: input.quantity,
        price: input.price,
        rowId: pair?.option.id ?? null,
      }),
    );
    this.assertExerciseTotal(plan, {
      totalAmount: input.totalAmount,
      commission: input.commission,
      charges: input.charges as CreateInvestmentTransactionDto["charges"],
    });
    const stock = await this.previewCreateInvestmentTransaction(userId, {
      accountId: plan.settlementAccountId,
      action: plan.stockAction,
      transactionDate: input.transactionDate,
      securityId: plan.underlyingSecurityId,
      quantity: plan.quantity,
      price: plan.strike,
      commission: input.commission,
      charges: input.charges,
      fundingAccountId:
        input.fundingAccountId ?? stored?.fundingAccountId ?? undefined,
      exchangeRate: input.exchangeRate,
      description: input.description,
      editing: stored
        ? {
            transactionId: stored.id,
            securityId: stored.securityId,
            action: stored.action,
            transactionDate: stored.transactionDate,
            bondInstrumentId: stored.bondInstrumentId,
            exchangeRate: Number(stored.exchangeRate),
            charges: (stored.charges ?? []).map((line) => ({
              kind: line.kind,
              amount: line.amount,
              categoryId: line.categoryId,
              memo: line.memo,
              needsReview: line.needsReview,
              categoryName: line.category?.name ?? null,
            })),
            commission: Number(stored.commission ?? 0),
            incomeCategoryId: stored.incomeCategoryId,
            stored: {
              quantity:
                stored.quantity === null ? null : Number(stored.quantity),
              price: stored.price === null ? null : Number(stored.price),
              totalAmount: Number(stored.totalAmount ?? 0),
            },
          }
        : undefined,
    });
    const settlement =
      plan.settlementAccountId === account.id
        ? account
        : await this.accountsService.findOne(userId, plan.settlementAccountId);
    return {
      ...stock,
      accountId: account.id,
      accountName: account.name,
      accountCurrency: account.currencyCode,
      action: input.action,
      securityId: security.id,
      symbol: security.symbol,
      securityName: security.name,
      securityCurrency: security.currencyCode,
      quantity: plan.quantity,
      price: plan.strike,
      accruedInterest: 0,
      bondInstrumentId: null,
      bondSeriesCode: null,
      redemptionSplit: null,
      incomeCategoryId: null,
      incomeCategoryName: null,
      grossAmount: null,
      settlementAccountId: plan.settlementAccountId,
      settlementAccountName: settlement.name,
    };
  }

  /**
   * Create many investment transactions in one go for the "paste a table" bulk
   * approval flow. Best-effort: each row is created through the single-row
   * `create()` (its own scoped transaction, holdings/cash effects, action
   * history) so a
   * row that fails -- a bad oversell, an unknown security -- is collected into
   * `skipped` rather than aborting the rest. Rows are processed in input order
   * so dependent rows (e.g. a BUY before a later SELL) compound correctly. The
   * expensive post-commit side effects `create()` triggers (net-worth recalc is
   * debounced; the SPLIT holdings rebuild is idempotent) collapse naturally
   * across the batch.
   */
  async createBulk(
    userId: string,
    dtos: CreateInvestmentTransactionDto[],
  ): Promise<BulkCreateResult<InvestmentTransaction>> {
    const created: InvestmentTransaction[] = [];
    const skipped: BulkCreateSkip[] = [];
    for (let index = 0; index < dtos.length; index++) {
      try {
        created.push(
          await this.create(userId, dtos[index], { deferBondRecompute: true }),
        );
      } catch (error) {
        skipped.push({ index, reason: bulkSkipReason(error) });
        this.logger.warn(
          `Bulk investment row ${index} skipped: ${
            error instanceof Error ? error.message : error
          }`,
        );
      }
    }
    // Once per security, after the whole batch has committed.
    await this.securitiesService.recomputeBondPricesAfterWrite(
      userId,
      created.map((row) => row.securityId),
    );
    return { created, skipped };
  }

  /**
   * The split of a bond redemption applied to what the caller supplied
   * (`applyRedemptionSplit`), or null when the security is not linked to a bond
   * program, or the caller stated both price and accrued interest and the split
   * cannot be worked out (the write guard still refuses what is wrong). With
   * no series named, the one series the account holds is used and (for a new
   * row) named on it; none or several are refused, because the split is of one
   * series' lots. A refused split refuses the preview: no price or interest is
   * ever guessed.
   */
  private async fillBondRedemption(
    userId: string,
    row: {
      accountId: string;
      securityId: string;
      transactionDate: string;
      quantity: number;
      price: number | null;
      totalAmount: number | undefined;
      commission: number;
      accruedInterest: number;
      series: { id: string | null; code: string | null };
      excludeTransactionId?: string;
      pinSeries: boolean;
      // A write that names no series and holds none or several keeps the
      // stated figures; the preview refuses instead, so the person is told.
      skipWhenSeriesUnresolved?: boolean;
    },
  ): Promise<{
    series: { id: string | null; code: string | null };
    filled: FilledRedemption;
  } | null> {
    const linked = await withScopedDb(
      this.dataSource,
      async (m) =>
        (await programOfSecurity(m, userId, row.securityId)) !== null,
    );
    if (!linked || !Number.isInteger(row.quantity) || row.quantity <= 0) {
      return null;
    }
    const bothStated =
      row.accruedInterest > 0 &&
      (row.price !== null || row.totalAmount !== undefined);
    const date = String(row.transactionDate).slice(0, 10);

    let series = row.series;
    let splitSeriesId = series.id;
    if (splitSeriesId === null) {
      const { holdings } = await this.bondHoldingsService.seriesHoldings(
        userId,
        row.securityId,
        row.accountId,
        date,
        row.excludeTransactionId,
      );
      if (holdings.length !== 1) {
        if (bothStated || row.skipWhenSeriesUnresolved) return null;
        throw new BadRequestException({
          message: tr(
            "errors.bonds.REDEEM_SERIES_REQUIRED",
            `Name the bond series being redeemed (bondSeriesCode): the account holds ${holdings.length} series of this security on ${date}, so the price and accrued interest cannot be worked out from the redemption split.`,
            { count: String(holdings.length), date },
          ),
          errorCode: "REDEEM_SERIES_REQUIRED",
        });
      }
      splitSeriesId = holdings[0].instrumentId;
      if (row.pinSeries) {
        series = { id: splitSeriesId, code: holdings[0].seriesCode };
      }
    }

    let split;
    try {
      split = await this.bondHoldingsService.redemptionSplit(
        userId,
        row.securityId,
        row.accountId,
        splitSeriesId,
        date,
        row.quantity,
        row.excludeTransactionId,
      );
    } catch (error) {
      // A removal the account cannot cover is the write guard's refusal; when
      // the caller stated both figures the split is only a comparison.
      if (bothStated && error instanceof HttpException) return null;
      throw error;
    }
    if (
      split.refusal !== null ||
      split.payout === null ||
      split.interest === null ||
      split.principalReturned === null ||
      split.principal === null ||
      split.deduction === null
    ) {
      if (bothStated) return null;
      const code = split.refusal ?? "RATE_UNKNOWN";
      throw new BadRequestException({
        message: tr(
          "errors.bonds.REDEMPTION_SPLIT_REFUSED",
          `The redemption of series ${series.code ?? ""} on ${date} cannot be split into returned principal and interest (${code}), so no price or accrued interest was filled in. Correct the date or quantity, or enter both the price and the accrued interest yourself.`,
          { series: series.code ?? "", date, code },
        ),
        errorCode: code,
      });
    }
    return {
      series,
      filled: applyRedemptionSplit(
        {
          principal: Number(split.principal),
          deduction: Number(split.deduction),
          interest: Number(split.interest),
          principalReturned: Number(split.principalReturned),
          payout: Number(split.payout),
        },
        {
          quantity: row.quantity,
          price: row.price,
          totalAmount: row.totalAmount,
          commission: row.commission,
          accruedInterest: row.accruedInterest,
        },
      ),
    };
  }

  /**
   * Validate and resolve a proposed investment transaction WITHOUT persisting
   * it. Used by the MCP `create_investment_transaction` dry-run/confirm path and
   * the AI Assistant confirmation flow so both surfaces validate, match the
   * security by symbol or name, and compute the cash impact identically.
   *
   * The security reference (`securityQuery`) is matched by ticker symbol or
   * name via `SecuritiesService.resolveBySymbolOrName`; an ambiguous or unknown
   * reference throws a 4xx the caller can surface. Action-specific requirements
   * mirror `create()` so the preview fails the same way the real write would.
   */
  async previewCreateInvestmentTransaction(
    userId: string,
    input: {
      accountId: string;
      action: InvestmentAction;
      transactionDate: string;
      securityQuery?: string;
      quantity?: number;
      price?: number;
      commission?: number;
      /** ADJUST_COST_BASIS: the signed change, or the basis a statement shows. */
      basisAdjustment?: number | string | null;
      targetCostBasis?: number | string | null;
      /** The row's fees and taxes; see `create()`. */
      charges?: readonly ChargeLineInput[] | null;
      /** The Income category of a distribution's gross. */
      incomeCategoryId?: string | null;
      /** The executed total, when the caller knows it; see `create()`. */
      totalAmount?: number;
      accruedInterest?: number;
      fundingAccountId?: string;
      /**
       * The account a trade embedded in a split settles in: its split's own.
       * Decides the rate and the cash the card shows, and is never a funding
       * account, which an embedded row does not have.
       */
      splitAccountId?: string;
      /** EXERCISE and ASSIGNMENT: the account the stock settles in; see `create()`. */
      settlementAccountId?: string;
      /**
       * A security already resolved, by id: an exercise's underlying, whose
       * stock trade is previewed through this same path. Wins over
       * `securityQuery`.
       */
      securityId?: string;
      exchangeRate?: number;
      description?: string;
      /** The bond series by code or id; wins over `bondInstrumentId`. */
      bondSeriesCode?: string;
      /** A series the row already stores (an edit): kept unless it no longer fits. */
      bondInstrumentId?: string | null;
      /**
       * The row an edit starts from. With no series named, a change of none of
       * the security, action or date keeps its stored series as it is, NULL
       * included (what `update()` does, INV-BOND-007).
       */
      editing?: {
        transactionId: string;
        securityId: string | null;
        action: string;
        transactionDate: string;
        bondInstrumentId: string | null;
        /**
         * The row's own rate. Kept when the edit names none and leaves the
         * security as it is: what `update()` does (INV-FX-002), and the rate the
         * adapters commit is the one this preview returns.
         */
        exchangeRate?: number;
        /**
         * The row's stored lines, commission and income category: what a
         * request that states only `commission`, or none of them, is resolved
         * against, as `update()` resolves it (spec 7.2).
         */
        charges?: readonly StoredChargeLine[];
        commission?: number;
        incomeCategoryId?: string | null;
        /** The row's stored change in cost basis and its status, which `resolveEditedBasisAdjustment` reads. */
        basisAdjustment?: number | null;
        status?: TransactionStatus;
        /**
         * The row's stored quantity, price and total. With them the preview
         * resolves its figures as `update()` does
         * (`resolveEditedInvestmentAmounts`): an edit that moves none of them
         * keeps the stored total instead of re-deriving it from a price that
         * is only a rounded quotient, or absent on an imported row.
         */
        stored?: {
          quantity: number | null;
          price: number | null;
          totalAmount: number;
        };
      };
    },
  ): Promise<CreateInvestmentTransactionPreview> {
    const account = await this.accountsService.findOne(userId, input.accountId);
    if (account.accountType !== "INVESTMENT") {
      throw new BadRequestException(
        tr(
          "errors.securities.accountMustBeInvestment",
          "Account must be of type INVESTMENT",
        ),
      );
    }

    // Match the security by symbol or name when a reference was supplied.
    let security: Security | null = input.securityId
      ? await this.securitiesService.findOne(userId, input.securityId)
      : null;
    if (!security && input.securityQuery && input.securityQuery.trim()) {
      const resolved = await this.securitiesService.resolveBySymbolOrName(
        userId,
        input.securityQuery,
      );
      if (!resolved.match) {
        if (resolved.candidates.length > 0) {
          const list = resolved.candidates
            .map((c) => `${c.symbol} (${c.name})`)
            .join(", ");
          throw new BadRequestException(
            tr(
              "errors.securities.ambiguousSecurity",
              `"${input.securityQuery}" matches multiple securities: ${list}. Use the exact ticker symbol.`,
              { query: input.securityQuery, list },
            ),
          );
        }
        throw new BadRequestException(
          tr(
            "errors.securities.securityNotFoundByQuery",
            `No security matches "${input.securityQuery}". Add the security first or check the ticker symbol.`,
            { query: input.securityQuery },
          ),
        );
      }
      security = resolved.match;
    }
    // What create() refuses in its transaction (#2323), told before a card is
    // offered.
    if (security) assertSecurityActive(security);

    // Mirror create()'s action-specific requirements so a preview rejected here
    // is exactly what the real write would reject.
    if (actionRequiresSecurity(input.action) && !security) {
      throw new BadRequestException(
        tr(
          "errors.securities.securityIdRequired",
          `Security ID is required for ${input.action} transactions`,
          { action: input.action },
        ),
      );
    }
    if (
      input.action === InvestmentAction.SPLIT &&
      (!input.quantity || Number(input.quantity) <= 0)
    ) {
      throw new BadRequestException(
        tr(
          "errors.securities.splitRatioRequired",
          "Split ratio (quantity) must be greater than zero",
        ),
      );
    }
    // An exercise previews its stock trade at the strike (section 6.3).
    if (security && isExerciseOrAssignment(input.action)) {
      return this.previewExercise(userId, input, account, security);
    }
    if (input.settlementAccountId) {
      throw new BadRequestException(
        tr(
          "errors.securities.settlementAccountOnlyForExercise",
          "Only an exercise or an assignment settles in another account. Choose the account on the transaction itself instead.",
        ),
      );
    }

    let fundingAccount: Account | null = null;
    if (input.fundingAccountId) {
      fundingAccount = await this.accountsService.findOne(
        userId,
        input.fundingAccountId,
      );
    }

    const settlesIn = input.splitAccountId
      ? await this.accountsService.findOne(userId, input.splitAccountId)
      : fundingAccount;

    // Round to each column's scale up front so the preview, the signed
    // descriptor, and the persisted row all carry identical values (and the
    // confirm-time DTO validation, which caps decimal places, never trips on a
    // value the user already approved).
    let quantity =
      input.quantity !== undefined && input.quantity !== null
        ? roundToDecimals(Number(input.quantity), 8)
        : null;
    // The lines and the commission the commit will store, by the commit's own
    // resolution, so a preview refuses what the write refuses (spec 7.2, 7.3).
    // A stated charge is rounded to the four places the confirm-time DTO
    // caps it at, so the figure the person approves is the one that validates
    // and is stored; a stored one keeps the places it has.
    const statedMoney = (value: number): number =>
      roundToDecimals(Number(value) || 0, FIAT_MONEY_DECIMALS);
    const chargePlan = await this.planCharges(userId, null, {
      action: input.action,
      storedLines: input.editing?.charges ?? [],
      storedCommission: input.editing?.commission ?? 0,
      charges: input.charges?.map((line) => ({
        ...line,
        amount: statedMoney(line.amount),
      })),
      commission:
        input.commission === undefined || input.commission === null
          ? undefined
          : statedMoney(input.commission),
    });
    const commission = chargePlan.commission;
    const incomeCategoryId = resolveIncomeCategoryId({
      action: input.action,
      stored: input.editing?.incomeCategoryId ?? null,
      requested: input.incomeCategoryId,
    });
    // Only the categories this request names: a stored one was checked when
    // it was written, and cannot have changed type since (INV-CHARGE-004).
    const namedIncomeCategoryId =
      input.incomeCategoryId === undefined ? null : incomeCategoryId;
    if (
      namedIncomeCategoryId !== null ||
      chargePlan.lines?.some((line) => line.categoryId !== null)
    ) {
      await withScopedDb(this.dataSource, (m) =>
        fitInvestmentCategories(m, userId, {
          charges: chargePlan.lines,
          incomeCategoryId: namedIncomeCategoryId,
        }),
      );
    }
    // What the card shows: the lines the commit leaves on the row, named.
    const { chargeLines, incomeCategoryName } = await withScopedDb(
      this.dataSource,
      (m) =>
        nameInvestmentChargePreview(m, userId, {
          lines: chargePlan.lines ?? input.editing?.charges ?? [],
          incomeCategoryId,
        }),
    );
    const suppliedInterest = roundToDecimals(
      Number(input.accruedInterest ?? 0),
      4,
    );
    this.assertAccruedInterestAllowed(input.action, suppliedInterest, false);

    // An expiry's rules and derived quantity, by the commit's own resolution
    // (docs/specs/stock-options.md section 7). On an edit, a quantity or price
    // equal to the stored one is the row resent, not a request, as
    // `update()` reads it.
    const editingStored =
      input.editing && input.editing.action === input.action
        ? input.editing.stored
        : undefined;
    const expiry = isExpirationAction(input.action)
      ? await withScopedDb(this.dataSource, (m) =>
          resolveExpirationWrite(m, userId, {
            securityId: security?.id ?? null,
            accountId: input.accountId,
            transactionDate: input.transactionDate,
            quantity:
              editingStored && quantity === editingStored.quantity
                ? undefined
                : quantity,
            price:
              input.editing && input.price === input.editing.stored?.price
                ? undefined
                : input.price,
            commission,
            fundingAccountId: input.fundingAccountId ?? null,
            rowId: input.editing?.transactionId ?? null,
          }),
        )
      : null;
    if (expiry) quantity = expiry.quantity;

    // An adjustment's rules and the change it stores, by the commit's own
    // resolution (docs/specs/adjust-cost-basis.md section 4).
    assertBasisAdjustmentAction(input.action, input);
    const adjustment = isBasisAdjustment(input.action)
      ? await withScopedDb(this.dataSource, (m) => {
          const statement = {
            accountId: input.accountId,
            securityId: security?.id ?? null,
            transactionDate: input.transactionDate,
            basisAdjustment: input.basisAdjustment,
            targetCostBasis: input.targetCostBasis,
            quantity: input.quantity,
            price: input.price,
            commission,
            fundingAccountId: input.fundingAccountId ?? null,
          };
          return input.editing
            ? resolveEditedBasisAdjustment(
                m,
                userId,
                {
                  id: input.editing.transactionId,
                  accountId: input.accountId,
                  securityId: input.editing.securityId,
                  action: input.editing.action,
                  transactionDate: input.editing.transactionDate,
                  basisAdjustment: input.editing.basisAdjustment ?? null,
                  status:
                    input.editing.status ?? TransactionStatus.UNRECONCILED,
                },
                statement,
              )
            : resolveBasisAdjustmentWrite(m, userId, statement);
        })
      : null;
    if (adjustment) quantity = null;

    // The series the commit will store, resolved by the same function and
    // refused the same way (INV-BOND-007), so the person is not asked to confirm
    // what cannot be written. An edit that changes none of the security, the
    // action and the date, and names no series, keeps the stored one as it is.
    const keepStored =
      input.editing !== undefined &&
      !input.bondSeriesCode?.trim() &&
      keepsStoredSeries(input.editing, {
        securityId: security?.id ?? null,
        action: input.action,
        transactionDate: input.transactionDate,
        bondInstrumentId: undefined,
      });
    let series = await withScopedDb(this.dataSource, async (m) => {
      const id = await resolveTransactionSeries(m, userId, {
        keepStored,
        securityId: security?.id,
        action: input.action,
        transactionDate: input.transactionDate,
        bondInstrumentId: input.bondInstrumentId,
        bondSeriesReference: input.bondSeriesCode,
        requested: false,
      });
      return { id, code: await seriesCodeOf(m, id) };
    });

    // A redemption of a bond-linked security: the server works out the split of
    // what it pays into returned principal and interest, so the interest is not
    // booked as a capital gain (INV-BOND-009). A preview is the commit's code.
    let suppliedPrice: number | null =
      !expiry &&
      !adjustment &&
      input.price !== undefined &&
      input.price !== null
        ? roundToDecimals(Number(input.price), INVESTMENT_PRICE_DECIMALS)
        : null;
    let suppliedTotal = input.totalAmount;
    let accruedInterest = suppliedInterest;
    let redemptionSplit: BondRedemptionSplitPreview | null = null;
    let redemptionFilled = false;
    if (
      input.action === InvestmentAction.REDEEM &&
      security &&
      quantity !== null
    ) {
      const redemption = await this.fillBondRedemption(userId, {
        accountId: input.accountId,
        securityId: security.id,
        transactionDate: input.transactionDate,
        quantity,
        price: suppliedPrice,
        totalAmount: suppliedTotal,
        commission,
        accruedInterest,
        series,
        excludeTransactionId: input.editing?.transactionId,
        // A new row names the series its split was worked out for; an edit
        // keeps the stored one as it is (INV-BOND-007).
        pinSeries: input.editing === undefined,
      });
      if (redemption) {
        series = redemption.series;
        suppliedPrice = redemption.filled.price;
        suppliedTotal = redemption.filled.totalAmount;
        accruedInterest = redemption.filled.accruedInterest;
        redemptionSplit = redemption.filled.split;
        redemptionFilled = true;
      }
    }

    // The same door the write goes through, so a preview of a trade entered by
    // its executed total shows the total the commit will store and the price it
    // will derive -- at the price column's own ten decimals, not six. An edit
    // goes through the edit's door, compared by value against the stored row
    // as `update()` compares it, unless the server has just worked out a
    // redemption's figures itself.
    const storedAmounts = input.editing?.stored;
    const { totalAmount, price: resolvedPrice } =
      storedAmounts && input.editing && !redemptionFilled
        ? resolveEditedInvestmentAmounts({
            prior: {
              action: input.editing.action,
              quantity: storedAmounts.quantity,
              price: storedAmounts.price,
              commission: input.editing.commission ?? 0,
              totalAmount: storedAmounts.totalAmount,
            },
            next: {
              action: input.action,
              quantity,
              price: suppliedPrice,
              commission,
            },
            stated: {
              quantity,
              price: suppliedPrice,
              totalAmount: suppliedTotal ?? undefined,
            },
          })
        : resolveInvestmentAmounts({
            action: input.action,
            quantity,
            price: suppliedPrice,
            commission,
            totalAmount: suppliedTotal,
          });
    // The price the commit stores: an Add Shares without a positive one is
    // unpriced, as `create()` and `update()` store it.
    const price = storedShareAdditionPrice(input.action, resolvedPrice) ?? null;
    await this.withChargeRefusalFormat(userId, null, (format) =>
      assertChargesWithinGross(input.action, totalAmount, commission, format),
    );

    // An edit that names no rate and keeps the security keeps the row's own
    // rate: the account and the funding account cannot change through the
    // edit preview, so the currency pair is the stored one (A26-M20). Only a
    // different security re-resolves, for its pair, as `update()` does.
    // An adjustment's rate follows its date, as `update()` re-resolves it.
    const adjustmentMoved =
      adjustment !== null &&
      (input.editing?.action !== input.action ||
        input.editing.transactionDate !== input.transactionDate);
    const keptRate =
      !adjustmentMoved &&
      input.exchangeRate === undefined &&
      input.editing?.exchangeRate !== undefined &&
      (security?.id ?? null) === input.editing.securityId
        ? input.editing.exchangeRate
        : undefined;
    const exchangeRate = await this.resolveCashExchangeRate(
      userId,
      input.accountId,
      settlesIn?.id ?? null,
      security?.id ?? null,
      input.exchangeRate ?? keptRate,
      input.transactionDate,
      // A preview built inside a caller's transaction (the email-receipt
      // pipeline holds the receipt's row lock while it builds a trade card)
      // reads only the stored rates: a provider call there would hold the
      // lock and a pooled connection for the provider's response time, and
      // its fetched window would commit or roll back with the receipt. A
      // missing rate is then refused by name, and the card waits for the
      // rate cron (A26-L18). A request-scoped preview still fetches.
      { fetchMissing: getActiveScopedManager() === undefined },
    );

    // Signed cash impact in the security's currency, converted to the cash
    // account's currency for display. Zero for the share-only actions, which
    // create no linked cash transaction.
    const cashImpactSecurity = computeInvestmentCashImpact(
      input.action,
      Number(quantity ?? 0),
      Number(price ?? 0),
      commission,
      accruedInterest,
      totalAmount,
    );

    let cashAccountName: string | null = null;
    let cashCurrency: string | null = null;
    let cashAmount: number | null = null;
    if (cashImpactSecurity !== 0) {
      const cashAccount =
        settlesIn ?? (await this.findCashAccount(userId, input.accountId));
      const cashCurrencyEntity = await this.currenciesService.findOne(
        cashAccount.currencyCode,
      );
      cashAccountName = cashAccount.name;
      cashCurrency = cashAccount.currencyCode;
      cashAmount = roundToDecimals(
        cashImpactSecurity * exchangeRate,
        cashCurrencyEntity.decimalPlaces,
      );
    }

    return {
      ...(adjustment
        ? {
            basisAdjustment: adjustment.basisAdjustment,
            ...(adjustment.targetCostBasis !== undefined
              ? { targetCostBasis: adjustment.targetCostBasis }
              : {}),
            costBasisBefore: adjustment.costBasisBefore,
            costBasisAfter: adjustment.costBasisAfter,
          }
        : {}),
      accountId: account.id,
      accountName: account.name,
      accountCurrency: account.currencyCode,
      action: input.action,
      transactionDate: input.transactionDate,
      securityId: security?.id ?? null,
      symbol: security?.symbol ?? null,
      securityName: security?.name ?? null,
      securityCurrency: security?.currencyCode ?? null,
      quantity,
      price,
      // At the four places a request can state: the adapters sign this figure
      // and send it back through the write's DTO. A stored commission of more
      // places resent at four is the stored one, not a change
      // (`resolveChargePlan`), so the row keeps every place it has.
      commission: statedMoney(commission),
      accruedInterest,
      totalAmount,
      exchangeRate,
      fundingAccountId: fundingAccount?.id ?? null,
      cashAccountName,
      cashCurrency,
      cashAmount,
      description: stripHtml(input.description) || null,
      bondInstrumentId: series.id,
      bondSeriesCode: series.code,
      redemptionSplit,
      charges: chargePlan.lines,
      incomeCategoryId,
      grossAmount: investmentGrossAmount({
        action: input.action,
        totalAmount,
        commission,
      }),
      chargeLines,
      incomeCategoryName,
      ...(input.charges !== undefined && input.charges !== null
        ? {
            statedCharges: (chargePlan.lines ?? []).map((line) => ({
              kind: line.kind,
              amount: line.amount,
              categoryId: line.categoryId,
              memo: line.memo,
            })),
          }
        : {}),
      ...(input.incomeCategoryId !== undefined
        ? { statedIncomeCategoryId: incomeCategoryId }
        : {}),
    };
  }

  /**
   * Validate and resolve a proposed edit to an existing investment transaction
   * WITHOUT persisting it. Only the provided fields change; every other field
   * (account, action, date, security, quantity, price, commission, funding
   * account, description) is kept from the stored transaction. The resulting
   * state is run back through the same validation/total/cash computation as a
   * create so the preview equals what `update()` will persist.
   */
  async previewUpdateInvestmentTransaction(
    userId: string,
    transactionId: string,
    input: {
      action?: InvestmentAction;
      transactionDate?: string;
      securityQuery?: string;
      quantity?: number;
      price?: number;
      commission?: number;
      /** ADJUST_COST_BASIS: the signed change, or the basis a statement shows. */
      basisAdjustment?: number | string | null;
      targetCostBasis?: number | string | null;
      charges?: readonly ChargeLineInput[] | null;
      incomeCategoryId?: string | null;
      accruedInterest?: number;
      exchangeRate?: number;
      description?: string;
      bondSeriesCode?: string;
    },
  ): Promise<UpdateInvestmentTransactionPreview> {
    const existing = await this.findOne(userId, transactionId);
    // update() refuses an edit of a deactivated security's row (#2323).
    if (existing.security) assertSecurityActive(existing.security);
    // The refusal update() makes on a split cash leg, asked of the card too.
    await withScopedDb(this.dataSource, (m) =>
      assertInvestmentCashLegsNotSplit(m, [existing.transactionId]),
    );

    const hasChange =
      input.action !== undefined ||
      input.transactionDate !== undefined ||
      input.securityQuery !== undefined ||
      input.quantity !== undefined ||
      input.price !== undefined ||
      input.commission !== undefined ||
      statesBasisAdjustment(input) ||
      input.charges !== undefined ||
      input.incomeCategoryId !== undefined ||
      input.accruedInterest !== undefined ||
      input.exchangeRate !== undefined ||
      input.description !== undefined ||
      input.bondSeriesCode !== undefined;
    if (!hasChange) {
      throw new BadRequestException(
        tr(
          "errors.securities.noUpdateFields",
          "Provide at least one field to change.",
        ),
      );
    }

    // An exercise pair is edited as one (`update()` -> `updateExercise`), so
    // its card is the exercise's, from the option leg, refused where the
    // commit refuses an edit of either leg.
    const pair = await this.findExercisePair(userId, existing);
    if (pair) {
      assertExercisePairEdit(
        existing,
        {
          action: input.action,
          price: input.price,
          accruedInterest: input.accruedInterest,
          incomeCategoryId: input.incomeCategoryId,
          securityId:
            input.securityQuery !== undefined &&
            input.securityQuery !== existing.security?.symbol
              ? input.securityQuery
              : undefined,
        },
        existing.id === pair.stock.id ? pair.stock : null,
      );
    }
    const base = pair?.option ?? existing;
    const nextAction = input.action ?? base.action;
    // An adjustment stores no quantity, price or funding account, so a row this
    // edit turns into one brings none of its own; only what the edit itself
    // states is judged, as `update()` judges it.
    const adjusts = isBasisAdjustment(nextAction);

    const preview = await this.previewCreateInvestmentTransaction(userId, {
      accountId: base.accountId,
      action: nextAction,
      transactionDate: input.transactionDate ?? base.transactionDate,
      securityQuery: input.securityQuery ?? base.security?.symbol,
      basisAdjustment: input.basisAdjustment,
      targetCostBasis: input.targetCostBasis,
      quantity:
        input.quantity ??
        (!adjusts && base.quantity !== null && base.quantity !== undefined
          ? Number(base.quantity)
          : undefined),
      // A row this edit turns into an Add Shares keeps no price the edit does
      // not state, as `update()` stores it.
      price:
        input.price ??
        (!adjusts &&
        base.price !== null &&
        base.price !== undefined &&
        !(
          input.action === InvestmentAction.ADD_SHARES &&
          base.action !== InvestmentAction.ADD_SHARES
        )
          ? Number(base.price)
          : undefined),
      // Only what the request states: an unstated commission is resolved
      // against the stored lines below, as `update()` resolves it.
      commission: input.commission,
      charges: input.charges,
      incomeCategoryId: input.incomeCategoryId,
      // `findOne` reads it off the companion, so an edit that does not mention
      // the interest keeps it -- the same rule `update()` applies.
      accruedInterest:
        input.accruedInterest ?? Number(base.accruedInterest ?? 0),
      fundingAccountId: adjusts
        ? undefined
        : (base.fundingAccountId ?? undefined),
      splitAccountId: base.splitParentAccount?.id,
      // Only an explicit override changes the rate; otherwise the row keeps
      // its own unless the security changes (`editing.exchangeRate` below),
      // matching update()'s precedence. The adapters commit what this
      // preview returns, so a re-resolved market rate here would be written
      // as if the person had asked for it.
      exchangeRate: input.exchangeRate,
      description: input.description ?? base.description ?? undefined,
      bondSeriesCode: input.bondSeriesCode,
      // Kept as stored unless the edit names another (or no longer fits).
      bondInstrumentId: base.bondInstrumentId,
      // With no series named, an edit that changes none of the security, the
      // action and the date keeps the stored series as it is, NULL included.
      editing: {
        transactionId: base.id,
        securityId: base.securityId,
        action: base.action,
        transactionDate: base.transactionDate,
        bondInstrumentId: base.bondInstrumentId,
        exchangeRate: Number(base.exchangeRate),
        charges: (base.charges ?? []).map((line) => ({
          kind: line.kind,
          amount: line.amount,
          categoryId: line.categoryId,
          memo: line.memo,
          needsReview: line.needsReview,
          categoryName: line.category?.name ?? null,
        })),
        commission: Number(base.commission ?? 0),
        incomeCategoryId: base.incomeCategoryId,
        basisAdjustment: base.basisAdjustment,
        status: base.status,
        stored: {
          quantity:
            base.quantity !== null && base.quantity !== undefined
              ? Number(base.quantity)
              : null,
          price:
            base.price !== null && base.price !== undefined
              ? Number(base.price)
              : null,
          totalAmount: Number(base.totalAmount ?? 0),
        },
      },
    });

    // An exercise pair's card edits the pair through its option leg, the row
    // the preview was built from, so the commit's action, security and price
    // are that leg's own.
    return { ...preview, transactionId: base.id };
  }

  /**
   * Validate ownership of an investment transaction the assistant proposes to
   * delete and return a display-only preview of what will be removed. The
   * actual deletion (including any linked transfer leg and cash impact) is
   * handled by `remove()`.
   */
  async previewDeleteInvestmentTransaction(
    userId: string,
    transactionId: string,
  ): Promise<DeleteInvestmentTransactionPreview> {
    const existing = await this.findOne(userId, transactionId);
    this.assertNotEmbedded(existing);
    // remove() refuses it too (#2323).
    if (existing.security) assertSecurityActive(existing.security);
    // The refusal remove() makes on a split cash leg, asked of the card too,
    // over the same rows: the row and the transfer leg deleted with it.
    await withScopedDb(this.dataSource, async (m) => {
      const linkedLeg = existing.linkedTransactionId
        ? // includes VOID rows: records read -- remove() loads the paired leg
          // whatever its status.
          await m.getRepository(InvestmentTransaction).findOne({
            where: { id: existing.linkedTransactionId, userId },
          })
        : null;
      await assertInvestmentCashLegsNotSplit(m, [
        existing.transactionId,
        linkedLeg?.transactionId,
      ]);
    });
    const adjusts = isBasisAdjustment(existing.action);
    return {
      transactionId,
      accountName: existing.account?.name ?? "",
      action: existing.action,
      transactionDate: existing.transactionDate,
      symbol: existing.security?.symbol ?? null,
      securityName: existing.security?.name ?? null,
      securityCurrency: existing.security?.currencyCode ?? null,
      // An adjustment stores a quantity of zero, which is no share count.
      quantity:
        !adjusts &&
        existing.quantity !== null &&
        existing.quantity !== undefined
          ? Number(existing.quantity)
          : null,
      price:
        existing.price !== null && existing.price !== undefined
          ? Number(existing.price)
          : null,
      commission: Number(existing.commission ?? 0),
      totalAmount: Number(existing.totalAmount ?? 0),
      ...(adjusts && existing.basisAdjustment !== null
        ? { basisAdjustment: Number(existing.basisAdjustment) }
        : {}),
      description: existing.description ?? null,
    };
  }

  /**
   * Map a resolved investment-transaction preview to the display row shown on a
   * bulk confirmation card. Inlined here (rather than reusing the builder's
   * `investmentPreviewRow`) to avoid a module cycle between this domain service
   * and `ai-action-builder.service`.
   */
  private toInvestmentPreviewRow(
    preview: CreateInvestmentTransactionPreview,
  ): AiActionPreviewRow {
    return {
      status: "ok",
      accountName: preview.accountName,
      investmentAction: preview.action,
      transactionDate: preview.transactionDate,
      symbol: preview.symbol,
      securityName: preview.securityName,
      securityCurrency: preview.securityCurrency,
      quantity: preview.quantity,
      price: preview.price,
      commission: preview.commission,
      totalAmount: preview.totalAmount,
      cashAccountName: preview.cashAccountName,
      cashCurrency: preview.cashCurrency,
      cashAmount: preview.cashAmount,
      description: preview.description,
      accruedInterest: preview.accruedInterest,
      ...basisAdjustmentPreviewFields(preview),
      bondSeriesCode: preview.bondSeriesCode,
      bondRedemptionSplit: preview.redemptionSplit,
      ...investmentChargePreviewFields(preview),
    };
  }

  /** Pull a user-facing 4xx reason from a preview failure, else a fallback. */
  private investmentBulkSkipReason(err: unknown): string {
    if (
      err instanceof BadRequestException ||
      err instanceof NotFoundException
    ) {
      return err.message;
    }
    this.logger.warn(
      `investment bulk row preview failed: ${
        err instanceof Error ? err.message : err
      }`,
    );
    return bulkSkipReason(err);
  }

  /**
   * Resolve + preview a single investment create row (NAMES resolved
   * internally), throwing on failure -- the single-card path. Shared by both
   * tool surfaces so they stay thin adapters.
   */
  async prepareCreateInvestmentSingle(
    userId: string,
    row: InvestmentCreateRowInput,
  ): Promise<CreateInvestmentTransactionPreview> {
    const resolved = await this.accountsService.resolveBrokerageByName(
      userId,
      row.accountName,
    );
    const account = resolved.match;
    if (!account) {
      if (resolved.candidates.length > 0) {
        const list = resolved.candidates.map((c) => c.name).join(", ");
        throw new BadRequestException(
          tr(
            "errors.accounts.ambiguousBrokerage",
            `"${row.accountName}" matches multiple brokerage accounts: ${list}. Use the exact account name.`,
            { query: row.accountName, list },
          ),
        );
      }
      throw new NotFoundException(
        tr(
          "errors.accounts.unknownInvestmentAccount",
          `Unknown account: ${row.accountName}. Use an exact name from the user's account list.`,
          { name: row.accountName },
        ),
      );
    }
    let fundingAccountId: string | undefined;
    if (row.fundingAccountName) {
      const funding = await this.accountsService.resolveByName(
        userId,
        row.fundingAccountName,
      );
      if (!funding) {
        throw new NotFoundException(
          `Unknown funding account: ${row.fundingAccountName}. Use an exact name from the user's account list.`,
        );
      }
      fundingAccountId = funding.id;
    }
    const settlementAccountId = await this.resolveSettlementAccountName(
      userId,
      row.settlementAccountName,
    );
    return this.previewCreateInvestmentTransaction(userId, {
      accountId: account.id,
      action: row.action,
      transactionDate: row.date,
      securityQuery: row.securityQuery,
      quantity: row.quantity,
      price: row.price,
      commission: row.commission,
      basisAdjustment: row.basisAdjustment,
      targetCostBasis: row.targetCostBasis,
      ...(await this.resolveToolCharges(userId, row)),
      accruedInterest: row.accruedInterest,
      fundingAccountId,
      settlementAccountId,
      exchangeRate: row.exchangeRate,
      description: row.description,
      bondSeriesCode: row.bondSeriesCode,
    });
  }

  /**
   * The account an exercise's stock trade settles in, as a tool row names it:
   * resolved as the row's own account is (a base pair name reaches its
   * brokerage side), `undefined` when the row names none.
   */
  private async resolveSettlementAccountName(
    userId: string,
    name: string | undefined,
  ): Promise<string | undefined> {
    if (!name) return undefined;
    const resolved = await this.accountsService.resolveBrokerageByName(
      userId,
      name,
    );
    if (resolved.match) return resolved.match.id;
    if (resolved.candidates.length > 0) {
      const list = resolved.candidates.map((c) => c.name).join(", ");
      throw new BadRequestException(
        tr(
          "errors.accounts.ambiguousBrokerage",
          `"${name}" matches multiple brokerage accounts: ${list}. Use the exact account name.`,
          { query: name, list },
        ),
      );
    }
    throw new NotFoundException(
      tr(
        "errors.accounts.unknownInvestmentAccount",
        `Unknown account: ${name}. Use an exact name from the user's account list.`,
        { name },
      ),
    );
  }

  /**
   * The categories a tool row names, as ids of the caller's own categories
   * (`resolveToolInvestmentCharges`); the preview then refuses one of the
   * wrong type by id, as the commit does (INV-CHARGE-004).
   */
  private resolveToolCharges(
    userId: string,
    row: Pick<InvestmentCreateRowInput, "charges" | "incomeCategory">,
  ) {
    return withScopedDb(this.dataSource, (m) =>
      resolveToolInvestmentCharges(m, userId, row),
    );
  }

  /**
   * Resolve + preview a single investment edit row, throwing on failure: the
   * one mapping from a tool's edit row to the edit preview, shared by the
   * single card, the individual cards and the bulk card of both tool
   * surfaces, so neither drops a field the other passes.
   */
  async prepareUpdateInvestmentSingle(
    userId: string,
    row: InvestmentUpdateRowInput,
  ): Promise<UpdateInvestmentTransactionPreview> {
    return this.previewUpdateInvestmentTransaction(userId, row.transactionId, {
      action: row.action,
      transactionDate: row.date,
      securityQuery: row.securityQuery,
      quantity: row.quantity,
      price: row.price,
      commission: row.commission,
      basisAdjustment: row.basisAdjustment,
      targetCostBasis: row.targetCostBasis,
      ...(await this.resolveToolCharges(userId, row)),
      accruedInterest: row.accruedInterest,
      exchangeRate: row.exchangeRate,
      description: row.description,
      bondSeriesCode: row.bondSeriesCode,
    });
  }

  /**
   * Resolve + preview each investment create row best-effort: rows that fail to
   * resolve (unknown account/security) or validate are collected into `skipped`
   * and flagged in `previewRows` rather than aborting the batch. Mirrors the
   * cash `TransactionToolPrepService.prepareCreate`.
   */
  async prepareCreateInvestmentBulk(
    userId: string,
    rows: InvestmentCreateRowInput[],
  ): Promise<PrepareInvestmentCreateBulkResult> {
    const okPreviews: CreateInvestmentTransactionPreview[] = [];
    const okIndex: number[] = [];
    const previewRows: AiActionPreviewRow[] = [];
    const skipped: BulkCreateSkip[] = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const base: AiActionPreviewRow = {
        status: "error",
        accountName: row.accountName,
        investmentAction: row.action,
        transactionDate: row.date,
        symbol: row.securityQuery ?? null,
        quantity: row.quantity ?? null,
        price: row.price ?? null,
        // The fees the row stated, as lines or as the one figure.
        commission:
          row.commission ??
          sumMoney(
            (row.charges ?? []).map((line) => line.amount),
            FIAT_MONEY_DECIMALS,
          ),
        description: row.description ?? null,
      };

      const resolved = await this.accountsService.resolveBrokerageByName(
        userId,
        row.accountName,
      );
      const account = resolved.match;
      if (!account) {
        const reason =
          resolved.candidates.length > 0
            ? `Ambiguous account: "${row.accountName}" matches ${resolved.candidates
                .map((c) => c.name)
                .join(", ")}`
            : `Unknown account: ${row.accountName}`;
        skipped.push({ index: i, reason });
        previewRows.push({ ...base, error: reason });
        continue;
      }

      let fundingAccountId: string | undefined;
      if (row.fundingAccountName) {
        const funding = await this.accountsService.resolveByName(
          userId,
          row.fundingAccountName,
        );
        if (!funding) {
          const reason = `Unknown funding account: ${row.fundingAccountName}`;
          skipped.push({ index: i, reason });
          previewRows.push({ ...base, error: reason });
          continue;
        }
        fundingAccountId = funding.id;
      }

      try {
        const settlementAccountId = await this.resolveSettlementAccountName(
          userId,
          row.settlementAccountName,
        );
        const preview = await this.previewCreateInvestmentTransaction(userId, {
          accountId: account.id,
          action: row.action,
          transactionDate: row.date,
          securityQuery: row.securityQuery,
          quantity: row.quantity,
          price: row.price,
          commission: row.commission,
          basisAdjustment: row.basisAdjustment,
          targetCostBasis: row.targetCostBasis,
          ...(await this.resolveToolCharges(userId, row)),
          accruedInterest: row.accruedInterest,
          fundingAccountId,
          settlementAccountId,
          exchangeRate: row.exchangeRate,
          description: row.description,
          bondSeriesCode: row.bondSeriesCode,
        });
        okPreviews.push(preview);
        okIndex.push(i);
        previewRows.push(this.toInvestmentPreviewRow(preview));
      } catch (err) {
        const reason = this.investmentBulkSkipReason(err);
        skipped.push({ index: i, reason });
        previewRows.push({ ...base, error: reason });
      }
    }

    return { okPreviews, okIndex, previewRows, skipped };
  }

  /**
   * Resolve + preview each investment edit best-effort, mapping the resulting
   * resolved state to a `BatchUpdateInvestmentTransactionRow` and a display row.
   * Mirrors the cash `TransactionToolPrepService.prepareUpdateBulk`.
   */
  async prepareUpdateInvestmentBulk(
    userId: string,
    rows: InvestmentUpdateRowInput[],
  ): Promise<PrepareInvestmentUpdateBulkResult> {
    const okRows: BatchUpdateInvestmentTransactionRow[] = [];
    const okIndex: number[] = [];
    const previewRows: AiActionPreviewRow[] = [];
    const skipped: BulkCreateSkip[] = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      try {
        const preview = await this.prepareUpdateInvestmentSingle(userId, row);
        okRows.push({
          transactionId: preview.transactionId,
          accountId: preview.accountId,
          action: preview.action,
          transactionDate: preview.transactionDate,
          securityId: preview.securityId,
          fundingAccountId: preview.fundingAccountId,
          quantity: preview.quantity,
          price: preview.price,
          commission: preview.commission,
          accruedInterest: preview.accruedInterest,
          exchangeRate: preview.exchangeRate,
          description: preview.description,
          bondInstrumentId: preview.bondInstrumentId,
          ...basisAdjustmentWriteFields(preview),
          ...investmentChargeWriteFields(preview),
        });
        okIndex.push(i);
        previewRows.push(this.toInvestmentPreviewRow(preview));
      } catch (err) {
        const reason = this.investmentBulkSkipReason(err);
        skipped.push({ index: i, reason });
        previewRows.push({
          status: "error",
          transactionDate: row.date ?? undefined,
          symbol: row.securityQuery ?? null,
          error: reason,
        });
      }
    }

    return { okRows, okIndex, previewRows, skipped };
  }

  /**
   * Preview each investment deletion best-effort, mapping to a batch delete row
   * and a display row. Mirrors `TransactionToolPrepService.prepareDeleteBulk`.
   */
  async prepareDeleteInvestmentBulk(
    userId: string,
    transactionIds: string[],
  ): Promise<PrepareInvestmentDeleteBulkResult> {
    const okRows: BatchDeleteInvestmentTransactionRow[] = [];
    const okIndex: number[] = [];
    const previewRows: AiActionPreviewRow[] = [];
    const skipped: BulkCreateSkip[] = [];

    for (let i = 0; i < transactionIds.length; i++) {
      const transactionId = transactionIds[i];
      try {
        const preview = await this.previewDeleteInvestmentTransaction(
          userId,
          transactionId,
        );
        okRows.push({ transactionId });
        okIndex.push(i);
        previewRows.push({
          status: "ok",
          accountName: preview.accountName,
          investmentAction: preview.action,
          transactionDate: preview.transactionDate,
          symbol: preview.symbol,
          securityName: preview.securityName,
          securityCurrency: preview.securityCurrency,
          quantity: preview.quantity,
          price: preview.price,
          commission: preview.commission,
          totalAmount: preview.totalAmount,
          ...basisAdjustmentPreviewFields(preview),
          description: preview.description,
        });
      } catch (err) {
        const reason = this.investmentBulkSkipReason(err);
        skipped.push({ index: i, reason });
        previewRows.push({ status: "error", error: reason });
      }
    }

    return { okRows, okIndex, previewRows, skipped };
  }

  /**
   * Reject investment accounts that don't track holdings. Securities can only
   * live in brokerage / standalone investment accounts (null subtype); the cash
   * sleeve (INVESTMENT_CASH) is excluded from every holdings rebuild and
   * negative-balance guard, so transferring shares into it would leave them
   * absent from the ledger while still drawing down the source.
   */
  private assertCanHoldSecurities(account: Account, label: string): void {
    if (
      account.accountSubType &&
      account.accountSubType !== AccountSubType.INVESTMENT_BROKERAGE
    ) {
      throw new BadRequestException(
        tr(
          "errors.securities.cannotHoldSecurities",
          `${label} cannot hold securities`,
          { label },
        ),
      );
    }
  }

  /**
   * Move a security between two investment accounts while preserving cost
   * basis. Creates both legs atomically: a TRANSFER_OUT in the source account
   * (drawn down at the source's running average cost) and a TRANSFER_IN in the
   * destination account at the per-share basis the source released at the
   * transfer's date (A26-M22). No cash
   * transaction is created -- shares move only, no money changes hands -- so
   * both legs use exchangeRate 1 and have a null linked cash transaction.
   */
  async transferSecurity(
    userId: string,
    dto: TransferSecurityDto,
  ): Promise<{
    transferOut: InvestmentTransaction;
    transferIn: InvestmentTransaction;
  }> {
    if (dto.fromAccountId === dto.toAccountId) {
      throw new BadRequestException(
        tr(
          "errors.securities.sourceDestMustDiffer",
          "Source and destination accounts must be different",
        ),
      );
    }

    const [fromAccount, toAccount] = await Promise.all([
      this.accountsService.findOne(userId, dto.fromAccountId),
      this.accountsService.findOne(userId, dto.toAccountId),
    ]);

    if (
      fromAccount.accountType !== "INVESTMENT" ||
      toAccount.accountType !== "INVESTMENT"
    ) {
      throw new BadRequestException(
        tr(
          "errors.securities.bothAccountsMustBeInvestment",
          "Both accounts must be of type INVESTMENT",
        ),
      );
    }

    // Securities only live in brokerage / standalone investment accounts. The
    // cash sleeve of an investment account is excluded from every holdings
    // rebuild, so shares transferred into it would silently vanish.
    this.assertCanHoldSecurities(fromAccount, "Source account");
    this.assertCanHoldSecurities(toAccount, "Destination account");

    if (toAccount.isClosed) {
      throw new BadRequestException(
        tr(
          "errors.securities.destinationAccountClosed",
          "Destination account is closed",
        ),
      );
    }

    await this.securitiesService.findOne(userId, dto.securityId);

    // Transfer legs carry no cash, so totalAmount is 0 -- matching how
    // `deriveInvestmentTotal` treats TRANSFER_IN/TRANSFER_OUT on the edit path.
    // Cost basis flows through quantity * price (per-share cost) instead.
    const totalAmount = 0;

    const { outId, inId } = await withScopedDb(
      this.dataSource,
      async (manager) => {
        // First statement of the transaction: advisory before row locks
        // (`common/db/locks.ts`), both accounts, ascending inside the helper,
        // with the stock legs of a moved option's exercises, which the SO-6
        // sync in the rebuild may re-derive.
        await lockHoldingScope(manager, [
          dto.fromAccountId,
          dto.toAccountId,
          ...(await exerciseLegAccountIds(manager, userId, [
            { securityId: dto.securityId },
          ])),
        ]);
        const closedLedgers = await beginClosedLedgerGuard(manager, userId);

        await assertSecuritiesActiveIn(manager, userId, [dto.securityId]);

        // Optional for a transfer (it moves lots, keeping their series); named,
        // it must belong to the security's program and both legs carry it.
        const bondGuard = await beginBondWriteGuard(manager, userId, [
          dto.securityId,
        ]);
        const bondInstrumentId = await resolveTransactionSeries(
          manager,
          userId,
          {
            securityId: dto.securityId,
            action: InvestmentAction.TRANSFER_OUT,
            transactionDate: dto.transactionDate,
            bondInstrumentId: dto.bondInstrumentId,
            requested: true,
          },
        );

        const transferOut = manager.create(InvestmentTransaction, {
          userId,
          accountId: dto.fromAccountId,
          securityId: dto.securityId,
          bondInstrumentId,
          fundingAccountId: null,
          action: InvestmentAction.TRANSFER_OUT,
          transactionDate: dto.transactionDate,
          quantity: dto.quantity,
          // Provisional: replaced below by the basis the ledger says this leg
          // relieves. The client's figure is only the fallback for a source
          // that does not hold the units on this date.
          price: dto.costPerShare,
          commission: 0,
          totalAmount,
          exchangeRate: 1,
          description: dto.description,
        });
        const savedOut = await manager.save(transferOut);
        const outId = savedOut.id;
        await this.processTransactionEffectsInTransaction(
          manager,
          userId,
          savedOut,
          false,
        );

        // Carry the source's basis AT THE TRANSFER'S DATE, read from the ledger
        // under the lock (A26-M22). The stored holding is today's average --
        // after a later buy it is not what the source held on the transfer's
        // date -- and the client's costPerShare is display only: a stale or zero
        // value must not be able to poison the destination's basis. The server
        // is authoritative: both legs take what the OUT leg relieves at its
        // position in the replay, divided by the quantity. `null` (the source
        // does not hold the units on that date) keeps the client figure; the
        // over-draw guard below refuses that transfer anyway.
        const releasedPerShare =
          await this.holdingsService.releasedBasisPerShare(
            userId,
            dto.securityId,
            outId,
            manager,
          );
        const carriedCost =
          releasedPerShare !== null
            ? roundToDecimals(releasedPerShare, INVESTMENT_PRICE_DECIMALS)
            : dto.costPerShare;
        if (releasedPerShare !== null) {
          await manager.update(InvestmentTransaction, outId, {
            price: carriedCost,
          });
        }

        const transferIn = manager.create(InvestmentTransaction, {
          userId,
          accountId: dto.toAccountId,
          securityId: dto.securityId,
          bondInstrumentId,
          fundingAccountId: null,
          action: InvestmentAction.TRANSFER_IN,
          transactionDate: dto.transactionDate,
          quantity: dto.quantity,
          price: carriedCost,
          commission: 0,
          totalAmount,
          exchangeRate: 1,
          description: dto.description,
        });
        const savedIn = await manager.save(transferIn);
        const inId = savedIn.id;
        await this.processTransactionEffectsInTransaction(
          manager,
          userId,
          savedIn,
          false,
        );

        // Link the two legs to each other so a later edit or delete of one
        // cascades to its pair.
        await manager.update(InvestmentTransaction, outId, {
          linkedTransactionId: inId,
        });
        await manager.update(InvestmentTransaction, inId, {
          linkedTransactionId: outId,
        });

        // Both legs' positions come from the ledger the two rows have just
        // joined, so the destination's basis is the source's replayed average
        // cost rather than a delta blended onto whatever was stored.
        await this.holdingsService.rebuildScopesFromTransactions(
          userId,
          [
            { accountId: dto.fromAccountId, securityId: dto.securityId },
            { accountId: dto.toAccountId, securityId: dto.securityId },
          ],
          manager,
        );

        // Guard against transferring more than the source holds. Validates the
        // full replayed history so it catches both the immediate over-draw and
        // any back-dated transfer that would make a past balance go negative.
        await this.holdingsService.validateNoNegativeHoldingsHistory(
          userId,
          manager,
          [dto.fromAccountId, dto.toAccountId],
          [dto.securityId],
        );

        await bondGuard.verify([outId, inId]);
        await closedLedgers.verify();

        return { outId, inId };
      },
    );

    this.triggerRecalcWithCashAccount(dto.fromAccountId, userId);
    this.triggerRecalcWithCashAccount(dto.toAccountId, userId);

    this.securityPriceService
      .upsertTransactionPrice(dto.securityId, dto.transactionDate)
      .catch((err) =>
        this.logger.warn(
          `Failed to update transaction-derived price: ${err.message}`,
        ),
      );

    await this.securitiesService.recomputeBondPricesAfterWrite(userId, [
      dto.securityId,
    ]);

    const [transferOut, transferIn] = await Promise.all([
      this.findOne(userId, outId),
      this.findOne(userId, inId),
    ]);

    this.actionHistoryService.record(userId, {
      entityType: "investment_transaction",
      entityId: transferOut.id,
      action: "create",
      // Flat leg + linkedTransferLeg shape mirrors the delete beforeData so the
      // redo path (which feeds afterData into undoInvestmentDelete) restores
      // both legs and their mutual link.
      afterData: { ...transferOut, linkedTransferLeg: { ...transferIn } },
      description: "Transferred security between accounts",
      descriptionKey: "transferredSecurity",
    });

    return { transferOut, transferIn };
  }

  private async processTransactionEffectsInTransaction(
    manager: EntityManager,
    userId: string,
    transaction: InvestmentTransaction,
    createCashSide: boolean = true,
    /**
     * Accrued interest riding on this row's single cash movement. Only a
     * redemption has any; it is added to the proceeds for the cash row alone,
     * never to `totalAmount`, which every realized-gain fold measures against
     * cost basis.
     */
    accruedInterest: number = 0,
    /** The cash row an edit keeps; updated in place, or deleted if the row loses its cash side. */
    existingCashTransactionId: string | null = null,
  ): Promise<void> {
    // Holdings are NOT written here. A stored holding is a projection of the
    // ledger, rebuilt for the touched (account, security) scopes by
    // `HoldingsService.rebuildScopesFromTransactions` once the caller has
    // finished writing the rows -- an incremental delta applied here blended
    // the average cost in insertion order, so a back-dated trade stored a
    // number the replay disagrees with (issue #1388). This method now owns the
    // linked cash leg only, which a future-dated or VOID row still gets (it
    // shows in the cash ledger as a projected or voided entry, moving no
    // balance).
    const { action, accountId, totalAmount, fundingAccountId } = transaction;

    // Cash account is only needed when we're creating the linked cash transaction.
    // Embedded-in-split investment transactions skip cash creation because the
    // parent split's amount IS the cash side.
    let cashAccount: Account | null = null;
    if (createCashSide) {
      if (fundingAccountId) {
        cashAccount = await this.accountsService.findOne(
          userId,
          fundingAccountId,
        );
      } else {
        cashAccount = await this.findCashAccount(userId, accountId);
      }
    }
    let cashTransactionId: string | null = null;

    switch (baseInvestmentAction(action)) {
      case InvestmentAction.BUY:
        if (createCashSide && cashAccount) {
          cashTransactionId = await this.writeCashTransactionInTransaction(
            manager,
            userId,
            cashAccount,
            transaction,
            -Number(totalAmount),
            existingCashTransactionId,
          );
        }
        break;

      case InvestmentAction.SELL:
        if (createCashSide && cashAccount) {
          cashTransactionId = await this.writeCashTransactionInTransaction(
            manager,
            userId,
            cashAccount,
            transaction,
            disposalCashAmount(totalAmount, accruedInterest),
            existingCashTransactionId,
          );
        }
        break;

      case InvestmentAction.DIVIDEND:
      case InvestmentAction.INTEREST:
      case InvestmentAction.CAPITAL_GAIN:
      case InvestmentAction.RETURN_OF_CAPITAL:
        if (createCashSide && cashAccount) {
          cashTransactionId = await this.writeCashTransactionInTransaction(
            manager,
            userId,
            cashAccount,
            transaction,
            Number(totalAmount),
            existingCashTransactionId,
          );
        }
        break;

      case InvestmentAction.MISC_EXPENSE:
        // Its charges, paid out of the cash account.
        if (createCashSide && cashAccount) {
          cashTransactionId = await this.writeCashTransactionInTransaction(
            manager,
            userId,
            cashAccount,
            transaction,
            -Number(totalAmount),
            existingCashTransactionId,
          );
        }
        break;

      // REINVEST / SPLIT / TRANSFER_IN / TRANSFER_OUT / ADD_SHARES /
      // REMOVE_SHARES move shares and no cash, and the OPTION_* events move
      // neither, so they have nothing to do here.
    }

    if (cashTransactionId) {
      await manager.update(InvestmentTransaction, transaction.id, {
        transactionId: cashTransactionId,
      });
    }

    // The edited row no longer has a cash side: clear the FK, then delete, as the reversal does.
    if (
      createCashSide &&
      existingCashTransactionId &&
      cashTransactionId !== existingCashTransactionId
    ) {
      await manager.update(InvestmentTransaction, transaction.id, {
        transactionId: cashTransactionId,
      });
      await this.deleteCashTransactionInTransaction(
        manager,
        userId,
        existingCashTransactionId,
      );
    }
  }

  private async writeCashTransactionInTransaction(
    manager: EntityManager,
    userId: string,
    cashAccount: Account,
    investmentTransaction: InvestmentTransaction,
    sourceAmount: number,
    existingCashTransactionId: string | null,
  ): Promise<string> {
    if (existingCashTransactionId) {
      const kept = await this.updateCashTransactionInTransaction(
        manager,
        userId,
        cashAccount,
        investmentTransaction,
        sourceAmount,
        existingCashTransactionId,
      );
      if (kept) return kept;
    }
    return this.createCashTransactionInTransaction(
      manager,
      userId,
      cashAccount,
      investmentTransaction,
      sourceAmount,
    );
  }

  /**
   * Create an InvestmentTransaction that is embedded inside a parent split
   * transaction. The parent split's amount represents the cash side, so this
   * path skips the auto-generated linked cash Transaction (transactionId stays
   * null) and only updates Holdings.
   *
   * Reuses the same cash-impact computation, exchange-rate resolution, and
   * holdings logic as `create()` so embedded rows behave identically to
   * free-standing ones in portfolio reports.
   */
  async createEmbeddedForSplit(
    manager: EntityManager,
    userId: string,
    parentTransactionDate: string,
    parentSplitId: string,
    brokerageAccountId: string,
    cashAccountId: string,
    dto: {
      action: InvestmentAction;
      securityId?: string | null;
      quantity?: number | null;
      price?: number | null;
      commission?: number | null;
      /** The line's fees and taxes; `commission` alone becomes one FEE line. */
      charges?: readonly ChargeLineInput[] | null;
      /** The Income category of a distribution's gross. */
      incomeCategoryId?: string | null;
      accruedInterest?: number | null;
      exchangeRate?: number | null;
      description?: string | null;
      /** The bond series, for a program-linked security (INV-BOND-007). */
      bondInstrumentId?: string | null;
    },
    /**
     * Cash amount the parent split records for this action, in the CASH
     * account's currency. Checked against the cash impact converted at the rate
     * actually resolved below, so the two halves of one split cannot disagree.
     * Omitted by callers that have no split amount to check.
     */
    splitAmount?: number,
    /**
     * The parent transaction's status. The parent owns an embedded row's
     * status: a VOID parent's investment row is created VOID and applies no
     * holdings, for the same reason its transfer counterparts are created VOID.
     */
    parentStatus?: TransactionStatus,
    /**
     * The series the same split's embedded row carried before the parent was
     * edited (`takeCarriedSeries`), NULL included. Used when `dto` names none:
     * a parent-only edit rebuilds the embedded rows, and must not ask for a
     * series the row never needed to be re-inferred for (INV-BOND-007).
     */
    carriedSeries?: {
      readonly bondInstrumentId: string | null;
      /**
       * The predecessor's charge lines, commission and income category: what
       * the line's one `commission` is resolved against, so a parent-only
       * edit puts the row's lines back as they were (spec 7.2).
       */
      readonly commission?: number;
      readonly incomeCategoryId?: string | null;
      readonly charges?: readonly StoredChargeLine[];
      /** What the predecessor's price was entered in (`keptPriceCurrency`). */
      readonly recordedPrice?: RecordedPrice;
    } | null,
    /**
     * The row this one takes its charge lines and income category from when
     * `carriedSeries` is none: the same security and action, with a date or a
     * quantity the edit changed (`takeCarriedCharges`). Never a source of the
     * bond series, which such an edit makes a new decision.
     */
    carriedCharges?: {
      readonly commission?: number;
      readonly incomeCategoryId?: string | null;
      readonly charges?: readonly StoredChargeLine[];
      /** What the predecessor's price was entered in (`keptPriceCurrency`). */
      readonly recordedPrice?: RecordedPrice;
    } | null,
  ): Promise<InvestmentTransaction> {
    // First database statement this method makes; the rebuild at the end takes
    // the same re-entrant lock. It is *not* the first statement of the caller's
    // transaction: a split rebuild has already row-locked the parent by the time
    // it gets here, so the caller takes `lockEmbeddedInvestmentScopes` before
    // that row lock and this call then costs nothing
    // (`common/db/locks.ts`, 40P01).
    await lockHoldingScope(manager, [brokerageAccountId]);

    if (!isInvestmentActionAllowedInSplit(dto.action)) {
      throw new BadRequestException(
        tr(
          "errors.securities.actionNotAllowedInSplit",
          `Investment action ${dto.action} is not allowed inside a split transaction`,
          { action: dto.action },
        ),
      );
    }

    this.assertAccruedInterestAllowed(dto.action, dto.accruedInterest, true);

    const brokerageAccount = await this.accountsService.findOne(
      userId,
      brokerageAccountId,
    );
    if (
      brokerageAccount.accountSubType !== AccountSubType.INVESTMENT_BROKERAGE
    ) {
      throw new BadRequestException(
        tr(
          "errors.securities.embeddedSplitRequiresBrokerage",
          "Embedded investment splits require an INVESTMENT_BROKERAGE account",
        ),
      );
    }

    // Exact actions, not bases: the older refinements (REDEEM, the term'd
    // gains, the REINVEST_* kinds) were saved in splits without a security,
    // and a split rebuild recreates its lines through here. A short sale and
    // its cover move shares, so they name the security as a sale does, and
    // so do the four traded option trades.
    const securityRequiredActions = [
      InvestmentAction.BUY,
      InvestmentAction.SELL,
      InvestmentAction.REINVEST,
      InvestmentAction.DIVIDEND,
      InvestmentAction.CAPITAL_GAIN,
      InvestmentAction.RETURN_OF_CAPITAL,
      InvestmentAction.SHORT_SELL,
      InvestmentAction.BUY_TO_COVER,
      InvestmentAction.BUY_TO_OPEN,
      InvestmentAction.SELL_TO_CLOSE,
      InvestmentAction.SELL_TO_OPEN,
      InvestmentAction.BUY_TO_CLOSE,
    ];
    if (securityRequiredActions.includes(dto.action) && !dto.securityId) {
      throw new BadRequestException(
        tr(
          "errors.securities.securityIdRequired",
          `Security ID is required for ${dto.action} transactions`,
          { action: dto.action },
        ),
      );
    }

    if (dto.securityId) {
      await this.securitiesService.findOne(userId, dto.securityId);
      // A split rebuild recreates its embedded rows: refused for a deactivated
      // security, as a standalone row's create is (#2323).
      await assertSecuritiesActiveIn(manager, userId, [dto.securityId]);
      // An employee option takes only its four events, which a split refuses
      // above, so no embedded row lands on one (SO-4, spec 6.2).
      await assertOptionEventSecurity(
        manager,
        userId,
        dto.action,
        dto.securityId,
      );
    }

    this.assertAcquisitionPriced(dto.action, dto.price);

    // The same resolution a free-standing row gets (spec 7.2, INV-CHARGE-003),
    // against the lines of the row this one replaces: a parent edit tears its
    // embedded rows down and recreates them, and a line that resends its
    // commission unchanged keeps the lines it had (kind, category, memo and
    // review marker), where resolving against nothing collapsed them into one
    // new fee line and cleared the marker. The predecessor is the same action
    // by the carry's own matching rule, so what it held still fits.
    const predecessor = carriedSeries ?? carriedCharges ?? null;
    const carriedLines = predecessor?.charges ?? [];
    const resolvedPlan = await this.planCharges(userId, manager, {
      action: dto.action,
      storedLines: carriedLines,
      storedCommission: predecessor?.commission ?? 0,
      charges: dto.charges,
      commission: dto.commission,
    });
    // "Leave the stored lines" means, for a row being recreated, write them.
    const chargePlan: ChargePlan = {
      commission: resolvedPlan.commission,
      lines:
        resolvedPlan.lines ??
        carriedLines.map((line) => ({
          kind: line.kind,
          amount: line.amount,
          categoryId: line.categoryId,
          memo: line.memo,
          needsReview: line.needsReview,
        })),
    };
    const commission = chargePlan.commission;
    const incomeCategoryId = resolveIncomeCategoryId({
      action: dto.action,
      stored: predecessor?.incomeCategoryId ?? null,
      requested: dto.incomeCategoryId,
    });
    await fitInvestmentCategories(manager, userId, {
      charges: chargePlan.lines,
      incomeCategoryId,
    });

    const cashImpact = computeInvestmentCashImpact(
      dto.action,
      Number(dto.quantity ?? 0),
      Number(dto.price ?? 0),
      commission,
    );
    // A distribution's charges cannot exceed what it paid (spec 5.1); the
    // impact is its net, and a negative one is a deposit below zero.
    await this.withChargeRefusalFormat(userId, manager, (format) =>
      assertChargesWithinGross(dto.action, cashImpact, commission, format),
    );
    const totalAmount = Math.abs(cashImpact);

    const exchangeRate = await this.resolveCashExchangeRate(
      userId,
      brokerageAccountId,
      cashAccountId,
      dto.securityId ?? null,
      dto.exchangeRate ?? undefined,
      parentTransactionDate,
    );

    // The parent split's cash amount has to be the cash impact converted at THIS
    // rate. `validateSplits` can only check the payload against itself -- it runs
    // before the security is loaded, so it cannot know the two currencies differ
    // -- and it used to check against a default rate of 1, blessing the
    // unconverted figure. Rejecting here, before the row is written, is what
    // stops the split's cash side and its investment side describing different
    // amounts of money.
    if (splitAmount !== undefined) {
      const expected = investmentSplitCashAmount(
        dto.action,
        Number(dto.quantity ?? 0),
        Number(dto.price ?? 0),
        commission,
        exchangeRate,
      );
      if (expected !== roundMoney(Number(splitAmount))) {
        throw new BadRequestException(
          tr(
            "errors.securities.embeddedSplitAmountMismatch",
            `This split records ${splitAmount}, but ${dto.action} ${dto.quantity ?? 0} @ ${dto.price ?? 0} converts to ${expected} at a rate of ${exchangeRate}. Use that amount, or state the exchange rate you meant.`,
            {
              amount: String(splitAmount),
              action: dto.action,
              quantity: String(dto.quantity ?? 0),
              price: String(dto.price ?? 0),
              expected: String(expected),
              rate: String(exchangeRate),
            },
          ),
        );
      }
    }

    const bondGuard = await beginBondWriteGuard(manager, userId, [
      dto.securityId,
    ]);
    const carried = !dto.bondInstrumentId ? (carriedSeries ?? null) : null;
    const bondInstrumentId = await resolveTransactionSeries(manager, userId, {
      securityId: dto.securityId,
      action: dto.action,
      transactionDate: parentTransactionDate,
      bondInstrumentId: carried
        ? carried.bondInstrumentId
        : dto.bondInstrumentId,
      requested: true,
      keepStored: carried !== null,
    });

    const embeddedPrice =
      storedShareAdditionPrice(dto.action, dto.price) ?? null;
    const investmentTransaction = manager.create(InvestmentTransaction, {
      userId,
      accountId: brokerageAccountId,
      securityId: dto.securityId ?? null,
      bondInstrumentId,
      fundingAccountId: null,
      transactionId: null,
      transactionSplitId: parentSplitId,
      action: dto.action,
      transactionDate: parentTransactionDate,
      quantity: dto.quantity ?? 0,
      // Null, not zero -- the same distinction `create` keeps. An action with
      // no price has an unknown cost, and stored as zero it is a free one.
      price: embeddedPrice,
      commission,
      incomeCategoryId,
      totalAmount,
      exchangeRate,
      recordedPriceCurrency: predecessor?.recordedPrice
        ? keptPriceCurrency(predecessor.recordedPrice, {
            securityId: dto.securityId ?? null,
            price: embeddedPrice,
            statedRate: dto.exchangeRate,
          })
        : null,
      description: dto.description ?? null,
      status: parentStatus ?? TransactionStatus.UNRECONCILED,
    });

    const saved = await manager.save(investmentTransaction);

    // The lines, with the commission they sum to (INV-CHARGE-001).
    await writeInvestmentCharges(manager, userId, saved.id, chargePlan);

    await this.processTransactionEffectsInTransaction(
      manager,
      userId,
      saved,
      false,
    );

    if (saved.securityId) {
      await this.holdingsService.rebuildScopesFromTransactions(
        userId,
        [{ accountId: saved.accountId, securityId: saved.securityId }],
        manager,
      );
      // A row embedded in a split oversells exactly as a free-standing one
      // does, and is refused inside the parent's transaction.
      await this.holdingsService.validateNoNegativeHoldingsHistory(
        userId,
        manager,
        [saved.accountId],
        [saved.securityId],
      );
    }

    await bondGuard.verify([saved.id]);

    return saved;
  }

  /**
   * Tear down the cash side of an embedded investment transaction, delete the
   * row, and re-derive the position it left behind. The parent split's
   * deletion would cascade-delete this row via the FK, but the holdings
   * projection has to be taken after the row is gone, not before.
   *
   * A removal the lots of a bond-linked security cannot spare is refused here,
   * rolling the caller's whole operation back (`BondWriteGuard`, INV-BOND-007).
   * A caller that deletes the rows only to recreate them (a split replacement)
   * passes its own `bondGuard`, tracked before the first deletion and verified
   * by the caller after the recreation, so a replacement that nets out is not
   * refused half way. `touchedSecurityIds` collects the security for the
   * caller's post-commit bond price recompute (INV-BOND-005, INV-CACHE-001).
   */
  async reverseAndRemoveEmbedded(
    manager: EntityManager,
    userId: string,
    investmentTransaction: InvestmentTransaction,
    options?: {
      touchedSecurityIds?: Set<string>;
      bondGuard?: BondWriteGuard;
    },
  ): Promise<void> {
    await assertSecuritiesActiveIn(manager, userId, [
      investmentTransaction.securityId,
    ]);
    const bondGuard =
      options?.bondGuard ??
      (await beginBondWriteGuard(manager, userId, [
        investmentTransaction.securityId,
      ]));
    await this.reverseTransactionEffectsInTransaction(
      manager,
      userId,
      investmentTransaction,
    );
    await manager.remove(investmentTransaction);

    if (investmentTransaction.securityId) {
      await this.holdingsService.rebuildScopesFromTransactions(
        userId,
        [
          {
            accountId: investmentTransaction.accountId,
            securityId: investmentTransaction.securityId,
          },
        ],
        manager,
      );
      options?.touchedSecurityIds?.add(investmentTransaction.securityId);
    }

    if (!options?.bondGuard) await bondGuard.verify();
  }

  /**
   * Refuse, inside the caller's transaction, a write that left any of these
   * positions oversold. Each is replayed on its own: one brokerage's holdings
   * say nothing about another's.
   */
  async assertPositionsNotOversold(
    manager: EntityManager,
    userId: string,
    positions: readonly { accountId: string; securityId: string }[],
  ): Promise<void> {
    const distinct = new Map(
      positions.map((p) => [`${p.accountId}:${p.securityId}`, p]),
    );
    for (const { accountId, securityId } of distinct.values()) {
      await this.holdingsService.validateNoNegativeHoldingsHistory(
        userId,
        manager,
        [accountId],
        [securityId],
      );
    }
  }

  /**
   * Recompute the engine prices of the bond-linked securities among these, after
   * the commit of a split write whose embedded investment rows changed their
   * lots (INV-BOND-005, INV-CACHE-001: never inside the transaction).
   */
  async recomputeBondPricesAfterSplitWrite(
    userId: string,
    securityIds: Iterable<string>,
  ): Promise<void> {
    const ids = [...securityIds];
    if (ids.length === 0) return;
    await this.securitiesService.recomputeBondPricesAfterWrite(userId, ids);
  }

  /**
   * Carry a split parent's status onto its embedded investment rows. The
   * parent owns an embedded row's status: only the VOID boundary moves
   * anything, and a row crossing it applies or reverses its holdings effect
   * (the parent's own amount is the cash side, handled by the caller's
   * balance path). Returns the brokerage accounts whose holdings moved, for
   * the caller's post-commit invalidation -- the recalculation is not
   * dispatched from in here, because this runs inside the caller's
   * transaction and a rollback must not leave a recompute queued.
   *
   * Called from TransactionSplitService.applyParentStatusToTransferCounterparts
   * so every route a parent's status change takes (single update, dedicated
   * status endpoint, bulk update) propagates through one place.
   */
  /**
   * Advisory-lock the holding scope of every brokerage account holding an
   * embedded investment row of these split parents.
   *
   * Called by a split-status path as the first statement of its transaction,
   * before it row-locks the parent and before it row-locks `accounts` for the
   * parent's balance. `update()` reaches the same parent the other way round --
   * `lockHoldingScope`, then `updateEmbeddedSplitParent`'s `lockTransactionRow`
   * on that parent -- so an advisory lock taken between the two row locks is
   * still a deadlock for both (`common/db/locks.ts`, 40P01). The read is
   * unlocked, so it may run before the advisory lock;
   * `pg_advisory_xact_lock` is re-entrant, so calling this twice in one
   * transaction costs nothing.
   */
  async lockEmbeddedHoldingScopes(
    manager: EntityManager,
    userId: string,
    parentTransactionIds: readonly string[],
    /** Brokerages the caller is about to write rows in, locked in one order. */
    alsoAccountIds: readonly string[] = [],
  ): Promise<void> {
    const ids = [...new Set(parentTransactionIds)];
    if (ids.length === 0 && alsoAccountIds.length === 0) return;
    const rows: { account_id: string; security_id: string | null }[] =
      ids.length === 0
        ? []
        : await manager.query(
            // includes VOID rows: records read -- a crossing in either direction
            // re-derives the same position.
            `SELECT DISTINCT it.account_id, it.security_id
           FROM investment_transactions it
           JOIN transaction_splits ts ON ts.id = it.transaction_split_id
          WHERE it.user_id = $2
            AND ts.transaction_id = ANY($1)`,
            [ids, userId],
          );
    // With the stock legs of an embedded option trade's exercises, which the
    // SO-6 sync in the rebuild may re-derive.
    await lockHoldingScope(manager, [
      ...alsoAccountIds,
      ...rows.map((row) => row.account_id),
      ...(await exerciseLegAccountIds(
        manager,
        userId,
        rows.map((row) => ({ securityId: row.security_id })),
      )),
    ]);
  }

  async applyParentStatusToEmbeddedRows(
    manager: EntityManager,
    userId: string,
    parentTransactionId: string,
    newStatus: TransactionStatus,
    touchedSecurityIds?: Set<string>,
  ): Promise<Set<string>> {
    // Re-entrant with the call the split-status paths make before their first
    // balance write (`lockEmbeddedHoldingScopes`): the advisory lock must
    // precede the `accounts` row locks the parent's balance takes, and a
    // caller that forgot still cannot reach the rebuild below without it.
    await this.lockEmbeddedHoldingScopes(manager, userId, [
      parentTransactionId,
    ]);
    const closedLedgers = await beginClosedLedgerGuard(manager, userId);

    const affectedAccountIds = new Set<string>();

    const splits = await manager.getRepository(TransactionSplit).find({
      where: { transactionId: parentTransactionId },
      select: ["id", "kind"],
    });
    const investmentSplitIds = splits
      .filter((split) => split.kind === SplitKind.INVESTMENT)
      .map((split) => split.id);
    if (investmentSplitIds.length === 0) return affectedAccountIds;

    const isVoid = newStatus === TransactionStatus.VOID;
    const scopes = new Map<string, HoldingScope>();

    const rowsBySplit: InvestmentTransaction[][] = [];
    for (const splitId of investmentSplitIds) {
      rowsBySplit.push(
        await manager.getRepository(InvestmentTransaction).find({
          // includes VOID rows: records read -- the boundary decision below is
          // exactly about the rows already on the other side.
          where: { userId, transactionSplitId: splitId },
        }),
      );
    }

    // Every security whose lots this can move is tracked before the first row
    // changes, after the holding lock above (INV-BOND-007): a void that leaves
    // a later removal uncovered, or an un-void of a row whose price is not a
    // price per bond, is refused and the parent's whole change rolls back.
    const bondGuard = createBondWriteGuard(manager, userId);
    await bondGuard.track(rowsBySplit.flat().map((row) => row.securityId));
    // A row that crosses the VOID boundary moves shares: refused for a
    // deactivated security before the first row changes (#2323).
    await assertSecuritiesActiveIn(
      manager,
      userId,
      rowsBySplit
        .flat()
        .filter((row) => (row.status === TransactionStatus.VOID) !== isVoid)
        .map((row) => row.securityId),
    );
    const changedRowIds: string[] = [];

    for (const rows of rowsBySplit) {
      for (const row of rows) {
        const wasVoid = row.status === TransactionStatus.VOID;
        if (wasVoid === isVoid) continue;

        if (isVoid) {
          // Reverse at the row's stored (active) status; the row has no cash
          // side of its own (the parent's amount is the cash side).
          await this.reverseTransactionEffectsInTransaction(
            manager,
            userId,
            row,
            { keepCashSide: true },
          );
        }
        await manager.update(InvestmentTransaction, row.id, {
          status: newStatus,
        });
        if (!isVoid) {
          row.status = newStatus;
          await this.processTransactionEffectsInTransaction(
            manager,
            userId,
            row,
            false,
          );
        }
        affectedAccountIds.add(row.accountId);
        changedRowIds.push(row.id);
        if (row.securityId) {
          touchedSecurityIds?.add(row.securityId);
          scopes.set(`${row.accountId}:${row.securityId}`, {
            accountId: row.accountId,
            securityId: row.securityId,
          });
        }
      }
    }

    if (scopes.size > 0) {
      // Every row that crossed the boundary changed which ledger rows count,
      // so the positions they belong to are re-derived from the ledger before
      // the oversell check reads it.
      await this.holdingsService.rebuildScopesFromTransactions(
        userId,
        Array.from(scopes.values()),
        manager,
      );
    }

    // A crossing that would oversell -- voiding a BUY whose shares a later
    // SELL disposed of, un-voiding a SELL the position cannot cover -- is
    // refused here, rolling the parent's whole status change back. Each line's
    // own position: the lines may trade in different brokerages, and one's
    // security says nothing about another's.
    await this.assertPositionsNotOversold(manager, userId, [
      ...scopes.values(),
    ]);

    await bondGuard.verify(changedRowIds);
    await closedLedgers.verify();

    return affectedAccountIds;
  }

  /**
   * Sync a split transaction's parent after one of its embedded investment
   * rows changes. Recomputes the split's cash-side amount from the saved
   * investment row, re-sums all sibling splits to derive the parent
   * transaction's new amount, and applies the delta to the cash account so
   * its balance stays consistent.
   */
  private async updateEmbeddedSplitParent(
    manager: EntityManager,
    userId: string,
    saved: InvestmentTransaction,
    splitId: string,
  ): Promise<string> {
    const cashImpactInSecurity = computeInvestmentCashImpact(
      saved.action,
      Number(saved.quantity ?? 0),
      Number(saved.price ?? 0),
      Number(saved.commission ?? 0),
      0,
      // The stored total, not a recomputation from the stored price: the row
      // was written from what the trade actually came to.
      Number(saved.totalAmount ?? 0),
    );
    const newSplitAmount = roundMoney(
      cashImpactInSecurity * Number(saved.exchangeRate),
    );

    const split = await manager.findOne(TransactionSplit, {
      where: { id: splitId },
    });
    if (!split) {
      throw new NotFoundException(
        tr(
          "errors.securities.transactionSplitNotFound",
          `Transaction split ${splitId} not found for embedded investment update`,
          { splitId },
        ),
      );
    }

    // Locked first, before any write: the delta below reverses `oldParentAmount`,
    // so it has to be the version this write replaces. Two concurrent edits to
    // the same parent's splits would otherwise each apply a delta derived from
    // the same stale amount (audit P4-003).
    const parentTransaction = await lockTransactionRow(
      manager,
      split.transactionId,
      userId,
    );
    if (!parentTransaction) {
      throw new NotFoundException(
        tr(
          "errors.securities.parentTransactionNotFound",
          `Parent transaction ${split.transactionId} not found for embedded investment update`,
          { transactionId: split.transactionId },
        ),
      );
    }

    // INV-RECONCILE-001: editing an embedded investment row rewrites this split's
    // amount and the parent transaction's total, so a reconciled locked parent
    // refuses the change -- "not its fields, not its splits". Runs after the row
    // lock and before the first write, so the refusal reverses nothing. Editing
    // the split amount used to happen before the parent was even loaded, which is
    // why this had to move above that write rather than beside it.
    await assertReconciledRowsMutable(manager, userId, [parentTransaction]);

    await manager.update(TransactionSplit, splitId, {
      amount: newSplitAmount,
    });

    const siblingSplits = await manager.find(TransactionSplit, {
      where: { transactionId: split.transactionId },
    });
    const newParentAmount = sumMoney(
      siblingSplits.map((s) =>
        s.id === splitId ? newSplitAmount : Number(s.amount),
      ),
    );
    const oldParentAmount = parentTransaction.amount;
    const delta = roundMoney(newParentAmount - oldParentAmount);

    await manager.update(Transaction, parentTransaction.id, {
      amount: newParentAmount,
    });

    // A VOID parent contributed nothing to the balance, so a change to what it
    // records moves nothing either -- the delta belongs only to a parent whose
    // amount is actually in the balance.
    if (delta !== 0 && parentTransaction.status !== TransactionStatus.VOID) {
      if (isTransactionInFuture(parentTransaction.transactionDate)) {
        await this.accountsService.recalculateCurrentBalance(
          userId,
          parentTransaction.accountId,
        );
      } else {
        await this.accountsService.updateBalance(
          parentTransaction.accountId,
          delta,
        );
      }
    }
    return parentTransaction.accountId;
  }

  /**
   * The account an embedded row's cash moves in: its parent split
   * transaction's, which may be any account, not only the cash half linked to
   * the row's brokerage.
   */
  private async embeddedParentAccountId(
    manager: EntityManager,
    userId: string,
    splitId: string,
  ): Promise<string | null> {
    const rows: { account_id: string }[] = await manager.query(
      `SELECT t.account_id
         FROM transaction_splits ts
         JOIN transactions t ON t.id = ts.transaction_id
        WHERE ts.id = $1 AND t.user_id = $2`,
      [splitId, userId],
    );
    return rows[0]?.account_id ?? null;
  }

  /**
   * The account ids a register query runs over: the ones asked for, plus each
   * one's linked ledger where the reader may open it.
   *
   * An investment account is a pair, and its trades live on the brokerage half
   * while the cash they settle into lives on the other -- so a register scoped
   * to one half alone answers with part of what the user is looking at.
   * Undefined means "every account", which is what an unfiltered register asks
   * for. It is one function because the filter pickers must offer values from
   * exactly the rows the list will show.
   */
  private async resolveRegisterAccountIds(
    userId: string,
    accountIds?: string[],
  ): Promise<string[] | undefined> {
    if (!accountIds || accountIds.length === 0) return undefined;
    const accounts = await this.accountsService.findByIds(userId, accountIds);
    return [...new Set([...accountIds, ...missingLinkedHalves(accounts)])];
  }

  /**
   * The actions, symbols and securities the register's rows actually use, for
   * its filter.
   *
   * The action vocabulary is twenty-odd wide -- reinvested short-term capital
   * gains, redemptions, share transfers -- and a household brokerage uses four
   * of them. Offering all twenty as ways to narrow six rows is a list to read
   * rather than a filter to use.
   *
   * Symbols come from the rows for a sharper reason than length: the picker used
   * to be built from *current holdings*, so a position sold in full was not
   * offered -- and its trades are exactly the rows somebody filtering by symbol
   * is usually looking for. A filter offers what the list contains, not what the
   * portfolio still holds.
   *
   * Actions are returned in the enum's own order, so the picker's order is a
   * property of the vocabulary rather than of whichever action happened to be
   * traded first; symbols are alphabetical, having no such order of their own.
   *
   * `securities` is what the Symbol picker offers: each security once, with
   * its name, sorted by symbol and then name (a symbol can name two, on two
   * exchanges), so the register can be narrowed to several by id. `symbols`
   * stays for a client that predates it.
   */
  async getRegisterFilterOptions(
    userId: string,
    accountIds?: string[],
  ): Promise<RegisterFilterOptions> {
    return withScopedDb(this.dataSource, async (m) => {
      // includes VOID rows: the register lists them, struck through, so the
      // picker has to offer the action and symbol of a voided row or the filter
      // cannot find it.
      const query = m
        .getRepository(InvestmentTransaction)
        .createQueryBuilder("it")
        .leftJoin("it.security", "security")
        .select("it.action", "action")
        .addSelect("security.id", "securityId")
        .addSelect("security.symbol", "symbol")
        .addSelect("security.name", "name")
        .distinct(true)
        .where("it.userId = :userId", { userId });

      const allIds = await this.resolveRegisterAccountIds(userId, accountIds);
      if (allIds) {
        query.andWhere("it.accountId IN (:...allIds)", { allIds });
      }

      const rows = await query.getRawMany<{
        action: InvestmentAction;
        securityId: string | null;
        symbol: string | null;
        name: string | null;
      }>();
      const usedActions = new Set(rows.map((r) => r.action));
      // A row can have no security at all -- an interest posting against the
      // cash ledger -- and a blank option is not a symbol to filter by.
      const usedSymbols = new Set(
        rows.map((r) => r.symbol).filter((s): s is string => !!s),
      );
      const securities = new Map<string, RegisterFilterSecurity>();
      for (const row of rows) {
        if (!row.securityId || securities.has(row.securityId)) continue;
        securities.set(row.securityId, {
          id: row.securityId,
          symbol: row.symbol ?? "",
          name: row.name ?? "",
        });
      }
      return {
        actions: Object.values(InvestmentAction).filter((a) =>
          usedActions.has(a),
        ),
        symbols: [...usedSymbols].sort(),
        securities: [...securities.values()].sort(
          (a, b) =>
            a.symbol.localeCompare(b.symbol) || a.name.localeCompare(b.name),
        ),
      };
    });
  }

  async findAll(
    userId: string,
    accountIds?: string[],
    startDate?: string,
    endDate?: string,
    page?: number,
    limit?: number,
    symbol?: string,
    action?: string,
    securityId?: string,
    needsChargeReview?: boolean,
    sort: InvestmentTransactionSort = DEFAULT_INVESTMENT_TRANSACTION_SORT,
    narrowing: RegisterNarrowing = {},
  ): Promise<
    PaginatedResult<InvestmentTransaction> & {
      searchInterpretation?: SearchInterpretation;
    }
  > {
    const {
      page: pageNum,
      limit: pageSize,
      skip,
    } = clampPagination(page, limit);

    // Count and page share one scoped transaction so the total cannot drift
    // from the rows returned beside it.
    return withScopedDb(this.dataSource, async (m) => {
      // includes VOID rows: records read -- the register lists a VOID row,
      // struck through, exactly as the cash register does.
      const query = m
        .getRepository(InvestmentTransaction)
        .createQueryBuilder("it")
        .leftJoinAndSelect("it.account", "account")
        .leftJoinAndSelect("it.security", "security")
        .leftJoinAndSelect("it.fundingAccount", "fundingAccount")
        .where("it.userId = :userId", { userId });

      // A redemption's accrued-interest companion is not its own event in the
      // register: it is shown as part of the redemption, whose single cash row
      // already carries it. Excluded from the count as well as the page, so
      // pagination cannot split a pair across two pages.
      query.andWhere(
        `NOT (it.action = :companionAction AND EXISTS (
           SELECT 1 FROM investment_transactions parent
           WHERE parent.id = it.linked_transaction_id
             AND parent.user_id = it.user_id
             AND parent.action = :redeemAction))`,
        {
          companionAction: InvestmentAction.INTEREST,
          redeemAction: InvestmentAction.REDEEM,
        },
      );

      const allIds = await this.resolveRegisterAccountIds(userId, accountIds);
      if (allIds) {
        query.andWhere("it.accountId IN (:...allIds)", { allIds });
      }

      if (startDate) {
        query.andWhere("it.transactionDate >= :startDate", { startDate });
      }

      if (endDate) {
        query.andWhere("it.transactionDate <= :endDate", { endDate });
      }

      if (symbol) {
        query.andWhere("LOWER(security.symbol) = LOWER(:symbol)", { symbol });
      }

      if (action) {
        query.andWhere("it.action = :action", { action });
      }

      if (securityId) {
        query.andWhere("it.securityId = :securityId", { securityId });
      }

      // Several securities at once, from the register's Symbol picker.
      if (narrowing.securityIds?.length) {
        query.andWhere("it.securityId IN (:...securityIds)", {
          securityIds: narrowing.securityIds,
        });
      }

      // The register's search box: the Transactions search grammar over a
      // trade's own fields (`docs/specs/advanced-search.md` section 15).
      const parsedSearch = await applyInvestmentSearch(
        m,
        query,
        narrowing.search,
        { userId, investment: "it", paramPrefix: "itSearch" },
      );

      // The rows the charge lines migration left for a person to review
      // (`docs/specs/investment-charges.md` section 11.3): a line still marked.
      if (needsChargeReview) {
        query.andWhere(
          `EXISTS (
             SELECT 1 FROM investment_transaction_charges review_line
             WHERE review_line.investment_transaction_id = it.id
               AND review_line.user_id = it.user_id
               AND review_line.needs_review)`,
        );
      }

      const total = await query.getCount();

      // The column the reader sorted by, then the date, then a unique last
      // key, so a page boundary cannot split a tie two ways.
      const data = await applyInvestmentRegisterOrder(query, sort)
        .skip(skip)
        .take(pageSize)
        .getMany();

      await this.attachAccruedInterest(m, userId, data);
      await attachInvestmentCharges(m, userId, data);
      // The unit travels with the figure: price, commission and total are the
      // security's currency, never the account's for a trade (issue #1394),
      // and the investment account's for a row that names no security, which
      // is where the write path denominated it.
      await attachSplitParentAccounts(m, userId, data);
      attachInvestmentRowCurrencies(data);
      // Each amount's factor into the reporting and the account's currency, at
      // the row's own rate or its own date's, for a surface that converts.
      await attachInvestmentRowReportingRates(m, userId, data);
      hideUnreadableFundingAccounts(data);

      return {
        data,
        pagination: buildPaginationMeta(pageNum, pageSize, total),
        ...(parsedSearch
          ? { searchInterpretation: searchInterpretation(parsedSearch) }
          : {}),
      };
    });
  }

  /**
   * Apply a transaction's effect on a running share balance. Calls the shared
   * reducer rather than mirroring it, so these running totals cannot drift from
   * stored holdings or from the historical net-worth replay.
   */
  private applyQuantityToBalance(
    balance: number,
    action: InvestmentAction,
    quantity: number,
  ): number {
    return applyActionToQuantity(balance, action, quantity);
  }

  /**
   * Full transaction history for a single security with a running share
   * balance after each transaction -- both within the transaction's own
   * account and across all accounts the security is held in. Also returns the
   * list of accounts the security was ever transacted in (including closed
   * accounts) with their exact current share balance.
   *
   * Quantities are intentionally NOT snapped to zero, so tiny residual
   * positions remain visible -- this view exists to track them down.
   */
  async getSecurityTransactionHistory(
    userId: string,
    securityId: string,
  ): Promise<SecurityTransactionHistory> {
    // Validates ownership and existence (works for inactive securities too).
    const security = await this.securitiesService.findOne(userId, securityId);

    // includes VOID rows: records read -- the history lists a VOID row,
    // flagged; the running share balances below skip it.
    const transactions = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(InvestmentTransaction).find({
        where: { userId, securityId },
        relations: ["account"],
        order: INVESTMENT_REPLAY_ORDER,
      }),
    );

    const balances = new Map<string, number>();
    const accountMeta = new Map<string, { name: string; isClosed: boolean }>();
    let runningAll = 0;

    const rows: SecurityHistoryTransaction[] = transactions.map((tx) => {
      const accountId = tx.accountId;
      if (!accountMeta.has(accountId)) {
        accountMeta.set(accountId, {
          name: tx.account?.name ?? "Unknown account",
          isClosed: tx.account?.isClosed ?? false,
        });
      }

      const prevBalance = balances.get(accountId) ?? 0;
      // The row list is a record, so a VOID row stays visible -- but it moved
      // no shares, so the running balances skip it.
      const newBalance = investmentRowHasEffect(tx)
        ? this.applyQuantityToBalance(
            prevBalance,
            tx.action,
            Number(tx.quantity) || 0,
          )
        : prevBalance;
      balances.set(accountId, newBalance);
      // Delta keeps the cross-account total correct even for SPLIT, which
      // multiplies a single account's balance rather than adding to it.
      runningAll += newBalance - prevBalance;

      return {
        id: tx.id,
        transactionDate: tx.transactionDate,
        accountId,
        accountName: accountMeta.get(accountId)!.name,
        action: tx.action,
        quantity: tx.quantity === null ? null : Number(tx.quantity),
        price: tx.price === null ? null : Number(tx.price),
        commission: Number(tx.commission) || 0,
        totalAmount: Number(tx.totalAmount) || 0,
        basisAdjustment:
          isBasisAdjustment(tx.action) && tx.basisAdjustment !== null
            ? Number(tx.basisAdjustment)
            : null,
        description: tx.description,
        linkedTransactionId: tx.linkedTransactionId ?? null,
        status: tx.status,
        runningQuantityAccount: newBalance,
        runningQuantityAll: runningAll,
      };
    });

    const accounts: SecurityHistoryAccount[] = Array.from(accountMeta.entries())
      .map(([accountId, meta]) => ({
        accountId,
        accountName: meta.name,
        isClosed: meta.isClosed,
        currentQuantity: balances.get(accountId) ?? 0,
      }))
      .sort((a, b) => a.accountName.localeCompare(b.accountName));

    return {
      securityId,
      symbol: security.symbol,
      name: security.name,
      currencyCode: security.currencyCode,
      isActive: security.isActive,
      accounts,
      transactions: rows,
      currentQuantityAll: runningAll,
    };
  }

  /**
   * Return each SELL transaction annotated with cost basis and realized gain,
   * computed by replaying the user's transaction history under the
   * average-cost method. Linked brokerage/cash accounts are resolved the same
   * way as `findAll()` so filtering by either side yields consistent results.
   */
  async getRealizedGains(
    userId: string,
    opts: {
      accountIds?: string[];
      startDate?: string;
      endDate?: string;
    } = {},
  ): Promise<RealizedGainEntry[]> {
    const accountIds = await this.resolveRegisterAccountIds(
      userId,
      opts.accountIds,
    );

    return this.portfolioCalculationService.calculateRealizedGains(userId, {
      accountIds,
      startDate: opts.startDate,
      endDate: opts.endDate,
    });
  }

  /**
   * Per-month capital gain breakdown (realized + unrealized) per security in
   * the requested window. Resolves linked brokerage/cash accounts the same way
   * `findAll()` and `getRealizedGains()` do so callers can filter by either
   * side and get a consistent picture.
   */
  async getCapitalGainsByMonth(
    userId: string,
    opts: {
      accountIds?: string[];
      startDate: string;
      endDate: string;
    },
  ): Promise<CapitalGainEntry[]> {
    const accountIds = await this.resolveRegisterAccountIds(
      userId,
      opts.accountIds,
    );

    return this.portfolioCalculationService.calculateCapitalGainsByMonth(
      userId,
      {
        accountIds,
        startDate: opts.startDate,
        endDate: opts.endDate,
      },
    );
  }

  /**
   * Per-day capital gain breakdown (realized + unrealized) per security in
   * the requested window. Same account resolution as getCapitalGainsByMonth.
   */
  async getCapitalGainsByDay(
    userId: string,
    opts: {
      accountIds?: string[];
      startDate: string;
      endDate: string;
    },
  ): Promise<CapitalGainEntry[]> {
    const accountIds = await this.resolveRegisterAccountIds(
      userId,
      opts.accountIds,
    );

    return this.portfolioCalculationService.calculateCapitalGainsByDay(userId, {
      accountIds,
      startDate: opts.startDate,
      endDate: opts.endDate,
    });
  }

  /**
   * LLM-friendly capital-gains roll-up sharing logic with the report endpoint
   * and the MCP server. Replays the user's investment history via
   * PortfolioCalculationService.calculateCapitalGainsByMonth, optionally
   * narrows by symbol, and aggregates into buckets ('month', 'security', or
   * 'account') so the assistant gets a compact shape with period totals.
   *
   * Every figure is the fold's own in the user's default currency
   * (`CapitalGainEntry.inReportingCurrency`: each boundary at its date's rate,
   * each flow at its own, each sale's gain as Realized Gains states it); a pair
   * with no rate makes the figure null and is named in
   * `totals.missingRatePairs` (never rate 1).
   */
  async getLlmCapitalGains(
    userId: string,
    options: {
      startDate: string;
      endDate: string;
      accountIds?: string[];
      symbols?: string[];
      groupBy?: LlmCapitalGainsGroupBy;
    },
  ): Promise<LlmCapitalGainsResult> {
    const accountIds = await this.resolveRegisterAccountIds(
      userId,
      options.accountIds,
    );

    const raw =
      await this.portfolioCalculationService.calculateCapitalGainsByMonth(
        userId,
        {
          accountIds,
          startDate: options.startDate,
          endDate: options.endDate,
        },
      );

    const upperSymbols = options.symbols?.length
      ? new Set(options.symbols.map((s) => s.toUpperCase()))
      : null;
    const filtered = upperSymbols
      ? raw.filter((e) => e.symbol && upperSymbols.has(e.symbol.toUpperCase()))
      : raw;

    const groupBy: LlmCapitalGainsGroupBy = options.groupBy ?? "month";

    // Aggregate in integer 1e-4 units so sums stay free of float drift.
    interface Bucket {
      month: string | null;
      accountName: string | null;
      symbol: string | null;
      securityName: string | null;
      startValueScaled: number;
      endValueScaled: number;
      realizedScaled: number;
      /** The realized gains that are known, whether or not the rest are. */
      realizedKnownScaled: number;
      unrealizedScaled: number;
      totalScaled: number;
      /** Set when any folded row had an unconvertible boundary value. */
      incomplete: boolean;
      /** Set when any folded row's realized gain rests on an unknown basis. */
      realizedIncomplete: boolean;
    }
    const buckets = new Map<string, Bucket>();
    let totalsRealizedScaled = 0;
    let totalsRealizedKnownScaled = 0;
    let totalsUnrealizedScaled = 0;
    let totalsCapitalScaled = 0;

    // A row whose FX could not be resolved -- or whose realized gain rests on
    // an unpriced acquisition -- contributes nothing to the sums and marks
    // them incomplete, rather than being counted as a zero-value period.
    let totalsIncomplete = false;
    let totalsRealizedIncomplete = false;

    const defaultCurrency =
      raw[0]?.inReportingCurrency.currency ??
      (await resolveUserDefaultCurrency(this.dataSource, userId));
    const missingRatePairs = new Set(
      filtered.flatMap((entry) => entry.inReportingCurrency.missingRatePairs),
    );

    for (const raw of filtered) {
      const e = { ...raw, ...raw.inReportingCurrency };
      if (e.realizedGain === null) {
        totalsRealizedIncomplete = true;
      } else {
        totalsRealizedScaled += moneyUnits(e.realizedGain, FIAT_MONEY_DECIMALS);
      }
      totalsRealizedKnownScaled += moneyUnits(
        e.realizedGainKnownSubtotal ?? 0,
        FIAT_MONEY_DECIMALS,
      );
      if (e.unrealizedGain === null || e.totalCapitalGain === null) {
        totalsIncomplete = true;
      } else {
        totalsUnrealizedScaled += moneyUnits(
          e.unrealizedGain,
          FIAT_MONEY_DECIMALS,
        );
        totalsCapitalScaled += moneyUnits(
          e.totalCapitalGain,
          FIAT_MONEY_DECIMALS,
        );
      }

      let key: string;
      let seed: Pick<
        Bucket,
        "month" | "accountName" | "symbol" | "securityName"
      >;
      if (groupBy === "month") {
        key = e.month;
        seed = {
          month: e.month,
          accountName: null,
          symbol: null,
          securityName: null,
        };
      } else if (groupBy === "security") {
        key = e.symbol ?? `__sec:${e.securityId}`;
        seed = {
          month: null,
          accountName: null,
          symbol: e.symbol,
          securityName: e.securityName,
        };
      } else {
        key = e.accountName ?? `__acct:${e.accountId}`;
        seed = {
          month: null,
          accountName: e.accountName,
          symbol: null,
          securityName: null,
        };
      }

      let b = buckets.get(key);
      if (!b) {
        b = {
          ...seed,
          startValueScaled: 0,
          endValueScaled: 0,
          realizedScaled: 0,
          realizedKnownScaled: 0,
          unrealizedScaled: 0,
          totalScaled: 0,
          incomplete: false,
          realizedIncomplete: false,
        };
        buckets.set(key, b);
      }

      if (e.realizedGain === null) {
        b.realizedIncomplete = true;
      } else {
        b.realizedScaled += moneyUnits(e.realizedGain, FIAT_MONEY_DECIMALS);
      }
      b.realizedKnownScaled += moneyUnits(
        e.realizedGainKnownSubtotal ?? 0,
        FIAT_MONEY_DECIMALS,
      );
      if (
        e.startValue === null ||
        e.endValue === null ||
        e.unrealizedGain === null ||
        e.totalCapitalGain === null
      ) {
        b.incomplete = true;
      } else {
        b.startValueScaled += moneyUnits(e.startValue, FIAT_MONEY_DECIMALS);
        b.endValueScaled += moneyUnits(e.endValue, FIAT_MONEY_DECIMALS);
        b.unrealizedScaled += moneyUnits(e.unrealizedGain, FIAT_MONEY_DECIMALS);
        b.totalScaled += moneyUnits(e.totalCapitalGain, FIAT_MONEY_DECIMALS);
      }
    }

    const MAX_ENTRIES = 100;
    const allEntries: LlmCapitalGainsEntry[] = [...buckets.values()].map(
      (b) => ({
        month: b.month,
        accountName: b.accountName,
        symbol: b.symbol,
        securityName: b.securityName,
        currency: defaultCurrency,
        startValue: b.incomplete
          ? null
          : roundMoney(b.startValueScaled / 10000),
        endValue: b.incomplete ? null : roundMoney(b.endValueScaled / 10000),
        realizedGain: b.realizedIncomplete
          ? null
          : roundMoney(b.realizedScaled / 10000),
        realizedGainComplete: !b.realizedIncomplete,
        realizedGainKnownSubtotal: b.realizedIncomplete
          ? roundMoney(b.realizedKnownScaled / 10000)
          : null,
        unrealizedGain: b.incomplete
          ? null
          : roundMoney(b.unrealizedScaled / 10000),
        totalCapitalGain: b.incomplete
          ? null
          : roundMoney(b.totalScaled / 10000),
      }),
    );
    allEntries.sort((a, b) => {
      if (groupBy === "month")
        return (a.month ?? "").localeCompare(b.month ?? "");
      // Unknown sorts last rather than as zero.
      return (
        (b.totalCapitalGain ?? -Infinity) - (a.totalCapitalGain ?? -Infinity)
      );
    });

    return {
      startDate: options.startDate,
      endDate: options.endDate,
      totals: {
        realizedGain: totalsRealizedIncomplete
          ? null
          : roundMoney(totalsRealizedScaled / 10000),
        realizedGainComplete: !totalsRealizedIncomplete,
        realizedGainKnownSubtotal: totalsRealizedIncomplete
          ? roundMoney(totalsRealizedKnownScaled / 10000)
          : null,
        currency: defaultCurrency,
        fxComplete: missingRatePairs.size === 0,
        missingRatePairs: [...missingRatePairs].sort(),
        unrealizedGain: totalsIncomplete
          ? null
          : roundMoney(totalsUnrealizedScaled / 10000),
        totalCapitalGain: totalsIncomplete
          ? null
          : roundMoney(totalsCapitalScaled / 10000),
      },
      groupedBy: groupBy,
      entries: allEntries.slice(0, MAX_ENTRIES),
      entryCount: allEntries.length,
      truncatedEntryList: allEntries.length > MAX_ENTRIES,
    };
  }

  async findOne(userId: string, id: string): Promise<InvestmentTransaction> {
    // includes VOID rows: records read -- a VOID row is still viewable.
    const transaction = await withScopedDb(this.dataSource, async (m) => {
      const row = await m
        .getRepository(InvestmentTransaction)
        .createQueryBuilder("it")
        .leftJoinAndSelect("it.account", "account")
        .leftJoinAndSelect("it.security", "security")
        .leftJoinAndSelect("it.fundingAccount", "fundingAccount")
        .where("it.id = :id", { id })
        .andWhere("it.userId = :userId", { userId })
        .getOne();
      if (row) {
        await this.attachAccruedInterest(m, userId, [row]);
        await attachInvestmentCharges(m, userId, [row]);
        await attachSplitParentAccounts(m, userId, [row]);
      }
      return row;
    });

    if (!transaction) {
      throw new NotFoundException(
        tr(
          "errors.securities.investmentTransactionNotFound",
          `Investment transaction with ID ${id} not found`,
          { id },
        ),
      );
    }

    return transaction;
  }

  /**
   * Edit one leg of a linked security transfer and keep its pair consistent.
   * The edited leg may change its own account; the security, quantity,
   * per-share cost, date and description are shared and propagated to both
   * legs so the cost basis stays balanced across the move. The transfer's
   * direction (which leg is IN vs OUT) cannot be changed here.
   */
  private async updateLinkedTransfer(
    userId: string,
    editedLeg: InvestmentTransaction,
    linkedLeg: InvestmentTransaction,
    updateDto: UpdateInvestmentTransactionDto,
  ): Promise<InvestmentTransaction> {
    if (
      updateDto.action !== undefined &&
      updateDto.action !== editedLeg.action
    ) {
      throw new BadRequestException(
        tr(
          "errors.securities.cannotChangeTransferDirection",
          "Cannot change the direction of a transfer; delete it and create a new transfer instead",
        ),
      );
    }

    const beforeData = { ...editedLeg };
    const beforeLinked = { ...linkedLeg };
    const editedLegId = editedLeg.id;

    // Track every (account, security) the edit could touch -- old and new on
    // both legs -- so the negative-holdings guard is scoped correctly.
    const affectedAccountIds = new Set<string>([
      editedLeg.accountId,
      linkedLeg.accountId,
    ]);
    const affectedSecurityIds = new Set<string>();
    if (editedLeg.securityId) affectedSecurityIds.add(editedLeg.securityId);

    if (updateDto.securityId !== undefined && updateDto.securityId) {
      await this.securitiesService.findOne(userId, updateDto.securityId);
    }

    await withScopedDb(this.dataSource, async (manager) => {
      // First statement of the transaction: the holdings lock on every account
      // the pair leaves or joins, before anything is validated or written --
      // the edit used to take it only inside its closing rebuild, so it checked
      // the oversell without seeing a concurrent SELL and both committed
      // (A26-L19). Then both legs under their row locks: a leg another request
      // changed or deleted since the read above is refused before any write.
      await lockHoldingScope(
        manager,
        [
          editedLeg.accountId,
          linkedLeg.accountId,
          updateDto.accountId,
          updateDto.destinationAccountId,
          // The stock legs the SO-6 sync may re-derive, of the option the
          // pair moves and the one it is moved to.
          ...(await exerciseLegAccountIds(manager, userId, [
            editedLeg,
            { securityId: updateDto.securityId },
          ])),
        ].filter((id): id is string => !!id),
      );
      const closedLedgers = await beginClosedLedgerGuard(manager, userId);
      for (const leg of [editedLeg, linkedLeg].sort((a, b) =>
        a.id.localeCompare(b.id),
      )) {
        await lockUnchangedInvestmentRow(manager, userId, leg);
      }
      // A closed account's rows keep their status (issue #2681): the edited
      // leg's, and the linked leg's when the change crosses VOID. Value
      // compare, because the form resends the status.
      if (
        updateDto.status !== undefined &&
        updateDto.status !== editedLeg.status
      ) {
        const crossesVoid =
          (editedLeg.status === TransactionStatus.VOID) !==
          (updateDto.status === TransactionStatus.VOID);
        await assertStatusChangeAccountsOpen(
          manager,
          crossesVoid
            ? [editedLeg.accountId, linkedLeg.accountId]
            : [editedLeg.accountId],
        );
      }

      // A transfer leg takes no charge lines and no income category: lines, a
      // changed non-zero `commission` and an income category are refused before
      // anything is written. A legacy commission already on the legs may be
      // resent unchanged, or set to zero (spec 7.2, 11.2).
      const legCommission = (
        await this.planCharges(userId, manager, {
          action: editedLeg.action,
          storedLines: [],
          storedCommission: editedLeg.commission,
          charges: updateDto.charges,
          commission: updateDto.commission,
        })
      ).commission;
      resolveIncomeCategoryId({
        action: editedLeg.action,
        stored: null,
        requested: updateDto.incomeCategoryId,
      });

      // Neither the pair's security nor one it moves to may be deactivated
      // (#2323).
      await assertSecuritiesActiveIn(manager, userId, [
        editedLeg.securityId,
        linkedLeg.securityId,
        updateDto.securityId,
      ]);

      const bondGuard = await beginBondWriteGuard(manager, userId, [
        editedLeg.securityId,
        updateDto.securityId,
      ]);
      // The series both legs carry (INV-BOND-007), refused before the reversal
      // writes anything; only a value that differs from the stored one is a
      // request (a form resends it on every save), and an edit that changes
      // neither the security, the date nor the series keeps the stored value.
      const bondInstrumentId = await resolveTransactionSeries(manager, userId, {
        keepStored: keepsStoredSeries(editedLeg, updateDto),
        securityId:
          updateDto.securityId !== undefined
            ? updateDto.securityId
            : editedLeg.securityId,
        action: InvestmentAction.TRANSFER_OUT,
        transactionDate: updateDto.transactionDate ?? editedLeg.transactionDate,
        bondInstrumentId:
          updateDto.bondInstrumentId !== undefined
            ? updateDto.bondInstrumentId
            : editedLeg.bondInstrumentId,
        requested:
          updateDto.bondInstrumentId !== undefined &&
          updateDto.bondInstrumentId !== null &&
          updateDto.bondInstrumentId !== editedLeg.bondInstrumentId,
      });

      // Reverse both legs at their original values before reapplying.
      await this.reverseTransactionEffectsInTransaction(
        manager,
        userId,
        editedLeg,
      );
      await this.reverseTransactionEffectsInTransaction(
        manager,
        userId,
        linkedLeg,
      );

      // Resolve legs by role, not by which leg id was passed in: `accountId`
      // is always the source (TRANSFER_OUT) account and `destinationAccountId`
      // the destination (TRANSFER_IN) account. Mapping by role keeps the
      // direction correct even when the IN leg is edited directly.
      const outLeg =
        editedLeg.action === InvestmentAction.TRANSFER_OUT
          ? editedLeg
          : linkedLeg;
      const inLeg =
        editedLeg.action === InvestmentAction.TRANSFER_IN
          ? editedLeg
          : linkedLeg;

      // The source leg may move to a different account.
      if (updateDto.accountId !== undefined) {
        const account = await this.accountsService.findOne(
          userId,
          updateDto.accountId,
        );
        if (account.accountType !== "INVESTMENT") {
          throw new BadRequestException(
            tr(
              "errors.securities.accountMustBeInvestment",
              "Account must be of type INVESTMENT",
            ),
          );
        }
        this.assertCanHoldSecurities(account, "Account");
        outLeg.accountId = updateDto.accountId;
        outLeg.account = { id: updateDto.accountId } as any;
      }

      // The destination leg can be rerouted to a different account.
      if (updateDto.destinationAccountId !== undefined) {
        const destAccount = await this.accountsService.findOne(
          userId,
          updateDto.destinationAccountId,
        );
        if (destAccount.accountType !== "INVESTMENT") {
          throw new BadRequestException(
            tr(
              "errors.securities.destinationAccountMustBeInvestment",
              "Destination account must be of type INVESTMENT",
            ),
          );
        }
        // Only a reroute is refused. The form resends the stored destination on
        // every save, and a transfer into a since-closed account stays editable
        // (issue #3308).
        if (
          destAccount.isClosed &&
          updateDto.destinationAccountId !== inLeg.accountId
        ) {
          throw new BadRequestException(
            tr(
              "errors.securities.destinationAccountClosed",
              "Destination account is closed",
            ),
          );
        }
        this.assertCanHoldSecurities(destAccount, "Destination account");
        inLeg.accountId = updateDto.destinationAccountId;
        inLeg.account = { id: updateDto.destinationAccountId } as any;
      }

      if (outLeg.accountId === inLeg.accountId) {
        throw new BadRequestException(
          tr(
            "errors.securities.sourceDestMustDiffer",
            "Source and destination accounts must be different",
          ),
        );
      }

      // Status: applied to the edited leg; the pair shares only the VOID
      // boundary (two rows describing one movement of shares), while
      // reconciliation states stay per-leg. The reversal above keyed on each
      // leg's OLD status and the reapplication below keys on the new one, so
      // a crossing moves both legs' holdings and a non-crossing change moves
      // neither.
      if (updateDto.status !== undefined) {
        const crossesVoid =
          (editedLeg.status === TransactionStatus.VOID) !==
          (updateDto.status === TransactionStatus.VOID);
        editedLeg.status = updateDto.status;
        if (crossesVoid) {
          linkedLeg.status = updateDto.status;
        }
      }

      // Shared fields applied to both legs.
      const applyShared = (leg: InvestmentTransaction) => {
        leg.bondInstrumentId = bondInstrumentId;
        if (updateDto.securityId !== undefined) {
          leg.securityId = updateDto.securityId || null;
          leg.security = updateDto.securityId
            ? ({ id: updateDto.securityId } as any)
            : (null as any);
        }
        if (updateDto.quantity !== undefined) leg.quantity = updateDto.quantity;
        // `updateDto.price` is deliberately not applied: a transfer leg's price
        // is the basis the source released, recomputed from the ledger below
        // (A26-M22), never a figure the client sends.
        if (updateDto.commission !== undefined) leg.commission = legCommission;
        if (updateDto.transactionDate !== undefined)
          leg.transactionDate = updateDto.transactionDate;
        if (updateDto.description !== undefined)
          leg.description = updateDto.description;
        // Transfers carry no cash.
        leg.totalAmount = 0;
        leg.exchangeRate = 1;
      };
      applyShared(editedLeg);
      applyShared(linkedLeg);

      affectedAccountIds.add(editedLeg.accountId);
      affectedAccountIds.add(linkedLeg.accountId);
      if (editedLeg.securityId) affectedSecurityIds.add(editedLeg.securityId);

      const savedEdited = await manager.save(editedLeg);
      const savedLinked = await manager.save(linkedLeg);

      await this.processTransactionEffectsInTransaction(
        manager,
        userId,
        savedEdited,
        false,
      );
      await this.processTransactionEffectsInTransaction(
        manager,
        userId,
        savedLinked,
        false,
      );

      // Both legs carry the basis the (new) OUT leg relieves at its position in
      // the replay, now that the shared fields are saved (A26-M22). A date or
      // quantity edit moves that position, so the old price would be stale; a
      // source that does not hold the units on the date keeps the stored price
      // and the negative-holdings check below refuses the edit.
      const carriedPerShare = outLeg.securityId
        ? await this.holdingsService.releasedBasisPerShare(
            userId,
            outLeg.securityId,
            outLeg.id,
            manager,
          )
        : null;
      if (carriedPerShare !== null) {
        const carriedCost = roundToDecimals(
          carriedPerShare,
          INVESTMENT_PRICE_DECIMALS,
        );
        await manager.update(InvestmentTransaction, [outLeg.id, inLeg.id], {
          price: carriedCost,
        });
        outLeg.price = carriedCost;
        inLeg.price = carriedCost;
      }

      await this.holdingsService.validateNoNegativeHoldingsHistory(
        userId,
        manager,
        Array.from(affectedAccountIds),
        affectedSecurityIds.size > 0
          ? Array.from(affectedSecurityIds)
          : undefined,
      );

      // The incremental reverse/re-apply above can misattribute average cost
      // when a leg crosses a zero balance (a TRANSFER_OUT reversal re-establishes
      // the source's cost basis from the leg's price instead of the source's
      // true blended cost). Rebuild the affected accounts from the authoritative
      // transaction history inside this transaction so both accounts' share
      // counts and average cost are exact -- and so a rebuild failure rolls the
      // whole edit back rather than silently committing wrong holdings.
      await this.holdingsService.rebuildAccountsFromTransactions(
        userId,
        Array.from(affectedAccountIds),
        manager,
      );

      await bondGuard.verify([editedLeg.id, linkedLeg.id]);
      await closedLedgers.verify();
    });

    for (const accId of affectedAccountIds) {
      this.triggerRecalcWithCashAccount(accId, userId);
    }

    const result = await this.findOne(userId, editedLegId);
    const linkedResult = await this.findOne(userId, linkedLeg.id);

    this.actionHistoryService.record(userId, {
      entityType: "investment_transaction",
      entityId: editedLegId,
      // beforeData and afterData both carry the paired leg under
      // linkedTransferLeg so undo (beforeData) and redo (afterData) can restore
      // both legs symmetrically.
      action: "update",
      beforeData: { ...beforeData, linkedTransferLeg: beforeLinked },
      afterData: { ...result, linkedTransferLeg: { ...linkedResult } },
      description: "Updated security transfer",
      descriptionKey: "updatedSecurityTransfer",
    });

    return result;
  }

  /**
   * Change only the status, without touching the financial rows: the register's
   * click-to-cycle path. UNRECONCILED/CLEARED/RECONCILED move nothing but the
   * column; crossing the VOID boundary applies or reverses the row's holdings
   * effect and carries the existing cash leg (and a linked transfer leg) across
   * with it -- the leg is flipped in place, not deleted and recreated, because
   * a status change is not an edit of the financial rows.
   *
   * Everything -- the status the transition is decided from, the refusals, the
   * holdings move, the oversell validation -- runs inside one transaction under
   * a row lock, so a refusal leaves nothing written (contract section 7).
   */
  /**
   * The brokerage accounts a status change on this row can re-derive: the
   * row's own and its linked transfer leg's, and the accounts of the stock
   * legs of their options' exercises, which the SO-6 sync in the rebuild may
   * re-derive (`exerciseLegAccountIds`).
   *
   * Read without a lock on purpose. The advisory lock has to be the
   * transaction's first lock, so the ids it is given cannot come from a row
   * lock; a row that moved account between this read and the lock loses only
   * a lock it never needed, exactly as `remove()`'s pre-read does.
   */
  private async readStatusHoldingScopeAccountIds(
    manager: EntityManager,
    userId: string,
    id: string,
  ): Promise<string[]> {
    const rows: { account_id: string; security_id: string | null }[] =
      await manager.query(
        // includes VOID rows: records read -- the scope of a crossing is the
        // same whichever side of the boundary the row is on.
        `SELECT DISTINCT account_id, security_id
           FROM investment_transactions
          WHERE user_id = $2
            AND (id = $1
                 OR id = (SELECT linked_transaction_id
                            FROM investment_transactions
                           WHERE id = $1 AND user_id = $2))`,
        [id, userId],
      );
    return [
      ...rows.map((row) => row.account_id),
      ...(await exerciseLegAccountIds(
        manager,
        userId,
        rows.map((row) => ({ securityId: row.security_id })),
      )),
    ];
  }

  async updateStatus(
    userId: string,
    id: string,
    newStatus: TransactionStatus,
  ): Promise<InvestmentTransaction> {
    const outcome = await withScopedDb(this.dataSource, async (manager) => {
      // First lock of the transaction: advisory before row locks
      // (`common/db/locks.ts`). The scope ids come from an unlocked read --
      // a plain `SELECT` takes no lock, so it may precede the advisory one --
      // covering this row and the transfer leg that crosses the VOID boundary
      // with it. The rebuild at the end takes the same re-entrant lock, and
      // `applyVoidTransitionToMirrorLeg` below row-locks `accounts`; taking
      // the advisory lock only inside the rebuild put those two in the
      // opposite order from every other investment write (40P01).
      await lockHoldingScope(
        manager,
        await this.readStatusHoldingScopeAccountIds(manager, userId, id),
      );
      const closedLedgers = await beginClosedLedgerGuard(manager, userId);

      const locked = await lockInvestmentTransactionRow(manager, id, userId);
      if (!locked) {
        throw new NotFoundException(
          tr(
            "errors.securities.investmentTransactionNotFound",
            `Investment transaction with ID ${id} not found`,
            { id },
          ),
        );
      }

      if (locked.status === newStatus) {
        return {
          affectedAccountIds: new Set<string>(),
          splitTouched: false,
          securityIds: [] as string[],
        };
      }

      // The parent split transaction owns an embedded row's status; see
      // update() for the same refusal on the generic edit path.
      if (locked.transactionSplitId) {
        throw new BadRequestException(
          tr(
            "errors.securities.embeddedStatusLocked",
            "This investment transaction is part of a split transaction. Change the split transaction's status instead, so both sides change together.",
          ),
        );
      }

      // A closed account's rows keep their status (issue #2681). After the
      // split refusal, so an embedded row is told where its status lives. A
      // VOID crossing that reaches a closed funding account is also refused
      // by its balance write.
      await assertStatusChangeAccountsOpen(manager, [locked.accountId]);

      const wasVoid = locked.status === TransactionStatus.VOID;
      const isVoid = newStatus === TransactionStatus.VOID;

      if (wasVoid === isVoid) {
        // Purely presentational: only crossing the VOID boundary moves money
        // or shares.
        await manager.update(InvestmentTransaction, id, { status: newStatus });
        return {
          affectedAccountIds: new Set<string>(),
          splitTouched: false,
          securityIds: [] as string[],
        };
      }

      // An employee option exercise's rows cross VOID together or not at
      // all: one alone would leave the grant's count and the shares apart.
      if (await findEmployeeExerciseGroup(manager, userId, locked)) {
        throw employeeExerciseEditLocked();
      }

      // Crossing. A linked transfer leg is the same movement of shares, so it
      // crosses with this row; a leg already on the target side is left alone.
      const legs: LockedInvestmentTransactionRow[] = [locked];
      if (locked.linkedTransactionId) {
        const linkedLeg = await lockInvestmentTransactionRow(
          manager,
          locked.linkedTransactionId,
          userId,
        );
        if (
          linkedLeg &&
          (linkedLeg.status === TransactionStatus.VOID) !== isVoid
        ) {
          legs.push(linkedLeg);
        }
      }

      // Crossing the VOID boundary moves shares, so it is refused for a
      // deactivated security; a non-VOID status change above is not (#2323).
      await assertSecuritiesActiveIn(
        manager,
        userId,
        legs.map((leg) => leg.securityId),
      );

      // An adjustment coming back from VOID is judged as a new one is: the
      // position it changes may have moved while it had no effect
      // (docs/specs/adjust-cost-basis.md section 4).
      if (!isVoid && isBasisAdjustment(locked.action)) {
        await assertBasisAdjustmentRestorable(manager, userId, locked);
      }

      // Each leg's cash row crosses with it (below), so a reconciled cash row
      // under the strict lock refuses the crossing before anything is written
      // (INV-RECONCILE-001, issue #2072).
      for (const leg of legs) {
        if (leg.transactionId) {
          await assertMirrorLegVoidTransitionMutable(
            manager,
            userId,
            { linkedTransactionId: leg.transactionId },
            newStatus,
          );
        }
      }
      // The VOID mirror leaves a split parent alone, so a cash leg split
      // before the split routes refused it would not cross with its trade.
      await assertInvestmentCashLegsNotSplit(
        manager,
        legs.map((leg) => leg.transactionId),
      );

      // Voiding an acquisition (or restoring a removal) can leave a removal
      // uncovered: refused after the mutation, in this transaction
      // (INV-BOND-007).
      const bondGuard = await beginBondWriteGuard(
        manager,
        userId,
        legs.map((leg) => leg.securityId),
      );
      // A crossing cannot make a grant's over-exercise worse: its rows are
      // read here, before the crossing (docs/specs/stock-options.md 8).
      const grantGuard = await beginGrantExerciseGuard(manager, userId, legs);

      const affectedAccountIds = new Set<string>();
      const securityIds = new Set<string>();
      const scopes = new Map<string, HoldingScope>();
      let splitTouched = false;

      for (const leg of legs) {
        affectedAccountIds.add(leg.accountId);
        if (leg.securityId) {
          securityIds.add(leg.securityId);
          scopes.set(`${leg.accountId}:${leg.securityId}`, {
            accountId: leg.accountId,
            securityId: leg.securityId,
          });
        }
        // No quantity is folded here -- a crossing on a SPLIT row is followed
        // by a full rebuildFromTransactions after commit, same as
        // create()/update(); this only remembers that one was touched.
        splitTouched =
          splitTouched || leg.action === (InvestmentAction.SPLIT as string);

        if (isVoid) {
          // Reverse the holdings effect at the leg's stored (active) status,
          // leaving the cash row in place -- it crosses the boundary below.
          await this.reverseTransactionEffectsInTransaction(
            manager,
            userId,
            leg as unknown as InvestmentTransaction,
            { keepCashSide: true },
          );
        }

        await manager.update(InvestmentTransaction, leg.id, {
          status: newStatus,
        });

        if (!isVoid) {
          // Apply the holdings effect under the new (active) status; the cash
          // row already exists, so no cash side is created here.
          const activeLeg = {
            ...leg,
            status: newStatus,
          } as unknown as InvestmentTransaction;
          await this.processTransactionEffectsInTransaction(
            manager,
            userId,
            activeLeg,
            false,
          );
        }

        // The cash leg shares the VOID boundary: same helper, same rules
        // (adjusted by its own amount; future-dated resolves by recalculation)
        // as a transfer's mirror leg.
        if (leg.transactionId) {
          const cashAccountIds = await applyVoidTransitionToMirrorLeg(
            manager,
            this.accountsService,
            userId,
            { linkedTransactionId: leg.transactionId },
            newStatus,
          );
          for (const accountId of cashAccountIds) {
            affectedAccountIds.add(accountId);
          }
        }
      }

      // The crossing changed which rows count, so each touched position is
      // re-derived from the ledger inside this transaction.
      await this.holdingsService.rebuildScopesFromTransactions(
        userId,
        Array.from(scopes.values()),
        manager,
      );

      // A crossing that would oversell is refused, rolling everything above
      // back: a rejected command must not already have written.
      await this.holdingsService.validateNoNegativeHoldingsHistory(
        userId,
        manager,
        Array.from(affectedAccountIds),
        securityIds.size > 0 ? Array.from(securityIds) : undefined,
      );

      // A crossing cannot leave a grant exercising more options beyond its
      // vests than before: voiding a vest under an exercise, or restoring a
      // record-only exercise (docs/specs/stock-options.md 8). After the
      // mutation, in this transaction, which the refusal rolls back.
      await grantGuard.verify();

      await bondGuard.verify(legs.map((leg) => leg.id));
      await closedLedgers.verify();

      return {
        affectedAccountIds,
        splitTouched,
        securityIds: Array.from(securityIds),
      };
    });

    // SPLIT mutations compound on holding state, so a boundary crossing on one
    // is followed by a full rebuild -- same rule as create()/update().
    if (outcome.splitTouched) {
      await this.holdingsService
        .rebuildFromTransactions(userId)
        .catch((err) =>
          this.logger.warn(
            `Holdings rebuild after SPLIT status change failed: ${err.message}`,
          ),
        );
    }

    for (const accountId of outcome.affectedAccountIds) {
      this.triggerRecalcWithCashAccount(accountId, userId);
    }

    // A VOID crossing changes which rows count, hence the lots of a linked bond.
    await this.securitiesService.recomputeBondPricesAfterWrite(
      userId,
      outcome.securityIds,
    );

    return this.findOne(userId, id);
  }

  async update(
    userId: string,
    id: string,
    updateDto: UpdateInvestmentTransactionDto,
    options: {
      /**
       * Set only by `updateExercise`: this is the stock leg of an exercise or
       * assignment, edited together with its option leg in this transaction.
       * The option leg's accounts are locked with the stock leg's, its
       * refusals run before the first write, and it is written last.
       */
      exercisePair?: {
        lockAccountIds: readonly string[];
        beforeWrite: (manager: EntityManager) => Promise<void>;
        afterWrite: (manager: EntityManager) => Promise<void>;
      };
    } = {},
  ): Promise<InvestmentTransaction> {
    const transaction = await this.findOne(userId, id);
    const exercisePair = options.exercisePair;
    // Before the linked pairs below, which answer for themselves; asked again
    // under the lock, of the action the row then has.
    assertBasisAdjustmentAction(
      updateDto.action ?? transaction.action,
      updateDto,
    );

    // An employee option exercise is one entry of several rows written from
    // Employee options (docs/specs/stock-options.md section 8): no row of it
    // is edited alone. A record-only OPTION_EXERCISE has no legs and is not
    // one.
    if (
      await withScopedDb(this.dataSource, (m) =>
        findEmployeeExerciseGroup(m, userId, transaction),
      )
    ) {
      throw employeeExerciseEditLocked();
    }

    // Either leg of an exercise or assignment re-writes both
    // (docs/specs/stock-options.md section 6.3).
    if (!exercisePair) {
      const pair = await this.findExercisePair(userId, transaction);
      if (pair) {
        const updated = await this.updateExercise(
          userId,
          transaction,
          pair,
          updateDto,
        );
        await this.securitiesService.recomputeBondPricesAfterWrite(userId, [
          pair.option.securityId,
          pair.stock.securityId,
        ]);
        return updated;
      }
      if (updateDto.settlementAccountId) {
        throw new BadRequestException(
          tr(
            "errors.securities.settlementAccountOnlyForExercise",
            "Only an exercise or an assignment settles in another account. Choose the account on the transaction itself instead.",
          ),
        );
      }
    }

    // A security transfer is two linked legs. Editing one keeps the pair in
    // sync (shared security/quantity/cost/date) so cost basis stays balanced.
    if (
      transaction.linkedTransactionId &&
      (transaction.action === InvestmentAction.TRANSFER_IN ||
        transaction.action === InvestmentAction.TRANSFER_OUT)
    ) {
      const linkedLeg = await withScopedDb(this.dataSource, (m) =>
        // includes VOID rows: records read -- the paired leg is loaded
        // whatever its status.
        m.getRepository(InvestmentTransaction).findOne({
          where: { id: transaction.linkedTransactionId!, userId },
        }),
      );
      if (!linkedLeg) {
        // The pair is missing (stale link / partial data). Editing this leg
        // alone would leave the two legs unbalanced, so refuse rather than
        // silently corrupting the transfer.
        throw new ConflictException(
          tr(
            "errors.securities.transferPairMissing",
            "This transfer's paired transaction is missing; delete and recreate the transfer instead of editing it",
          ),
        );
      }
      const updatedLeg = await this.updateLinkedTransfer(
        userId,
        transaction,
        linkedLeg,
        updateDto,
      );
      // A pair edit moves the quantity, the date or the accounts of both legs.
      await this.securitiesService.recomputeBondPricesAfterWrite(userId, [
        transaction.securityId,
        updatedLeg.securityId,
      ]);
      return updatedLeg;
    }

    // The companion is materialized from its redemption's accrued interest, so
    // editing it directly would be overwritten by the next edit of the pair --
    // and its amount is the one the single cash row was built from.
    if (
      transaction.action === InvestmentAction.INTEREST &&
      transaction.linkedTransactionId
    ) {
      const partner = await withScopedDb(this.dataSource, (m) =>
        // includes VOID rows: records read -- the partner is loaded whatever
        // its status, to decide whether this row is a companion at all.
        m.getRepository(InvestmentTransaction).findOne({
          where: { id: transaction.linkedTransactionId!, userId },
        }),
      );
      if (partner && isAccruedInterestCompanion(transaction, partner)) {
        throw new BadRequestException(
          tr(
            "errors.securities.accruedInterestCompanionLocked",
            "This interest row records the accrued interest of a redemption. Edit the redemption's accrued interest instead, so both sides change together.",
          ),
        );
      }
    }

    const beforeData = { ...transaction };
    const accountId = transaction.accountId;
    const oldSecurityId = transaction.securityId;
    const oldTransactionDate = transaction.transactionDate;
    const oldBondInstrumentId = transaction.bondInstrumentId;
    const oldAction = transaction.action;
    const isEmbedded = transaction.transactionSplitId != null;

    if (isEmbedded) {
      // Embedded rows are pinned to their parent split: account, funding, and
      // date come from the parent transaction. Letting the API mutate them
      // here would silently desync the parent's cash side from the investment
      // row. Anything else (action, security, qty, price, commission, fx,
      // description) is fine -- those changes flow back into the parent
      // split's amount below.
      if (
        updateDto.accountId !== undefined &&
        updateDto.accountId !== transaction.accountId
      ) {
        throw new BadRequestException(
          tr(
            "errors.securities.cannotChangeSplitAccount",
            "Cannot change the account of an investment split; remove the split and add it on the new account instead",
          ),
        );
      }
      if (
        updateDto.fundingAccountId !== undefined &&
        (updateDto.fundingAccountId || null) !== transaction.fundingAccountId
      ) {
        throw new BadRequestException(
          tr(
            "errors.securities.splitNoFundingAccount",
            "Investment splits do not use a separate funding account",
          ),
        );
      }
      if (
        updateDto.transactionDate !== undefined &&
        updateDto.transactionDate !== transaction.transactionDate
      ) {
        throw new BadRequestException(
          tr(
            "errors.securities.cannotChangeSplitDate",
            "Cannot change the date of an investment split; edit the parent split transaction date instead",
          ),
        );
      }
      const effectiveAction = updateDto.action ?? transaction.action;
      if (!isInvestmentActionAllowedInSplit(effectiveAction)) {
        throw new BadRequestException(
          tr(
            "errors.securities.actionNotAllowedInSplit",
            `Investment action ${effectiveAction} is not allowed inside a split transaction`,
            { action: effectiveAction },
          ),
        );
      }
      // The parent split transaction owns an embedded row's status: the
      // parent's amount is the cash side of this event, so the row crossing
      // the VOID boundary alone would leave the pair describing two different
      // events. Keyed on the value differing, not on the field being present
      // -- the form resends the current status on every save.
      if (
        updateDto.status !== undefined &&
        updateDto.status !== transaction.status
      ) {
        throw new BadRequestException(
          tr(
            "errors.securities.embeddedStatusLocked",
            "This investment transaction is part of a split transaction. Change the split transaction's status instead, so both sides change together.",
          ),
        );
      }
    }

    // The row as stored, read before any assignment below moves it. The
    // acquisition guard compares against these rather than against which fields
    // the DTO happened to carry; see the guard's own comment.
    const priorAction = transaction.action;
    const priorPrice = transaction.price;
    const priorRate = transaction.exchangeRate;
    // Read here for the same reason: what re-derives the stored total is a
    // value difference in the fields the total is made of, never the mere
    // presence of a field the form resends on every save.
    const priorQuantity = transaction.quantity;
    const priorCommission = transaction.commission;
    const priorTotalAmount = transaction.totalAmount;

    let embeddedParentAccountId: string | null = null;
    const savedId = await withScopedDb(this.dataSource, async (manager) => {
      // First statement of the transaction: advisory before row locks
      // (`common/db/locks.ts`). Both the account the row leaves and the one it
      // joins, because the rebuild at the end covers both.
      await lockHoldingScope(
        manager,
        [
          accountId,
          updateDto.accountId,
          ...(exercisePair?.lockAccountIds ?? []),
          // The stock legs the SO-6 sync may re-derive, of the option
          // position the row leaves and the one it joins.
          ...(await exerciseLegAccountIds(manager, userId, [
            transaction,
            {
              accountId: updateDto.accountId ?? transaction.accountId,
              securityId:
                updateDto.securityId !== undefined
                  ? updateDto.securityId
                  : transaction.securityId,
            },
          ])),
        ].filter((id): id is string => !!id),
      );
      const closedLedgers = await beginClosedLedgerGuard(manager, userId);
      // The categories the request names are the caller's own and of the type
      // their holder takes (INV-CHARGE-004), under the category owner's shared
      // lock: after the holdings lock, before the row lock (spec 7.5).
      await fitInvestmentCategories(manager, userId, {
        charges: updateDto.charges,
        incomeCategoryId: updateDto.incomeCategoryId,
      });
      // Everything below is derived from the row read before this transaction
      // (the cash row the reversal deletes, the values the save writes back),
      // so it has to still be the row as it is now: a concurrent edit or delete
      // is refused before anything is written (A26-H04).
      await lockUnchangedInvestmentRow(manager, userId, transaction);
      // A cash leg split before the split routes refused it is repaired in
      // the register first; this edit would re-total it under its lines.
      await assertInvestmentCashLegsNotSplit(manager, [
        transaction.transactionId,
      ]);
      // A closed account's rows keep their status (issue #2681), before the
      // first write. Value compare, because the form resends the status.
      if (
        updateDto.status !== undefined &&
        updateDto.status !== transaction.status
      ) {
        await assertStatusChangeAccountsOpen(manager, [transaction.accountId]);
      }

      // The row's lines after this edit and the commission they come to, read
      // under the row lock every writer of the lines holds, and refused before
      // anything is written: a legacy `commission` across several lines, lines
      // or an income category the row's new action does not take (spec 7.2,
      // 7.3).
      const chargePlan = await this.planCharges(userId, manager, {
        action: updateDto.action ?? transaction.action,
        storedLines: await loadStoredChargeLines(
          manager,
          userId,
          transaction.id,
        ),
        storedCommission: transaction.commission,
        charges: updateDto.charges,
        commission: updateDto.commission,
      });
      const incomeCategoryId = resolveIncomeCategoryId({
        action: updateDto.action ?? transaction.action,
        stored: transaction.incomeCategoryId,
        requested: updateDto.incomeCategoryId,
      });

      // The total and the price this edit stores, resolved here, before the
      // first write, so a refusal of the arithmetic leaves nothing behind
      // (spec 7.3). One resolution for the commit and for the edit preview
      // (`resolveEditedInvestmentAmounts`, spec 5.2): a changed total is the
      // fact and the price follows it; a changed quantity, price or action
      // re-derives the total; a change of the charges alone holds the
      // principal and leaves the price; and an edit that moved none of them
      // writes neither figure.
      const nextAction = updateDto.action ?? transaction.action;
      const edited = resolveEditedInvestmentAmounts({
        prior: {
          action: priorAction,
          quantity: priorQuantity,
          price: priorPrice,
          commission: priorCommission,
          totalAmount: priorTotalAmount,
        },
        next: {
          action: nextAction,
          quantity:
            updateDto.quantity !== undefined
              ? updateDto.quantity
              : transaction.quantity,
          price:
            updateDto.price !== undefined ? updateDto.price : transaction.price,
          commission: chargePlan.commission,
        },
        stated: {
          quantity: updateDto.quantity,
          price: updateDto.price,
          totalAmount: updateDto.totalAmount,
        },
      });
      // A distribution's charges cannot exceed what it paid (spec 5.1).
      await this.withChargeRefusalFormat(userId, manager, (format) =>
        assertChargesWithinGross(
          nextAction,
          edited.totalAmount,
          chargePlan.commission,
          format,
        ),
      );

      // The security and account the row is moved to are the caller's, as
      // `create` checks: a foreign id satisfies the foreign key (which RLS
      // does not filter), and on a row with no cash leg (REINVEST, share-only
      // actions, an embedded line) nothing else looks it up, so another
      // user's security or account would be stored, joined back into the
      // response and rebuilt into a holding. Refused before anything is written.
      if (
        updateDto.securityId &&
        updateDto.securityId !== transaction.securityId
      ) {
        await this.securitiesService.findOne(userId, updateDto.securityId);
      }
      if (
        updateDto.accountId &&
        updateDto.accountId !== transaction.accountId
      ) {
        await this.accountsService.findOne(userId, updateDto.accountId);
      }

      // A deactivated security's rows are not edited, nor is a row moved onto
      // one (#2323).
      await assertSecuritiesActiveIn(manager, userId, [
        oldSecurityId,
        updateDto.securityId,
      ]);

      // An expiry is held to its rules against the row as it will be, before
      // the reversal writes anything (docs/specs/stock-options.md section 7).
      // Its quantity is re-derived on every edit, so a moved date closes the
      // position of its new date. A quantity the form resends unchanged is
      // not a request; one that differs from the stored value is checked.
      const expiry = isExpirationAction(nextAction)
        ? await resolveExpirationWrite(manager, userId, {
            securityId:
              updateDto.securityId !== undefined
                ? updateDto.securityId
                : transaction.securityId,
            accountId: updateDto.accountId ?? transaction.accountId,
            transactionDate:
              updateDto.transactionDate ?? transaction.transactionDate,
            quantity:
              updateDto.quantity !== undefined &&
              (priorAction !== nextAction ||
                Number(updateDto.quantity) !== Number(priorQuantity))
                ? updateDto.quantity
                : undefined,
            price: updateDto.price,
            commission: chargePlan.commission,
            fundingAccountId:
              updateDto.fundingAccountId !== undefined
                ? updateDto.fundingAccountId || null
                : transaction.fundingAccountId,
            rowId: transaction.id,
          })
        : null;

      // An adjustment of the cost basis, judged against the position at the
      // place the row will have, before the reversal writes anything. An edit
      // that moves neither the row nor its amount keeps the stored change
      // (docs/specs/adjust-cost-basis.md section 4).
      assertBasisAdjustmentAction(nextAction, updateDto);
      const adjustment = isBasisAdjustment(nextAction)
        ? await resolveEditedBasisAdjustment(manager, userId, transaction, {
            ...updateDto,
            commission: chargePlan.commission,
          })
        : null;

      // The four employee option events live only on an EMPLOYEE_OPTION
      // security (docs/specs/stock-options.md section 6.2), and no exercise
      // is dated after the grant's expiry: checked when the date, the action
      // or the security changes, so a stored row a form resends unchanged
      // (an imported exercise after the expiry) is not a new decision.
      const nextSecurityId =
        updateDto.securityId !== undefined
          ? updateDto.securityId
          : transaction.securityId;
      const nextDate = updateDto.transactionDate ?? transaction.transactionDate;
      await assertOptionEventSecurity(
        manager,
        userId,
        nextAction,
        nextSecurityId,
        nextDate !== transaction.transactionDate ||
          nextAction !== priorAction ||
          nextSecurityId !== transaction.securityId
          ? nextDate
          : null,
      );

      // The option leg of an exercise pair is refused here too, before the
      // reversal below writes anything.
      await exercisePair?.beforeWrite(manager);

      const bondGuard = await beginBondWriteGuard(manager, userId, [
        oldSecurityId,
        updateDto.securityId,
      ]);
      // Neither grant the row leaves or joins may end up exercising more
      // options beyond its vests than before (docs/specs/stock-options.md
      // 8): both are read here, before the reversal below.
      const grantGuard = await beginGrantExerciseGuard(manager, userId, [
        { securityId: oldSecurityId, accountId: transaction.accountId },
        {
          securityId: nextSecurityId,
          accountId: updateDto.accountId ?? transaction.accountId,
        },
      ]);

      // The series the row will carry (INV-BOND-007), resolved against the row
      // as it will be and refused before the reversal writes anything. A form
      // resends the stored series on every save, so only a value that differs
      // from the stored one is a request; an edit that changes neither the
      // series, the security, the action nor the date keeps the stored value
      // as it is (NULL included); otherwise the stored one is kept, and dropped
      // when the row can no longer carry it (relinked, unlinked, a cash action).
      const bondInstrumentId = await resolveTransactionSeries(manager, userId, {
        keepStored: keepsStoredSeries(transaction, updateDto),
        securityId:
          updateDto.securityId !== undefined
            ? updateDto.securityId
            : transaction.securityId,
        action: updateDto.action ?? transaction.action,
        transactionDate:
          updateDto.transactionDate ?? transaction.transactionDate,
        bondInstrumentId:
          updateDto.bondInstrumentId !== undefined
            ? updateDto.bondInstrumentId
            : transaction.bondInstrumentId,
        requested:
          updateDto.bondInstrumentId !== undefined &&
          updateDto.bondInstrumentId !== null &&
          updateDto.bondInstrumentId !== transaction.bondInstrumentId,
      });

      // Resolved before the reversal, while the row still carries its stored
      // action: an edit may take the action away from REDEEM, and the companion
      // still has to be found so it can be refused or removed.
      const existingCompanion = await this.findAccruedInterestCompanion(
        manager,
        userId,
        transaction,
      );
      // Keyed on the value, not on the field being present: the form resends
      // the whole row on every save, so an omitted field means "unchanged"
      // rather than "cleared".
      let accruedInterest = roundMoney(
        updateDto.accruedInterest !== undefined
          ? Number(updateDto.accruedInterest)
          : Number(existingCompanion?.totalAmount ?? 0),
      );
      this.assertAccruedInterestAllowed(
        updateDto.action ?? transaction.action,
        accruedInterest,
        isEmbedded,
      );

      // An edit keeps the cash row's identity: its tags, attachments, links and reconciliation survive (#2370).
      const existingCashTransactionId = transaction.transactionId;
      await this.reverseTransactionEffectsInTransaction(
        manager,
        userId,
        transaction,
        { keepCashSide: true },
      );

      // Update entity properties directly
      if (updateDto.accountId !== undefined) {
        transaction.accountId = updateDto.accountId;
        // findOne's leftJoinAndSelect populated `account`; if we mutate only
        // the FK column, TypeORM's save() will re-derive the column from the
        // still-stale relation and silently revert the change. Point the
        // relation stub at the new id to keep them in sync.
        transaction.account = { id: updateDto.accountId } as any;
      }
      if (updateDto.action !== undefined) {
        // M18: Re-validate security requirement when action changes
        const effectiveSecurityId =
          updateDto.securityId !== undefined
            ? updateDto.securityId
            : transaction.securityId;
        if (actionRequiresSecurity(updateDto.action) && !effectiveSecurityId) {
          throw new BadRequestException(
            tr(
              "errors.securities.securityIdRequired",
              `Security ID is required for ${updateDto.action} transactions`,
              { action: updateDto.action },
            ),
          );
        }
        transaction.action = updateDto.action;
      }
      if (updateDto.transactionDate !== undefined)
        transaction.transactionDate = updateDto.transactionDate;
      transaction.bondInstrumentId = bondInstrumentId;
      if (updateDto.securityId !== undefined) {
        transaction.securityId = updateDto.securityId;
        transaction.security = updateDto.securityId
          ? ({ id: updateDto.securityId } as any)
          : (null as any);
      }
      if (updateDto.fundingAccountId !== undefined) {
        transaction.fundingAccountId = updateDto.fundingAccountId || null;
        // Same reason as accountId above: keep the eager-loaded relation in
        // sync with the new FK so save() doesn't write back the old one.
        transaction.fundingAccount = transaction.fundingAccountId
          ? ({ id: transaction.fundingAccountId } as any)
          : null;
      }
      if (updateDto.quantity !== undefined)
        transaction.quantity = updateDto.quantity;
      if (updateDto.price !== undefined) transaction.price = updateDto.price;
      // An Add Shares' price is its cost basis when positive; a `0` sent is
      // stored unpriced. A row this edit turns into an Add Shares carries no
      // price the edit did not state: the earlier action's price is not a
      // cost basis anybody entered for these shares.
      if (updateDto.price !== undefined || transaction.action !== priorAction) {
        transaction.price =
          storedShareAdditionPrice(
            transaction.action,
            updateDto.price === undefined &&
              transaction.action === InvestmentAction.ADD_SHARES
              ? null
              : transaction.price,
          ) ?? null;
      }
      transaction.commission = chargePlan.commission;
      transaction.incomeCategoryId = incomeCategoryId;
      if (updateDto.description !== undefined)
        transaction.description = updateDto.description;
      // The reversal above ran against the stored (old) status, so a VOID row
      // undid nothing; the reapplication below runs against the new one, so an
      // edit that crosses the boundary composes from the same two halves as
      // every other edit.
      if (updateDto.status !== undefined) transaction.status = updateDto.status;

      // What the executed total is made of, compared by VALUE against the row
      // as it was stored. `InvestmentTransactionForm` resends every field, so
      // a presence-keyed re-derivation recomputed `total_amount` from the
      // stored price on a description-only edit -- and a price is a rounded
      // quotient, so a sale entered at its statement total of 820.9100 came
      // back as 141 x 5.82 = 820.6200.
      // Resolved before the first write (`edited`, above): the same figures,
      // now that the request's fields are on the row.
      const { quantityChanged, priceChanged, commissionChanged, totalChanged } =
        edited;
      if (edited.rederived) {
        transaction.totalAmount = edited.totalAmount;
        if (totalChanged && edited.price !== null) {
          transaction.price = edited.price;
        }
      }

      // A program-linked redemption left without accrued interest is split by
      // the server as the create is (INV-BOND-009); a refused split refuses
      // the edit. Only an edit that changes what the redemption pays, so a
      // description-only save of an older row stays possible. Interest the
      // request did not itself change is the stored companion's, which belongs
      // to the old quantity, date and series: a change of any of those splits
      // again instead of keeping it.
      const interestSupplied =
        updateDto.accruedInterest !== undefined &&
        accruedInterest !==
          roundMoney(Number(existingCompanion?.totalAmount ?? 0));
      const redemptionShapeChanged =
        quantityChanged ||
        transaction.action !== priorAction ||
        transaction.securityId !== oldSecurityId ||
        transaction.transactionDate !== oldTransactionDate ||
        bondInstrumentId !== oldBondInstrumentId;
      const keptInterestStale =
        accruedInterest > 0 && !interestSupplied && redemptionShapeChanged;
      if (
        transaction.action === InvestmentAction.REDEEM &&
        transaction.securityId &&
        (keptInterestStale ||
          (!(accruedInterest > 0) &&
            (redemptionShapeChanged ||
              priceChanged ||
              commissionChanged ||
              totalChanged)))
      ) {
        const redemption = await this.fillBondRedemption(userId, {
          accountId: transaction.accountId,
          securityId: transaction.securityId,
          transactionDate: transaction.transactionDate,
          quantity: Number(transaction.quantity ?? 0),
          // The stored price is the old split's; only a price or total the
          // request stated is a figure to compare against the new split.
          price:
            transaction.price !== null &&
            transaction.price !== undefined &&
            !(keptInterestStale && !priceChanged && !totalChanged)
              ? Number(transaction.price)
              : null,
          totalAmount: totalChanged ? Number(updateDto.totalAmount) : undefined,
          commission: Number(transaction.commission ?? 0),
          accruedInterest: 0,
          series: {
            id: bondInstrumentId,
            code: await seriesCodeOf(manager, bondInstrumentId),
          },
          excludeTransactionId: transaction.id,
          pinSeries: false,
          skipWhenSeriesUnresolved: true,
        });
        if (redemption) {
          const amounts = resolveInvestmentAmounts({
            action: transaction.action,
            quantity: transaction.quantity,
            price: redemption.filled.price,
            commission: transaction.commission,
            totalAmount: redemption.filled.totalAmount,
          });
          transaction.price = amounts.price;
          transaction.totalAmount = amounts.totalAmount;
          accruedInterest = redemption.filled.accruedInterest;
        }
      }

      if (
        transaction.action === InvestmentAction.SPLIT &&
        (transaction.quantity === null ||
          transaction.quantity === undefined ||
          Number(transaction.quantity) <= 0)
      ) {
        throw new BadRequestException(
          tr(
            "errors.securities.splitRatioRequired",
            "Split ratio (quantity) must be greater than zero",
          ),
        );
      }

      // An expiry stores the units it closes, no price and no total.
      if (expiry) {
        transaction.quantity = expiry.quantity;
        transaction.price = null;
        transaction.totalAmount = 0;
      }

      // An adjustment stores its change and nothing else. A row this edit
      // takes away from the action gives its change up with it; an exercise's
      // stock leg keeps the figure the server derived for it.
      if (adjustment) {
        transaction.basisAdjustment = adjustment.basisAdjustment;
        transaction.quantity = 0;
        transaction.price = null;
        transaction.totalAmount = 0;
        transaction.fundingAccountId = null;
        transaction.fundingAccount = null;
      } else if (isBasisAdjustment(priorAction)) {
        transaction.basisAdjustment = null;
      }

      // Checked against the row as it will be, after the assignments above, so
      // changing either half is covered: setting an existing purchase's price
      // to zero, and turning an unpriced action into a `BUY` without giving it
      // one. Without this, `create` could refuse a free acquisition and
      // `update` would put one back a moment later.
      //
      // Only when the edit is what makes the row an unpriced acquisition. A row
      // that was already unpriced stays editable in every other respect -- an
      // unrelated change to its description is not the write that made it
      // wrong, and refusing it would strand rows that predate this rule with
      // no way to correct anything at all.
      //
      // That carve-out has to key on the *change*, not on which fields the DTO
      // carried. `InvestmentTransactionForm` always sends `action`, and loads a
      // legacy blank price as `0` and sends that back, so presence-keyed it
      // fired on every edit of a pre-guard zero-price BUY -- including a
      // description-only one -- which is precisely the stranding it exists to
      // avoid. Two changes are the row's own fault and nothing else is: turning
      // some other action into a priced acquisition, and taking a price that was
      // positive away. Switching such a row to `ADD_SHARES` stays open, which is
      // the honest correction for shares whose cost is unknown.
      const actionChanged = transaction.action !== priorAction;
      const priceWithdrawn =
        Number(priorPrice) > 0 && !(Number(transaction.price) > 0);
      if (actionChanged || priceWithdrawn) {
        this.assertAcquisitionPriced(transaction.action, transaction.price);
      }

      // Exchange rate resolution precedence for update():
      //   1. DTO override wins.
      //   2. If the account, funding account, or security changed, re-resolve
      //      against the latest market rate so the rate matches the new
      //      currency pair.
      //   3. Otherwise keep the rate that was already stored.
      // An embedded row settles in its split's account. A client that reads
      // the brokerage's linked cash instead sends 1 for a pair that is not
      // one currency; 1 is never a rate across two, so it states nothing.
      const splitAccountId = isEmbedded
        ? await this.embeddedParentAccountId(
            manager,
            userId,
            transaction.transactionSplitId!,
          )
        : null;
      let statedRate = updateDto.exchangeRate;
      if (splitAccountId && Number(statedRate) === 1) {
        const { from, to } = await this.resolveSettlementCurrencyPair(
          userId,
          transaction.accountId,
          splitAccountId,
          transaction.securityId,
        );
        if (from !== to) statedRate = undefined;
      }
      if (statedRate !== undefined) {
        transaction.exchangeRate = statedRate;
      } else {
        const accountChanged =
          updateDto.accountId !== undefined &&
          updateDto.accountId !== accountId;
        const fundingChanged =
          updateDto.fundingAccountId !== undefined &&
          (updateDto.fundingAccountId || null) !== transaction.fundingAccountId;
        const securityChanged =
          updateDto.securityId !== undefined &&
          updateDto.securityId !== oldSecurityId;

        // Nothing was executed at an adjustment's rate: it is the market's on
        // the row's date, so it follows the date.
        const adjustmentMoved =
          adjustment !== null &&
          (transaction.transactionDate !== oldTransactionDate ||
            transaction.action !== priorAction);

        if (
          accountChanged ||
          fundingChanged ||
          securityChanged ||
          adjustmentMoved
        ) {
          transaction.exchangeRate = await this.resolveCashExchangeRate(
            userId,
            transaction.accountId,
            splitAccountId ?? transaction.fundingAccountId,
            transaction.securityId,
            undefined,
            transaction.transactionDate,
          );
        }
      }

      transaction.recordedPriceCurrency = keptPriceCurrency(
        {
          securityId: oldSecurityId,
          price: priorPrice,
          exchangeRate: priorRate,
          recordedPriceCurrency: transaction.recordedPriceCurrency,
        },
        {
          securityId: transaction.securityId,
          price: transaction.price,
          statedRate,
        },
      );

      const saved = await manager.save(transaction);

      // The lines, with the commission they sum to (INV-CHARGE-001).
      await writeInvestmentCharges(manager, userId, saved.id, chargePlan);

      await this.syncAccruedInterestCompanion(
        manager,
        userId,
        saved,
        accruedInterest,
        existingCompanion,
      );

      // Apply the new transaction effects. Allow intermediate negative
      // holdings so editing a past transaction is not blocked by the
      // current (possibly zero) balance. Correctness is enforced by the
      // history check below, which replays the affected accounts'
      // transactions in chronological order.
      //
      // For embedded splits, the parent transaction owns the cash side --
      // skip the standalone cash-transaction path and instead reflect the
      // new cash impact into the parent split + parent transaction amount.
      await this.processTransactionEffectsInTransaction(
        manager,
        userId,
        saved,
        !isEmbedded,
        accruedInterest,
        existingCashTransactionId,
      );

      if (isEmbedded) {
        embeddedParentAccountId = await this.updateEmbeddedSplitParent(
          manager,
          userId,
          saved,
          transaction.transactionSplitId!,
        );
      }

      // Scope validation to the accounts AND securities this edit could
      // have affected (old + new if either changed). Validating every
      // (account, security) pair would falsely blame this edit for
      // pre-existing oversold states in unrelated securities elsewhere
      // in the user's data — e.g. editing a 2026 trade in security A
      // surfacing a 2009 oversell of security B.
      const affectedAccountIds = Array.from(
        new Set([accountId, saved.accountId].filter(Boolean) as string[]),
      );
      const affectedSecurityIds = Array.from(
        new Set([oldSecurityId, saved.securityId].filter(Boolean) as string[]),
      );

      // Both the position the row left and the one it joined are re-derived
      // from the ledger, now that the row carries its new values. An
      // incremental reverse-then-reapply subtracted a delta from an average
      // cost that had been blended in a different order, so editing a
      // back-dated row left the stored figure disagreeing with the replay.
      const editedScopes = new Map<string, HoldingScope>();
      if (oldSecurityId) {
        editedScopes.set(`${accountId}:${oldSecurityId}`, {
          accountId,
          securityId: oldSecurityId,
        });
      }
      if (saved.securityId) {
        editedScopes.set(`${saved.accountId}:${saved.securityId}`, {
          accountId: saved.accountId,
          securityId: saved.securityId,
        });
      }
      await this.holdingsService.rebuildScopesFromTransactions(
        userId,
        Array.from(editedScopes.values()),
        manager,
      );

      await this.holdingsService.validateNoNegativeHoldingsHistory(
        userId,
        manager,
        affectedAccountIds,
        affectedSecurityIds.length > 0 ? affectedSecurityIds : undefined,
      );

      // The option leg follows its stock leg, in this transaction.
      await exercisePair?.afterWrite(manager);

      // Neither grant the row left or joined may now exercise more options
      // than had vested by some day, beyond what it already did
      // (docs/specs/stock-options.md 8).
      await grantGuard.verify();

      await bondGuard.verify([saved.id]);
      await closedLedgers.verify();

      return saved.id;
    });

    // If a SPLIT was touched (either before or after the edit), rebuild
    // holdings from history -- the incremental reverse/re-apply assumes
    // the original transaction was correctly applied, which isn't true
    // for splits that came in from older buggy imports.
    if (
      oldAction === InvestmentAction.SPLIT ||
      transaction.action === InvestmentAction.SPLIT
    ) {
      await this.holdingsService
        .rebuildFromTransactions(userId)
        .catch((err) =>
          this.logger.warn(
            `Holdings rebuild after SPLIT update failed: ${err.message}`,
          ),
        );
    }

    this.triggerRecalcWithCashAccount(updateDto.accountId ?? accountId, userId);
    // The split's own account, when the trade is embedded: its balance moved,
    // and it need not be the brokerage's linked cash half (INV-CACHE-001).
    if (embeddedParentAccountId) {
      this.netWorthService.triggerDebouncedRecalc(
        embeddedParentAccountId,
        userId,
      );
    }

    // Update transaction-derived prices for the new security/date
    const newSecurityId = transaction.securityId;
    const newTransactionDate = transaction.transactionDate;
    const newAction = transaction.action;
    if (
      newSecurityId &&
      transaction.status !== TransactionStatus.VOID &&
      InvestmentTransactionsService.PRICE_ACTIONS.has(newAction)
    ) {
      // A VOID trade's price is not a settled observation.
      this.securityPriceService
        .upsertTransactionPrice(newSecurityId, newTransactionDate)
        .catch((err) =>
          this.logger.warn(
            `Failed to update transaction-derived price: ${err.message}`,
          ),
        );
    }

    // Clean up old security/date if it changed
    if (
      oldSecurityId &&
      InvestmentTransactionsService.PRICE_ACTIONS.has(oldAction) &&
      (oldSecurityId !== newSecurityId ||
        oldTransactionDate !== newTransactionDate)
    ) {
      this.securityPriceService
        .upsertTransactionPrice(oldSecurityId, oldTransactionDate)
        .catch((err) =>
          this.logger.warn(
            `Failed to clean up old transaction-derived price: ${err.message}`,
          ),
        );
    }

    // The lots of the old and of the new security both changed.
    await this.securitiesService.recomputeBondPricesAfterWrite(userId, [
      oldSecurityId,
      newSecurityId,
    ]);

    const result = await this.findOne(userId, savedId);
    // An exercise pair's edit has no single-row undo: restoring the stock leg
    // alone would leave the two legs apart.
    if (exercisePair) return result;

    this.actionHistoryService.record(userId, {
      entityType: "investment_transaction",
      entityId: id,
      action: "update",
      beforeData,
      afterData: { ...result },
      description: `Updated ${result.action} transaction`,
      descriptionKey: "updatedInvestmentTransaction",
      descriptionParams: { action: result.action },
    });

    return result;
  }

  /**
   * Tear down the linked cash Transaction of an investment row that is about to
   * change or disappear.
   *
   * It does NOT touch holdings, and it must not: it runs BEFORE the ledger row
   * is re-saved (update) or removed (remove), so a rebuild here would read a
   * ledger that still contains the old row. Holdings are re-derived by the
   * caller once the ledger write is final, through
   * `HoldingsService.rebuildScopesFromTransactions` over the old and new
   * (account, security) scopes -- which is also what makes reversing a
   * back-dated row converge, instead of subtracting a delta from an average
   * cost that was blended in a different order (issue #1388).
   */
  private async reverseTransactionEffectsInTransaction(
    manager: EntityManager,
    userId: string,
    transaction: InvestmentTransaction,
    options?: {
      /**
       * Leave the linked cash Transaction row in place. Used by updateStatus,
       * which flips the existing cash leg across the VOID boundary instead of
       * deleting and recreating it -- a status change is not an edit of the
       * financial rows -- and by update(), which updates the cash row in place
       * (#2370).
       */
      keepCashSide?: boolean;
    },
  ): Promise<void> {
    // Cash transactions are created for future-dated investments too (they show
    // as projected entries in the cash account ledger), so the linked
    // Transaction is torn down whatever the date.
    const { transactionId } = transaction;

    if (transactionId && !options?.keepCashSide) {
      // Clear the FK reference BEFORE deleting the cash transaction
      await manager.update(InvestmentTransaction, transaction.id, {
        transactionId: null,
      });
      transaction.transactionId = null;
      await this.deleteCashTransactionInTransaction(
        manager,
        userId,
        transactionId,
      );
    }
  }

  /** An embedded row belongs to its parent split line; see update(). */
  private assertNotEmbedded(transaction: InvestmentTransaction): void {
    if (transaction.transactionSplitId == null) return;
    throw new BadRequestException(
      tr(
        "errors.securities.embeddedDeleteLocked",
        "This investment transaction is part of a split transaction. Edit or remove the split line on its parent transaction instead, so both sides change together.",
      ),
    );
  }

  async remove(userId: string, id: string): Promise<void> {
    const transaction = await this.findOne(userId, id);
    this.assertNotEmbedded(transaction);
    const beforeData: Record<string, unknown> = { ...transaction };
    const { accountId } = transaction;

    // Capture linked cash transaction for undo support
    if (transaction.transactionId) {
      const cashTx = await withScopedDb(this.dataSource, (m) =>
        m.getRepository(Transaction).findOne({
          where: { id: transaction.transactionId!, userId },
        }),
      );
      if (cashTx) {
        beforeData.linkedCashTransaction = { ...cashTx };
      }
    }

    // A security transfer is two linked legs (TRANSFER_OUT <-> TRANSFER_IN).
    // Deleting either one removes the whole transfer so holdings can't be
    // left half-moved.
    const linkedLeg = transaction.linkedTransactionId
      ? await withScopedDb(this.dataSource, (m) =>
          // includes VOID rows: records read -- the paired leg is loaded
          // whatever its status.
          m.getRepository(InvestmentTransaction).findOne({
            where: { id: transaction.linkedTransactionId!, userId },
          }),
        )
      : null;
    if (linkedLeg && isAccruedInterestCompanion(transaction, linkedLeg)) {
      throw new BadRequestException(
        tr(
          "errors.securities.accruedInterestCompanionLocked",
          "This interest row records the accrued interest of a redemption. Edit the redemption's accrued interest instead, so both sides change together.",
        ),
      );
    }
    if (linkedLeg) {
      beforeData.linkedTransferLeg = { ...linkedLeg };
      // An exercise's stock leg carries the cash row (and the lines) of the
      // pair; the undo restores them with it.
      if (linkedLeg.transactionId) {
        const linkedCash = await withScopedDb(this.dataSource, (m) =>
          m.getRepository(Transaction).findOne({
            where: { id: linkedLeg.transactionId!, userId },
          }),
        );
        if (linkedCash) {
          (
            beforeData.linkedTransferLeg as Record<string, unknown>
          ).linkedCashTransaction = { ...linkedCash };
        }
      }
    }

    // An employee option exercise is one entry of several rows
    // (docs/specs/stock-options.md section 8): deleting any row of it deletes
    // them all, each with the cash row and lines it carries, and the undo
    // restores them (`linkedGroupLegs`).
    const group = await withScopedDb(this.dataSource, (m) =>
      findEmployeeExerciseGroup(m, userId, transaction),
    );
    const groupLegs = (group ?? []).filter((row) => row.id !== transaction.id);
    if (group) {
      delete beforeData.linkedTransferLeg;
      const snapshots: Record<string, unknown>[] = [];
      for (const leg of groupLegs) {
        const snapshot: Record<string, unknown> = { ...leg };
        if (leg.transactionId) {
          const cash = await withScopedDb(this.dataSource, (m) =>
            m.getRepository(Transaction).findOne({
              where: { id: leg.transactionId!, userId },
            }),
          );
          if (cash) snapshot.linkedCashTransaction = { ...cash };
        }
        snapshots.push(snapshot);
      }
      beforeData.linkedGroupLegs = snapshots;
    }

    const legsToRemove = group
      ? [transaction, ...groupLegs]
      : linkedLeg
        ? [transaction, linkedLeg]
        : [transaction];
    const affectedAccountIds = Array.from(
      new Set(legsToRemove.map((leg) => leg.accountId)),
    );
    const affectedSecurityIds = Array.from(
      new Set(
        legsToRemove
          .map((leg) => leg.securityId)
          .filter((sid): sid is string => Boolean(sid)),
      ),
    );

    await withScopedDb(this.dataSource, async (manager) => {
      // First statement of the transaction: advisory before row locks
      // (`common/db/locks.ts`); the reversals below row-lock `accounts`.
      await lockHoldingScope(manager, [
        ...affectedAccountIds,
        ...(await exerciseLegAccountIds(manager, userId, legsToRemove)),
      ]);
      const closedLedgers = await beginClosedLedgerGuard(manager, userId);
      // Each leg is removed with the cash row it carries now, so it must still
      // be the row read above: a delete behind a concurrent edit would reverse
      // a cash row the edit already replaced and leave the new one without an
      // owner (A26-H04). Ascending id, so two deletes of one pair queue.
      for (const leg of [...legsToRemove].sort((a, b) =>
        a.id.localeCompare(b.id),
      )) {
        await lockUnchangedInvestmentRow(manager, userId, leg);
      }
      // Deleting a cash leg that carries split lines would strand each
      // transfer line's leg: it is repaired in the register first.
      await assertInvestmentCashLegsNotSplit(
        manager,
        legsToRemove.map((leg) => leg.transactionId),
      );

      // The row's charge lines as they are under the lock, for the undo
      // snapshot. A concurrent edit that replaced the lines with others of the
      // same sum changes no column of the row, so the check above cannot see
      // it; the lines read before this transaction could be stale.
      await attachInvestmentCharges(
        manager,
        userId,
        group
          ? legsToRemove
          : linkedLeg
            ? [transaction, linkedLeg]
            : [transaction],
      );
      beforeData.charges = transaction.charges;
      if (group) {
        const snapshots = beforeData.linkedGroupLegs as Record<
          string,
          unknown
        >[];
        groupLegs.forEach((leg, index) => {
          snapshots[index].charges = leg.charges;
        });
      } else if (linkedLeg) {
        (beforeData.linkedTransferLeg as Record<string, unknown>).charges =
          linkedLeg.charges;
      }
      beforeData.incomeCategory = transaction.incomeCategory;
      beforeData.grossAmount = transaction.grossAmount;

      // A deleted row would move a deactivated security's position (#2323).
      await assertSecuritiesActiveIn(manager, userId, affectedSecurityIds);

      // Deleting an acquisition can leave a later removal uncovered: refused
      // after the mutation, in this transaction, so nothing commits
      // (INV-BOND-007).
      const bondGuard = await beginBondWriteGuard(
        manager,
        userId,
        affectedSecurityIds,
      );
      // Deleting a vest cannot make a grant's over-exercise worse: its rows
      // are read here, before the delete (docs/specs/stock-options.md 8).
      const grantGuard = await beginGrantExerciseGuard(
        manager,
        userId,
        legsToRemove,
      );

      // Break the mutual link before deleting so neither row's FK points at a
      // row that is about to disappear; a stock leg's mark goes with its link.
      for (const leg of legsToRemove) {
        if (leg.linkedTransactionId) {
          await manager.update(InvestmentTransaction, leg.id, {
            linkedTransactionId: null,
            exerciseLeg: false,
          });
          leg.linkedTransactionId = null;
          leg.exerciseLeg = false;
        }
      }

      for (const leg of legsToRemove) {
        await this.reverseTransactionEffectsInTransaction(manager, userId, leg);
        await manager.remove(leg);
      }

      // Taken AFTER the rows are gone: the position each deleted leg belonged
      // to is whatever the remaining ledger says, not the stored figure minus
      // this row's delta.
      await this.holdingsService.rebuildScopesFromTransactions(
        userId,
        legsToRemove
          .filter((leg) => leg.securityId)
          .map((leg) => ({
            accountId: leg.accountId,
            securityId: leg.securityId!,
          })),
        manager,
      );

      await this.holdingsService.validateNoNegativeHoldingsHistory(
        userId,
        manager,
        affectedAccountIds,
        affectedSecurityIds.length > 0 ? affectedSecurityIds : undefined,
      );

      // Deleting a vest cannot leave an exercise standing on options that
      // never vested (docs/specs/stock-options.md 8).
      await grantGuard.verify();

      await bondGuard.verify();
      await closedLedgers.verify();
    });

    if (transaction.action === InvestmentAction.SPLIT) {
      await this.holdingsService
        .rebuildFromTransactions(userId)
        .catch((err) =>
          this.logger.warn(
            `Holdings rebuild after SPLIT remove failed: ${err.message}`,
          ),
        );
    }

    for (const accId of affectedAccountIds) {
      this.triggerRecalcWithCashAccount(accId, userId);
    }
    if (transaction.fundingAccountId) {
      this.triggerRecalcWithCashAccount(
        accountId,
        userId,
        transaction.fundingAccountId,
      );
    }
    // An employee exercise's legs may settle through a funding account.
    for (const leg of groupLegs) {
      if (leg.fundingAccountId) {
        this.triggerRecalcWithCashAccount(
          leg.accountId,
          userId,
          leg.fundingAccountId,
        );
      }
    }
    // An exercise's stock leg may settle through a funding account of its own.
    if (!group && linkedLeg?.fundingAccountId) {
      this.triggerRecalcWithCashAccount(
        linkedLeg.accountId,
        userId,
        linkedLeg.fundingAccountId,
      );
    }

    if (
      transaction.securityId &&
      InvestmentTransactionsService.PRICE_ACTIONS.has(transaction.action)
    ) {
      this.securityPriceService
        .upsertTransactionPrice(
          transaction.securityId,
          transaction.transactionDate,
        )
        .catch((err) =>
          this.logger.warn(
            `Failed to update transaction-derived price after removal: ${err.message}`,
          ),
        );
    }

    for (const leg of groupLegs) {
      if (
        leg.securityId &&
        InvestmentTransactionsService.PRICE_ACTIONS.has(leg.action)
      ) {
        this.securityPriceService
          .upsertTransactionPrice(leg.securityId, leg.transactionDate)
          .catch((err) =>
            this.logger.warn(
              `Failed to update transaction-derived price after removal: ${err.message}`,
            ),
          );
      }
    }

    await this.securitiesService.recomputeBondPricesAfterWrite(userId, [
      transaction.securityId,
      ...groupLegs.map((leg) => leg.securityId),
    ]);

    this.actionHistoryService.record(userId, {
      entityType: "investment_transaction",
      entityId: beforeData.id as string,
      action: "delete",
      beforeData,
      description: `Deleted ${beforeData.action} transaction`,
      descriptionKey: "deletedInvestmentTransaction",
      descriptionParams: { action: beforeData.action },
    });
  }

  /**
   * Compact investment-transaction query for LLM / AI consumers. Called by
   * both the AI Assistant's tool executor and the MCP server's
   * `list_investment_transactions` tool so the two surfaces return the same
   * shape. Monetary values are rounded to 4 decimals, quantities to 8.
   *
   * Filters: account, security symbol, action, and date range.
   * Grouping: by account, date, security (symbol), or action. When grouped,
   * each bucket carries per-group totals; when not grouped, a capped list of
   * the most recent matching transactions is returned alongside aggregate
   * totals so the LLM can cite individual rows.
   */
  async getLlmInvestmentTransactions(
    userId: string,
    options: {
      startDate?: string;
      endDate?: string;
      accountIds?: string[];
      symbols?: string[];
      actions?: InvestmentAction[];
      groupBy?: LlmInvestmentTxGroupBy;
    },
  ): Promise<LlmInvestmentTransactionsResult> {
    // includes VOID rows: records read -- the model sees a VOID row, flagged;
    // the sums and group folds below skip it.
    const rows = await withScopedDb(this.dataSource, async (m) => {
      const query = m
        .getRepository(InvestmentTransaction)
        .createQueryBuilder("it")
        .leftJoinAndSelect("it.account", "account")
        .leftJoinAndSelect("it.security", "security")
        .where("it.userId = :userId", { userId });

      const allIds = await this.resolveRegisterAccountIds(
        userId,
        options.accountIds,
      );
      if (allIds) {
        query.andWhere("it.accountId IN (:...allIds)", { allIds });
      }

      if (options.startDate) {
        query.andWhere("it.transactionDate >= :startDate", {
          startDate: options.startDate,
        });
      }
      if (options.endDate) {
        query.andWhere("it.transactionDate <= :endDate", {
          endDate: options.endDate,
        });
      }
      if (options.symbols && options.symbols.length > 0) {
        const upperSymbols = options.symbols.map((s) => s.toUpperCase());
        query.andWhere("UPPER(security.symbol) IN (:...upperSymbols)", {
          upperSymbols,
        });
      }
      if (options.actions && options.actions.length > 0) {
        query.andWhere("it.action IN (:...actions)", {
          actions: options.actions,
        });
      }

      const found = await query
        .orderBy("it.transactionDate", "DESC")
        .addOrderBy("it.createdAt", "DESC")
        .getMany();
      // Every matching row's lines feed the fee and tax subtotals. Read in
      // chunks: one bind parameter per row id, and a long ledger with no
      // date filter would pass PostgreSQL's limit in one statement.
      for (
        let start = 0;
        start < found.length;
        start += LLM_CHARGE_LOOKUP_CHUNK
      ) {
        await attachInvestmentCharges(
          m,
          userId,
          found.slice(start, start + LLM_CHARGE_LOOKUP_CHUNK),
        );
      }
      return found;
    });

    // round4 here is reserved for per-share prices (4dp price precision);
    // monetary amounts use the shared roundMoney, quantities use round8 (1e-8).
    // Totals are summed exactly by sumMoney, never as Math.round(x * 1e8)
    // units in a double, which misreads a large amount (Discussion #2343) and
    // passes 2^53 at 90 million shares.
    const round4 = (n: number): number => roundToDecimals(n, 4);
    const round8 = (n: number): number => roundToDecimals(n, 8);

    const amounts: number[] = [];
    const commissions: number[] = [];
    const chargeRows: LlmChargeRow[] = [];
    const quantities: number[] = [];
    const incomeScaledByCurrency = new Map<string, number>();
    const actionCounts: Record<string, number> = {};

    for (const r of rows) {
      // Rows as effects for the sums: a VOID row is listed below, flagged, but
      // moved no money or shares, so it joins no total.
      if (!investmentRowHasEffect(r)) continue;
      amounts.push(Number(r.totalAmount));
      addIncomeScaled(incomeScaledByCurrency, r);
      commissions.push(Number(r.commission || 0));
      chargeRows.push(llmChargeRow(r));
      if (r.quantity !== null && r.quantity !== undefined) {
        quantities.push(Number(r.quantity));
      }
      actionCounts[r.action] = (actionCounts[r.action] || 0) + 1;
    }

    const MAX_LISTED = 100;
    const transactions: LlmInvestmentTxRow[] = rows
      .slice(0, MAX_LISTED)
      .map((r) => ({
        id: r.id,
        transactionDate: r.transactionDate,
        action: r.action,
        accountName: r.account?.name ?? null,
        symbol: r.security?.symbol ?? null,
        securityName: r.security?.name ?? null,
        quantity:
          r.quantity !== null && r.quantity !== undefined
            ? round8(Number(r.quantity))
            : null,
        price:
          r.price !== null && r.price !== undefined
            ? round4(Number(r.price))
            : null,
        commission: roundMoney(Number(r.commission || 0)),
        totalAmount: roundMoney(Number(r.totalAmount)),
        ...(isBasisAdjustment(r.action) && r.basisAdjustment !== null
          ? { basisAdjustment: roundMoney(Number(r.basisAdjustment)) }
          : {}),
        incomeAmount: roundMoney(investmentIncomeAmount(r)),
        incomeCurrency: llmIncomeCurrency(r),
        currency: r.account?.currencyCode ?? null,
        description: r.description ?? null,
        status: r.status,
        charges: (r.charges ?? []).map((line) => ({
          kind: line.kind,
          amount: roundMoney(Number(line.amount)),
          categoryName: line.category?.name ?? null,
          memo: line.memo,
        })),
        chargeCurrency: llmIncomeCurrency(r),
        incomeCategoryName: r.incomeCategory?.name ?? null,
        grossAmount:
          r.grossAmount === null || r.grossAmount === undefined
            ? null
            : roundMoney(r.grossAmount),
      }));

    let groups: LlmInvestmentTxGroup[] | null = null;
    if (options.groupBy) {
      const buckets = new Map<
        string,
        {
          amounts: number[];
          commissions: number[];
          chargeRows: LlmChargeRow[];
          quantities: number[];
          incomeScaled: Map<string, number>;
          count: number;
        }
      >();
      for (const r of rows) {
        if (!investmentRowHasEffect(r)) continue;
        const key = this.getLlmInvestmentGroupKey(r, options.groupBy);
        const b = buckets.get(key) ?? {
          amounts: [],
          commissions: [],
          chargeRows: [],
          quantities: [],
          incomeScaled: new Map<string, number>(),
          count: 0,
        };
        b.amounts.push(Number(r.totalAmount));
        addIncomeScaled(b.incomeScaled, r);
        b.commissions.push(Number(r.commission || 0));
        b.chargeRows.push(llmChargeRow(r));
        if (r.quantity !== null && r.quantity !== undefined) {
          b.quantities.push(Number(r.quantity));
        }
        b.count += 1;
        buckets.set(key, b);
      }
      groups = [...buckets.entries()]
        .map(([key, b]) => ({
          key,
          transactionCount: b.count,
          totalQuantity: sumMoney(b.quantities, 8),
          totalAmount: sumMoney(b.amounts, FIAT_MONEY_DECIMALS),
          totalCommission: sumMoney(b.commissions, FIAT_MONEY_DECIMALS),
          ...chargeSubtotalsOf(b.chargeRows),
          incomeByCurrency: incomeByCurrencyOf(b.incomeScaled),
        }))
        .sort((a, b) =>
          options.groupBy === "date"
            ? b.key.localeCompare(a.key)
            : b.totalAmount - a.totalAmount,
        );
    }

    return {
      transactionCount: rows.length,
      totalAmount: sumMoney(amounts, FIAT_MONEY_DECIMALS),
      totalCommission: sumMoney(commissions, FIAT_MONEY_DECIMALS),
      ...chargeSubtotalsOf(chargeRows),
      incomeByCurrency: incomeByCurrencyOf(incomeScaledByCurrency),
      totalQuantity: sumMoney(quantities, 8),
      actionCounts,
      groupedBy: options.groupBy ?? null,
      groups,
      transactions,
      truncatedTransactionList: rows.length > MAX_LISTED,
    };
  }

  private getLlmInvestmentGroupKey(
    row: InvestmentTransaction,
    groupBy: LlmInvestmentTxGroupBy,
  ): string {
    switch (groupBy) {
      case "account":
        return row.account?.name ?? row.accountId;
      case "date":
        return row.transactionDate;
      case "security":
        return row.security?.symbol ?? "(no security)";
      case "action":
        return row.action;
    }
  }

  async getSummary(userId: string, accountIds?: string[]) {
    const transactions = await withScopedDb(this.dataSource, async (m) => {
      // Rows as effects: the counts and money sums are what happened, and a
      // VOID transaction did not happen.
      const query = m
        .getRepository(InvestmentTransaction)
        .createQueryBuilder("it")
        .where("it.userId = :userId", { userId })
        .andWhere("it.status != 'VOID'");

      const allIds = await this.resolveRegisterAccountIds(userId, accountIds);
      if (allIds) {
        query.andWhere("it.accountId IN (:...allIds)", { allIds });
      }

      return query.getMany();
    });

    const incomeOfKind = (kind: InvestmentAction): number => {
      const amounts: number[] = [];
      for (const t of transactions) {
        const recorded = incomeKind(t.action);
        if (recorded !== null && baseInvestmentAction(recorded) === kind) {
          amounts.push(investmentIncomeAmount(t));
        }
      }
      return sumMoney(amounts);
    };

    const summary = {
      totalTransactions: transactions.length,
      totalBuys: transactions.filter(
        (t) => baseInvestmentAction(t.action) === InvestmentAction.BUY,
      ).length,
      // Base-normalized so a CD/bond redemption counts as the sale it is, and
      // the short/long-term gain distributions land in the gains total.
      totalSells: transactions.filter(
        (t) => baseInvestmentAction(t.action) === InvestmentAction.SELL,
      ).length,
      // Income by kind, whether it was paid in cash or reinvested in shares.
      totalDividends: incomeOfKind(InvestmentAction.DIVIDEND),
      totalInterest: incomeOfKind(InvestmentAction.INTEREST),
      totalCapitalGains: incomeOfKind(InvestmentAction.CAPITAL_GAIN),
      totalCommissions: sumMoney(
        transactions.map((t) => Number(t.commission || 0)),
      ),
    };

    return summary;
  }

  async removeAll(userId: string): Promise<{
    transactionsDeleted: number;
    holdingsDeleted: number;
    accountsReset: number;
  }> {
    let deletedSecurityIds: Array<string | null> = [];
    const outcome = await withScopedDb(this.dataSource, async (manager) => {
      // includes VOID rows: records read -- every row is being deleted, and
      // the per-row balance reversal below already reverses only what each
      // cash leg actually contributed.
      const transactions = await manager.find(InvestmentTransaction, {
        where: { userId },
      });
      // Refused as a whole, before any write: an embedded row is the cash side
      // of a split line, and removing it would leave the line charging cash.
      if (transactions.some((t) => t.transactionSplitId != null)) {
        throw new BadRequestException(
          tr(
            "errors.securities.embeddedDeleteAllLocked",
            "Some investment transactions are part of split transactions. Remove those split lines on their parent transactions first, then delete all investment transactions.",
          ),
        );
      }
      const transactionsDeleted = transactions.length;
      deletedSecurityIds = transactions.map((t) => t.securityId);

      // Delete linked cash transactions and reverse their balance effects
      const linkedCashTxIds = transactions
        .map((t) => t.transactionId)
        .filter((id): id is string => !!id);

      if (linkedCashTxIds.length > 0) {
        // Locked in ascending id order before their amounts become reversals.
        const cashTransactions = await lockTransactionRows(
          manager,
          linkedCashTxIds,
          userId,
        );

        await assertReconciledRowsMutable(manager, userId, [
          ...cashTransactions.values(),
        ]);
        await assertInvestmentCashLegsNotSplit(manager, [
          ...cashTransactions.keys(),
        ]);

        for (const cashTx of cashTransactions.values()) {
          const removed = await manager.delete(Transaction, {
            id: cashTx.id,
            userId,
          });
          if ((removed.affected ?? 0) === 0) continue;
          // Guarded VOID but not future-dated -- the mirror image of RR4-001,
          // found by the scanning guard. A future-dated cash leg was never folded
          // into the balance either, so reversing it moved money that was never
          // there.
          const effect = deletionBalanceEffect(cashTx);
          if (effect.delta !== 0) {
            await this.accountsService.updateBalance(
              cashTx.accountId,
              effect.delta,
            );
          }
          if (effect.needsRecalc) {
            await this.accountsService.recalculateCurrentBalance(
              userId,
              cashTx.accountId,
            );
          }
        }
      }

      if (transactions.length > 0) {
        await manager.remove(transactions);
      }

      const holdingsResult =
        await this.holdingsService.removeAllForUser(userId);

      const accountsReset =
        await this.accountsService.resetBrokerageBalances(userId);

      return {
        transactionsDeleted,
        holdingsDeleted: holdingsResult,
        accountsReset,
      };
    });
    // No lots are left on any linked bond: its engine rows go.
    await this.securitiesService.recomputeBondPricesAfterWrite(
      userId,
      deletedSecurityIds,
    );
    return outcome;
  }
}
