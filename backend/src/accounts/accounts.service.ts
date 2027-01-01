import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Inject,
  forwardRef,
  Logger,
} from "@nestjs/common";
import { assertCategoryTakesCategoryRow } from "../categories/category-fit";
import { DataSource, EntityManager, In, IsNull, Not } from "typeorm";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
import {
  Account,
  AccountType,
  AccountSubType,
} from "./entities/account.entity";
import {
  Transaction,
  TransactionStatus,
} from "../transactions/entities/transaction.entity";
import { ScheduledTransaction } from "../scheduled-transactions/entities/scheduled-transaction.entity";
import { InvestmentTransaction } from "../securities/entities/investment-transaction.entity";
import { AccountStatement } from "./entities/account-statement.entity";
import { Institution } from "../institutions/entities/institution.entity";
import { CreateAccountDto } from "./dto/create-account.dto";
import { UpdateAccountDto } from "./dto/update-account.dto";
import { accountCarriesBalance } from "./account-carries-balance";
import {
  DeletedSchedule,
  ScheduledTransactionsService,
} from "../scheduled-transactions/scheduled-transactions.service";
import { NetWorthService } from "../net-worth/net-worth.service";
import {
  AccountMarketValue,
  PortfolioService,
} from "../securities/portfolio.service";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import { resolveUserDefaultCurrency } from "../common/default-currency.util";
import { memoizedRateResolver } from "../common/converting-total";
import { FxConversion } from "../common/fx-conversion";
import { FxAggregate } from "../common/fx-aggregate";
import { reportPlacesOf } from "../common/report-figure";
import {
  DetectMortgageTypeDto,
  MortgageTypeHistoryDetectionResponseDto,
} from "./dto/detect-mortgage-type.dto";
import { MortgageTypeDetection } from "./mortgage-type-detection.util";
import {
  CreatedLoanAccount,
  LoanMortgageAccountService,
} from "./loan-mortgage-account.service";
import { mortgageTermEndDate } from "./payment-frequency.util";
import { PaymentFrequency, AmortizationResult } from "./loan-amortization.util";
import {
  MortgagePaymentFrequency,
  MortgageAmortizationResult,
} from "./mortgage-amortization.util";
import { Cron } from "@nestjs/schedule";
import {
  FIAT_MONEY_DECIMALS,
  MONEY_SCALE,
  moneyDecimalsFor,
  roundMoney,
} from "../common/round.util";
import { assertAmountPrecision } from "../common/amount-precision.util";
import {
  loadCurrencyPlaces,
  loadCurrencyPlacesForRead,
  moneyDecimalsForCode,
  precisionCurrencyFor,
} from "../common/currency-places.util";
import { tr } from "../i18n/translate";
import {
  brokerageSuffix,
  cashSuffix,
  pairHalfName,
  stripBrokerageSuffix,
  stripPairSuffix,
} from "./account-name.util";
import { todayInTimezone, todayYMD } from "../common/date-utils";
import { addMonthsClamped, ensureYMD } from "../common/recurrence";
import { getUsersByEffectiveTimezone } from "../common/users-by-timezone.util";
import { stripAccountIdsFromWidgetConfig } from "../users/widget-config-merge";
import { didYouMean } from "../common/name-suggestions.util";
import { ActionHistoryService } from "../action-history/action-history.service";
import { withSystemContext } from "../common/db/with-context";
import { withScopedDb } from "../common/db/scoped-db";
import { isActingForAnotherUser } from "../common/request-context";
import {
  JointAccountRow,
  JointAccountsService,
  JointPermissions,
} from "../delegation/joint-accounts.service";
import {
  assertCategoryOwned,
  assertPayeeOwned,
} from "../common/owned-references.util";
import { SHARE_MOVING_ACTIONS } from "../securities/investment-replay.util";
import {
  lockAccountsForBalanceWrite,
  lockHoldingScope,
} from "../common/db/locks";
import { affectedRowCount } from "../common/db/query-result";
import {
  LEDGER_MOVEMENT_PREDICATE,
  ledgerMovementPredicate,
} from "../common/ledger-balance.sql";
import { loadProvisionalCounts } from "../common/provisional-count.util";
import {
  MortgageType,
  PrepaymentMode,
  mortgageTypeOf,
  prepaymentModeColumn,
  prepaymentModeOf,
  storesConstantPayment,
} from "./mortgage-type.util";
import { assertMortgageMethodTerms } from "./mortgage-installment.util";
import { assertAccountCurrencyKindIn } from "./account-currency-kind.util";
import { lockAccountPlanMemberships } from "./account-plan-memberships";
import { applyMortgageMethodColumns } from "./mortgage-method-columns.util";
import { countSchedulesReferencingAccounts } from "./account-schedule-references";
import { findAccountReferences } from "./account-references";
import {
  recordInUseException,
  recordInUseSummary,
} from "../common/helpers/record-in-use";
import {
  assertLoanSourceAccount,
  reassignLoanSourceAccount,
} from "./loan-source-account";
import {
  applyLoanInterestRelink,
  assertLoanInterestCategory,
  LoanInterestRelinkPlan,
  planLoanInterestRelink,
} from "./loan-interest-category";
import {
  DatedInstallment,
  derivedInstallmentFacts,
} from "./mortgage-installment-facts";
import { ScheduledOccurrenceService } from "../scheduled-transactions/scheduled-occurrence.service";
import { invalidatePortfolioSummary } from "../securities/portfolio-summary-memo";

/**
 * Assets, liabilities and net worth as the summary and the LLM shape state them.
 *
 * A subtotal is not a total (`docs/financial-calculation-contract.md` section
 * 1): each `total*` / `netWorth` is `null` unless every component converted into
 * the reporting currency AND every held position was priced, and the sum of what
 * did is in its own `known*` field. `valuationComplete` is `fxComplete &&
 * pricesComplete`; read each flag as `=== false`.
 */
export interface NetWorthTotals {
  totalAssets: number | null;
  totalLiabilities: number | null;
  netWorth: number | null;
  knownAssetsSubtotal: number;
  knownLiabilitiesSubtotal: number;
  knownNetWorthSubtotal: number;
  fxComplete: boolean;
  pricesComplete: boolean;
  valuationComplete: boolean;
  /** `"CAD->USD"` for each pair with no rate; empty when `fxComplete`. */
  missingRatePairs: string[];
  /** The securities behind `pricesComplete: false`. */
  unpricedSecurityIds: string[];
  unpricedSymbols: string[];
  /**
   * How many provisional transfer amounts (Monize's estimates, awaiting the
   * other account's own import) are inside `netWorth`, `totalAssets` and
   * `totalLiabilities`: the sum over their accounts, as of the latest month's
   * end or today. None of the figures changes or is withheld because of them
   * (`docs/specs/provisional-amounts.md` section 6, P5).
   */
  provisionalCount: number;
  assetsProvisionalCount: number;
  liabilitiesProvisionalCount: number;
}

/**
 * One account as the AI Assistant and the MCP server describe it.
 */
export interface LlmAccountRow {
  id: string;
  name: string;
  type: AccountType;
  subType: string | null;
  /**
   * The account's balance in its own currency. `null` for a brokerage account
   * whose holdings are not all priced and converted (`valuationComplete`
   * false): its market value is unknown, not zero, and the sum of what was
   * valued is `knownBalanceSubtotal`.
   */
  balance: number | null;
  /** Equal to `balance` when `valuationComplete`; otherwise the partial sum. */
  knownBalanceSubtotal: number;
  /**
   * How many provisional transfer amounts (estimates awaiting the other
   * account's import) are inside `currentBalance`: rows dated on or before
   * today. A future-dated leg is in `balance` but not counted (design
   * section 10): the count speaks for the balance as of today.
   */
  provisionalCount: number;
  /** False when a held position had no price or no rate into the account's currency. */
  valuationComplete: boolean;
  currentBalance: number;
  creditLimit: number | null;
  interestRate: number | null;
  currency: string;
  /**
   * `balance` / `currentBalance` expressed in `defaultCurrency`, so a
   * reader never converts a foreign account itself. Equal to the account's
   * own figure (at `exchangeRate` 1) when the currencies match; `null` --
   * with the pair named in `missingRatePairs` -- when no rate exists. A
   * zero balance is zero in every currency and needs no rate.
   */
  balanceInDefaultCurrency: number | null;
  currentBalanceInDefaultCurrency: number | null;
  /** `currency -> defaultCurrency`, as applied; 1 for the same currency. */
  exchangeRate: number | null;
  isClosed: boolean;
  excludeFromNetWorth: boolean;
  /** An RRSP, IRA, HSA or similar (the Tax Summary's CT-7 rule). */
  isTaxAdvantaged: boolean;
  institutionName: string | null;
  accountNumber: string | null;
  // Loan/mortgage fields, so an assistant can reason about a loan's
  // schedule (null on non-debt accounts).
  paymentAmount: number | null;
  paymentFrequency: string | null;
  paymentStartDate: string | null;
  amortizationMonths: number | null;
  originalPrincipal: number | null;
  /**
   * How a mortgage's rate compounds and its principal amortizes
   * (`mortgage-type.util.ts`); null on every other account type.
   */
  mortgageType: MortgageType | null;
  /** A LINEAR mortgage's prepayment mode; null on every other account. */
  prepaymentMode: PrepaymentMode | null;
  /**
   * A LINEAR or INTEREST_ONLY mortgage has no constant payment, so
   * `paymentAmount` is null for it (docs/specs/mortgage-types.md, decision 11)
   * and this carries the next installment of its scheduled payment with its
   * due date instead. Null on every other account, and when the mortgage has
   * no active scheduled payment.
   */
  nextInstallment: DatedInstallment | null;
  /**
   * An INTEREST_ONLY mortgage's final payment (the whole debt plus that
   * period's interest) and its date, which an installment of interest alone
   * would otherwise hide. Null on every other account.
   */
  bullet: { dueDate: string; amount: number } | null;
  /**
   * Present, and true, only on an account another user owns and shares with
   * this one as joint: it belongs to `ownerName`, its transactions are written
   * on the owner's ledger with the owner's categories and payees, and
   * `jointPermissions` says which writes the grant allows (all false for a
   * type shared read-only). Absent on the user's own accounts.
   */
  isJoint?: true;
  ownerName?: string;
  jointPermissions?: JointPermissions;
  /**
   * `false` on a joint row: its balance is not inside `totalAssets`,
   * `totalLiabilities` or `netWorth`, which are the user's own. Said on the
   * row because the MCP description is at its byte budget.
   */
  inTotals?: false;
}

/** The joint fields of an LLM account row; nothing for the user's own. */
function jointFieldsOf(
  joint: JointAccountRow | undefined,
): Pick<
  LlmAccountRow,
  "isJoint" | "ownerName" | "jointPermissions" | "inTotals"
> {
  if (!joint) return {};
  return {
    isJoint: true,
    ownerName: joint.ownerLabel,
    jointPermissions: { ...joint.jointPermissions },
    inTotals: false,
  };
}

/**
 * Refuse an account amount (an opening balance, a balance threshold) with more
 * places than `currencyCode` carries (INV-MONEY-001), inside the caller's write
 * transaction and before it writes, and return that currency's money
 * precision for the arithmetic that follows. The currency row is read once.
 */
async function assertAccountAmountsPrecision(
  m: EntityManager,
  currencyCode: string,
  amounts: Readonly<Record<string, number | string | null | undefined>>,
): Promise<number> {
  const places = await loadCurrencyPlaces(m, [currencyCode]);
  const currency = precisionCurrencyFor(places, currencyCode);
  for (const [field, amount] of Object.entries(amounts)) {
    if (amount === undefined || amount === null) continue;
    assertAmountPrecision(amount, currency, field);
  }
  return moneyDecimalsForCode(places, currencyCode);
}

/** A raw `decimal_places` column value as `moneyDecimalsFor` reads it. */
function placesOrNull(
  value: number | string | null | undefined,
): number | null {
  return value === null || value === undefined ? null : Number(value);
}

/**
 * The one statement that moves `accounts.current_balance` by a delta
 * (`docs/concurrency-and-idempotency.md` section 2, row 1). PostgreSQL does the
 * arithmetic after it wins the row lock, so two concurrent deltas compose
 * instead of one overwriting the other; a `findOne` followed by an absolute
 * write could not promise that.
 *
 * `openOnly` makes `is_closed = false` a predicate of the write itself (see
 * `AccountsService.updateBalance` for why a separate check is not enough). The
 * import passes `false`: it already holds the account it is writing into and
 * treats a missing row as a no-op.
 *
 * Returns the number of rows the statement changed, so the caller decides what
 * zero means (a refusal to report, or nothing to do).
 */
export async function applyAccountBalanceDelta(
  m: EntityManager,
  accountId: string,
  delta: number,
  options: {
    openOnly: boolean;
    /**
     * The money precision of the account's currency
     * (`moneyDecimalsFor(currency.decimalPlaces)`). Omitted, the delta is
     * normalized at the column scale, `MONEY_SCALE`: exact for a delta its
     * caller already rounded at the account's precision, which every balance
     * writer does (AGENTS.md "Financial math": round every result, a delta
     * included).
     */
    decimals?: number;
  },
): Promise<number> {
  const closedPredicate = options.openOnly ? " AND is_closed = false" : "";
  // The delta is rounded at the account currency's precision here and the
  // stored balance is already at it, so the sum is exact at that precision
  // and the statement rounds nothing: a coin's -0.00002500 lands exactly,
  // where the old ROUND(..., 4) left it at zero.
  const updated: unknown = await m.query(
    `UPDATE accounts
        SET current_balance = CAST(current_balance AS numeric) + $1
      WHERE id = $2${closedPredicate}
      RETURNING id`,
    [roundMoney(delta, options.decimals ?? MONEY_SCALE), accountId],
  );
  return affectedRowCount(updated);
}

/**
 * Recompute every account of `userId` from its opening balance and its ledger
 * through `today`, under the shared account lock -- the derivation
 * `AccountsService.recalculateCurrentBalance` uses for one account. The backup
 * restore calls it: the file's balances are as of the backup day, so a row
 * dated after it and on or before today is in no stored figure.
 */
export async function recalculateUserCurrentBalances(
  manager: EntityManager,
  userId: string,
  today: string,
): Promise<void> {
  const accounts: { id: string }[] = await manager.query(
    `SELECT id FROM accounts WHERE user_id = $1`,
    [userId],
  );
  await lockAccountsForBalanceWrite(
    manager,
    accounts.map((a) => a.id),
    userId,
  );
  // A sum of amounts each stored at the account currency's precision is
  // exact at it, so the recompute writes it unrounded: rounding at four would
  // drop a coin's satoshis.
  await manager.query(
    `UPDATE accounts a
        SET current_balance = CAST(COALESCE(a.opening_balance, 0) + COALESCE((
              SELECT SUM(t.amount)
                FROM transactions t
               WHERE t.account_id = a.id
                 AND ${LEDGER_MOVEMENT_PREDICATE}
                 AND t.transaction_date <= $2
            ), 0) AS numeric)
      WHERE a.user_id = $1`,
    [userId, today],
  );
}

// shortcut: rows older than this many days are missed after a longer outage,
// upgrade to a per-timezone last-run marker if outages beyond a week matter.
const DUE_BALANCE_CATCH_UP_DAYS = 7;

@Injectable()
export class AccountsService {
  private readonly logger = new Logger(AccountsService.name);

  constructor(
    @Inject(forwardRef(() => ScheduledTransactionsService))
    private scheduledTransactionsService: ScheduledTransactionsService,
    @Inject(forwardRef(() => NetWorthService))
    private netWorthService: NetWorthService,
    @Inject(forwardRef(() => PortfolioService))
    private portfolioService: PortfolioService,
    // AccountsModule reaches CurrenciesModule through a forwardRef, so the
    // provider it lends is injected the same way (`src/module-graph.spec.ts`).
    @Inject(forwardRef(() => ExchangeRateService))
    private exchangeRateService: ExchangeRateService,
    private loanMortgageService: LoanMortgageAccountService,
    private dataSource: DataSource,
    private actionHistoryService: ActionHistoryService,
    @Inject(forwardRef(() => ScheduledOccurrenceService))
    private scheduledOccurrenceService: ScheduledOccurrenceService,
    // AccountsModule reaches DelegationModule through a forwardRef.
    @Inject(forwardRef(() => JointAccountsService))
    private jointAccounts: JointAccountsService,
  ) {}

  /**
   * Verify that an institution id (if provided) exists and belongs to the user.
   * Prevents assigning an account to another user's institution.
   */
  private async assertInstitutionOwned(
    userId: string,
    institutionId: string | null | undefined,
  ): Promise<void> {
    if (!institutionId) return;
    const institution = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(Institution).findOne({
        where: { id: institutionId, userId },
        select: { id: true },
      }),
    );
    if (!institution) {
      throw new BadRequestException(
        tr("errors.accounts.institutionNotFound", "Institution not found", {
          id: institutionId,
        }),
      );
    }
  }

  /**
   * Create a new account for a user
   */
  async create(
    userId: string,
    createAccountDto: CreateAccountDto,
  ): Promise<Account | { cashAccount: Account; brokerageAccount: Account }> {
    const {
      openingBalance = 0,
      createInvestmentPair,
      paymentMatching,
      loanFees,
      ...accountData
    } = createAccountDto;

    await this.assertInstitutionOwned(userId, accountData.institutionId);

    // Fees ride on a mortgage's scheduled payment (docs/specs/mortgage-fees.md
    // section 7); refused before any write on every other path.
    const isMortgageWithSchedule =
      accountData.accountType === AccountType.MORTGAGE &&
      !!createAccountDto.mortgagePaymentFrequency &&
      !!createAccountDto.paymentStartDate &&
      !!createAccountDto.sourceAccountId &&
      !!createAccountDto.amortizationMonths;
    if (loanFees && loanFees.length > 0 && !isMortgageWithSchedule) {
      throw new BadRequestException(
        tr(
          "errors.loanFees.mortgageScheduleOnly",
          "Fees can only be added to a mortgage with its scheduled payment.",
        ),
      );
    }

    // Payment matching settles mortgages and loans only (docs/specs/
    // loan-installment-settlement.md decision 4); refused before any write.
    if (
      paymentMatching &&
      accountData.accountType !== AccountType.MORTGAGE &&
      accountData.accountType !== AccountType.LOAN
    ) {
      throw new BadRequestException(
        tr(
          "errors.accounts.paymentMatchingLoanOnly",
          "Payment matching applies to mortgages and loans only",
        ),
      );
    }

    // If creating an investment account pair, delegate to the pair creation method
    if (
      createInvestmentPair &&
      accountData.accountType === AccountType.INVESTMENT
    ) {
      return this.createInvestmentAccountPair(userId, createAccountDto);
    }

    // A loan or a mortgage is fiat (INV-CRYPTO-001, refused by kind on its
    // own path), so its opening balance carries at most the fiat four places.
    // A pure check of the request: it reads nothing, so it refuses before the
    // delegated path opens its transaction.
    if (
      accountData.accountType === AccountType.LOAN ||
      accountData.accountType === AccountType.MORTGAGE
    ) {
      assertAmountPrecision(
        openingBalance,
        { code: accountData.currencyCode, decimalPlaces: FIAT_MONEY_DECIMALS },
        "openingBalance",
      );
    }

    // If creating a loan account with payment details, delegate to loan creation method
    if (
      accountData.accountType === AccountType.LOAN &&
      createAccountDto.paymentAmount &&
      createAccountDto.paymentFrequency &&
      createAccountDto.paymentStartDate &&
      createAccountDto.sourceAccountId
    ) {
      return this.createLoanAccount(userId, createAccountDto);
    }

    // If creating a mortgage account with payment details, delegate to mortgage creation method
    if (
      accountData.accountType === AccountType.MORTGAGE &&
      createAccountDto.mortgagePaymentFrequency &&
      createAccountDto.paymentStartDate &&
      createAccountDto.sourceAccountId &&
      createAccountDto.amortizationMonths
    ) {
      return this.createMortgageAccount(userId, createAccountDto);
    }

    // The rule matches the bank debits of the loan's scheduled payment, which
    // only the two paths above create.
    if (paymentMatching) {
      throw new BadRequestException(
        tr(
          "errors.accounts.paymentMatchingRequiresSchedule",
          "Payment matching needs the loan's scheduled payment. Set up its payments first.",
        ),
      );
    }

    // Strip credit card statement fields for non-credit-card accounts
    if (accountData.accountType !== AccountType.CREDIT_CARD) {
      delete accountData.statementDueDay;
      delete accountData.statementSettlementDay;
    }

    // Only a mortgage takes a requested type; a request naming none is the
    // default type, as is every other account type's row (the column
    // default). LINEAR and INTEREST_ONLY are refused without the terms their
    // method prices from (spec section 8), store no constant payment
    // (decision 11), and only LINEAR keeps a prepayment mode (decision 10).
    const mortgageType =
      accountData.accountType === AccountType.MORTGAGE
        ? (accountData.mortgageType ?? "ANNUITY")
        : null;
    const prepaymentMode = mortgageType
      ? prepaymentModeColumn(mortgageType, accountData.prepaymentMode)
      : null;
    const derivesInstallment =
      mortgageType !== null && !storesConstantPayment(mortgageType);
    // A LINEAR or INTEREST_ONLY request carrying only the mortgage form's
    // cadence (it skipped the full mortgage path for want of a source account)
    // has that cadence stored, so the row is one the method can price and the
    // refusal below never names a field the client did not send. The column
    // holds both spellings (`periodsPerYearForStoredFrequency`).
    const paymentFrequency: string | undefined =
      accountData.paymentFrequency ??
      (derivesInstallment ? accountData.mortgagePaymentFrequency : undefined);
    const mortgageColumns = mortgageType
      ? {
          mortgageType,
          prepaymentMode,
          ...(derivesInstallment ? { paymentFrequency } : {}),
        }
      : {};
    if (derivesInstallment) {
      assertMortgageMethodTerms(mortgageType, {
        ...accountData,
        paymentFrequency,
        prepaymentMode,
        openingBalance,
      });
      delete accountData.paymentAmount;
    }
    delete accountData.mortgageType;
    delete accountData.prepaymentMode;

    const saved = await withScopedDb(this.dataSource, async (m) => {
      // INV-CRYPTO-001, in the transaction that writes the row.
      await assertAccountCurrencyKindIn(
        m,
        accountData.accountType,
        accountData.currencyCode,
      );
      // INV-MONEY-001: the opening balance at the currency's precision.
      await assertAccountAmountsPrecision(m, accountData.currencyCode, {
        openingBalance,
      });
      // The importers write the asset category on this account's ordinary rows,
      // which refuse a Transfer category (INV-CATEGORY-001).
      await assertCategoryTakesCategoryRow(
        m,
        userId,
        accountData.assetCategoryId,
      );
      await this.assertCreatedReferencesOwned(m, userId, accountData);
      const repo = m.getRepository(Account);
      const account = repo.create({
        ...accountData,
        ...mortgageColumns,
        userId,
        openingBalance,
        currentBalance: openingBalance,
      });
      return repo.save(account);
    });

    this.actionHistoryService.record(userId, {
      entityType: "account",
      entityId: saved.id,
      action: "create",
      afterData: { ...saved },
      description: `Created account "${saved.name}"`,
      descriptionKey: "createdAccount",
      descriptionParams: { name: saved.name },
    });

    return saved;
  }

  /**
   * The loan reference ids a create stores from the request: the foreign key
   * accepts another user's id, so each is checked to be the user's own in the
   * writing transaction, before the write.
   */
  private async assertCreatedReferencesOwned(
    m: EntityManager,
    userId: string,
    data: {
      interestCategoryId?: string | null;
      overpaymentCategoryId?: string | null;
      overpaymentPayeeId?: string | null;
    },
  ): Promise<void> {
    if (data.interestCategoryId) {
      await assertLoanInterestCategory(m, userId, data.interestCategoryId);
    }
    await assertCategoryOwned(m, userId, data.overpaymentCategoryId);
    await assertPayeeOwned(m, userId, data.overpaymentPayeeId);
  }

  /**
   * Create a linked investment account pair (cash + brokerage).
   * Wrapped in a QueryRunner transaction for atomicity.
   */
  async createInvestmentAccountPair(
    userId: string,
    createAccountDto: CreateAccountDto,
  ): Promise<{ cashAccount: Account; brokerageAccount: Account }> {
    const {
      openingBalance = 0,
      name,
      // Only a mortgage has a type.
      mortgageType: _mortgageType,
      prepaymentMode: _prepaymentMode,
      ...accountData
    } = createAccountDto;

    return withScopedDb(this.dataSource, async (m) => {
      // Both halves are INVESTMENT, so the currency is FIAT (INV-CRYPTO-001).
      await assertAccountCurrencyKindIn(
        m,
        AccountType.INVESTMENT,
        accountData.currencyCode,
      );
      await assertAccountAmountsPrecision(m, accountData.currencyCode, {
        openingBalance,
      });
      // Both halves are built from the same request fields.
      await this.assertCreatedReferencesOwned(m, userId, accountData);
      const repo = m.getRepository(Account);

      // Suffixes are localized to the requester's language so the generated
      // pair names read naturally (e.g. "TFSA - Bargeld") instead of always
      // appending the English words.
      const cashSuffixWord = cashSuffix();
      const brokerageSuffixWord = brokerageSuffix();

      // Create the cash account first
      const cashAccount = repo.create({
        ...accountData,
        name: `${name} - ${cashSuffixWord}`,
        userId,
        openingBalance,
        currentBalance: openingBalance,
        accountType: AccountType.INVESTMENT,
        accountSubType: AccountSubType.INVESTMENT_CASH,
      });
      await repo.save(cashAccount);

      // Create the brokerage account linked to the cash account
      const brokerageAccount = repo.create({
        ...accountData,
        name: `${name} - ${brokerageSuffixWord}`,
        userId,
        openingBalance: 0,
        currentBalance: 0,
        accountType: AccountType.INVESTMENT,
        accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
        linkedAccountId: cashAccount.id,
      });
      await repo.save(brokerageAccount);

      // Update cash account to link back to brokerage
      cashAccount.linkedAccountId = brokerageAccount.id;
      await repo.save(cashAccount);

      return { cashAccount, brokerageAccount };
    });
  }

  /**
   * Find all accounts for a user
   */
  async findAll(
    userId: string,
    includeInactive = false,
  ): Promise<
    (Account & {
      canDelete?: boolean;
      futureTransactionsSum?: number;
      lastReconciledDate?: string | null;
      unreconciledCount?: number;
      provisionalCount?: number;
    })[]
  > {
    return withScopedDb(this.dataSource, async (m) => {
      const queryBuilder = m
        .getRepository(Account)
        .createQueryBuilder("account")
        .where("account.userId = :userId", { userId })
        .orderBy("account.createdAt", "DESC");

      if (!includeInactive) {
        queryBuilder.andWhere("account.isClosed = :isClosed", {
          isClosed: false,
        });
      }

      const accounts = await queryBuilder.getMany();

      if (accounts.length === 0) return [];

      // Batch check deletability: count transactions, investment transactions
      // and the schedules naming each account, one query each
      const accountIds = accounts.map((a) => a.id);

      const today = todayYMD();

      const txCounts = await m
        .getRepository(Transaction)
        .createQueryBuilder("t")
        .select("t.accountId", "accountId")
        .addSelect("COUNT(t.id)", "cnt")
        .where("t.accountId IN (:...accountIds)", { accountIds })
        .groupBy("t.accountId")
        .getRawMany();
      const invTxCounts = await m
        // includes VOID rows: records read -- an activity count, not an effect.
        .getRepository(InvestmentTransaction)
        .createQueryBuilder("it")
        .select("it.accountId", "accountId")
        .addSelect("COUNT(it.id)", "cnt")
        .where("it.accountId IN (:...accountIds)", { accountIds })
        .groupBy("it.accountId")
        .getRawMany();
      const scheduleCountMap = await countSchedulesReferencingAccounts(
        m,
        accountIds,
      );
      const futureSums: Array<{ accountId: string; futureSum: string }> =
        await m.query(
          `SELECT t.account_id as "accountId",
                COALESCE(SUM(t.amount), 0) as "futureSum"
         FROM transactions t
         WHERE t.account_id = ANY($1)
           AND t.transaction_date > $2
           AND ${LEDGER_MOVEMENT_PREDICATE}
         GROUP BY t.account_id`,
          [accountIds, today],
        );
      // Compute currentBalance live rather than trusting the stored column.
      // The stored value can lag the TZ-aware definition of "today" (e.g.
      // after a timezone change, or after a future-dated create that ran
      // under the old server-UTC logic), and if it does, adding it to the
      // live futureTransactionsSum below would double-count any transactions
      // that wandered across the boundary.
      const currentSums: Array<{ accountId: string; currentBalance: string }> =
        await m.query(
          `SELECT a.id as "accountId",
                COALESCE(a.opening_balance, 0) + COALESCE(SUM(t.amount), 0) as "currentBalance"
         FROM accounts a
         LEFT JOIN transactions t ON t.account_id = a.id
           AND ${LEDGER_MOVEMENT_PREDICATE}
           AND t.transaction_date <= $2
         WHERE a.id = ANY($1)
         GROUP BY a.id, a.opening_balance`,
          [accountIds, today],
        );

      // The statement date the account was last reconciled to. A reconcile
      // stamps every row it closes with that date; a row reconciled without
      // one (an import) contributes its own transaction date instead. TO_CHAR
      // because a raw select bypasses the DATE transformer.
      const lastReconciled: Array<{
        accountId: string;
        lastReconciledDate: string;
      }> = await m.query(
        `SELECT t.account_id as "accountId",
                TO_CHAR(MAX(COALESCE(t.reconciled_date, t.transaction_date)), 'YYYY-MM-DD')
                  as "lastReconciledDate"
         FROM transactions t
         WHERE t.account_id = ANY($1)
           AND t.status = $2
           AND ${LEDGER_MOVEMENT_PREDICATE}
         GROUP BY t.account_id`,
        [accountIds, TransactionStatus.RECONCILED],
      );

      // How many rows the reconcile screen would list for the account: every
      // top-level UNRECONCILED or CLEARED row, whatever its date. VOID rows
      // are neither, so the status filter already leaves them out.
      const unreconciledCounts: Array<{
        accountId: string;
        unreconciledCount: string;
      }> = await m.query(
        `SELECT t.account_id as "accountId",
                COUNT(t.id) as "unreconciledCount"
         FROM transactions t
         WHERE t.account_id = ANY($1)
           AND t.status = ANY($2)
           AND ${LEDGER_MOVEMENT_PREDICATE}
         GROUP BY t.account_id`,
        [
          accountIds,
          [TransactionStatus.UNRECONCILED, TransactionStatus.CLEARED],
        ],
      );

      // The provisional legs inside each `currentBalance` above: its rows,
      // so dated on or before today. A future-dated leg is in
      // `futureTransactionsSum`, not in the balance this counts for.
      const provisional = await loadProvisionalCounts(m, accountIds, [today]);

      // Each account's sums are in its own currency, rounded at its precision.
      const places = await loadCurrencyPlacesForRead(
        m,
        accounts.map((a) => a.currencyCode),
      );
      const decimalsOf = new Map(
        accounts.map((a) => [
          a.id,
          moneyDecimalsForCode(places, a.currencyCode),
        ]),
      );
      const txCountMap = new Map<string, number>();
      for (const row of txCounts)
        txCountMap.set(row.accountId, parseInt(row.cnt, 10));
      const invTxCountMap = new Map<string, number>();
      for (const row of invTxCounts)
        invTxCountMap.set(row.accountId, parseInt(row.cnt, 10));
      const futureSumMap = new Map<string, number>();
      for (const row of futureSums)
        futureSumMap.set(
          row.accountId,
          roundMoney(Number(row.futureSum), decimalsOf.get(row.accountId)),
        );
      const lastReconciledMap = new Map<string, string>();
      for (const row of lastReconciled)
        lastReconciledMap.set(row.accountId, row.lastReconciledDate);
      const unreconciledCountMap = new Map<string, number>();
      for (const row of unreconciledCounts)
        unreconciledCountMap.set(
          row.accountId,
          parseInt(row.unreconciledCount, 10),
        );
      const currentBalanceMap = new Map<string, number>();
      for (const row of currentSums)
        currentBalanceMap.set(
          row.accountId,
          roundMoney(Number(row.currentBalance), decimalsOf.get(row.accountId)),
        );

      return accounts.map((account) => ({
        ...account,
        currentBalance:
          currentBalanceMap.get(account.id) ?? account.currentBalance,
        canDelete:
          !(txCountMap.get(account.id) || 0) &&
          !(invTxCountMap.get(account.id) || 0) &&
          !(scheduleCountMap.get(account.id) || 0),
        futureTransactionsSum: futureSumMap.get(account.id) ?? 0,
        lastReconciledDate: lastReconciledMap.get(account.id) ?? null,
        unreconciledCount: unreconciledCountMap.get(account.id) ?? 0,
        provisionalCount: provisional.of(account.id, today),
      }));
    });
  }

  /**
   * Resolve a single account name to its id, canonical name, and currency.
   * Case-insensitive exact match over the user's OPEN accounts. Returns
   * undefined when no open account matches the given name.
   */
  async resolveByName(
    userId: string,
    name: string,
  ): Promise<{ id: string; name: string; currencyCode: string } | undefined> {
    const accounts = await this.findAll(userId, false);
    const match = accounts.find(
      (a) => a.name.toLowerCase() === name.toLowerCase(),
    );
    return match
      ? { id: match.id, name: match.name, currencyCode: match.currencyCode }
      : undefined;
  }

  /**
   * `resolveAccountFilter` for a read of transactions that may name an
   * account another user shares with this one as joint (issue #2953). The
   * user's own accounts resolve as before. A single name that is none of
   * them but names a joint account (by name, or by the id `list_accounts`
   * gave) is read as its OWNER, filtered to that account: the scope the
   * register takes for a query filtered to exactly one joint account
   * (`TransactionsController.resolveOwnContextJointScope`), so its categories,
   * payees and totals are the owner's view of it. A joint account named
   * beside others is refused rather than mixed into the user's own ledger,
   * and nothing joint is read while a delegate acts for the user.
   */
  async resolveLedgerReadScope(
    userId: string,
    names?: string[],
    scope: "open" | "historical" = "historical",
  ): Promise<{
    /** Whose ledger the read runs as: the user, or a joint account's owner. */
    readAsUserId: string;
    accountIds?: string[];
    /** The owner's label when the read is of a joint account. */
    jointOwnerName?: string;
    error?: string;
  }> {
    const own = await this.resolveAccountFilter(userId, names, scope);
    if (!own.error || !names?.length || isActingForAnotherUser(userId)) {
      return { readAsUserId: userId, ...own };
    }
    // The grants alone, then the granted account rows (readable in the
    // grantee's own session, the migration-134 read arm): no balances.
    const grants = await this.jointAccounts.jointGrantsFor(userId);
    const joint =
      grants.size === 0
        ? []
        : (
            await withScopedDb(this.dataSource, (m) =>
              m.getRepository(Account).find({
                where: { id: In([...grants.keys()]) },
                select: ["id", "name", "isClosed"],
                order: { name: "ASC", id: "ASC" },
              }),
            )
          )
            .filter((a) => scope === "historical" || !a.isClosed)
            .flatMap((a) => {
              const grant = grants.get(a.id);
              return grant
                ? [
                    {
                      id: a.id,
                      name: a.name,
                      ownerLabel: grant.ownerLabel,
                    },
                  ]
                : [];
            });
    const matchesFor = (name: string) =>
      joint.filter(
        (a) => a.id === name || a.name.toLowerCase() === name.toLowerCase(),
      );
    const named = names.filter((name) => matchesFor(name).length > 0);
    if (named.length === 0) return { readAsUserId: userId, ...own };
    if (names.length > 1) {
      return {
        readAsUserId: userId,
        error: `"${named[0]}" is an account another user shares with the user as joint, which is read on its own: ask about it with no other account named.`,
      };
    }
    const matches = matchesFor(names[0]);
    if (matches.length > 1) {
      return {
        readAsUserId: userId,
        error: `More than one account shared with the user is named "${names[0]}": ${matches
          .map((a) => `${a.ownerLabel}'s (id ${a.id})`)
          .join(
            ", ",
          )}. Ask the user which one, and send its id as the account name.`,
      };
    }
    const [account] = matches;
    // The register's own decision for a read of one joint account
    // (`resolveOwnContextJointScope`), so the two never disagree on a refusal.
    const access = await this.jointAccounts.jointAccessFor(
      userId,
      account.id,
      "read",
    );
    return {
      readAsUserId: access.ownerUserId,
      accountIds: [account.id],
      jointOwnerName: account.ownerLabel,
    };
  }

  /**
   * Resolve a list of account names to an account-id filter. Case-insensitive
   * exact match over open accounts by default. Historical reads include closed
   * accounts and accept an ID to disambiguate a reused name. Returns:
   * - `{ accountIds: undefined }` when no names are supplied (treat as "all
   *   accounts");
   * - `{ accountIds }` when every name resolves;
   * - `{ error }` with a "did you mean" hint when one or more names do not
   *   match, so the caller can surface a self-correcting message instead of
   *   silently dropping the unknown name (which would scope the answer to the
   *   wrong set of accounts).
   *
   * Shared by the AI Assistant tool executor and the MCP investment tools so
   * both accept friendly account names with consistent error messaging.
   */
  async resolveAccountFilter(
    userId: string,
    names?: string[],
    scope: "open" | "historical" = "open",
  ): Promise<{ accountIds?: string[]; error?: string }> {
    if (!names?.length) return { accountIds: undefined };

    const historical = scope === "historical";
    const accounts = await this.findAll(userId, historical);
    const accountsById = new Map(accounts.map((a) => [a.id, a]));
    const accountsByName = new Map<string, typeof accounts>();
    for (const account of accounts) {
      const key = account.name.toLowerCase();
      const group = accountsByName.get(key);
      if (group) group.push(account);
      else accountsByName.set(key, [account]);
    }
    const accountIds: string[] = [];
    const unresolved: string[] = [];
    for (const name of names) {
      const key = name.toLowerCase();
      const byId = historical && accountsById.get(key);
      if (byId) {
        accountIds.push(byId.id);
        continue;
      }
      const matches = accountsByName.get(key) ?? [];
      if (historical && matches.length > 1) {
        const idsFor = (closed: boolean) =>
          matches
            .filter((a) => a.isClosed === closed)
            .map((a) => a.id)
            .join(", ") || "—";
        const openIds = idsFor(false);
        const closedIds = idsFor(true);
        return {
          error: tr(
            "errors.accounts.historicalNameAmbiguous",
            `Choose an account ID for "${name}". Open: ${openIds}. Closed: ${closedIds}.`,
            { name, openIds, closedIds },
          ),
        };
      }
      const match = matches[matches.length - 1];
      if (match) accountIds.push(match.id);
      else unresolved.push(name);
    }

    if (unresolved.length > 0) {
      const suggestion = didYouMean(
        unresolved[0],
        accounts.map((a) => a.name),
      );
      return {
        error: `Unknown account${unresolved.length === 1 ? "" : "s"}: ${unresolved.join(", ")}.${suggestion} Call list_accounts to look up valid names.`,
      };
    }

    return { accountIds };
  }

  /**
   * Resolve an account name for an investment transaction, preferring the
   * brokerage half of a linked investment pair. Investment transactions must be
   * booked against the brokerage account, which is auto-named "<name> -
   * Brokerage", but users (and the AI) naturally refer to the pair by its base
   * name (e.g. "RRSP"). So: try an exact case-insensitive match first (existing
   * behaviour); failing that, match the base name against open brokerage
   * accounts with the " - Brokerage" suffix stripped. Returns the resolved
   * account, plus the candidate names when the base name is ambiguous (more than
   * one brokerage account shares it) so the caller can surface a clear error.
   */
  async resolveBrokerageByName(
    userId: string,
    name: string,
  ): Promise<{
    match: { id: string; name: string; currencyCode: string } | undefined;
    candidates: { id: string; name: string }[];
  }> {
    const accounts = await this.findAll(userId, false);
    const target = name.trim().toLowerCase();

    const exact = accounts.find((a) => a.name.toLowerCase() === target);
    if (exact) {
      return {
        match: {
          id: exact.id,
          name: exact.name,
          currencyCode: exact.currencyCode,
        },
        candidates: [],
      };
    }

    const brokerageMatches = accounts.filter(
      (a) =>
        a.accountType === AccountType.INVESTMENT &&
        a.accountSubType === AccountSubType.INVESTMENT_BROKERAGE &&
        stripBrokerageSuffix(a.name, a.accountSubType).toLowerCase() === target,
    );
    if (brokerageMatches.length === 1) {
      const match = brokerageMatches[0];
      return {
        match: {
          id: match.id,
          name: match.name,
          currencyCode: match.currencyCode,
        },
        candidates: [],
      };
    }

    return {
      match: undefined,
      candidates: brokerageMatches.map((a) => ({ id: a.id, name: a.name })),
    };
  }

  /**
   * Resolve an account given as either its UUID or its name. A UUID matches
   * the user's open accounts by id; anything else goes through
   * `resolveBrokerageByName`, so a base name ("RRSP") still reaches its
   * brokerage. Same result shape as `resolveBrokerageByName`.
   */
  async resolveBrokerageByNameOrId(
    userId: string,
    nameOrId: string,
  ): Promise<{
    match: { id: string; name: string; currencyCode: string } | undefined;
    candidates: { id: string; name: string }[];
  }> {
    const value = nameOrId.trim();
    if (UUID_RE.test(value)) {
      const accounts = await this.findAll(userId, false);
      const byId = accounts.find(
        (a) => a.id.toLowerCase() === value.toLowerCase(),
      );
      if (byId) {
        return {
          match: {
            id: byId.id,
            name: byId.name,
            currencyCode: byId.currencyCode,
          },
          candidates: [],
        };
      }
    }
    return this.resolveBrokerageByName(userId, value);
  }

  /**
   * Find a single account by ID
   */
  async findOne(userId: string, id: string): Promise<Account> {
    const account = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(Account).findOne({
        where: { id, userId },
      }),
    );

    if (!account) {
      throw new NotFoundException(
        tr(
          "errors.accounts.accountWithIdNotFound",
          `Account with ID ${id} not found`,
          { id },
        ),
      );
    }

    return account;
  }

  /**
   * Find multiple accounts by IDs for a user (batch lookup).
   * Silently skips IDs that don't belong to the user.
   */
  async findByIds(userId: string, ids: string[]): Promise<Account[]> {
    if (ids.length === 0) return [];
    return withScopedDb(this.dataSource, (m) =>
      m.getRepository(Account).find({
        where: { id: In(ids), userId },
      }),
    );
  }

  /**
   * Get the linked investment account pair for a given account ID
   */
  async getInvestmentAccountPair(
    userId: string,
    accountId: string,
  ): Promise<{ cashAccount: Account; brokerageAccount: Account }> {
    const account = await this.findOne(userId, accountId);

    // Check if this is an investment account with a sub-type
    if (
      account.accountType !== AccountType.INVESTMENT ||
      !account.accountSubType
    ) {
      throw new BadRequestException(
        tr(
          "errors.accounts.notInvestmentPair",
          "This account is not part of an investment account pair",
        ),
      );
    }

    // Get the linked account
    if (!account.linkedAccountId) {
      throw new BadRequestException(
        tr(
          "errors.accounts.noLinkedInvestmentAccount",
          "This investment account does not have a linked account",
        ),
      );
    }

    const linkedAccount = await this.findOne(userId, account.linkedAccountId);

    // Return in correct order based on sub-type
    if (account.accountSubType === AccountSubType.INVESTMENT_CASH) {
      return { cashAccount: account, brokerageAccount: linkedAccount };
    } else {
      return { cashAccount: linkedAccount, brokerageAccount: account };
    }
  }

  async createLoanAccount(
    userId: string,
    createAccountDto: CreateAccountDto,
  ): Promise<CreatedLoanAccount> {
    await this.findOne(userId, createAccountDto.sourceAccountId!);
    return this.loanMortgageService.createLoanAccount(userId, createAccountDto);
  }

  async createMortgageAccount(
    userId: string,
    createAccountDto: CreateAccountDto,
  ): Promise<CreatedLoanAccount> {
    await this.findOne(userId, createAccountDto.sourceAccountId!);
    return this.loanMortgageService.createMortgageAccount(
      userId,
      createAccountDto,
    );
  }

  previewMortgageAmortization(
    mortgageAmount: number,
    interestRate: number,
    amortizationMonths: number,
    paymentFrequency: MortgagePaymentFrequency,
    paymentStartDate: Date,
    mortgageType: MortgageType,
  ): MortgageAmortizationResult {
    return this.loanMortgageService.previewMortgageAmortization(
      mortgageAmount,
      interestRate,
      amortizationMonths,
      paymentFrequency,
      paymentStartDate,
      mortgageType,
    );
  }

  async updateMortgageRate(
    userId: string,
    accountId: string,
    newRate: number,
    effectiveDate: Date,
    newPaymentAmount?: number,
  ) {
    const account = await this.findOne(userId, accountId);
    return this.loanMortgageService.updateMortgageRate(
      account,
      userId,
      newRate,
      effectiveDate,
      newPaymentAmount,
    );
  }

  detectMortgageTypeFromSamples(
    dto: DetectMortgageTypeDto,
  ): MortgageTypeDetection {
    return this.loanMortgageService.detectMortgageTypeFromSamples(dto);
  }

  async detectMortgageTypeFromHistory(
    userId: string,
    accountId: string,
  ): Promise<MortgageTypeHistoryDetectionResponseDto> {
    const account = await this.findOne(userId, accountId);
    return this.loanMortgageService.detectMortgageTypeFromHistory(
      account,
      userId,
    );
  }

  previewLoanAmortization(
    loanAmount: number,
    interestRate: number,
    paymentAmount: number,
    paymentFrequency: PaymentFrequency,
    paymentStartDate: Date,
  ): AmortizationResult {
    return this.loanMortgageService.previewLoanAmortization(
      loanAmount,
      interestRate,
      paymentAmount,
      paymentFrequency,
      paymentStartDate,
    );
  }

  /**
   * Update an account
   */
  async update(
    userId: string,
    id: string,
    updateAccountDto: UpdateAccountDto,
  ): Promise<Account> {
    const { savedAccount, beforeData, netWorthExclusionChanged } =
      await withScopedDb(this.dataSource, async (m) => {
        // Use pessimistic lock to prevent concurrent balance modifications
        const account = await m.findOne(Account, {
          where: { id, userId },
          lock: { mode: "pessimistic_write" },
        });

        if (!account) {
          throw new NotFoundException(
            tr("errors.accounts.notFound", "Account not found"),
          );
        }

        if (account.isClosed) {
          throw new BadRequestException(
            tr(
              "errors.accounts.updateClosed",
              "Cannot update a closed account",
            ),
          );
        }

        // An opening balance or a threshold is in the account's (next)
        // currency: refused, before any write, when it carries more places
        // than that currency does (INV-MONEY-001).
        const moneyDecimals = await assertAccountAmountsPrecision(
          m,
          updateAccountDto.currencyCode ?? account.currencyCode,
          {
            openingBalance: updateAccountDto.openingBalance,
            lowBalanceThreshold: updateAccountDto.lowBalanceThreshold,
            highBalanceThreshold: updateAccountDto.highBalanceThreshold,
          },
        );

        // Currency is locked once the account has transactions. Allowing it to
        // change after that would silently re-denominate existing balances.
        if (
          updateAccountDto.currencyCode !== undefined &&
          updateAccountDto.currencyCode !== account.currencyCode
        ) {
          const transactionCount = await m.count(Transaction, {
            where: { accountId: id },
          });
          // includes VOID rows: records read -- a VOID row still stores
          // figures denominated in the old currency.
          const investmentTransactionCount = await m.count(
            InvestmentTransaction,
            { where: { accountId: id } },
          );

          if (transactionCount > 0 || investmentTransactionCount > 0) {
            throw new BadRequestException(
              tr(
                "errors.accounts.changeCurrencyWithTransactions",
                "Cannot change the currency of an account that has transactions.",
              ),
            );
          }

          // A non-zero opening balance or an active schedule is denominated in
          // the old currency too; changing it would relabel them as the new
          // one. A balance sent with the new currency replaces the stored one
          // and is denominated in the new currency; a finished schedule is
          // never run again.
          const scheduleCount = await m.count(ScheduledTransaction, {
            where: { accountId: id, isActive: true },
          });
          // A form resends the stored balance unchanged; only a value
          // difference is a balance chosen for the new currency.
          const replacesOpeningBalance =
            updateAccountDto.openingBalance !== undefined &&
            roundMoney(
              Number(updateAccountDto.openingBalance),
              moneyDecimals,
            ) !== roundMoney(Number(account.openingBalance), moneyDecimals);
          const keepsOldOpeningBalance =
            !replacesOpeningBalance && Number(account.openingBalance) !== 0;
          if (keepsOldOpeningBalance || scheduleCount > 0) {
            throw new BadRequestException(
              tr(
                "errors.accounts.changeCurrencyWithBalanceOrSchedules",
                "Cannot change the currency of an account that has an opening balance or scheduled transactions.",
              ),
            );
          }

          // A statement balance is denominated in the account's currency too
          // (INV-STATEMENT-001). A statement without one, and an account
          // document, carry no amount to relabel. Every statement writer
          // locks this account row first in a mode the FOR UPDATE above
          // excludes, so none can record a balance before this commits.
          const balancedStatementCount = await m.count(AccountStatement, {
            where: { accountId: id, statementBalance: Not(IsNull()) },
          });
          if (balancedStatementCount > 0) {
            throw new BadRequestException(
              tr(
                "errors.accounts.changeCurrencyWithStatementBalances",
                "This account has statements with a recorded balance. Clear those balances or delete the statements before changing its currency.",
              ),
            );
          }
        }

        // INV-CRYPTO-001: the type and the currency's kind agree after the
        // update. Checked only when either moves, before any write.
        const nextAccountType =
          updateAccountDto.accountType ?? account.accountType;
        const nextCurrencyCode =
          updateAccountDto.currencyCode ?? account.currencyCode;
        if (
          nextAccountType !== account.accountType ||
          nextCurrencyCode !== account.currencyCode
        ) {
          await assertAccountCurrencyKindIn(
            m,
            nextAccountType,
            nextCurrencyCode,
          );
        }
        // The linked-half mirror below copies a new currency to the partner,
        // and a pair's halves are both INVESTMENT: the partner must agree too,
        // so a pair half is never re-typed into a CRYPTO account beside a
        // coin-denominated INVESTMENT partner (a CRYPTO account is never
        // paired).
        if (
          account.linkedAccountId &&
          nextCurrencyCode !== account.currencyCode
        ) {
          await assertAccountCurrencyKindIn(
            m,
            AccountType.INVESTMENT,
            nextCurrencyCode,
          );
        }

        const before = { ...account };

        // If openingBalance is being changed, we need to recalculate currentBalance
        // currentBalance = openingBalance + sum(all transaction amounts)
        if (
          updateAccountDto.openingBalance !== undefined &&
          updateAccountDto.openingBalance !== account.openingBalance
        ) {
          const oldOpeningBalance = Number(account.openingBalance) || 0;
          const newOpeningBalance =
            Number(updateAccountDto.openingBalance) || 0;
          const difference = newOpeningBalance - oldOpeningBalance;

          // Adjust currentBalance by the difference
          account.currentBalance = roundMoney(
            Number(account.currentBalance) + difference,
            moneyDecimals,
          );
        }

        // SECURITY: Explicit property mapping instead of Object.assign to prevent mass assignment
        if (updateAccountDto.name !== undefined)
          account.name = updateAccountDto.name;
        if (updateAccountDto.accountType !== undefined)
          account.accountType = updateAccountDto.accountType;
        if (updateAccountDto.currencyCode !== undefined)
          account.currencyCode = updateAccountDto.currencyCode;
        if (updateAccountDto.openingBalance !== undefined)
          account.openingBalance = updateAccountDto.openingBalance;
        if (updateAccountDto.description !== undefined)
          account.description = updateAccountDto.description;
        if (updateAccountDto.accountNumber !== undefined)
          account.accountNumber = updateAccountDto.accountNumber;
        if (updateAccountDto.institution !== undefined)
          account.institution = updateAccountDto.institution;
        if (updateAccountDto.institutionId !== undefined) {
          await this.assertInstitutionOwned(
            userId,
            updateAccountDto.institutionId,
          );
          account.institutionId = updateAccountDto.institutionId;
          // Clear the loaded relation so TypeORM persists the scalar FK change
          // rather than re-deriving it from a stale relation object.
          account.institutionRef = null;
        }
        if (updateAccountDto.icon !== undefined)
          account.icon = updateAccountDto.icon || null;
        if (updateAccountDto.creditLimit !== undefined)
          account.creditLimit = updateAccountDto.creditLimit;
        if (updateAccountDto.interestRate !== undefined)
          account.interestRate = updateAccountDto.interestRate;
        // Balance thresholds: reset the latch when the threshold changes, so a
        // newly set threshold arms cleanly on the next crossing (spec 4.1).
        if (updateAccountDto.lowBalanceThreshold !== undefined) {
          if (
            account.lowBalanceThreshold !== updateAccountDto.lowBalanceThreshold
          )
            account.lowAlertArmed = false;
          account.lowBalanceThreshold = updateAccountDto.lowBalanceThreshold;
        }
        if (updateAccountDto.highBalanceThreshold !== undefined) {
          if (
            account.highBalanceThreshold !==
            updateAccountDto.highBalanceThreshold
          )
            account.highAlertArmed = false;
          account.highBalanceThreshold = updateAccountDto.highBalanceThreshold;
        }
        if (updateAccountDto.isFavourite !== undefined)
          account.isFavourite = updateAccountDto.isFavourite;
        if (updateAccountDto.excludeFromNetWorth !== undefined)
          account.excludeFromNetWorth = updateAccountDto.excludeFromNetWorth;
        if (updateAccountDto.isTaxAdvantaged !== undefined)
          account.isTaxAdvantaged = updateAccountDto.isTaxAdvantaged;
        if (updateAccountDto.favouriteSortOrder !== undefined)
          account.favouriteSortOrder = updateAccountDto.favouriteSortOrder;
        // Credit card statement fields (only for credit card accounts)
        const effectiveType =
          updateAccountDto.accountType ?? account.accountType;
        if (effectiveType === AccountType.CREDIT_CARD) {
          if (updateAccountDto.statementDueDay !== undefined)
            account.statementDueDay = updateAccountDto.statementDueDay;
          if (updateAccountDto.statementSettlementDay !== undefined)
            account.statementSettlementDay =
              updateAccountDto.statementSettlementDay;
        } else {
          // Clear statement fields if account type is changed away from credit card
          account.statementDueDay = null;
          account.statementSettlementDay = null;
        }
        if (updateAccountDto.paymentAmount !== undefined)
          account.paymentAmount = updateAccountDto.paymentAmount;
        if (updateAccountDto.paymentFrequency !== undefined)
          account.paymentFrequency = updateAccountDto.paymentFrequency;
        if (updateAccountDto.paymentStartDate !== undefined)
          account.paymentStartDate = updateAccountDto.paymentStartDate
            ? ensureYMD(updateAccountDto.paymentStartDate)
            : null;
        // A value difference, not the field being sent: the form resends it.
        // The schedule and the settlement rules follow it after the save.
        const sourceAccountChanged =
          updateAccountDto.sourceAccountId !== undefined &&
          updateAccountDto.sourceAccountId !== account.sourceAccountId;
        // The loan's own currency changing is checked against the unchanged
        // source too: a currency change alone would strand its bill.
        const loanCurrencyChanged =
          account.currencyCode !== before.currencyCode;
        if (
          sourceAccountChanged ||
          (loanCurrencyChanged && account.sourceAccountId)
        ) {
          const nextSourceId = sourceAccountChanged
            ? updateAccountDto.sourceAccountId!
            : account.sourceAccountId!;
          await assertLoanSourceAccount(
            m,
            userId,
            id,
            nextSourceId,
            account.currencyCode,
          );
          account.sourceAccountId = nextSourceId;
        }
        // Ownership of an id this write stores, checked only when it differs
        // from the stored one (the form resends it) and before the save.
        if (
          updateAccountDto.principalCategoryId &&
          updateAccountDto.principalCategoryId !== account.principalCategoryId
        ) {
          await assertCategoryOwned(
            m,
            userId,
            updateAccountDto.principalCategoryId,
          );
        }
        if (
          updateAccountDto.overpaymentCategoryId &&
          updateAccountDto.overpaymentCategoryId !==
            account.overpaymentCategoryId
        ) {
          await assertCategoryOwned(
            m,
            userId,
            updateAccountDto.overpaymentCategoryId,
          );
        }
        if (
          updateAccountDto.overpaymentPayeeId &&
          updateAccountDto.overpaymentPayeeId !== account.overpaymentPayeeId
        ) {
          await assertPayeeOwned(
            m,
            userId,
            updateAccountDto.overpaymentPayeeId,
          );
        }
        if (updateAccountDto.principalCategoryId !== undefined)
          account.principalCategoryId = updateAccountDto.principalCategoryId;
        // A value difference, as above. The template's interest line follows
        // it after the save, or the whole update is refused (INV-LOAN-010).
        const interestCategoryChanged =
          updateAccountDto.interestCategoryId !== undefined &&
          (updateAccountDto.interestCategoryId ?? null) !==
            (account.interestCategoryId ?? null);
        let interestRelink: LoanInterestRelinkPlan | null = null;
        if (interestCategoryChanged) {
          const nextInterestCategoryId =
            updateAccountDto.interestCategoryId ?? null;
          if (nextInterestCategoryId !== null) {
            await assertLoanInterestCategory(m, userId, nextInterestCategoryId);
          }
          interestRelink = await planLoanInterestRelink(
            m,
            userId,
            account,
            before.interestCategoryId ?? null,
            nextInterestCategoryId,
          );
          account.interestCategoryId = nextInterestCategoryId;
        }
        if (updateAccountDto.interestBookingMode !== undefined)
          account.interestBookingMode = updateAccountDto.interestBookingMode;
        if (updateAccountDto.overpaymentCategoryId !== undefined)
          account.overpaymentCategoryId =
            updateAccountDto.overpaymentCategoryId;
        if (updateAccountDto.overpaymentMemo !== undefined)
          account.overpaymentMemo = updateAccountDto.overpaymentMemo?.trim()
            ? updateAccountDto.overpaymentMemo.trim()
            : null;
        if (updateAccountDto.overpaymentPayeeId !== undefined)
          account.overpaymentPayeeId = updateAccountDto.overpaymentPayeeId;
        if (updateAccountDto.fxFeePercent !== undefined)
          account.fxFeePercent = updateAccountDto.fxFeePercent;
        if (updateAccountDto.assetCategoryId !== undefined) {
          // A value difference: a form resends the category the account holds.
          if (
            updateAccountDto.assetCategoryId !==
            (account.assetCategoryId ?? undefined)
          ) {
            await assertCategoryTakesCategoryRow(
              m,
              userId,
              updateAccountDto.assetCategoryId,
            );
          }
          account.assetCategoryId = updateAccountDto.assetCategoryId;
        }
        if (updateAccountDto.dateAcquired !== undefined)
          account.dateAcquired = updateAccountDto.dateAcquired
            ? ensureYMD(updateAccountDto.dateAcquired)
            : null;
        if (updateAccountDto.linkedLoanAccountId !== undefined)
          account.linkedLoanAccountId = updateAccountDto.linkedLoanAccountId;
        // Mortgage-specific fields. Only a mortgage takes a requested type;
        // any other account type carries the column's default (reset when an
        // edit moves a mortgage to another type, as every non-mortgage row
        // holds it).
        if (effectiveType === AccountType.MORTGAGE) {
          // `@IsOptional()` admits null; like an absent field it leaves the
          // stored type alone, never a null the NOT NULL column refuses.
          if (updateAccountDto.mortgageType != null)
            account.mortgageType = updateAccountDto.mortgageType;
        } else {
          account.mortgageType = "ANNUITY";
        }
        if (updateAccountDto.termMonths !== undefined) {
          account.termMonths = updateAccountDto.termMonths || null;
        }
        // The term ends `termMonths` after the first payment, so a change of
        // either moves it. A start date resent unchanged is not a change, and
        // an account that states no term keeps the end date it holds.
        const paymentStartMoved =
          (account.paymentStartDate
            ? ensureYMD(account.paymentStartDate)
            : null) !==
          (before.paymentStartDate ? ensureYMD(before.paymentStartDate) : null);
        if (
          updateAccountDto.termMonths !== undefined ||
          (paymentStartMoved && account.termMonths)
        ) {
          account.termEndDate =
            account.termMonths && account.paymentStartDate
              ? mortgageTermEndDate(
                  account.paymentStartDate,
                  account.termMonths,
                )
              : null;
        }
        if (updateAccountDto.amortizationMonths !== undefined)
          account.amortizationMonths = updateAccountDto.amortizationMonths;
        // The amount originally borrowed, apart from the opening balance
        // (docs/specs/loan-installment-settlement.md section 14.3). A value
        // difference, not the field being sent: the form resends it.
        const amountOrNull = (value: number | string | null | undefined) =>
          // A loan's or mortgage's principal: fiat (INV-CRYPTO-001).
          value == null ? null : roundMoney(Number(value), FIAT_MONEY_DECIMALS);
        const originalPrincipalChanged =
          updateAccountDto.originalPrincipal !== undefined &&
          amountOrNull(updateAccountDto.originalPrincipal) !==
            amountOrNull(account.originalPrincipal);
        if (updateAccountDto.originalPrincipal !== undefined)
          account.originalPrincipal = updateAccountDto.originalPrincipal;
        // The prepayment mode and the stored payment follow the saved type,
        // in this transaction (spec section 5.6).
        const { repriceTemplate: methodRepriced } =
          await applyMortgageMethodColumns(
            m,
            account,
            {
              type:
                before.accountType === AccountType.MORTGAGE
                  ? mortgageTypeOf(before)
                  : null,
              mode: before.prepaymentMode ?? null,
            },
            updateAccountDto.prepaymentMode,
          );
        // A LINEAR constant principal is the amount originally borrowed over
        // the payment count (`constantLinearPrincipal`), so the template's
        // installment moves with it.
        const repriceTemplate =
          methodRepriced ||
          (originalPrincipalChanged &&
            account.accountType === AccountType.MORTGAGE &&
            mortgageTypeOf(account) === "LINEAR");

        // Keep a linked investment pair (cash <-> brokerage) in sync. Both halves
        // represent one real-world account, so shared attributes -- currency,
        // institution, icon, the tax-advantaged flag, the net-worth exclusion
        // and the name -- propagate to the partner automatically.
        const currencyChanged = updateAccountDto.currencyCode !== undefined;
        const institutionChanged = updateAccountDto.institutionId !== undefined;
        const iconChanged = updateAccountDto.icon !== undefined;
        const taxAdvantagedChanged =
          updateAccountDto.isTaxAdvantaged !== undefined;
        // A value difference, not the field being sent: the form resends it.
        const netWorthExclusionChanged =
          account.excludeFromNetWorth !== before.excludeFromNetWorth;
        let pairedExclusionBefore: boolean | undefined;
        const nameChanged = updateAccountDto.name !== undefined;
        const linkedAccount =
          (currencyChanged ||
            institutionChanged ||
            iconChanged ||
            taxAdvantagedChanged ||
            netWorthExclusionChanged ||
            nameChanged) &&
          account.linkedAccountId &&
          account.accountType === AccountType.INVESTMENT
            ? await m.findOne(Account, {
                where: { id: account.linkedAccountId, userId },
              })
            : null;
        let linkedChanged = false;

        // A pair has one name, stored twice with different suffixes, so a
        // rename re-derives both halves from the submitted base -- whichever
        // half was addressed. The base is stripped first so a client sending
        // either the bare name or a suffixed one lands in the same place
        // instead of stacking a second suffix.
        if (
          nameChanged &&
          linkedAccount &&
          account.accountSubType &&
          linkedAccount.accountSubType
        ) {
          const baseName = stripPairSuffix(account.name, [
            before.name,
            linkedAccount.name,
          ]);
          account.name = pairHalfName(baseName, account.accountSubType);
          linkedAccount.name = pairHalfName(
            baseName,
            linkedAccount.accountSubType,
          );
          linkedChanged = true;
        }

        const saved = await m.save(account);
        if (interestRelink) {
          await applyLoanInterestRelink(m, interestRelink);
        }
        if (sourceAccountChanged) {
          await reassignLoanSourceAccount(
            m,
            userId,
            saved,
            before.sourceAccountId,
            saved.sourceAccountId!,
          );
        }
        // A changed method leaves the template at the previous rule's
        // installment; reprice it in this transaction, after the account row
        // it reads (spec section 5.6).
        if (repriceTemplate && saved.scheduledTransactionId) {
          await this.scheduledTransactionsService.repriceLoanTemplate(
            saved.scheduledTransactionId,
          );
        }

        if (linkedAccount) {
          if (updateAccountDto.currencyCode !== undefined) {
            linkedAccount.currencyCode = updateAccountDto.currencyCode;
            linkedChanged = true;
          }
          if (updateAccountDto.institutionId !== undefined) {
            linkedAccount.institutionId = updateAccountDto.institutionId;
            linkedChanged = true;
          }
          if (iconChanged) {
            linkedAccount.icon = account.icon;
            linkedChanged = true;
          }
          if (taxAdvantagedChanged) {
            linkedAccount.isTaxAdvantaged = account.isTaxAdvantaged;
            linkedChanged = true;
          }
          if (netWorthExclusionChanged) {
            pairedExclusionBefore = linkedAccount.excludeFromNetWorth;
            linkedAccount.excludeFromNetWorth = account.excludeFromNetWorth;
            linkedChanged = true;
          }
          if (linkedChanged) {
            // The changed columns only. The other half was read without a lock,
            // and `save` writes every column that differs from a fresh read --
            // its snapshot `current_balance` among them, so a posting that
            // landed in between was erased: cash half 1,010.00 back to 1,000.00
            // beside a 1,010.00 ledger (A26-M13).
            await m.update(Account, linkedAccount.id, {
              name: linkedAccount.name,
              currencyCode: linkedAccount.currencyCode,
              institutionId: linkedAccount.institutionId,
              icon: linkedAccount.icon,
              isTaxAdvantaged: linkedAccount.isTaxAdvantaged,
              ...(netWorthExclusionChanged
                ? { excludeFromNetWorth: linkedAccount.excludeFromNetWorth }
                : {}),
            });
          }
        }

        return {
          savedAccount: saved,
          netWorthExclusionChanged,
          // Not a column of this row: what the other half held, for the undo.
          beforeData:
            pairedExclusionBefore === undefined
              ? before
              : { ...before, pairedExcludeFromNetWorth: pairedExclusionBefore },
        };
      });

    this.actionHistoryService.record(userId, {
      entityType: "account",
      entityId: id,
      action: "update",
      beforeData,
      afterData: { ...savedAccount },
      description: `Updated account "${savedAccount.name}"`,
      descriptionKey: "updatedAccount",
      descriptionParams: { name: savedAccount.name },
    });

    // The memoized valuation carries the securities net worth counts, which
    // this flag decides, and no balance moved to drop it (INV-CACHE-001).
    if (netWorthExclusionChanged) invalidatePortfolioSummary(userId);

    // Trigger net worth recalculation if balance-affecting fields changed
    const needsRecalc =
      updateAccountDto.openingBalance !== undefined ||
      updateAccountDto.dateAcquired !== undefined;
    if (needsRecalc) {
      this.netWorthService
        .recalculateAccount(userId, id)
        .catch((err) =>
          this.logger.warn(
            `Net worth recalc failed for account ${id}: ${err.message}`,
          ),
        );
    }

    return savedAccount;
  }

  /**
   * The ledger rows and schedules naming the account, as counts. A cheap
   * pre-check for the account list; the delete itself refuses on every kind
   * `findAccountReferences` finds, so `canDelete` from the list can say true
   * where the delete's 409 lists more (`getTransactionCount` asks the finder).
   */
  private async countDeletionBlockers(
    m: EntityManager,
    accountId: string,
  ): Promise<{
    transactionCount: number;
    investmentTransactionCount: number;
    scheduledTransactionCount: number;
  }> {
    const transactionCount = await m.getRepository(Transaction).count({
      where: { accountId },
    });
    // includes VOID rows: records read -- a VOID row is still a row the
    // delete would destroy.
    const investmentTransactionCount = await m
      .getRepository(InvestmentTransaction)
      .count({ where: { accountId } });
    // The schema takes these with the account (issue #2028): refused like the
    // ledger rows, never destroyed without a word.
    const scheduledTransactionCount =
      (await countSchedulesReferencingAccounts(m, [accountId])).get(
        accountId,
      ) ?? 0;
    return {
      transactionCount,
      investmentTransactionCount,
      scheduledTransactionCount,
    };
  }

  /**
   * Refuses (409 RECORD_IN_USE, with the counts) the delete of an account that
   * any other row still uses. The loan's own payment schedule is not counted:
   * `delete` removes it.
   */
  private async assertAccountUnreferenced(
    m: EntityManager,
    userId: string,
    account: { id: string; name: string },
  ): Promise<void> {
    const references = await findAccountReferences(m, userId, account.id);
    if (references.length === 0) return;
    const summary = recordInUseSummary(references);
    throw recordInUseException(
      tr(
        "errors.accounts.inUse",
        `Account "${account.name}" cannot be deleted: it is still used by ${summary}. Remove these first, or close the account instead.`,
        { name: account.name, summary },
      ),
      references,
    );
  }

  /**
   * The other half of a linked investment pair, locked for update.
   *
   * A pair is one account to the user, so closing or reopening either half has
   * to decide for both -- and every check that can refuse must see both halves
   * before anything is written.
   */
  private async findLinkedInvestmentHalf(
    m: EntityManager,
    userId: string,
    account: Account,
  ): Promise<Account | null> {
    if (
      account.accountType !== AccountType.INVESTMENT ||
      !account.linkedAccountId
    ) {
      return null;
    }
    return m.findOne(Account, {
      where: { id: account.linkedAccountId, userId },
      lock: { mode: "pessimistic_write" },
    });
  }

  /**
   * Close an account (soft delete). A linked investment pair closes together
   * from either half.
   */
  async close(userId: string, id: string): Promise<Account> {
    // M19: Use pessimistic_write lock to prevent race condition
    // between balance check and close
    return withScopedDb(this.dataSource, async (m) => {
      // The holdings lock of both halves, before any row lock
      // (`common/db/locks.ts`): a trade being written now commits first and is
      // seen by the checks below, and one that waits finds the account closed
      // (`beginClosedLedgerGuard`). The unlocked read only names the halves.
      const [named]: Array<{ type: string; linkedId: string | null }> =
        await m.query(
          `SELECT account_type AS type, linked_account_id AS "linkedId"
             FROM accounts WHERE id = $1 AND user_id = $2`,
          [id, userId],
        );
      if (named?.type === AccountType.INVESTMENT) {
        await lockHoldingScope(m, named.linkedId ? [id, named.linkedId] : [id]);
      }

      const account = await m.findOne(Account, {
        where: { id, userId },
        lock: { mode: "pessimistic_write" },
      });

      if (!account) {
        throw new NotFoundException(
          tr(
            "errors.accounts.accountWithIdNotFound",
            `Account with ID ${id} not found`,
            { id },
          ),
        );
      }

      if (account.isClosed) {
        throw new BadRequestException(
          tr("errors.accounts.alreadyClosed", "Account is already closed"),
        );
      }

      const linkedHalf = await this.findLinkedInvestmentHalf(
        m,
        userId,
        account,
      );
      // The pair closes as one, so the checks below run over both halves.
      const halves = linkedHalf ? [account, linkedHalf] : [account];
      const futureRowsError = (count: number) =>
        new BadRequestException(
          tr(
            "errors.accounts.closeWithFutureTransactions",
            `Cannot close an account with future-dated transactions. It has ${count} transaction(s) dated after today; delete or void them first.`,
            { count },
          ),
        );

      // Neither a non-zero balance nor securities stop a close, on any account
      // type. A closed account is frozen: its cash and its share counts stay
      // as they were and keep counting towards net worth and the other totals
      // (unless the account is excluded from net worth), and changing them
      // means reopening the account. Securities left in it are still valued at
      // their current price. What a close must not allow is a ledger that
      // moves *after* it, which is what the checks below refuse.
      //
      // A row dated after today is not in `current_balance` yet, so closing
      // over it would let the due-balance pass move the closed account on that
      // date (an empty account with a -25.00 row dated next week closed, and
      // then sat at -25.00, a balance the user cannot touch without reopening
      // it: A26-M12). Checked under the row lock above, over both halves of a
      // pair; a VOID row moves nothing.
      const [pending]: { n: number }[] = await m.query(
        `SELECT count(*)::int AS n
           FROM transactions
          WHERE account_id = ANY($1)
            AND user_id = $2
            AND ${ledgerMovementPredicate("")}
            AND transaction_date > $3`,
        [halves.map((half) => half.id), userId, todayYMD()],
      );
      if (pending.n > 0) throw futureRowsError(pending.n);

      // The same rule for shares: a future-dated investment row is applied to
      // the holdings when its date arrives, and one with no cash side (a
      // transfer, an added or removed share) is in no row counted above. An
      // option's future vesting dates move no shares, so they do not count.
      if (account.accountType === AccountType.INVESTMENT) {
        const [pendingShares]: { n: number }[] = await m.query(
          `SELECT count(*)::int AS n
             FROM investment_transactions
            WHERE account_id = ANY($1)
              AND user_id = $2
              AND status != 'VOID'
              AND action::text = ANY($4::text[])
              AND transaction_date > $3`,
          [
            halves.map((half) => half.id),
            userId,
            todayYMD(),
            SHARE_MOVING_ACTIONS,
          ],
        );
        if (pendingShares.n > 0) throw futureRowsError(pendingShares.n);
      }

      const closedDate = todayYMD();
      account.isClosed = true;
      account.closedDate = closedDate;

      const saved = await m.save(account);

      // Either half of an investment pair closes the other.
      if (linkedHalf && !linkedHalf.isClosed) {
        linkedHalf.isClosed = true;
        linkedHalf.closedDate = closedDate;
        await m.save(linkedHalf);
      }

      return saved;
    });
  }

  /**
   * Reopen a closed account. A linked investment pair reopens together from
   * either half.
   */
  async reopen(userId: string, id: string): Promise<Account> {
    // Mirror close(): reopen the account and its linked half in a single
    // transaction so the pair cannot end up in mismatched states.
    return withScopedDb(this.dataSource, async (m) => {
      const account = await m.findOne(Account, {
        where: { id, userId },
      });

      if (!account) {
        throw new NotFoundException(
          tr(
            "errors.accounts.accountWithIdNotFound",
            `Account with ID ${id} not found`,
            { id },
          ),
        );
      }

      if (!account.isClosed) {
        throw new BadRequestException(
          tr("errors.accounts.notClosed", "Account is not closed"),
        );
      }

      account.isClosed = false;
      account.closedDate = null;

      const saved = await m.save(account);

      // Either half of an investment pair reopens the other.
      const linkedHalf = await this.findLinkedInvestmentHalf(
        m,
        userId,
        account,
      );
      if (linkedHalf && linkedHalf.isClosed) {
        linkedHalf.isClosed = false;
        linkedHalf.closedDate = null;
        await m.save(linkedHalf);
      }

      return saved;
    });
  }

  /**
   * Get the current balance of an account
   */
  async getBalance(userId: string, id: string): Promise<{ balance: number }> {
    const account = await this.findOne(userId, id);
    return { balance: account.currentBalance };
  }

  /**
   * Update account balance (called internally by transactions).
   *
   * The arithmetic is done by PostgreSQL, so two concurrent deltas compose: the
   * `UPDATE` re-reads `current_balance` after it wins the row lock. Two things
   * make that guarantee real rather than nominal:
   *
   * - `is_closed = false` is a predicate of the **write**, not of a read that
   *   preceded it. A separate check-then-update let a mutation of an existing
   *   transaction read the account as open, wait behind `close()`, and then add
   *   its delta to a row that had since been closed with a zero balance -- a
   *   closed account holding `-10.00` (audit P4-008). Re-evaluating the
   *   predicate after the lock is what refuses instead.
   * - the refusal has to reach the caller, which is why this returns 0 rows into
   *   a throw rather than reporting success. The ledger mutation shares this
   *   transaction, so the throw rolls it back too.
   */
  async updateBalance(
    accountId: string,
    amount: number,
    /**
     * The money precision of the account's currency, when the caller holds it
     * (`moneyDecimalsFor(currency.decimalPlaces)`); the delta is rounded at
     * it (see `applyAccountBalanceDelta`).
     */
    decimals?: number,
  ): Promise<Account> {
    // One statement: lock, re-check `is_closed`, apply the delta, report back.
    return withScopedDb(this.dataSource, async (m) => {
      const affected = await applyAccountBalanceDelta(m, accountId, amount, {
        openOnly: true,
        decimals,
      });
      if (affected === 0) {
        // No row matched: either the account is gone or it is closed. Tell those
        // apart so the caller gets 404 vs 400 rather than one ambiguous error.
        const exists = await m.getRepository(Account).findOne({
          where: { id: accountId },
        });
        if (!exists) {
          throw new NotFoundException(
            tr(
              "errors.accounts.accountWithIdNotFound",
              `Account with ID ${accountId} not found`,
              { id: accountId },
            ),
          );
        }
        throw new BadRequestException(
          tr(
            "errors.accounts.modifyBalanceClosed",
            "Cannot modify balance of a closed account",
          ),
        );
      }
      return m.getRepository(Account).findOneOrFail({
        where: { id: accountId },
      });
    });
  }

  /**
   * Advance an account's `updated_at` without touching its balance.
   *
   * `NetWorthService.sweepStaleSnapshots` derives snapshot staleness from
   * `accounts.updated_at > MAX(monthly_account_balances.updated_at)`, which only
   * works because every write that can change a snapshot also touches the account
   * row. One transaction edit breaks that on its own: moving a past-dated row to
   * another past month leaves `current_balance` identical (the running total is
   * unchanged) yet changes the intervening months' `monthly_account_balances`. No
   * balance write runs, so nothing bumps `updated_at`, and if the in-memory
   * debounce is lost the sweep can never find the stale snapshot (audit
   * DR-04-03). This keeps the invariant true for that one case: a snapshot-only
   * change still advances the account's timestamp.
   *
   * Owner-scoped and a no-op on a missing row -- it only advances a timestamp, so
   * there is nothing to refuse and no balance to protect with a lock.
   */
  async touchAccount(userId: string, accountId: string): Promise<void> {
    await withScopedDb(this.dataSource, (m) =>
      m.query(
        `UPDATE accounts SET updated_at = now() WHERE id = $1 AND user_id = $2`,
        [accountId, userId],
      ),
    );
  }

  /**
   * Recalculate currentBalance from source-of-truth transactions,
   * only including transactions dated on or before today.
   * Used when future-dated transactions are created/modified/deleted
   * to ensure the balance is always correct regardless of history.
   *
   * This writes an **absolute** balance, which is the protocol that cannot race
   * an atomic delta unaided: under `READ COMMITTED` the ledger `SELECT` and the
   * account `UPDATE` are separate statement snapshots, so a delta committing
   * between them was silently overwritten by a total that never saw it (audit
   * P4-005). `lockAccountsForBalanceWrite` closes that window from the front --
   * see the protocol note in `common/db/locks.ts` for why locking before the
   * ledger read makes the two protocols compose.
   *
   * The write is a targeted `UPDATE` of one column. Saving the `Account` entity
   * loaded before the transaction would also write back every other column from
   * that snapshot, so a concurrent rename or opening-balance edit would be
   * reverted by a balance recalculation.
   *
   * `openOnly` is `updateBalance`'s refusal for the future-dated form of the
   * same write: a write that puts a row into the account passes it, and a
   * closed account is refused under the lock above, before the recompute, so
   * a close that committed while the write waited is seen here (the write's
   * own open check read the account before it). A recompute that only
   * repairs or removes (a delete, an undo, the nightly fold) leaves it off.
   */
  async recalculateCurrentBalance(
    userId: string,
    accountId: string,
    options: { openOnly?: boolean } = {},
  ): Promise<Account> {
    // The currency's places ride along, so the recompute rounds at the
    // account's own precision without a second read.
    const balanceSql = `SELECT COALESCE(a.opening_balance, 0) + COALESCE(SUM(t.amount), 0) as balance,
            c.decimal_places as "decimalPlaces", a.is_closed AS "isClosed"
       FROM accounts a
       LEFT JOIN currencies c ON c.code = a.currency_code
       LEFT JOIN transactions t ON t.account_id = a.id
         AND ${LEDGER_MOVEMENT_PREDICATE}
         AND t.transaction_date <= $2
      WHERE a.id = $1
      GROUP BY a.id, a.opening_balance, c.decimal_places, a.is_closed`;

    const today = todayYMD();

    return withScopedDb(this.dataSource, async (m) => {
      // First statement of the transaction, before the ledger is read.
      await lockAccountsForBalanceWrite(m, [accountId], userId);

      const result: {
        balance: string;
        decimalPlaces?: number | string | null;
        isClosed?: boolean;
      }[] = await m.query(balanceSql, [accountId, today]);
      if (result.length === 0) {
        throw new NotFoundException(
          tr(
            "errors.accounts.accountWithIdNotFound",
            `Account with ID ${accountId} not found`,
            { id: accountId },
          ),
        );
      }
      if (options.openOnly && result[0].isClosed === true) {
        throw new BadRequestException(
          tr(
            "errors.accounts.modifyBalanceClosed",
            "Cannot modify balance of a closed account",
          ),
        );
      }

      const newBalance = roundMoney(
        Number(result[0].balance),
        moneyDecimalsFor(placesOrNull(result[0].decimalPlaces)),
      );
      await m.query(`UPDATE accounts SET current_balance = $1 WHERE id = $2`, [
        newBalance,
        accountId,
      ]);
      return m.getRepository(Account).findOneOrFail({
        where: { id: accountId },
      });
    });
  }

  /**
   * Projected balance: opening balance plus every non-void, non-child
   * transaction regardless of date. Derived live from raw transactions so
   * the result does not depend on the stored `account.currentBalance`
   * column, which can lag the TZ-aware "today" after a timezone change or
   * a future-dated create that ran under the old server-UTC logic.
   */
  async getProjectedBalance(
    userId: string,
    accountId: string,
  ): Promise<number> {
    const result: {
      balance: string;
      decimalPlaces?: number | string | null;
    }[] = await withScopedDb(this.dataSource, (m) =>
      m.query(
        `SELECT COALESCE(a.opening_balance, 0) + COALESCE(SUM(t.amount), 0) AS balance,
                c.decimal_places AS "decimalPlaces"
         FROM accounts a
         LEFT JOIN currencies c ON c.code = a.currency_code
         LEFT JOIN transactions t ON t.account_id = a.id
           AND t.user_id = $2
           AND ${LEDGER_MOVEMENT_PREDICATE}
        WHERE a.id = $1 AND a.user_id = $2
        GROUP BY a.id, a.opening_balance, c.decimal_places`,
        [accountId, userId],
      ),
    );
    return roundMoney(
      Number(result?.[0]?.balance ?? 0),
      moneyDecimalsFor(placesOrNull(result?.[0]?.decimalPlaces)),
    );
  }

  /**
   * The latest month's assets, liabilities and net worth as totals only where
   * they are known (`NetWorthTotals`). Shared by `getSummary` and
   * `getLlmAccounts` so the two surfaces state the same figure.
   *
   * The monthly snapshot stores one converted figure per account and month, so
   * it cannot see an unpriced position or a gap between a security's currency
   * and its account's: those arrive as the per-account `AccountMarketValue`s of
   * the accounts that count towards net worth and are unioned in here.
   */
  private async latestNetWorthTotals(
    userId: string,
    accounts: Account[],
    marketValues: Map<string, AccountMarketValue>,
  ): Promise<NetWorthTotals> {
    const latest = await this.netWorthService.getLatestNetWorth(userId);
    // No snapshot at all means the user has no balance history to sum: a known
    // zero, which the market-value flags below can still qualify.
    const month = latest ?? {
      assets: 0,
      liabilities: 0,
      netWorth: 0,
      fxComplete: true,
      missingRatePairs: [],
      assetsFxComplete: true,
      liabilitiesFxComplete: true,
      provisionalCount: 0,
      assetsProvisionalCount: 0,
      liabilitiesProvisionalCount: 0,
    };

    const pairs = new Set(month.missingRatePairs);
    const unpriced = new Map<string, string>();
    let pricesComplete = true;
    let accountsFxComplete = true;
    for (const account of accounts) {
      if (account.excludeFromNetWorth) continue;
      const value = marketValues.get(account.id);
      // Absent means the account holds no position: zero, not unknown.
      if (!value) continue;
      if (!value.pricesComplete) pricesComplete = false;
      if (!value.fxComplete) accountsFxComplete = false;
      for (const pair of value.missingRatePairs) pairs.add(pair);
      value.unpricedSecurityIds.forEach((id, i) =>
        unpriced.set(id, value.unpricedSymbols[i] ?? id),
      );
    }

    const assetsComplete =
      month.assetsFxComplete && accountsFxComplete && pricesComplete;
    const liabilitiesComplete = month.liabilitiesFxComplete;
    const fxComplete = month.fxComplete && accountsFxComplete;
    // Reporting-currency figures: a coin is never the reporting currency.
    const knownAssetsSubtotal = roundMoney(month.assets, FIAT_MONEY_DECIMALS);
    const knownLiabilitiesSubtotal = roundMoney(
      month.liabilities,
      FIAT_MONEY_DECIMALS,
    );
    const knownNetWorthSubtotal = roundMoney(
      month.netWorth,
      FIAT_MONEY_DECIMALS,
    );

    return {
      totalAssets: assetsComplete ? knownAssetsSubtotal : null,
      totalLiabilities: liabilitiesComplete ? knownLiabilitiesSubtotal : null,
      netWorth:
        assetsComplete && liabilitiesComplete ? knownNetWorthSubtotal : null,
      knownAssetsSubtotal,
      knownLiabilitiesSubtotal,
      knownNetWorthSubtotal,
      fxComplete,
      pricesComplete,
      valuationComplete: fxComplete && pricesComplete,
      missingRatePairs: [...pairs].sort(),
      unpricedSecurityIds: [...unpriced.keys()].sort(),
      unpricedSymbols: [...unpriced.values()].sort(),
      provisionalCount: month.provisionalCount,
      assetsProvisionalCount: month.assetsProvisionalCount,
      liabilitiesProvisionalCount: month.liabilitiesProvisionalCount,
    };
  }

  /**
   * Get account summary statistics for a user
   */
  async getSummary(userId: string): Promise<
    {
      totalAccounts: number;
      /** Book balances converted into the default currency; `null` unless every one converted. */
      totalBalance: number | null;
      /** What converted, in the default currency; beside a `null` `totalBalance`. */
      knownTotalBalanceSubtotal: number;
      /** The currency `totalBalance` is in: the default currency. */
      totalBalanceCurrency: string;
      /** False when `totalBalance` is `null`; the response's `fxComplete` is the net-worth snapshot's. */
      totalBalanceFxComplete: boolean;
      /** `"CAD->USD"` for each pair `totalBalance` lacks; the snapshot's are `missingRatePairs`. */
      totalBalanceMissingRatePairs: string[];
      /** The provisional legs inside `knownTotalBalanceSubtotal`: the sum over the accounts that converted. */
      totalBalanceProvisionalCount: number;
    } & NetWorthTotals
  > {
    // totalAccounts counts open accounts. totalBalance also sums a closed
    // account that still holds a balance (`accountCarriesBalance`), which net
    // worth counts too; a closed account at zero adds nothing to either. Every
    // account's snapshot feeds the net-worth totals, so a closed account's
    // positions qualify them as well.
    const allAccounts = await this.findAll(userId, true);
    const accounts = allAccounts.filter((account) => !account.isClosed);
    const balanceAccounts = allAccounts.filter(accountCarriesBalance);

    // totalBalance is the book-balance sum across accounts, converted into the
    // default currency (null when a rate is missing). Assets,
    // liabilities and net worth are derived from the same canonical source as
    // the dashboard Net Worth widget and the `get_account_balances` tool
    // (the latest monthly net-worth snapshot) so every surface reports an
    // identical net worth. The previous naive currentBalance classification
    // here ignored brokerage market value and futureTransactionsSum, producing
    // a different number than the rest of the app.
    //
    const defaultCurrency = await resolveUserDefaultCurrency(
      this.dataSource,
      userId,
    );
    // A summary read is not a licence to wait on a provider fetch: a missing
    // rate is a null total naming its pair (`fetchMissing: false`). The
    // resolver always has a date, so the dateless slot is answered for today
    // through the same door rather than with a newest-rate read.
    const asOf = todayYMD();
    const rateForDate = (from: string, to: string, date: string) =>
      this.exchangeRateService.getRateForDate(from, to, date, {
        fetchMissing: false,
      });
    const rateFor = memoizedRateResolver(
      {
        getRateForDate: rateForDate,
        getLatestRate: (from, to) => rateForDate(from, to, asOf),
      },
      defaultCurrency,
      asOf,
    );
    const balanceTotal = new FxAggregate();
    // An account whose balance did not convert is outside the subtotal and
    // outside its provisional count (docs/specs/provisional-amounts.md s.8).
    let convertedProvisional = 0;
    for (const account of balanceAccounts) {
      const amount = Number(account.currentBalance);
      if (account.currencyCode === defaultCurrency) {
        balanceTotal.addConverted(amount);
      } else if (amount !== 0) {
        // Zero is zero at any rate; only a real balance needs one.
        const rate = await rateFor(account.currencyCode);
        // Held as the amount and the rate, folded exactly (INV-REPORT-005).
        balanceTotal.add(
          rate === null ? null : FxConversion.multiply(amount, rate),
          account.currencyCode,
          defaultCurrency,
        );
        if (rate === null) continue;
      }
      // Each balance's count is over the rows inside its `currentBalance`
      // (`findAll`), so the total's is their sum.
      convertedProvisional += account.provisionalCount ?? 0;
    }
    // Read at the default currency's own places, as the reports read theirs.
    const places = await reportPlacesOf(this.dataSource, defaultCurrency);

    const marketValues =
      await this.portfolioService.getAccountMarketValues(userId);
    const totals = await this.latestNetWorthTotals(
      userId,
      allAccounts,
      marketValues,
    );

    return {
      totalAccounts: accounts.length,
      totalBalance: balanceTotal.totalAt(places),
      knownTotalBalanceSubtotal: balanceTotal.knownSubtotalAt(places),
      totalBalanceCurrency: defaultCurrency,
      totalBalanceFxComplete: balanceTotal.isComplete,
      totalBalanceMissingRatePairs: balanceTotal.missingPairs,
      totalBalanceProvisionalCount: convertedProvisional,
      ...totals,
    };
  }

  /**
   * Accounts shaped for LLM tools. Shared by the AI Assistant's `list_accounts`
   * tool and the MCP server's matching tool so both surfaces return the same
   * data. Supersedes the former `getLlmBalances` (and the old per-account
   * lookup tools): it returns full per-account details plus the assets /
   * liabilities / net-worth / count summary, with rich filtering.
   *
   * Filters (all optional, AND-combined):
   *   - status: "open" (default) | "closed" | "all"
   *   - accountTypes: restrict to specific AccountType values
   *   - accountNames: exact, case-insensitive name match
   *   - accountIds: exact account UUID match
   *   - nameQuery: case-insensitive substring match on the account name
   *
   * Per-account balance mirrors the Account List UI: brokerage accounts show
   * market value of holdings; every other account shows
   * currentBalance + futureTransactionsSum. The totals (totalAssets,
   * totalLiabilities, netWorth) stay GLOBAL -- derived from the latest net-worth
   * snapshot, the same source as the dashboard Net Worth widget -- so every
   * surface agrees regardless of the filters applied. totalAccounts is the
   * number of accounts returned AFTER filtering.
   *
   * The totals are `NetWorthTotals`: null unless complete, with the subtotal in
   * a `known*` field. A brokerage row's `balance` is null while one of its
   * positions is unpriced or unconverted. `missingRatePairs` is the union of
   * the per-row pairs and the totals' pairs.
   */
  async getLlmAccounts(
    userId: string,
    opts?: {
      accountNames?: string[];
      accountIds?: string[];
      nameQuery?: string;
      status?: "open" | "closed" | "all";
      accountTypes?: AccountType[];
    },
  ): Promise<
    NetWorthTotals & {
      accounts: LlmAccountRow[];
      /**
       * The user's reporting currency: what the three totals and every
       * `*InDefaultCurrency` figure are denominated in.
       */
      defaultCurrency: string;
      totalAccounts: number;
    }
  > {
    const {
      accountNames,
      accountIds,
      nameQuery,
      status = "open",
      accountTypes,
    } = opts ?? {};

    // findAll(userId, true) returns every account; we then narrow by status
    // so "open" / "closed" / "all" all go through a single query path.
    const allAccounts = await this.findAll(userId, true);
    const marketValues =
      await this.portfolioService.getAccountMarketValues(userId);
    // The accounts other users share with this one as joint, listed beside
    // the user's own as `GET /accounts` lists them (issue #2953), and passed
    // through the same filters. Not while a delegate acts for the user: the
    // grant is the person's, not the session's.
    const jointRows: JointAccountRow[] = isActingForAnotherUser(userId)
      ? []
      : await this.jointAccounts.jointAccountsFor(userId);
    const jointById = new Map(jointRows.map((a) => [a.id, a]));

    let accounts: Array<(typeof allAccounts)[number] | JointAccountRow> = [
      ...allAccounts,
      ...jointRows,
    ];
    if (status === "open") {
      accounts = accounts.filter((a) => !a.isClosed);
    } else if (status === "closed") {
      accounts = accounts.filter((a) => a.isClosed);
    }

    if (accountTypes && accountTypes.length > 0) {
      const typeSet = new Set(accountTypes);
      accounts = accounts.filter((a) => typeSet.has(a.accountType));
    }

    if (accountNames && accountNames.length > 0) {
      const lowerNames = new Set(accountNames.map((n) => n.toLowerCase()));
      accounts = accounts.filter((a) => lowerNames.has(a.name.toLowerCase()));
    }

    if (accountIds && accountIds.length > 0) {
      const idSet = new Set(accountIds);
      accounts = accounts.filter((a) => idSet.has(a.id));
    }

    if (nameQuery && nameQuery.trim().length > 0) {
      const needle = nameQuery.trim().toLowerCase();
      accounts = accounts.filter((a) => a.name.toLowerCase().includes(needle));
    }

    // Resolve institution names for the filtered set in a single batch query
    // rather than relying on a relation findAll does not load. Skip the query
    // entirely when none of the remaining accounts reference an institution.
    // A joint account's institution is the owner's, outside this lookup.
    const institutionIds = Array.from(
      new Set(
        accounts
          .filter((a) => !jointById.has(a.id))
          .map((a) => a.institutionId)
          .filter((id): id is string => !!id),
      ),
    );
    const institutionNameMap = new Map<string, string>();
    if (institutionIds.length > 0) {
      const institutions = await withScopedDb(this.dataSource, (m) =>
        m.getRepository(Institution).find({
          where: { id: In(institutionIds), userId },
          select: { id: true, name: true },
        }),
      );
      for (const inst of institutions) {
        institutionNameMap.set(inst.id, inst.name);
      }
    }

    // A foreign account's figure is shown in both its own currency and the
    // reader's, priced by the server: a model handed only the native figure
    // either leaves it unconverted beside a total in another currency or
    // converts it at a rate it invented. Today's rate through the same ladder
    // the upcoming-bills rollup uses, one lookup per currency pair.
    const defaultCurrency = await resolveUserDefaultCurrency(
      this.dataSource,
      userId,
    );
    const rateFor = memoizedRateResolver(
      this.exchangeRateService,
      defaultCurrency,
      todayYMD(),
    );
    const missingPairs = new Set<string>();
    const inDefaultCurrency = (
      amount: number,
      rate: number | null,
      currency: string,
    ): number | null => {
      // Zero is zero at any rate, so an empty foreign account never reports
      // itself as unconvertible.
      if (amount === 0) return 0;
      if (rate === null) {
        missingPairs.add(`${currency}->${defaultCurrency}`);
        return null;
      }
      return roundMoney(amount * rate, FIAT_MONEY_DECIMALS);
    };

    // Each account's own figures round at its currency's precision, read once.
    const places = await withScopedDb(this.dataSource, (m) =>
      loadCurrencyPlacesForRead(
        m,
        accounts.map((a) => a.currencyCode),
      ),
    );
    const decimalsOf = (a: (typeof accounts)[number]): number =>
      moneyDecimalsForCode(places, a.currencyCode);

    // A brokerage's figure is its market value. An account absent from the map
    // holds no position, which is zero rather than an unpriced holding; one
    // present with a null `marketValue` is unknown, and its balance is null.
    //
    // The market values are the user's own positions: a jointly shared
    // brokerage's holdings are the owner's and are not valued here, so its
    // market value is unknown (null, `valuationComplete` false), never the
    // zero an absent entry would otherwise read as.
    const isJointBrokerage = (a: (typeof accounts)[number]): boolean =>
      jointById.has(a.id) &&
      a.accountSubType === AccountSubType.INVESTMENT_BROKERAGE;
    const marketValueOf = (
      a: (typeof accounts)[number],
    ): AccountMarketValue | undefined =>
      a.accountSubType === AccountSubType.INVESTMENT_BROKERAGE
        ? marketValues.get(a.id)
        : undefined;
    const isBrokerage = (a: (typeof accounts)[number]): boolean =>
      a.accountSubType === AccountSubType.INVESTMENT_BROKERAGE;
    const ledgerBalance = (a: (typeof accounts)[number]): number =>
      roundMoney(
        Number(a.currentBalance) + Number(a.futureTransactionsSum ?? 0),
        decimalsOf(a),
      );
    const balanceOf = (a: (typeof accounts)[number]): number | null => {
      if (!isBrokerage(a)) return ledgerBalance(a);
      if (isJointBrokerage(a)) return null;
      const value = marketValueOf(a);
      if (!value) return 0;
      // A brokerage's market value is investment money: fiat.
      return value.marketValue === null
        ? null
        : roundMoney(value.marketValue, FIAT_MONEY_DECIMALS);
    };
    const knownBalanceOf = (a: (typeof accounts)[number]): number => {
      if (!isBrokerage(a)) return ledgerBalance(a);
      return roundMoney(
        marketValueOf(a)?.knownMarketValueSubtotal ?? 0,
        FIAT_MONEY_DECIMALS,
      );
    };
    // LINEAR and INTEREST_ONLY mortgages carry a dated installment in place of
    // the payment they do not store (spec section 5.6). Only loan balances feed
    // it, and a loan is never a brokerage, so the known value is the balance.
    // The user's own loans only: a joint loan's schedule is the owner's.
    const ownAccounts = accounts.filter((a) => !jointById.has(a.id));
    const installmentFacts = await derivedInstallmentFacts(
      this.dataSource,
      this.scheduledOccurrenceService,
      userId,
      ownAccounts,
      new Map(ownAccounts.map((a) => [a.id, -knownBalanceOf(a)])),
    );

    const accountList: LlmAccountRow[] = [];
    for (const a of accounts) {
      const balance = balanceOf(a);
      const knownBalanceSubtotal = knownBalanceOf(a);
      const currentBalance = roundMoney(
        Number(a.currentBalance),
        decimalsOf(a),
      );
      // Same currency is 1:1 by definition and asks the rate table nothing.
      const exchangeRate =
        a.currencyCode === defaultCurrency ? 1 : await rateFor(a.currencyCode);
      accountList.push({
        id: a.id,
        name: a.name,
        type: a.accountType,
        subType: a.accountSubType ?? null,
        balance,
        knownBalanceSubtotal,
        provisionalCount: a.provisionalCount ?? 0,
        valuationComplete: isJointBrokerage(a)
          ? false
          : (marketValueOf(a)?.valuationComplete ?? true),
        currentBalance,
        creditLimit: a.creditLimit ?? null,
        interestRate: a.interestRate ?? null,
        currency: a.currencyCode,
        // An unknown balance has no converted figure either, and names no
        // pair: the gap is a missing price, not a missing rate.
        balanceInDefaultCurrency:
          balance === null
            ? null
            : inDefaultCurrency(balance, exchangeRate, a.currencyCode),
        currentBalanceInDefaultCurrency: inDefaultCurrency(
          currentBalance,
          exchangeRate,
          a.currencyCode,
        ),
        exchangeRate,
        isClosed: a.isClosed,
        excludeFromNetWorth: a.excludeFromNetWorth,
        isTaxAdvantaged: a.isTaxAdvantaged === true,
        institutionName: a.institutionId
          ? (institutionNameMap.get(a.institutionId) ?? null)
          : null,
        accountNumber: a.accountNumber ?? null,
        paymentAmount: a.paymentAmount ?? null,
        paymentFrequency: a.paymentFrequency ?? null,
        // The global pg DATE parser returns date columns as YYYY-MM-DD
        // strings; guard the type and trim any time component defensively.
        paymentStartDate: a.paymentStartDate
          ? String(a.paymentStartDate).slice(0, 10)
          : null,
        amortizationMonths: a.amortizationMonths ?? null,
        originalPrincipal: a.originalPrincipal ?? null,
        mortgageType:
          a.accountType === AccountType.MORTGAGE ? mortgageTypeOf(a) : null,
        prepaymentMode:
          a.accountType === AccountType.MORTGAGE &&
          mortgageTypeOf(a) === "LINEAR"
            ? prepaymentModeOf(a)
            : null,
        nextInstallment: installmentFacts.get(a.id)?.nextInstallment ?? null,
        bullet: installmentFacts.get(a.id)?.bullet ?? null,
        ...jointFieldsOf(jointById.get(a.id)),
      });
    }

    // The totals are global: every account counts, whatever the filters kept.
    // They are the user's own (`JointNetWorthScope` is a page's, never an AI
    // tool's), so a joint account is listed but outside them.
    const totals = await this.latestNetWorthTotals(
      userId,
      allAccounts,
      marketValues,
    );

    return {
      accounts: accountList,
      ...totals,
      defaultCurrency,
      missingRatePairs: [
        ...new Set([...missingPairs, ...totals.missingRatePairs]),
      ].sort(),
      totalAccounts: accountList.length,
    };
  }

  /**
   * Get transaction count for an account (regular and investment transactions)
   */
  async getTransactionCount(
    userId: string,
    accountId: string,
  ): Promise<{
    transactionCount: number;
    investmentTransactionCount: number;
    scheduledTransactionCount: number;
    canDelete: boolean;
  }> {
    // Verify account belongs to user
    await this.findOne(userId, accountId);

    return withScopedDb(this.dataSource, async (m) => {
      const counts = await this.countDeletionBlockers(m, accountId);
      // The same finder the delete refuses on, so the answer cannot disagree.
      const references = await findAccountReferences(m, userId, accountId);
      return { ...counts, canDelete: references.length === 0 };
    });
  }

  /**
   * Permanently delete an account (only if it has no transactions and no
   * scheduled transaction names it)
   */
  async delete(userId: string, id: string): Promise<void> {
    const account = await this.findOne(userId, id);
    // Copied now: `m.remove` below clears the entity's id.
    const snapshot = { ...account };

    // One transaction for the check and every removal, so a refused delete
    // has written nothing. The loan's own payment schedule used to be removed
    // first, in its own transaction: a refusal after it left the loan without
    // its schedule, and a failure to remove it went on to delete the account
    // anyway, which set the schedule's transfer to NULL (an uncategorized
    // payment from then on) and dropped any split line into the loan.
    const {
      removedSchedule,
      unlinkedSchedule,
      widgetConfigRefs,
      planMemberships,
    } = await withScopedDb(this.dataSource, async (m) => {
      // A bank sync or import that wrote into the account after an unlocked
      // count would be cascaded away with it, leaving its transfer legs in
      // other accounts one-sided (A26-M19). The account row lock is the one
      // every writer of its balance takes, and a row insert's foreign-key
      // lock conflicts with it (an override's transfer line takes it
      // explicitly, see `lockOverrideTransferAccounts`), so after it no row
      // can land before the removal: a writer either committed (and the count
      // sees it) or waits for this delete.
      await lockAccountsForBalanceWrite(m, [id], userId);
      await this.assertAccountUnreferenced(m, userId, account);

      // The loan's own schedule as it stands under the lock, the one the
      // count just left out: a concurrent edit may have replaced the schedule
      // the unlocked read above named.
      const locked = await m
        .getRepository(Account)
        .findOne({ where: { id, userId } });
      const ownSchedule =
        locked &&
        (locked.accountType === AccountType.LOAN ||
          locked.accountType === AccountType.MORTGAGE)
          ? locked.scheduledTransactionId
          : null;

      let removed: DeletedSchedule | null = null;
      if (ownSchedule) {
        // It clears this account's pointer to the schedule itself, after
        // reading it for the undo: cleared here first, the undo would bring
        // back a loan and a schedule that no longer know each other.
        try {
          removed =
            await this.scheduledTransactionsService.removeWithoutHistory(
              userId,
              ownSchedule,
            );
        } catch (error) {
          // Already gone: nothing of it is left for the delete to take.
          if (!(error instanceof NotFoundException)) throw error;
        }
      }

      if (account.linkedAccountId) {
        // One column, by a targeted update: a `save` of the unlocked read
        // wrote its snapshot balance back as well (A26-M13).
        await m.update(
          Account,
          { id: account.linkedAccountId, userId },
          { linkedAccountId: null },
        );
      }

      // Widget settings name accounts in JSONB with no foreign key.
      const refs = await stripAccountIdsFromWidgetConfig(m, userId, [id]);
      // Its retirement plan memberships go with it (ON DELETE CASCADE):
      // read now, under the account lock, so undo can put them back.
      const memberships = await lockAccountPlanMemberships(m, userId, id);
      await m.remove(account);
      return {
        removedSchedule: removed,
        unlinkedSchedule: !!ownSchedule,
        widgetConfigRefs: refs,
        planMemberships: memberships,
      };
    });

    // The account as it was, less the pointer to the schedule this delete
    // removed: undo restores the account first, and a pointer to a schedule
    // not yet restored would fail its foreign key and the whole undo.
    // The widget settings that named it, so undo can put the id back, and
    // the retirement plan memberships the delete cascaded away.
    const withWidgetRefs =
      widgetConfigRefs.length > 0
        ? { ...snapshot, widgetConfigRefs }
        : snapshot;
    const withRefs =
      planMemberships.length > 0
        ? { ...withWidgetRefs, retirementPlanAccounts: planMemberships }
        : withWidgetRefs;
    const beforeData = unlinkedSchedule
      ? { ...withRefs, scheduledTransactionId: null }
      : withRefs;

    // After the commit, in the order an undo has to reverse them: the
    // account's entry is the newer, so undo restores the loan before the
    // schedule that transfers into it. Awaited, since two un-awaited writes
    // can commit in either order.
    if (removedSchedule) {
      await this.scheduledTransactionsService.recordRemoved(
        userId,
        removedSchedule,
      );
    }
    this.actionHistoryService.record(userId, {
      entityType: "account",
      entityId: beforeData.id,
      action: "delete",
      beforeData,
      description: `Deleted account "${beforeData.name}"`,
      descriptionKey: "deletedAccount",
      descriptionParams: { name: beforeData.name },
    });
  }

  /**
   * Reset all brokerage account balances to 0 for a user.
   * Used when clearing investment data for re-import.
   */
  async resetBrokerageBalances(userId: string): Promise<number> {
    const result = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(Account).update(
        {
          userId,
          accountType: AccountType.INVESTMENT,
          accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
        },
        { currentBalance: 0 },
      ),
    );

    return result.affected ?? 0;
  }

  /**
   * Get daily running balances for one or more accounts over a date range.
   * Computes balance from opening_balance + cumulative transaction sums.
   */
  async getDailyBalances(
    userId: string,
    startDate?: string,
    endDate?: string,
    accountIds?: string[],
    allTime = false,
    jointAccountIds: string[] = [],
  ): Promise<
    Array<{
      date: string;
      balance: number;
      accountId: string;
      currencyCode: string;
    }>
  > {
    const accountIdsParam =
      accountIds && accountIds.length > 0 ? accountIds : null;
    // Joint accounts (already authorized by the controller): widen the
    // ownership predicate to include these exact ids. Empty for acting
    // context and non-delegates, which keeps the query byte-equivalent.
    const jointIdsParam = jointAccountIds;

    let end = endDate || todayYMD();

    // When no explicit endDate, extend to include future transactions. Skipped
    // in all-time mode, where the MIN/MAX probe below already yields the last
    // transaction date (future-dated ones included) and clamps `end` to it.
    if (!endDate && !allTime) {
      const maxDateResult = await withScopedDb(this.dataSource, (m) =>
        m.query(
          `SELECT MAX(t.transaction_date)::TEXT as max_date
         FROM transactions t
         JOIN accounts a ON a.id = t.account_id
         WHERE (a.user_id = $1 OR a.id = ANY($4::UUID[]))
           AND ($2::UUID[] IS NULL OR t.account_id = ANY($2::UUID[]))
           AND ${LEDGER_MOVEMENT_PREDICATE}
           AND t.transaction_date > $3`,
          [userId, accountIdsParam, end, jointIdsParam],
        ),
      );
      const maxFutureDate = maxDateResult?.[0]?.max_date;
      if (maxFutureDate && maxFutureDate > end) {
        end = maxFutureDate;
      }
    }

    const oneYearAgo = () => addMonthsClamped(todayYMD(), -12);

    let start: string;
    if (startDate) {
      start = startDate;
    } else if (allTime) {
      // "All time" mirrors the transaction list's default (no start filter):
      // span the account's actual activity, from its earliest to its latest
      // transaction. Ending at the last transaction (rather than today) keeps a
      // closed or dormant account from trailing a long flat line to today; the
      // unbounded MAX still includes future-dated transactions, so projections
      // remain visible. Both fall back to the one-year default / today when the
      // account has no transactions yet.
      const range = await withScopedDb(this.dataSource, (m) =>
        m.query(
          `SELECT MIN(t.transaction_date)::TEXT as min_date,
                MAX(t.transaction_date)::TEXT as max_date
         FROM transactions t
         JOIN accounts a ON a.id = t.account_id
         WHERE (a.user_id = $1 OR a.id = ANY($3::UUID[]))
           AND ($2::UUID[] IS NULL OR t.account_id = ANY($2::UUID[]))
           AND ${LEDGER_MOVEMENT_PREDICATE}`,
          [userId, accountIdsParam, jointIdsParam],
        ),
      );
      start = range?.[0]?.min_date || oneYearAgo();
      const maxDate = range?.[0]?.max_date;
      if (!endDate && maxDate) {
        end = maxDate;
      }
    } else {
      start = oneYearAgo();
    }

    // Downsample wide ranges so the series stays light to transfer and render.
    // A running balance is a point-in-time value, so we thin by keeping every
    // Nth day (plus always the final/latest point) rather than averaging.
    // Ranges up to MAX_POINTS days (including a full year) keep every day, so
    // callers that rely on the one-year default are byte-identical.
    const MAX_POINTS = 400;
    const totalDays =
      Math.round(
        (new Date(`${end}T00:00:00Z`).getTime() -
          new Date(`${start}T00:00:00Z`).getTime()) /
          86_400_000,
      ) + 1;
    const step =
      totalDays <= MAX_POINTS ? 1 : Math.ceil(totalDays / MAX_POINTS);

    const rows: Array<{
      date: string;
      balance: string;
      account_id: string;
      currency_code: string;
    }> = await withScopedDb(this.dataSource, (m) =>
      m.query(
        `WITH target_accounts AS (
          SELECT id, opening_balance, currency_code
          FROM accounts
          WHERE (user_id = $1 OR id = ANY($6::UUID[]))
            AND ($2::UUID[] IS NULL OR id = ANY($2::UUID[]))
        ),
        pre_period AS (
          SELECT t.account_id,
                 SUM(t.amount) as total
          FROM transactions t
          JOIN target_accounts ta ON ta.id = t.account_id
          WHERE ${LEDGER_MOVEMENT_PREDICATE}
            AND t.transaction_date < $3
          GROUP BY t.account_id
        ),
        daily_tx AS (
          SELECT t.account_id,
                 t.transaction_date::DATE as tx_date,
                 SUM(t.amount) as total
          FROM transactions t
          JOIN target_accounts ta ON ta.id = t.account_id
          WHERE ${LEDGER_MOVEMENT_PREDICATE}
            AND t.transaction_date >= $3
            AND t.transaction_date <= $4
          GROUP BY t.account_id, t.transaction_date::DATE
        ),
        account_daily AS (
          SELECT d.dt::DATE as date,
                 ta.id as account_id,
                 ta.currency_code,
                 (ta.opening_balance + COALESCE(pp.total, 0) +
                   COALESCE(SUM(dtx.total) OVER (
                     PARTITION BY ta.id ORDER BY d.dt
                     ROWS UNBOUNDED PRECEDING
                   ), 0)
                 ) as balance
          FROM target_accounts ta
          CROSS JOIN generate_series($3::TIMESTAMP, $4::TIMESTAMP, '1 day') d(dt)
          LEFT JOIN pre_period pp ON pp.account_id = ta.id
          LEFT JOIN daily_tx dtx ON dtx.account_id = ta.id AND dtx.tx_date = d.dt::DATE
        ),
        numbered AS (
          SELECT date, balance, account_id, currency_code,
                 ROW_NUMBER() OVER (PARTITION BY account_id ORDER BY date) - 1 AS idx,
                 COUNT(*) OVER (PARTITION BY account_id) AS cnt
          FROM account_daily
        )
        -- Downsample: keep every $5th day (aligned across accounts, since all
        -- share the same date series) plus always the final/latest point and
        -- today. With future-dated transactions the final point is in the
        -- future, and a thinned-out today would leave callers reading
        -- "current" off an earlier sampled day.
        SELECT date::TEXT, balance::NUMERIC, account_id, currency_code
        FROM numbered
        WHERE $5::int <= 1 OR idx % $5::int = 0 OR idx = cnt - 1
           OR date = $7::DATE
        ORDER BY date, account_id`,
        [userId, accountIdsParam, start, end, step, jointIdsParam, todayYMD()],
      ),
    );

    return rows.map((r) => ({
      date: r.date,
      balance: Number(r.balance),
      accountId: r.account_id,
      currencyCode: r.currency_code,
    }));
  }

  /**
   * Hourly cron that rolls deferred balance effects into currentBalance as
   * transactions become due. "Due" is evaluated per-user in their local
   * timezone: an EDT user's midnight is 04:00 UTC, so we re-check every
   * hour and process each timezone as its local day rolls over.
   *
   * Running hourly (and re-applying if a user has already been processed
   * that day) is idempotent because recalculation derives currentBalance
   * from scratch against transaction_date <= local_today.
   */
  @Cron("0 * * * *")
  async applyDueTransactionBalances(): Promise<void> {
    // RLS (task C2): fully cross-user -- timezone-bucketed bulk reads and a
    // single multi-user UPDATE, with no per-user isolation body. The whole job
    // runs under a system context.
    return withSystemContext(() =>
      this.applyDueTransactionBalancesWithinContext(),
    );
  }

  private async applyDueTransactionBalancesWithinContext(): Promise<void> {
    try {
      const userIdsByTz = await getUsersByEffectiveTimezone(this.dataSource);
      if (userIdsByTz.size === 0) return;

      let totalApplied = 0;

      for (const [tz, userIds] of userIdsByTz) {
        const today = todayInTimezone(tz);
        if (!today) {
          this.logger.warn(
            `Skipping ${userIds.length} user(s) with invalid timezone "${tz}"`,
          );
          continue;
        }

        // One read-modify-write block per timezone bucket: find due accounts,
        // recompute their balances, apply them in a single UPDATE.
        //
        // The recomputation writes absolute balances, so it must hold the
        // account rows from before it reads the ledger -- otherwise an
        // interactive transaction committing between the SELECT and the UPDATE
        // is overwritten by a total that never saw it (audit P4-005). Locking
        // in ascending id order keeps it deadlock-free against a transfer
        // touching two of the same accounts.
        const applied = await withScopedDb(this.dataSource, async (m) => {
          const accountRows: { account_id: string }[] = await m.query(
            `SELECT DISTINCT t.account_id
               FROM transactions t
               JOIN accounts a ON a.id = t.account_id
               WHERE a.user_id = ANY($1)
                 AND t.transaction_date BETWEEN ($2::date - $3::int) AND $2::date
                 AND ${LEDGER_MOVEMENT_PREDICATE}`,
            [userIds, today, DUE_BALANCE_CATCH_UP_DAYS],
          );

          if (accountRows.length === 0) return 0;

          // Each account's currency places ride along, so every comparison
          // and write rounds at that account's own precision.
          const balancesSql = `SELECT a.id as account_id,
                    a.current_balance,
                    COALESCE(a.opening_balance, 0) + COALESCE(SUM(t.amount), 0) as balance,
                    c.decimal_places
               FROM accounts a
               LEFT JOIN currencies c ON c.code = a.currency_code
               LEFT JOIN transactions t ON t.account_id = a.id
                 AND ${LEDGER_MOVEMENT_PREDICATE}
                 AND t.transaction_date <= $2
               WHERE a.id = ANY($1)
               GROUP BY a.id, a.opening_balance, a.current_balance, c.decimal_places`;
          const decimalsOf = (r: {
            decimal_places?: number | string | null;
          }): number => moneyDecimalsFor(placesOrNull(r.decimal_places));
          const differs = (r: {
            balance: string;
            current_balance: string;
            decimal_places?: number | string | null;
          }) =>
            roundMoney(Number(r.balance), decimalsOf(r)) !==
            roundMoney(Number(r.current_balance), decimalsOf(r));

          // Read-only first: the catch-up window reaches every account with a
          // ledger row in the last days, and almost all are already right.
          // Only an account whose stored balance differs is locked and written.
          const candidateIds = accountRows.map((r) => r.account_id);
          const candidateBalances: {
            account_id: string;
            balance: string;
            current_balance: string;
            decimal_places?: number | string | null;
          }[] = await m.query(balancesSql, [candidateIds, today]);
          const accountIds = candidateBalances
            .filter(differs)
            .map((r) => r.account_id);
          if (accountIds.length === 0) return 0;

          await lockAccountsForBalanceWrite(m, accountIds);

          // Re-read under the lock: the first read saw no lock, so a delta that
          // committed since is in this figure, not in the one above.
          const balances: {
            account_id: string;
            balance: string;
            decimal_places?: number | string | null;
          }[] = await m.query(balancesSql, [accountIds, today]);

          if (balances.length > 0) {
            // Apply all recomputed balances in a single statement instead of
            // one UPDATE per account.
            const valuesClause = balances
              .map((_, i) => `($${i * 2 + 1}::uuid, $${i * 2 + 2}::numeric)`)
              .join(", ");
            const params = balances.flatMap((row) => [
              row.account_id,
              roundMoney(Number(row.balance), decimalsOf(row)),
            ]);
            await m.query(
              `UPDATE accounts SET current_balance = v.balance
               FROM (VALUES ${valuesClause}) AS v(id, balance)
               WHERE accounts.id = v.id`,
              params,
            );
          }

          return balances.length;
        });

        totalApplied += applied;
      }

      if (totalApplied > 0) {
        this.logger.log(
          `Applied deferred balances for ${totalApplied} account(s)`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Failed to apply deferred transaction balances: ${(error as Error).message}`,
      );
    }
  }

  async reorderFavourites(userId: string, accountIds: string[]): Promise<void> {
    // Defensive: reject anything that isn't a proper array. An attacker could
    // submit {length: 1e100} and force an unbounded loop (CWE-834). The DTO
    // layer already validates this via @IsArray, but we re-check here so the
    // invariant is visible to static analysis.
    if (!Array.isArray(accountIds)) {
      throw new BadRequestException(
        tr(
          "errors.params.mustBeArray",
          'The value of "accountIds" must be an array',
          { param: "accountIds" },
        ),
      );
    }
    if (accountIds.length === 0) {
      return;
    }

    // Apply the new ordering in a single statement instead of one UPDATE per
    // account. favouriteSortOrder is the array index; ids are parameterized and
    // the user_id predicate keeps the update scoped to the caller's accounts.
    const valuesClause = accountIds
      .map((_, i) => `($${i + 1}::uuid, ${i})`)
      .join(", ");
    const userParam = `$${accountIds.length + 1}`;
    const sql = `UPDATE accounts SET favourite_sort_order = c.ord
       FROM (VALUES ${valuesClause}) AS c(id, ord)
       WHERE accounts.id = c.id AND accounts.user_id = ${userParam}`;
    await withScopedDb(this.dataSource, (m) =>
      m.query(sql, [...accountIds, userId]),
    );
  }
}

/**
 * Set an account's opening balance and move `current_balance` by exactly the
 * change, inside the caller's transaction.
 *
 * The opening balance is part of the balance, so a new one moves it by
 * `new - old`, both read under the balance-write lock, as one atomic delta.
 * The import path used to compute an absolute `current_balance` from an
 * account row read in an earlier transaction, rounded to 2dp: a posting that
 * committed in between was overwritten, and a file's 100.1234 was stored as
 * 100.12 (A26-M13). The import calls this; it lives here because this file is
 * the sanctioned writer of `current_balance`.
 */
export async function applyOpeningBalanceChange(
  m: EntityManager,
  userId: string,
  accountId: string,
  openingBalance: number,
): Promise<void> {
  await lockAccountsForBalanceWrite(m, [accountId], userId);
  const rows: {
    opening_balance: string | null;
    decimal_places?: number | string | null;
  }[] = await m.query(
    `SELECT a.opening_balance, c.decimal_places
       FROM accounts a
       LEFT JOIN currencies c ON c.code = a.currency_code
      WHERE a.id = $1 AND a.user_id = $2`,
    [accountId, userId],
  );
  if (rows.length === 0) return;
  // The opening balance and the move it makes are in the account's currency,
  // rounded at its precision; the stored balance is already at it, so the
  // sum needs no rounding of its own.
  const decimals = moneyDecimalsFor(placesOrNull(rows[0].decimal_places));
  const newOpening = roundMoney(openingBalance, decimals);
  const delta = roundMoney(
    newOpening - Number(rows[0].opening_balance ?? 0),
    decimals,
  );
  await m.query(
    `UPDATE accounts
        SET opening_balance = $3,
            current_balance = CAST(current_balance AS numeric) + $4
      WHERE id = $1 AND user_id = $2`,
    [accountId, userId, newOpening, delta],
  );
}
