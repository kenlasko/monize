import { InvestmentAction } from "../securities/entities/investment-transaction.entity";
import { ACCRUED_INTEREST_ACTIONS } from "../securities/accrued-interest.util";
import {
  baseInvestmentAction,
  CASH_INCOME_ACTIONS,
  REINVESTED_INCOME_ACTIONS,
} from "../securities/investment-replay.util";

/**
 * The one server query that turns an investment transaction's categories into
 * category amounts (`docs/specs/investment-charges.md` section 9,
 * INV-CHARGE-005).
 *
 * A **posting** is one row of it:
 *
 * - one per charge line that holds a category, posting `-amount` (money out);
 * - one per income action that holds an income category, posting `+gross`:
 *   `total_amount + commission` for a cash distribution, the reinvested
 *   amount (`reinvestedIncomeAmount`) for a reinvestment.
 *
 * A VOID row posts nothing (spec 6.7): it is filtered here, so no consumer can
 * forget it. An uncategorized line or distribution posts nothing either, and
 * is never an "Uncategorized" bucket (spec section 12).
 *
 * The columns are named as a `transactions` row's are, so a consumer reads a
 * posting through the same expressions it reads a ledger row through
 * (`rateBasisColumnsSql(param, "p")`, `TO_CHAR(p.transaction_date, ...)`):
 *
 * | Column | Value |
 * | --- | --- |
 * | `id` | the charge line's id, or the investment row's for an income posting |
 * | `investment_transaction_id` | the owning row; the redemption, for its accrued interest |
 * | `charge_id` | the line, `NULL` for an income posting |
 * | `user_id` | the row's owner |
 * | `account_id` | where the cash moved: the linked cash row's account, the split parent's for an embedded row, the row's own account for a row with no cash effect |
 * | `transaction_date` | the investment row's date |
 * | `category_id` | the line's category, or the income category |
 * | `amount` | signed, in `currency_code` |
 * | `currency_code` | the settlement currency, or the security's for a row with no cash effect or a cross-currency row with no positive rate |
 * | `original_currency_code`, `exchange_rate` | the row's own rate, as a ledger row carries one (INV-FX-002), so a report in the security's currency converts back at it |
 * | `basis_charge` | `true` for a charge on a BUY, SELL, REINVEST or RETURN_OF_CAPITAL: also inside a basis or a gain (spec section 10) |
 * | `posting_kind` | `FEE`, `TAX` or `INCOME` |
 * | `action`, `security_id`, `memo` | what a drill-down shows; `memo` is the line's memo, or the row's description for income |
 * | `status` | the investment row's status, never VOID here |
 *
 * Currency (spec 9.2): a row with a cash effect converts each posting at its
 * own `exchange_rate` (a redemption's accrued interest at the redemption's),
 * the rate that converted its cash row, rounded at the
 * settlement currency's money places (`moneyDecimalsFor`'s rule spelled in
 * SQL). A reinvestment has no cash effect and no rate worth the name, so its
 * postings stay in the security's currency and the consumer converts them on
 * the row's date as it converts any row of that currency.
 *
 * Composition (spec 9.3): a category consumer reads the ledger filtered by
 * `investmentExclusionSql` UNION ALL these postings. The ledger branch drops
 * every linked cash row by linkage and the postings branch reads only
 * investment rows, so no money is in both. The brokerage-sleeve predicate is
 * NOT applied to a posting: a reinvestment's account is the brokerage sleeve,
 * and a posting is not a sleeve row.
 *
 * The fragment has no bound parameters: a consumer filters `p.user_id`,
 * `p.transaction_date`, `p.account_id` and `p.category_id` in its own WHERE,
 * with its own placeholders. Use it as `FROM ${investmentCategoryPostingsSql()} p`.
 */
export function investmentCategoryPostingsSql(): string {
  return `(
    ${chargePostingsSelect()}
    UNION ALL
    ${incomePostingsSelect()}
  )`;
}

/** The actions whose charges are also inside a basis or a gain (spec 10). */
const BASIS_CHARGE_BASES: ReadonlySet<string> = new Set([
  InvestmentAction.BUY,
  InvestmentAction.SELL,
  InvestmentAction.REINVEST,
  InvestmentAction.RETURN_OF_CAPITAL,
]);

/** Every action whose base is a basis-charge base, refinements included. */
export const BASIS_CHARGE_ACTIONS: readonly InvestmentAction[] = Object.values(
  InvestmentAction,
).filter((action) => BASIS_CHARGE_BASES.has(baseInvestmentAction(action)));

/** A list of enum literals for an `IN (...)`; enum values, never user input. */
function actionList(actions: readonly string[]): string {
  return actions.map((action) => `'${action}'`).join(", ");
}

/**
 * The joins and derived columns both branches share. `it` is the investment
 * row; the settlement row is its linked cash row or, for an embedded line, the
 * split's parent. A redemption's accrued-interest companion
 * (`isAccruedInterestCompanion`) owns no cash row: the redemption's one cash
 * row carries its interest (INV-REDEEM-001), so it settles there.
 */
const SETTLEMENT_JOINS = `
      LEFT JOIN investment_transactions icp_redemption
        ON icp_redemption.id = it.linked_transaction_id
        AND it.action::text = '${InvestmentAction.INTEREST}'
        AND it.transaction_id IS NULL
        AND icp_redemption.action::text IN (${actionList([...ACCRUED_INTEREST_ACTIONS])})
      LEFT JOIN transactions icp_cash
        ON icp_cash.id = COALESCE(it.transaction_id, icp_redemption.transaction_id)
      LEFT JOIN transaction_splits icp_split ON icp_split.id = it.transaction_split_id
      LEFT JOIN transactions icp_parent ON icp_parent.id = icp_split.transaction_id
      LEFT JOIN securities icp_sec ON icp_sec.id = it.security_id
      LEFT JOIN accounts icp_own ON icp_own.id = it.account_id`;

/**
 * The investment transaction a posting belongs to. A companion is part of its
 * redemption, one event the companion cannot be edited apart from, so its
 * interest is the redemption's: counted once with it, opened as it, and
 * carrying its cash row's payee and tags.
 */
const OWNING_ROW = "COALESCE(icp_redemption.id, it.id)";

/**
 * The rate the row settled at: its own, and for a companion the redemption's,
 * since one event settles at one rate (INV-FX-002).
 */
const ROW_RATE = "COALESCE(icp_redemption.exchange_rate, it.exchange_rate)";

/** Whether the row moved cash: a linked row exists and it is no reinvestment. */
const HAS_CASH = `(it.action::text NOT IN (${actionList(REINVESTED_INCOME_ACTIONS)})
        AND COALESCE(icp_cash.id, icp_parent.id) IS NOT NULL)`;

const SECURITY_CURRENCY =
  "COALESCE(icp_sec.currency_code, icp_own.currency_code)";
const SETTLEMENT_CURRENCY =
  "COALESCE(icp_cash.currency_code, icp_parent.currency_code)";

/**
 * Whether the posting settles at the row's own rate: the row moved cash in a
 * currency other than the security's and stores a positive rate. A row that
 * moved cash in the security's own currency needs no rate at all, whatever
 * the column holds (an import can leave a 0 there).
 */
const CONVERTS_AT_OWN_RATE = `(${HAS_CASH}
        AND ${SECURITY_CURRENCY} IS DISTINCT FROM ${SETTLEMENT_CURRENCY}
        AND ${ROW_RATE} > 0)`;

/** Whether the posting is in the settlement currency. */
const IN_SETTLEMENT_CURRENCY = `(${HAS_CASH}
        AND (${SECURITY_CURRENCY} IS NOT DISTINCT FROM ${SETTLEMENT_CURRENCY}
             OR ${ROW_RATE} > 0))`;

/**
 * The currency a posting's amount is in: the settlement currency when the
 * row moved cash and the amount reaches it (the same currency, or the row's
 * own positive rate); otherwise the security's. A cross-currency row that
 * stores no positive rate (spec section 12) therefore posts its amount in the
 * security's currency, and the consumer converts it as it converts any row of
 * that currency on that date: at the market rate, or not at all, in which
 * case the figure is withheld with the missing pair named. It is never
 * dropped and never counted as zero.
 */
const POSTING_CURRENCY = `CASE WHEN ${IN_SETTLEMENT_CURRENCY} THEN ${SETTLEMENT_CURRENCY} ELSE ${SECURITY_CURRENCY} END`;

/** `moneyDecimalsFor` of the posting's currency: 4 for every fiat, up to 8. */
const POSTING_PLACES = `GREATEST(4, LEAST(8, COALESCE(
        (SELECT icp_cur.decimal_places FROM currencies icp_cur WHERE icp_cur.code = ${POSTING_CURRENCY}),
        2)))`;

/**
 * `native` (signed, in the security's currency) in the posting's currency:
 * at the row's own rate when it converts at one, unchanged otherwise.
 */
function postingAmount(native: string): string {
  return `CASE
        WHEN ${CONVERTS_AT_OWN_RATE} THEN ROUND(${native} * ${ROW_RATE}, ${POSTING_PLACES})
        ELSE ROUND(${native}, ${POSTING_PLACES})
      END`;
}

/** The row's own rate, as `ownRateSql` reads it off a ledger row. */
const ORIGINAL_CURRENCY = `CASE
        WHEN ${CONVERTS_AT_OWN_RATE} THEN ${SECURITY_CURRENCY}
      END`;
const EXCHANGE_RATE = `CASE
        WHEN ${CONVERTS_AT_OWN_RATE} THEN ${ROW_RATE}
        ELSE 1
      END`;

function sharedColumns(): string {
  return `it.user_id,
      COALESCE(icp_cash.account_id, icp_parent.account_id, it.account_id) AS account_id,
      it.transaction_date,
      ${POSTING_CURRENCY} AS currency_code,
      ${ORIGINAL_CURRENCY} AS original_currency_code,
      ${EXCHANGE_RATE} AS exchange_rate,
      it.action::text AS action,
      it.security_id,
      it.status::text AS status`;
}

function chargePostingsSelect(): string {
  return `SELECT
      icp_line.id,
      ${OWNING_ROW} AS investment_transaction_id,
      icp_line.id AS charge_id,
      icp_line.category_id,
      ${postingAmount("-icp_line.amount")} AS amount,
      (it.action::text IN (${actionList(BASIS_CHARGE_ACTIONS)})) AS basis_charge,
      icp_line.kind::text AS posting_kind,
      icp_line.memo::text AS memo,
      ${sharedColumns()}
    FROM investment_transaction_charges icp_line
      JOIN investment_transactions it ON it.id = icp_line.investment_transaction_id
      ${SETTLEMENT_JOINS}
    WHERE icp_line.category_id IS NOT NULL
      AND it.status != 'VOID'`;
}

/**
 * The gross a row records as income, signed positive, in the security's
 * currency; `NULL` when it records none. `investmentIncomeAmount` in SQL: a
 * cash distribution's `total_amount + commission`; a reinvestment's stored
 * total when it has one, otherwise `quantity x price + commission`
 * (`acquisitionCost` without a rate), and nothing when it has neither a total
 * nor a price (spec section 12).
 */
const INCOME_GROSS = `CASE
        WHEN it.action::text IN (${actionList(CASH_INCOME_ACTIONS)})
          THEN it.total_amount + COALESCE(it.commission, 0)
        WHEN it.action::text IN (${actionList(REINVESTED_INCOME_ACTIONS)}) THEN
          CASE
            WHEN it.total_amount IS NOT NULL AND it.total_amount <> 0 THEN ABS(it.total_amount)
            WHEN it.price > 0 THEN COALESCE(it.quantity, 0) * it.price + COALESCE(it.commission, 0)
          END
      END`;

function incomePostingsSelect(): string {
  return `SELECT
      it.id,
      ${OWNING_ROW} AS investment_transaction_id,
      NULL::uuid AS charge_id,
      it.income_category_id AS category_id,
      ${postingAmount("icp_gross.gross")} AS amount,
      false AS basis_charge,
      'INCOME'::text AS posting_kind,
      it.description::text AS memo,
      ${sharedColumns()}
    FROM investment_transactions it
      CROSS JOIN LATERAL (SELECT ${INCOME_GROSS} AS gross) icp_gross
      ${SETTLEMENT_JOINS}
    WHERE it.income_category_id IS NOT NULL
      AND it.status != 'VOID'
      AND icp_gross.gross IS NOT NULL`;
}

/**
 * The filters a consumer applies to a posting, as it applies them to a ledger
 * row (spec 9.3): the owner, the date window, the accounts. Each value is the
 * consumer's own placeholder (`"$1"`) or a named one (`":userId"`), so the
 * postings branch shares the ledger branch's parameters.
 */
export interface PostingFilter {
  /** The owner. */
  readonly user: string;
  /** Inclusive lower bound on `transaction_date`. */
  readonly from?: string;
  /** Inclusive upper bound on `transaction_date`. */
  readonly to?: string;
  /** A `uuid[]` the posting's account must be in (a report's account filter). */
  readonly accountIds?: string;
  /** A `uuid[]` the posting's account must not be in (a budget's exclusions). */
  readonly excludedAccountIds?: string;
}

/** The `WHERE` conjunction of {@link PostingFilter} over alias `p`. */
export function postingFilterSql(alias: string, filter: PostingFilter): string {
  const clauses = [`${alias}.user_id = ${filter.user}`];
  if (filter.from) {
    clauses.push(`${alias}.transaction_date >= ${filter.from}`);
  }
  if (filter.to) clauses.push(`${alias}.transaction_date <= ${filter.to}`);
  if (filter.accountIds) {
    clauses.push(`${alias}.account_id = ANY(${filter.accountIds}::uuid[])`);
  }
  if (filter.excludedAccountIds) {
    clauses.push(
      `NOT (${alias}.account_id = ANY(${filter.excludedAccountIds}::uuid[]))`,
    );
  }
  return clauses.join("\n        AND ");
}

/**
 * The column a postings branch adds for the double view of spec section 10:
 * the part of its amount that is a charge also inside a cost basis or a
 * realized gain, signed as spending (positive). A ledger branch beside it
 * selects {@link NO_TRADING_CHARGES_SQL} under the same name.
 */
export const TRADING_CHARGES_SQL =
  "SUM(-p.amount) FILTER (WHERE p.basis_charge) AS trading_charges";

/** {@link TRADING_CHARGES_SQL}'s column on a ledger branch: none. */
export const NO_TRADING_CHARGES_SQL = "NULL::numeric AS trading_charges";
