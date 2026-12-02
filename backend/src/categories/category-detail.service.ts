import { Injectable } from "@nestjs/common";
import { Brackets, DataSource, EntityManager } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { roundMoney } from "../common/round.util";
import {
  loadCurrencyPlacesForRead,
  moneyDecimalsForCode,
} from "../common/currency-places.util";
import { getAllCategoryIdsWithChildren } from "../common/category-tree.util";
import { restrictToAccountScope } from "../delegation/delegate-account-scope.util";
import { Account } from "../accounts/entities/account.entity";
import { readAccountTotalsInReportingCurrency } from "../built-in-reports/account-breakdown-fx";
import { Transaction } from "../transactions/entities/transaction.entity";
import { investmentLinkedTransactionExclusion } from "../common/investment-filter.util";
import { investmentCategoryPostingsSql } from "../common/investment-category-postings";
import { Payee } from "../payees/entities/payee.entity";
import { Category } from "./entities/category.entity";
import { CategoriesService } from "./categories.service";
import {
  CategoryAccountBreakdownRow,
  CategoryDetailDto,
  CategoryDetailStats,
  CategoryLargestTransaction,
} from "./dto/category-detail.dto";

/**
 * The transaction scope every figure in this service is computed over: real
 * rows only. Void transactions never happened, and a split parent's amount is
 * carried by the parent row itself (children are excluded so nothing counts
 * twice). This mirrors the analytics service's scope, so the counts here agree
 * with the summary and grouped-totals endpoints the detail page also calls.
 */
function realTransactionScope(
  qb: ReturnType<EntityManager["createQueryBuilder"]>,
) {
  return qb
    .andWhere("t.status != 'VOID'")
    .andWhere("t.parent_transaction_id IS NULL");
}

/**
 * A DATE column selected as `yyyy-MM-dd` text.
 *
 * Raw selects bypass the entity's date transformer, so a DATE arrives as
 * whatever the driver's type parser makes of it -- a JS `Date` unless the
 * process happens to have installed the string parser `main.ts` sets. Formatting
 * in Postgres makes the column text for every caller, which is what the DTO
 * promises, and keeps the day from shifting through a timezone on the way out.
 */
function dateText(expression: string): string {
  return `TO_CHAR(${expression}, 'YYYY-MM-DD')`;
}

/**
 * The facts the category detail page needs that no generic analytics endpoint
 * can produce: lifetime first/last dates, the per-account breakdown, the
 * largest transaction, and the category's own housekeeping counts.
 *
 * Deliberately identity-and-facts only. Spending over time, payee breakdowns
 * and subcategory shares all come from the transactions analytics endpoints,
 * which already accept a category filter -- recomputing any of that here would
 * let this page drift from the register and the reports. Currency conversion
 * is likewise absent on purpose: every amount is in the currency of the row it
 * came from, and the client owns display currency.
 *
 * Every figure covers the whole subtree, because that is what every analytics
 * endpoint and the register do with a category filter (descendant expansion via
 * getAllCategoryIdsWithChildren) -- a "Transactions: 412" card must agree with
 * the register the View Transactions button opens. A transaction counts when
 * its own category matches or any of its split lines does, and its money
 * contribution is the matching split's amount when the match came from a split.
 *
 * The "transfer"/"uncategorized" pseudo-ids the analytics endpoints accept can
 * never reach this service: the controller's ParseUUIDPipe rejects them. And
 * `Account.assetCategoryId` points at an ordinary user category, so no special
 * exclusion exists or is needed here.
 *
 * `accountScope` narrows every transaction figure to those accounts (an acting
 * delegate's READ grants, from `delegateReadableAccountScope`); `undefined`
 * means the whole ledger, and an empty scope yields no transactions.
 */
@Injectable()
export class CategoryDetailService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly categoriesService: CategoriesService,
  ) {}

  async getDetail(
    userId: string,
    categoryId: string,
    accountScope?: readonly string[],
  ): Promise<CategoryDetailDto> {
    // Validates ownership and existence (localized 404), loads children and
    // the effective (possibly inherited) colour.
    const category = await this.categoriesService.findOne(userId, categoryId);

    return withScopedDb(this.dataSource, async (m) => {
      const subtreeIds = await getAllCategoryIdsWithChildren(
        m.getRepository(Category),
        userId,
        [categoryId],
      );

      const stats = await this.getStats(
        m,
        userId,
        subtreeIds,
        category,
        accountScope,
      );
      const accounts = await this.getAccountBreakdown(
        m,
        userId,
        subtreeIds,
        accountScope,
      );
      const largestTransaction = await this.getLargestTransaction(
        m,
        userId,
        subtreeIds,
        accountScope,
      );
      const defaultCategoryForPayees = await this.getDefaultCategoryPayees(
        m,
        userId,
        categoryId,
      );

      return {
        category,
        stats,
        accounts,
        largestTransaction,
        defaultCategoryForPayees,
      };
    });
  }

  /**
   * Base query for every subtree figure: real transactions joined to their
   * split lines, kept when the transaction's own category or a split line's
   * category is in the subtree. A split's transfer line counts only when it
   * holds a category of the subtree itself, exactly as a whole transfer leg
   * holding it does (docs/specs/transfer-categories.md section 9,
   * INV-REPORT-006); a transfer line holding none, or another, never rides in
   * on its parent's match.
   *
   * The join can yield several rows per transaction (one per matching split),
   * so counts must use COUNT(DISTINCT t.id) while sums take the per-row
   * COALESCE(split.amount, t.amount) -- for a split parent the matching
   * splits' amounts are the category's share; the parent's own amount would
   * include other categories' money.
   */
  private subtreeTransactionQuery(
    m: EntityManager,
    userId: string,
    subtreeIds: string[],
    accountScope: readonly string[] | undefined,
  ) {
    const scoped = realTransactionScope(
      m
        .createQueryBuilder(Transaction, "t")
        .leftJoin("t.splits", "split")
        .where("t.user_id = :userId", { userId })
        // A generated investment cash row is no category's row, whatever an
        // import stored on it: the investment row's own categories are the
        // postings read beside this (spec 9.3, INV-REPORT-001).
        .andWhere(investmentLinkedTransactionExclusion("t"))
        .andWhere(
          new Brackets((qb) => {
            qb.where("split.id IS NULL")
              .orWhere("split.transfer_account_id IS NULL")
              .orWhere("split.category_id IN (:...subtreeIds)", {
                subtreeIds,
              });
          }),
        )
        .andWhere(
          new Brackets((qb) => {
            qb.where("t.category_id IN (:...subtreeIds)", {
              subtreeIds,
            }).orWhere("split.category_id IN (:...subtreeIds)", {
              subtreeIds,
            });
          }),
        ),
    );
    return restrictToAccountScope(scoped, "t.account_id", accountScope);
  }

  /**
   * The subtree's investment category postings
   * (`docs/specs/investment-charges.md` section 9.4): the categorized charges
   * and distributions of investment transactions, filtered by the same
   * owner, subtree and account scope as the ledger rows. `select` names the
   * columns over alias `p` (and `a`, the posting's account), `tail` adds a
   * `GROUP BY` or an `ORDER BY`.
   */
  private async readPostings<T>(
    m: EntityManager,
    userId: string,
    subtreeIds: string[],
    accountScope: readonly string[] | undefined,
    select: string,
    tail = "",
    extraParams: unknown[] = [],
  ): Promise<T[]> {
    if (accountScope !== undefined && accountScope.length === 0) return [];
    const params: unknown[] = [userId, subtreeIds, ...extraParams];
    let scopeClause = "";
    if (accountScope !== undefined) {
      params.push([...accountScope]);
      scopeClause = `AND p.account_id = ANY($${params.length}::uuid[])`;
    }
    return m.query(
      `SELECT ${select}
         FROM ${investmentCategoryPostingsSql()} p
         JOIN accounts a ON a.id = p.account_id
        WHERE p.user_id = $1
          AND p.category_id = ANY($2::uuid[])
          ${scopeClause}
        ${tail}`,
      params,
    );
  }

  private async getStats(
    m: EntityManager,
    userId: string,
    subtreeIds: string[],
    category: Category & { children?: Category[] },
    accountScope: readonly string[] | undefined,
  ): Promise<CategoryDetailStats> {
    const row = await this.subtreeTransactionQuery(
      m,
      userId,
      subtreeIds,
      accountScope,
    )
      .select("COUNT(DISTINCT t.id)", "count")
      .addSelect(dateText("MIN(t.transaction_date)"), "first")
      .addSelect(dateText("MAX(t.transaction_date)"), "last")
      .addSelect("COUNT(DISTINCT t.payee_id)", "payeeCount")
      .getRawOne<{
        count: string;
        first: string | null;
        last: string | null;
        payeeCount: string;
      }>();

    // One investment transaction is one transaction, however many of its
    // lines reach the subtree. A posting has no payee.
    const [postings] = await this.readPostings<{
      count: string;
      first: string | null;
      last: string | null;
    }>(
      m,
      userId,
      subtreeIds,
      accountScope,
      `COUNT(DISTINCT p.investment_transaction_id) AS count,
       ${dateText("MIN(p.transaction_date)")} AS first,
       ${dateText("MAX(p.transaction_date)")} AS last`,
    );
    const days = (values: (string | null | undefined)[]) =>
      values.filter((day): day is string => typeof day === "string").sort();
    const firsts = days([row?.first, postings?.first]);
    const lasts = days([row?.last, postings?.last]);

    return {
      transactionCount:
        parseInt(row?.count ?? "0", 10) + parseInt(postings?.count ?? "0", 10),
      firstTransactionDate: firsts[0] ?? null,
      lastTransactionDate: lasts[lasts.length - 1] ?? null,
      payeeCount: parseInt(row?.payeeCount ?? "0", 10),
      subcategoryCount: category.children?.length ?? 0,
    };
  }

  private async getAccountBreakdown(
    m: EntityManager,
    userId: string,
    subtreeIds: string[],
    accountScope: readonly string[] | undefined,
  ): Promise<CategoryAccountBreakdownRow[]> {
    return readAccountTotalsInReportingCurrency(
      m,
      userId,
      this.subtreeTransactionQuery(
        m,
        userId,
        subtreeIds,
        accountScope,
      ).innerJoin(Account, "account", "account.id = t.account_id"),
      "COALESCE(split.amount, t.amount)",
      "COUNT(DISTINCT t.id)",
      // A posting in its account's currency, split as the ledger rows are. A
      // reinvestment's posting in a security currency other than its
      // account's has no account-currency figure to add to and is left out of
      // this breakdown; the stats above count it.
      (reporting) =>
        this.readPostings(
          m,
          userId,
          subtreeIds,
          accountScope,
          `a.id AS "accountId", a.name AS "accountName",
           a.account_type AS "accountType", a.currency_code AS "currencyCode",
           COUNT(DISTINCT p.investment_transaction_id) AS "transactionCount",
           SUM(p.amount) AS total, 0 AS "provisionalCount",
           ${dateText("MAX(p.transaction_date)")} AS "lastTransactionDate",
           CASE WHEN a.currency_code <> $3 THEN ${dateText("p.transaction_date")} END AS fx_day,
           CASE WHEN a.currency_code <> $3 THEN p.original_currency_code END AS fx_original_currency,
           CASE WHEN a.currency_code <> $3 THEN p.exchange_rate END AS fx_exchange_rate,
           NULL AS fx_transfer_rate`,
          `AND p.currency_code = a.currency_code
           GROUP BY a.id, a.name, a.account_type, a.currency_code,
                    fx_day, fx_original_currency, fx_exchange_rate`,
          [reporting],
        ),
    );
  }

  private async getLargestTransaction(
    m: EntityManager,
    userId: string,
    subtreeIds: string[],
    accountScope: readonly string[] | undefined,
  ): Promise<CategoryLargestTransaction | null> {
    const row = await this.subtreeTransactionQuery(
      m,
      userId,
      subtreeIds,
      accountScope,
    )
      .innerJoin(Account, "account", "account.id = t.account_id")
      .leftJoin(Payee, "payee", "payee.id = t.payee_id")
      .select("t.id", "id")
      .addSelect(dateText("t.transaction_date"), "transactionDate")
      .addSelect("COALESCE(split.amount, t.amount)", "amount")
      .addSelect("t.currency_code", "currencyCode")
      .addSelect("t.description", "description")
      .addSelect("COALESCE(payee.name, t.payee_name)", "payeeName")
      .addSelect("account.id", "accountId")
      .addSelect("account.name", "accountName")
      .orderBy("ABS(COALESCE(split.amount, t.amount))", "DESC")
      .addOrderBy("t.transaction_date", "DESC")
      // Equal size on one day (a transfer's two legs holding the category):
      // the money out first, then the id, so the answer never rests on the
      // plan the predicates above happen to get.
      .addOrderBy("COALESCE(split.amount, t.amount)", "ASC")
      .addOrderBy("t.id", "ASC")
      .limit(1)
      .getRawOne<{
        id: string;
        transactionDate: string;
        amount: string;
        currencyCode: string;
        description: string | null;
        payeeName: string | null;
        accountId: string;
        accountName: string;
      }>();

    // The largest investment posting, beside the largest ledger row: a
    // drill-down opens its investment transaction (spec 9.4).
    const [posting] = await this.readPostings<{
      id: string;
      transactionDate: string;
      amount: string;
      currencyCode: string;
      description: string | null;
      accountId: string;
      accountName: string;
    }>(
      m,
      userId,
      subtreeIds,
      accountScope,
      `p.investment_transaction_id AS id,
       ${dateText("p.transaction_date")} AS "transactionDate",
       SUM(p.amount) AS amount, p.currency_code AS "currencyCode",
       MIN(p.memo) AS description,
       a.id AS "accountId", a.name AS "accountName"`,
      // An investment transaction's contribution is the sum of its postings
      // in the subtree, as a split's is the sum of its matching lines.
      `AND p.amount IS NOT NULL
       GROUP BY p.investment_transaction_id, p.transaction_date,
                p.currency_code, a.id, a.name
       ORDER BY ABS(SUM(p.amount)) DESC, p.transaction_date DESC
       LIMIT 1`,
    );
    // Amounts in two currencies do not compare: a posting outranks the
    // ledger row only in the ledger row's own currency, or when there is none.
    const postingWins =
      posting !== undefined &&
      (!row ||
        (posting.currencyCode === row.currencyCode &&
          (Math.abs(Number(posting.amount)) > Math.abs(Number(row.amount)) ||
            (Math.abs(Number(posting.amount)) ===
              Math.abs(Number(row.amount)) &&
              posting.transactionDate > row.transactionDate))));
    if (postingWins) {
      const places = await loadCurrencyPlacesForRead(m, [posting.currencyCode]);
      return {
        id: posting.id,
        investmentTransactionId: posting.id,
        transactionDate: posting.transactionDate,
        amount: roundMoney(
          Number(posting.amount),
          moneyDecimalsForCode(places, posting.currencyCode),
        ),
        currencyCode: posting.currencyCode,
        accountId: posting.accountId,
        accountName: posting.accountName,
        description: posting.description ?? null,
        payeeName: null,
      };
    }

    if (!row) {
      return null;
    }

    const places = await loadCurrencyPlacesForRead(m, [row.currencyCode]);
    return {
      id: row.id,
      transactionDate: row.transactionDate,
      amount: roundMoney(
        Number(row.amount),
        moneyDecimalsForCode(places, row.currencyCode),
      ),
      currencyCode: row.currencyCode,
      accountId: row.accountId,
      accountName: row.accountName,
      description: row.description ?? null,
      payeeName: row.payeeName ?? null,
    };
  }

  private async getDefaultCategoryPayees(
    m: EntityManager,
    userId: string,
    categoryId: string,
  ): Promise<{ payeeId: string; payeeName: string }[]> {
    const rows = await m.getRepository(Payee).find({
      where: { userId, defaultCategoryId: categoryId },
      select: ["id", "name"],
      order: { name: "ASC" },
    });
    return rows.map((payee) => ({ payeeId: payee.id, payeeName: payee.name }));
  }
}
