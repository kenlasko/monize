import { EntityManager, SelectQueryBuilder } from "typeorm";
import { Transaction } from "../transactions/entities/transaction.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import { preferredCurrency } from "../common/default-currency.util";
import { FIAT_MONEY_DECIMALS, roundMoney } from "../common/round.util";
import { FxAggregate } from "../common/fx-aggregate";
import { RateIndexQuery } from "../common/time-series/rate-index.util";
import {
  loadCurrencyPlacesForRead,
  moneyDecimalsForCode,
} from "../common/currency-places.util";
import {
  convertRatePartAggregates,
  convertRateParts,
  foldRateParts,
  RatePartRow,
  splitByRateBasis,
} from "./rate-basis-parts";

/** One account's row of a detail page's per-account breakdown. */
export interface AccountTotalsRow {
  accountId: string;
  accountName: string;
  accountType: string;
  currencyCode: string;
  transactionCount: number;
  /** In the account's currency, rounded at its precision. */
  total: number;
  lastTransactionDate: string | null;
  /** The reader's reporting currency, which `convertedTotal` is in. */
  convertedCurrency: string;
  /** `total` at each part's own rate or date; null without one. */
  convertedTotal: number | null;
  /**
   * The provisional transfer legs (`amountIsProvisional`, an imported
   * estimate) inside `total`, and so inside `convertedTotal`, which is null
   * rather than partial while a part has no rate.
   */
  provisionalCount: number;
}

/**
 * {@link AccountTotalsRow} of a breakdown that reads parts beside the ledger
 * (`readMoreParts`): `total` is `null` while a part in a currency other than
 * its account's has no rate into the account's currency on its own day, as
 * `convertedTotal` is while a part has none into the reporting currency.
 */
export type AccountTotalsWithPartsRow = Omit<AccountTotalsRow, "total"> & {
  total: number | null;
};

/**
 * The per-account totals of `scope`, most transactions first, with each one's
 * figure in the reader's reporting currency beside it, for a detail page that
 * ranks accounts of several currencies.
 *
 * `scope` is a query over the page's transactions, aliased `t` and joined to
 * `account`, with no select of its own. The one read splits a foreign
 * account's rows by day and own rate ({@link splitByRateBasis}), so each part
 * converts at the rate it settled at or the market rate on its own date rather
 * than the whole lifetime total at today's rate (issue #2106), and the native
 * totals fold the parts back together; the rows are not read a second time
 * (issue #2130). `countExpr` counts the scope's transactions; `convertedTotal`
 * is `null` while a part has no admissible rate. The reporting currency is
 * read on `m`, inside the caller's transaction.
 */
export function readAccountTotalsInReportingCurrency(
  m: EntityManager,
  userId: string,
  scope: SelectQueryBuilder<Transaction>,
  amountExpr: string,
  countExpr: string,
): Promise<AccountTotalsRow[]>;
export function readAccountTotalsInReportingCurrency(
  m: EntityManager,
  userId: string,
  scope: SelectQueryBuilder<Transaction>,
  amountExpr: string,
  countExpr: string,
  /**
   * Parts read beside `scope`'s, in its shape (`accountId`, `accountName`,
   * `accountType`, `currencyCode`, `transactionCount`, `total`,
   * `provisionalCount`, `lastTransactionDate` and the `fx_*` columns of
   * {@link splitByRateBasis}): the category page's investment postings
   * (`docs/specs/investment-charges.md` section 9.4), which are no
   * `transactions` row. A part whose `total` is in a currency other than its
   * account's (a reinvestment's posting in the security's currency) names
   * that currency `currencyCode` and the account's `accountCurrency`, and
   * carries its `fx_*` columns whenever either currency is not the reporting
   * one: it counts in the account's `total` at the rate on its own day
   * ({@link partsInAccountCurrency}), and in `convertedTotal` from its own
   * currency, never through the account's.
   */
  readMoreParts: (
    reportingCurrency: string,
  ) => Promise<Record<string, unknown>[]>,
): Promise<AccountTotalsWithPartsRow[]>;
export async function readAccountTotalsInReportingCurrency(
  m: EntityManager,
  userId: string,
  scope: SelectQueryBuilder<Transaction>,
  amountExpr: string,
  countExpr: string,
  readMoreParts?: (
    reportingCurrency: string,
  ) => Promise<Record<string, unknown>[]>,
): Promise<AccountTotalsWithPartsRow[]> {
  const reportingCurrency = preferredCurrency(
    await m.getRepository(UserPreference).findOne({ where: { userId } }),
  );
  scope
    .select("account.id", "accountId")
    .addSelect("account.name", "accountName")
    .addSelect("account.account_type", "accountType")
    .addSelect("account.currency_code", "currencyCode")
    .addSelect(countExpr, "transactionCount")
    .addSelect(`SUM(${amountExpr})`, "total")
    // Whole rows only: a split's lines are never provisional, so a leg lies
    // in one part and the parts' counts add up.
    .addSelect(
      "COUNT(DISTINCT t.id) FILTER (WHERE t.amount_is_provisional = true)",
      "provisionalCount",
    )
    // Formatted in Postgres so the day never shifts through a time zone.
    .addSelect(
      "TO_CHAR(MAX(t.transaction_date), 'YYYY-MM-DD')",
      "lastTransactionDate",
    )
    .groupBy("account.id")
    .addGroupBy("account.name")
    .addGroupBy("account.account_type")
    .addGroupBy("account.currency_code");
  splitByRateBasis(
    scope,
    {
      currency: "account.currency_code",
      date: "t.transaction_date",
      originalCurrency: "t.original_currency_code",
      exchangeRate: "t.exchange_rate",
      // A payee's or category's transfer legs count here, as they do in the
      // summary the same page reads.
      transferLegs: { transactionAlias: "t" },
    },
    reportingCurrency,
  );
  const parts: RatePartRow[] = [
    ...(await scope.getRawMany()),
    ...(readMoreParts ? await readMoreParts(reportingCurrency) : []),
  ];
  if (parts.length === 0) return [];

  const query: RateIndexQuery = (sql, params) => m.query(sql, params);
  const keyOf = (row: RatePartRow) => String(row.accountId);
  const places = await loadCurrencyPlacesForRead(m, [
    ...new Set(parts.map(accountCurrencyOf)),
  ]);
  const provisionalCounts = new Map<string, number>();
  for (const part of parts) {
    const key = keyOf(part);
    provisionalCounts.set(
      key,
      (provisionalCounts.get(key) ?? 0) + (Number(part.provisionalCount) || 0),
    );
  }
  const { nativeParts, unknownAccounts } = await partsInAccountCurrency(
    query,
    parts,
    keyOf,
    places,
  );
  const accounts = foldRateParts(nativeParts, keyOf, {
    sums: ["total"],
    count: "transactionCount",
    latest: "lastTransactionDate",
  }).sort((a, b) => b.count - a.count);
  const converted = await convertedTotals(
    query,
    parts,
    reportingCurrency,
    keyOf,
  );
  return accounts.map((account) => {
    const currencyCode = String(account.first.currencyCode);
    const total = unknownAccounts.has(account.key)
      ? null
      : roundMoney(
          account.sums.total,
          moneyDecimalsForCode(places, currencyCode),
        );
    return {
      accountId: account.key,
      accountName: account.first.accountName,
      accountType: account.first.accountType,
      currencyCode,
      transactionCount: account.count,
      total,
      lastTransactionDate: account.latest,
      convertedCurrency: reportingCurrency,
      convertedTotal:
        currencyCode === reportingCurrency
          ? total
          : (converted.get(account.key) ?? null),
      provisionalCount: provisionalCounts.get(account.key) ?? 0,
    };
  });
}

/** The currency of the account a part belongs to. */
function accountCurrencyOf(part: RatePartRow): string {
  return String(part.accountCurrency ?? part.currencyCode);
}

/**
 * `parts` with each one in its account's currency: a part already in it as it
 * is, and a part in another currency (a reinvestment's posting in the
 * security's currency, INV-CHARGE-005) at the rate it settled at where that
 * reaches the account's currency, else at the market rate on its own day
 * (`fx_day`). A part with no such rate is counted as zero in `nativeParts` and
 * its account is in `unknownAccounts`, whose `total` is then withheld rather
 * than read as the smaller figure.
 */
async function partsInAccountCurrency(
  query: RateIndexQuery,
  parts: readonly RatePartRow[],
  keyOf: (row: RatePartRow) => string,
  places: ReadonlyMap<string, number>,
): Promise<{ nativeParts: RatePartRow[]; unknownAccounts: Set<string> }> {
  const foreignByTarget = new Map<string, number[]>();
  parts.forEach((part, index) => {
    const target = accountCurrencyOf(part);
    if (String(part.currencyCode) === target) return;
    foreignByTarget.set(target, [
      ...(foreignByTarget.get(target) ?? []),
      index,
    ]);
  });
  const inAccountCurrency = new Map<number, number | null>();
  for (const [target, indexes] of foreignByTarget) {
    const figures = await convertRateParts(
      query,
      indexes.map((index) => ({ ...parts[index], fx_part: String(index) })),
      target,
      (row) => String(row.fx_part),
      { sums: ["total"], currency: "currencyCode" },
      moneyDecimalsForCode(places, target),
    );
    for (const index of indexes) {
      inAccountCurrency.set(index, figures.get(String(index))?.total ?? null);
    }
  }
  const unknownAccounts = new Set<string>();
  const nativeParts = parts.map((part, index) => {
    if (!inAccountCurrency.has(index)) return part;
    const total = inAccountCurrency.get(index) ?? null;
    if (total === null) unknownAccounts.add(keyOf(part));
    return {
      ...part,
      currencyCode: accountCurrencyOf(part),
      total: total ?? 0,
    };
  });
  return { nativeParts, unknownAccounts };
}

/**
 * Each account's figure in the reporting currency from its parts, each part
 * from its own currency: at the rate it settled at or the market rate on its
 * own day, and a part already in the reporting currency as it is, whatever
 * its account's currency. `null` while a part has no admissible rate. Read at
 * four places: a detail page's breakdown, not a report figure, as the page's
 * own totals are.
 */
async function convertedTotals(
  query: RateIndexQuery,
  parts: readonly RatePartRow[],
  reporting: string,
  keyOf: (row: RatePartRow) => string,
): Promise<Map<string, number | null>> {
  const aggregates = await convertRatePartAggregates(
    query,
    parts,
    reporting,
    keyOf,
    { sums: ["total"], currency: "currencyCode" },
  );
  const sums = new Map<string, FxAggregate | null>(
    [...aggregates].map(([key, figures]) => [key, figures.total ?? null]),
  );
  for (const part of parts) {
    if (part.currencyCode !== reporting) continue;
    const key = keyOf(part);
    const held = sums.get(key);
    // A part with no rate has already made the figure unknown.
    if (held === null) continue;
    const sum = held ?? new FxAggregate();
    sum.addConverted(Number(part.total) || 0);
    sums.set(key, sum);
  }
  return new Map(
    [...sums].map(([key, sum]) => [
      key,
      sum === null ? null : sum.knownSubtotalAt(FIAT_MONEY_DECIMALS),
    ]),
  );
}
