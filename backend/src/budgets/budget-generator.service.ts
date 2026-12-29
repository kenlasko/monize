import {
  investmentLinkedSplitExclusion,
  investmentLinkedTransactionExclusion,
} from "../common/investment-filter.util";
import { addMonthsClamped } from "../common/recurrence";
import { assetValueChangeExclusionSql } from "../common/asset-value-change-filter.util";
import {
  investmentCategoryPostingsSql,
  postingFilterSql,
} from "../common/investment-category-postings";
import { Injectable, BadRequestException } from "@nestjs/common";
import {
  CategoryType,
  categoryTypeIs,
  isIncomeCategory,
} from "../categories/category-type.util";
import { tr } from "../i18n/translate";
import { localDateForColumn, todayYMD } from "../common/date-utils";
import { In, DataSource } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { Transaction } from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import { Category } from "../categories/entities/category.entity";
import { Budget } from "./entities/budget.entity";
import { consumeBudgetWizardDraft } from "./budget-wizard-draft.util";
import {
  groupOfMark,
  loadEffectiveBudgetMarks,
} from "./effective-budget-group.util";
import {
  BudgetCategory,
  CategoryGroup,
  RolloverType,
} from "./entities/budget-category.entity";
import {
  BudgetBucket,
  BudgetBucketTargetType,
} from "./entities/budget-bucket.entity";
import {
  MAX_BUCKETS_PER_BUDGET,
  checkBucketTarget,
  checkedBucketCarryCap,
  checkedBucketName,
} from "./budget-bucket-rules.util";
import { GenerateBudgetDto, BudgetProfile } from "./dto/generate-budget.dto";
import { ApplyGeneratedBudgetDto } from "./dto/apply-generated-budget.dto";
import { roundMoney, sumMoney } from "../common/round.util";
import {
  incomingParentTransfers,
  incomingSplitTransfers,
  outgoingParentTransfers,
  outgoingSplitTransfers,
  PARENT_TRANSFER_AMOUNT,
  SPLIT_TRANSFER_AMOUNT,
} from "./budget-spending.util";
import {
  assertOneTransferLinePerAccount,
  assertTransferAccountsOwned,
} from "./budget-transfer-lines.util";
import {
  floatAlertThresholds,
  floatSplitUncategorizedSql,
  floatWholeUncategorizedSql,
} from "./budget-float-spending.util";

/** No Transfer category on the leg or line whose category column is named. */
const NOT_TRANSFER_CATEGORY = (column: string): string =>
  `NOT EXISTS (SELECT 1 FROM categories tc WHERE tc.id = ${column} AND ${categoryTypeIs("tc", "transfer")})`;

export interface CategoryAnalysis {
  categoryId: string;
  categoryName: string;
  isIncome: boolean;
  /**
   * The category's own type: a `transfer` suggestion is a Transfer category's
   * outgoing line, read with the transfers, never as spending
   * (docs/specs/transfer-categories.md section 6.1).
   */
  categoryType: CategoryType;
  average: number;
  median: number;
  p25: number;
  p75: number;
  min: number;
  max: number;
  stdDev: number;
  monthlyAmounts: number[];
  monthlyOccurrences: number;
  isFixed: boolean;
  seasonalMonths: number[];
  suggested: number;
  /** The category's parent; `null` for a top-level category. */
  parentId?: string | null;
  /**
   * Expense categories only: the mean monthly spending net of the category's
   * refunds, as the float counts an unclaimed category (signed, so a month
   * of refunds lowers it). The statistics are this same net history
   * (`netCategoryHistories`), so it equals `average`.
   */
  netAverage?: number;
  /**
   * The group a line for this category counts under when it names none of
   * its own: its effective budget mark's, when that is NEED, WANT or SAVING.
   * The wizard shows it as "Inherit (Necessary)"; a line is applied with no
   * group of its own to inherit it (CT-6).
   */
  effectiveCategoryGroup?: CategoryGroup | null;
}

/**
 * A category with analysed subcategories, as one line that includes them
 * (docs/specs/budget-subcategory-rollup.md section 7): its own history and
 * every analysed descendant's, summed month by month, with the statistics and
 * suggestion recomputed over the sums.
 */
export interface CategoryRollupAnalysis extends CategoryAnalysis {
  /** The analysed descendants the line folds in, at any depth. */
  subcategoryIds: string[];
}

export interface TransferAnalysis {
  accountId: string;
  accountName: string;
  accountType: string;
  average: number;
  median: number;
  p25: number;
  p75: number;
  min: number;
  max: number;
  stdDev: number;
  monthlyAmounts: number[];
  monthlyOccurrences: number;
  isFixed: boolean;
  seasonalMonths: number[];
  suggested: number;
}

/**
 * The monthly history of the outflows with no category: what a float line
 * would count beside the Expense categories left without a line
 * (docs/specs/budget-float-line.md section 8).
 */
export type UncategorizedOutflowAnalysis = Pick<
  CategoryAnalysis,
  "average" | "median" | "monthlyAmounts"
>;

export interface GenerateBudgetResult {
  categories: CategoryAnalysis[];
  /**
   * Outflows with no category, neither a transfer nor an investment's cash
   * row, for the wizard's suggested float amount.
   */
  uncategorizedOutflows: UncategorizedOutflowAnalysis;
  /** One per category with analysed subcategories (issue #2910). */
  rollups: CategoryRollupAnalysis[];
  transfers: TransferAnalysis[];
  /**
   * Per source account, the monthly net of the transfers in from it, for a
   * transfer income line (issue #2141). Not in `estimatedMonthlyIncome`: only
   * the user knows which source is a reserve.
   */
  incomeTransfers: TransferAnalysis[];
  estimatedMonthlyIncome: number;
  totalBudgeted: number;
  totalTransfers: number;
  projectedMonthlySavings: number;
  analysisWindow: {
    startDate: string;
    endDate: string;
    months: number;
  };
}

@Injectable()
export class BudgetGeneratorService {
  constructor(private dataSource: DataSource) {}

  async generate(
    userId: string,
    dto: GenerateBudgetDto,
  ): Promise<GenerateBudgetResult> {
    const { analysisMonths, profile = BudgetProfile.ON_TRACK } = dto;

    const endDate = localDateForColumn(todayYMD());
    const startDate = localDateForColumn(
      addMonthsClamped(this.formatDate(endDate), -analysisMonths),
    );

    const startDateStr = this.formatDate(startDate);
    const endDateStr = this.formatDate(endDate);

    const spending = await this.getSpendingByCategory(
      userId,
      startDateStr,
      endDateStr,
      analysisMonths,
      false,
    );

    const income = await this.getSpendingByCategory(
      userId,
      startDateStr,
      endDateStr,
      analysisMonths,
      true,
    );

    // One analysis per category, its two directions netted month by month by
    // the category's type (issue #2710, M-21): a refund in an Expense
    // category lowers its spending and is never income, and a reversal in an
    // Income category lowers its income.
    const netted = this.netCategoryHistories(spending, income, analysisMonths);
    const analysed = netted.map((cat) => ({
      ...cat,
      suggested: this.getSuggestedAmount(cat, profile),
    }));
    const expenseAnalysis = analysed.filter((cat) => !cat.isIncome);
    const incomeAnalysis = analysed.filter((cat) => cat.isIncome);
    const categoryMap = new Map<string, CategoryAnalysis>(
      analysed.map((cat) => [cat.categoryId, cat]),
    );
    const tree = await this.readCategoryTree(userId);
    const parentOf = new Map(tree.map((node) => [node.id, node.parentId]));
    // Each analysis reads one direction: the expense query an Expense
    // category's outflows, the income query its refunds. The float nets them.
    const outflows = new Map(spending.map((c) => [c.categoryId, c]));
    const inflows = new Map(income.map((c) => [c.categoryId, c]));
    const allCategories = Array.from(categoryMap.values()).map((cat) => ({
      ...cat,
      parentId: parentOf.get(cat.categoryId) ?? null,
      ...(cat.categoryType === "expense"
        ? {
            netAverage: this.netMonthlyAverage(
              outflows.get(cat.categoryId)?.monthlyAmounts,
              inflows.get(cat.categoryId)?.monthlyAmounts,
              analysisMonths,
            ),
          }
        : {}),
    }));
    const rollups = this.buildRollups(allCategories, tree, profile);

    const marks = await withScopedDb(this.dataSource, (m) =>
      loadEffectiveBudgetMarks(
        m,
        userId,
        [...allCategories, ...rollups].map((c) => c.categoryId),
      ),
    );
    for (const c of [...allCategories, ...rollups]) {
      (c as CategoryAnalysis).effectiveCategoryGroup = groupOfMark(
        marks.get(c.categoryId),
      );
    }

    const transferAnalysisRaw = await this.getTransfersByDestination(
      userId,
      startDateStr,
      endDateStr,
      analysisMonths,
    );

    const transfers: TransferAnalysis[] = transferAnalysisRaw.map((t) => ({
      ...t,
      suggested: this.getSuggestedAmountFromStats(t, profile),
    }));

    const incomeTransfers: TransferAnalysis[] = (
      await this.getTransfersBySource(
        userId,
        startDateStr,
        endDateStr,
        analysisMonths,
        // The Transfer categories suggested as lines of their own: their
        // incoming legs net on that line once applied (section 6.3), so a
        // source's suggestion leaves them out, as the outgoing one does.
        expenseAnalysis
          .filter((c) => c.categoryType === "transfer")
          .map((c) => c.categoryId),
      )
    ).map((t) => ({
      ...t,
      suggested: this.getSuggestedAmountFromStats(t, profile),
    }));

    const estimatedMonthlyIncome =
      incomeAnalysis.length > 0
        ? sumMoney(incomeAnalysis.map((i) => i.median))
        : 0;

    // A Transfer category's outgoing line is a transfer, never spending
    // (docs/specs/transfer-categories.md section 6.1).
    const isTransferLine = (c: CategoryAnalysis) =>
      c.categoryType === "transfer";
    const totalBudgeted = sumMoney(
      expenseAnalysis.filter((c) => !isTransferLine(c)).map((c) => c.suggested),
    );

    const totalTransfers = sumMoney([
      ...transfers.map((t) => t.suggested),
      ...expenseAnalysis.filter(isTransferLine).map((c) => c.suggested),
    ]);

    const uncategorizedOutflows = await this.getUncategorizedOutflows(
      userId,
      startDateStr,
      endDateStr,
      analysisMonths,
    );

    return {
      categories: allCategories,
      uncategorizedOutflows,
      rollups,
      transfers,
      incomeTransfers,
      estimatedMonthlyIncome,
      totalBudgeted,
      totalTransfers,
      projectedMonthlySavings: roundMoney(
        estimatedMonthlyIncome - totalBudgeted - totalTransfers,
      ),
      analysisWindow: {
        startDate: startDateStr,
        endDate: endDateStr,
        months: analysisMonths,
      },
    };
  }

  /**
   * The whole apply is one `withScopedDb` transaction: the request's own
   * rules (one transfer line per account, a transfer income line naming one
   * of the user's accounts, issue #2141; the bucket rules) and the category
   * ownership check first, then the budget row, its
   * buckets, and its lines with each `bucketKey` resolved to the new bucket's
   * id. A refusal anywhere leaves nothing written (design 6.6).
   *
   * A request that names its wizard draft deletes it in the same transaction,
   * under the draft's row lock, so one draft creates one budget at most
   * (INV-BUDGET-008) and a refused request keeps the draft.
   */
  async apply(userId: string, dto: ApplyGeneratedBudgetDto): Promise<Budget> {
    return withScopedDb(this.dataSource, async (m) => {
      if (dto.draft) await consumeBudgetWizardDraft(m, userId, dto.draft);

      const lines = dto.categories ?? [];
      const transferLines = lines.filter((cat) => cat.transferAccountId);
      assertOneTransferLinePerAccount(
        transferLines.map((cat) => cat.transferAccountId as string),
      );
      const incomeSources = transferLines
        .filter((line) => line.isIncome)
        .map((line) => line.transferAccountId as string);
      if (incomeSources.length > 0) {
        await assertTransferAccountsOwned(m, userId, incomeSources);
      }

      const buckets = this.checkedRequestBuckets(dto);
      const knownKeys = new Set(buckets.map((b) => b.key));
      for (const line of lines) {
        if (line.bucketKey === undefined) continue;
        if (line.isIncome) {
          throw new BadRequestException(
            tr(
              "errors.budgets.bucketOnIncomeLine",
              "An income line cannot belong to a bucket",
            ),
          );
        }
        if (!knownKeys.has(line.bucketKey)) {
          throw new BadRequestException(
            tr(
              "errors.budgets.bucketKeyUnknown",
              `No bucket in this request has the key "${line.bucketKey}"`,
              { key: line.bucketKey },
            ),
          );
        }
      }

      // M27: Validate that all categoryIds belong to the user
      const categoryIds = lines
        .filter((cat) => cat.categoryId && !cat.transferAccountId)
        .map((cat) => cat.categoryId as string);
      // One line per category, as `addCategory` refuses a second: two would
      // each count the category's spending (#2710 M-10;
      // `uq_budget_categories_budget_category` is the backstop).
      if (new Set(categoryIds).size !== categoryIds.length) {
        throw new BadRequestException(
          tr(
            "errors.budgets.categoryAlreadyInBudget",
            "This category is already in the budget",
          ),
        );
      }
      if (categoryIds.length > 0) {
        const uniqueIds = [...new Set(categoryIds)];
        const ownedCategories = await m.getRepository(Category).find({
          where: { id: In(uniqueIds), userId },
          select: ["id"],
        });
        const ownedIds = new Set(ownedCategories.map((c) => c.id));
        const invalidIds = uniqueIds.filter((id) => !ownedIds.has(id));
        if (invalidIds.length > 0) {
          throw new BadRequestException(
            tr(
              "errors.budgets.categoryIdsNotOwned",
              `Category IDs not found or not owned by user: ${invalidIds.join(", ")}`,
              { ids: invalidIds.join(", ") },
            ),
          );
        }
      }

      const budgetRepo = m.getRepository(Budget);
      const savedBudget = await budgetRepo.save(
        budgetRepo.create({
          userId,
          name: dto.name,
          description: dto.description ?? null,
          budgetType: dto.budgetType,
          periodStart: dto.periodStart,
          periodEnd: dto.periodEnd ?? null,
          baseIncome: dto.baseIncome ?? null,
          incomeLinked: dto.incomeLinked ?? false,
          strategy: dto.strategy,
          isActive: true,
          currencyCode: dto.currencyCode,
          config: dto.config ?? {},
        }),
      );

      const bucketIds = new Map<string, string>();
      if (buckets.length > 0) {
        const bucketRepo = m.getRepository(BudgetBucket);
        const savedBuckets = await bucketRepo.save(
          buckets.map((b, i) =>
            bucketRepo.create({
              budgetId: savedBudget.id,
              name: b.name,
              targetType: b.targetType,
              targetValue: b.targetValue,
              carryOver: b.carryOver,
              carryCap: b.carryCap,
              sortOrder: b.sortOrder ?? i,
            }),
          ),
        );
        buckets.forEach((b, i) => bucketIds.set(b.key, savedBuckets[i].id));
      }

      if (lines.length > 0) {
        const lineRepo = m.getRepository(BudgetCategory);
        await lineRepo.save(
          lines.map((line) =>
            lineRepo.create({
              budgetId: savedBudget.id,
              categoryId: line.transferAccountId
                ? null
                : (line.categoryId ?? null),
              transferAccountId: line.transferAccountId ?? null,
              isTransfer: !!line.transferAccountId,
              amount: line.amount,
              isIncome: line.isIncome ?? false,
              // A transfer line has no category to roll up (spec section 1).
              includeSubcategories:
                !line.transferAccountId && (line.includeSubcategories ?? false),
              categoryGroup: line.categoryGroup ?? null,
              rolloverType: line.rolloverType,
              rolloverCap: line.rolloverCap ?? null,
              flexGroup: line.flexGroup ?? null,
              alertWarnPercent: line.alertWarnPercent ?? 80,
              alertCriticalPercent: line.alertCriticalPercent ?? 95,
              notes: line.notes ?? null,
              sortOrder: line.sortOrder ?? 0,
              ...(line.bucketKey !== undefined
                ? { bucketId: bucketIds.get(line.bucketKey) }
                : {}),
            }),
          ),
        );
      }

      // The float line, in the same transaction as the budget and its lines
      // (docs/specs/budget-float-line.md section 5). A new budget has no
      // float yet, so INV-BUDGET-006 holds without a check.
      if (dto.float) {
        const lineRepo = m.getRepository(BudgetCategory);
        await lineRepo.save(
          lineRepo.create({
            budgetId: savedBudget.id,
            categoryId: null,
            transferAccountId: null,
            isTransfer: false,
            isIncome: false,
            isFloat: true,
            includeSubcategories: false,
            amount: dto.float.amount,
            rolloverType: dto.float.rolloverType ?? RolloverType.NONE,
            rolloverCap: dto.float.rolloverCap ?? null,
            notes: dto.float.notes ?? null,
            ...floatAlertThresholds(dto.float),
            sortOrder: lines.length,
          }),
        );
      }

      return (await budgetRepo.findOne({
        where: { id: savedBudget.id },
        relations: [
          "categories",
          "categories.monthAmounts",
          "categories.category",
          "categories.transferAccount",
          "buckets",
        ],
        order: { buckets: { sortOrder: "ASC", name: "ASC" } },
      })) as Budget;
    });
  }

  /**
   * The request's buckets with every `BudgetBucketsService` rule applied
   * (shared pure functions) plus the key rule; nothing here touches the
   * database.
   */
  private checkedRequestBuckets(dto: ApplyGeneratedBudgetDto): Array<{
    key: string;
    name: string;
    targetType: BudgetBucketTargetType;
    targetValue: number;
    carryOver: boolean;
    carryCap: number | null;
    sortOrder?: number;
  }> {
    const requested = dto.buckets ?? [];
    if (requested.length > MAX_BUCKETS_PER_BUDGET) {
      throw new BadRequestException(
        tr(
          "errors.budgets.bucketLimit",
          `A budget can have at most ${MAX_BUCKETS_PER_BUDGET} buckets`,
          { max: MAX_BUCKETS_PER_BUDGET },
        ),
      );
    }
    const keys = new Set<string>();
    const accepted: Array<{ name: string }> = [];
    return requested.map((b) => {
      if (keys.has(b.key)) {
        throw new BadRequestException(
          tr(
            "errors.budgets.bucketKeyDuplicate",
            `The bucket key "${b.key}" is used more than once`,
            { key: b.key },
          ),
        );
      }
      keys.add(b.key);
      const name = checkedBucketName(b.name, accepted, null);
      accepted.push({ name });
      const carryOver = b.carryOver ?? false;
      checkBucketTarget(b.targetType, b.targetValue);
      const carryCap = checkedBucketCarryCap(carryOver, b.carryCap ?? null);
      return {
        key: b.key,
        name,
        targetType: b.targetType,
        targetValue: b.targetValue,
        carryOver,
        carryCap,
        sortOrder: b.sortOrder,
      };
    });
  }

  private async getSpendingByCategory(
    userId: string,
    startDate: string,
    endDate: string,
    analysisMonths: number,
    isIncome: boolean,
  ): Promise<Omit<CategoryAnalysis, "suggested">[]> {
    const amountCondition = isIncome ? "t.amount > 0" : "t.amount < 0";

    const directSpending = await withScopedDb(this.dataSource, (m) =>
      m
        .getRepository(Transaction)
        .createQueryBuilder("t")
        .innerJoin("t.category", "c")
        .leftJoin("c.parent", "p")
        .select("t.category_id", "categoryId")
        .addSelect(
          "CASE WHEN p.name IS NOT NULL THEN p.name || ': ' || c.name ELSE c.name END",
          "categoryName",
        )
        .addSelect("c.category_type", "categoryType")
        .addSelect("EXTRACT(YEAR FROM t.transaction_date)::int", "year")
        .addSelect("EXTRACT(MONTH FROM t.transaction_date)::int", "month")
        .addSelect("ABS(SUM(t.amount))", "total")
        .where("t.user_id = :userId", { userId })
        .andWhere("t.transaction_date >= :startDate", { startDate })
        .andWhere("t.transaction_date <= :endDate", { endDate })
        .andWhere("t.status != :void", { void: "VOID" })
        .andWhere("t.is_split = false")
        // A transfer leg is never income or spending, except that the
        // outgoing legs of a Transfer category are suggested as its outgoing
        // line (docs/specs/transfer-categories.md section 6.1).
        .andWhere(
          isIncome
            ? "t.is_transfer = false"
            : `(t.is_transfer = false OR ${categoryTypeIs("c", "transfer")})`,
        )
        .andWhere("t.category_id IS NOT NULL")
        .andWhere(amountCondition)
        // A generated investment cash row is no category's row; the
        // investment row's own categories are the postings below (spec 9.3).
        .andWhere(investmentLinkedTransactionExclusion("t"))
        // An asset's Update Value posting is no spending or income to
        // suggest a line from, as the budget will not count it.
        .andWhere(assetValueChangeExclusionSql("t"))
        .groupBy("t.category_id")
        .addGroupBy("c.name")
        .addGroupBy("p.name")
        .addGroupBy("c.category_type")
        .addGroupBy("EXTRACT(YEAR FROM t.transaction_date)")
        .addGroupBy("EXTRACT(MONTH FROM t.transaction_date)")
        .getRawMany(),
    );

    const splitSpending = await withScopedDb(this.dataSource, (m) =>
      m
        .getRepository(TransactionSplit)
        .createQueryBuilder("s")
        .innerJoin("s.transaction", "t")
        .innerJoin("s.category", "c")
        .leftJoin("c.parent", "p")
        .select("s.category_id", "categoryId")
        .addSelect(
          "CASE WHEN p.name IS NOT NULL THEN p.name || ': ' || c.name ELSE c.name END",
          "categoryName",
        )
        .addSelect("c.category_type", "categoryType")
        .addSelect("EXTRACT(YEAR FROM t.transaction_date)::int", "year")
        .addSelect("EXTRACT(MONTH FROM t.transaction_date)::int", "month")
        .addSelect("ABS(SUM(s.amount))", "total")
        .where("t.user_id = :userId", { userId })
        .andWhere("t.transaction_date >= :startDate", { startDate })
        .andWhere("t.transaction_date <= :endDate", { endDate })
        .andWhere("t.status != :void", { void: "VOID" })
        .andWhere("t.is_transfer = false")
        // A split's transfer line is a transfer even when it holds a
        // category, as a whole transfer leg is left out above
        // (docs/specs/transfer-categories.md section 9); a Transfer
        // category's outgoing lines are suggested as its line, as its whole
        // legs are.
        .andWhere(
          isIncome
            ? "s.transfer_account_id IS NULL"
            : `(s.transfer_account_id IS NULL OR ${categoryTypeIs("c", "transfer")})`,
        )
        .andWhere("s.category_id IS NOT NULL")
        .andWhere(isIncome ? "s.amount > 0" : "s.amount < 0")
        .andWhere(investmentLinkedSplitExclusion("s"))
        .andWhere(assetValueChangeExclusionSql("t", "s"))
        .groupBy("s.category_id")
        .addGroupBy("c.name")
        .addGroupBy("p.name")
        .addGroupBy("c.category_type")
        .addGroupBy("EXTRACT(YEAR FROM t.transaction_date)")
        .addGroupBy("EXTRACT(MONTH FROM t.transaction_date)")
        .getRawMany(),
    );

    // The categorized charges and distributions of investment transactions
    // (`docs/specs/investment-charges.md` section 9.3, INV-CHARGE-005): a
    // budget suggested from history counts a categorized dividend and its
    // withheld tax as the budget will count them.
    const postingSpending = await withScopedDb(this.dataSource, (m) =>
      m.query(
        `SELECT p.category_id AS "categoryId",
                CASE WHEN parent.name IS NOT NULL THEN parent.name || ': ' || c.name ELSE c.name END AS "categoryName",
                c.category_type AS "categoryType",
                EXTRACT(YEAR FROM p.transaction_date)::int AS year,
                EXTRACT(MONTH FROM p.transaction_date)::int AS month,
                ABS(SUM(p.amount)) AS total
           FROM ${investmentCategoryPostingsSql()} p
           JOIN categories c ON c.id = p.category_id AND c.user_id = p.user_id
           LEFT JOIN categories parent ON parent.id = c.parent_id
          WHERE ${postingFilterSql("p", { user: "$1", from: "$2", to: "$3" })}
            AND p.amount ${isIncome ? ">" : "<"} 0
          GROUP BY p.category_id, c.name, parent.name, c.category_type,
                   EXTRACT(YEAR FROM p.transaction_date),
                   EXTRACT(MONTH FROM p.transaction_date)`,
        [userId, startDate, endDate],
      ),
    );

    const categoryMap = new Map<
      string,
      {
        categoryId: string;
        categoryName: string;
        categoryType: CategoryType;
        monthlyTotals: Map<string, number>;
      }
    >();

    for (const row of [
      ...directSpending,
      ...splitSpending,
      ...postingSpending,
    ]) {
      const key = row.categoryId;
      if (!categoryMap.has(key)) {
        categoryMap.set(key, {
          categoryId: row.categoryId,
          categoryName: row.categoryName,
          categoryType: row.categoryType,
          monthlyTotals: new Map(),
        });
      }

      const entry = categoryMap.get(key)!;
      const monthKey = `${row.year}-${String(row.month).padStart(2, "0")}`;
      const existing = entry.monthlyTotals.get(monthKey) || 0;
      entry.monthlyTotals.set(
        monthKey,
        existing + parseFloat(row.total || "0"),
      );
    }

    const results: Omit<CategoryAnalysis, "suggested">[] = [];

    for (const entry of categoryMap.values()) {
      const monthlyAmounts = this.buildMonthlyArray(
        entry.monthlyTotals,
        analysisMonths,
      );

      results.push({
        categoryId: entry.categoryId,
        categoryName: entry.categoryName,
        isIncome: isIncomeCategory(entry),
        categoryType: entry.categoryType,
        ...this.monthlyStatistics(monthlyAmounts),
      });
    }

    return results.sort((a, b) => b.median - a.median);
  }

  /**
   * The monthly outflows with no category, read as the float counts them
   * (docs/specs/budget-float-line.md section 3): a whole row or a split line
   * with no category, not a transfer, not an investment's cash row, not VOID,
   * outflows only (an uncategorized inflow is left out, F1).
   */
  private async getUncategorizedOutflows(
    userId: string,
    startDate: string,
    endDate: string,
    analysisMonths: number,
  ): Promise<UncategorizedOutflowAnalysis> {
    const rows = await withScopedDb(this.dataSource, async (m) => {
      const whole = await m
        .getRepository(Transaction)
        .createQueryBuilder("t")
        .select("EXTRACT(YEAR FROM t.transaction_date)::int", "year")
        .addSelect("EXTRACT(MONTH FROM t.transaction_date)::int", "month")
        .addSelect("ABS(SUM(t.amount))", "total")
        .where("t.user_id = :userId", { userId })
        .andWhere("t.transaction_date >= :startDate", { startDate })
        .andWhere("t.transaction_date <= :endDate", { endDate })
        .andWhere("t.status != :void", { void: "VOID" })
        .andWhere("t.is_split = false")
        .andWhere(floatWholeUncategorizedSql("t"))
        .andWhere("t.amount < 0")
        .andWhere(investmentLinkedTransactionExclusion("t"))
        .groupBy("EXTRACT(YEAR FROM t.transaction_date)")
        .addGroupBy("EXTRACT(MONTH FROM t.transaction_date)")
        .getRawMany();
      const split = await m
        .getRepository(TransactionSplit)
        .createQueryBuilder("s")
        .innerJoin("s.transaction", "t")
        .select("EXTRACT(YEAR FROM t.transaction_date)::int", "year")
        .addSelect("EXTRACT(MONTH FROM t.transaction_date)::int", "month")
        .addSelect("ABS(SUM(s.amount))", "total")
        .where("t.user_id = :userId", { userId })
        .andWhere("t.transaction_date >= :startDate", { startDate })
        .andWhere("t.transaction_date <= :endDate", { endDate })
        .andWhere("t.status != :void", { void: "VOID" })
        .andWhere(floatSplitUncategorizedSql("t", "s"))
        .andWhere("s.amount < 0")
        .andWhere(investmentLinkedSplitExclusion("s"))
        .groupBy("EXTRACT(YEAR FROM t.transaction_date)")
        .addGroupBy("EXTRACT(MONTH FROM t.transaction_date)")
        .getRawMany();
      return [...whole, ...split] as Array<{
        year: number;
        month: number;
        total: string | null;
      }>;
    });
    const monthlyTotals = new Map<string, number>();
    for (const row of rows) {
      const monthKey = `${row.year}-${String(row.month).padStart(2, "0")}`;
      monthlyTotals.set(
        monthKey,
        roundMoney(
          (monthlyTotals.get(monthKey) ?? 0) + parseFloat(row.total || "0"),
        ),
      );
    }
    const monthlyAmounts = this.buildMonthlyArray(
      monthlyTotals,
      analysisMonths,
    );
    const { average, median } = this.monthlyStatistics(monthlyAmounts);
    return { average, median, monthlyAmounts };
  }

  /**
   * Each analysed category's monthly history, its outflows and inflows
   * netted by its type (issue #2710, M-21; the spending reports' signed net,
   * `isNetSpending`): an Expense category's outflows less its refunds, an
   * Income category's inflows less its reversals. A Transfer category keeps
   * its outgoing legs alone, its suggested outgoing line
   * (docs/specs/transfer-categories.md section 6.1); its inflows are neither
   * income nor a refund. A month can go negative (a month of refunds); the
   * suggestion is never below zero (`getSuggestedAmount`).
   */
  private netCategoryHistories(
    outflows: readonly Omit<CategoryAnalysis, "suggested">[],
    inflows: readonly Omit<CategoryAnalysis, "suggested">[],
    analysisMonths: number,
  ): Omit<CategoryAnalysis, "suggested">[] {
    const outById = new Map(outflows.map((c) => [c.categoryId, c]));
    const inById = new Map(inflows.map((c) => [c.categoryId, c]));
    const ids = [...new Set([...outById.keys(), ...inById.keys()])];
    const month = (history: readonly number[] | undefined, i: number) =>
      history?.[i] ?? 0;
    const results: Omit<CategoryAnalysis, "suggested">[] = [];
    for (const id of ids) {
      const out = outById.get(id);
      const inc = inById.get(id);
      const source = (out ?? inc) as Omit<CategoryAnalysis, "suggested">;
      const isIncome = isIncomeCategory(source);
      if (source.categoryType === "transfer" && !out) continue;
      const monthlyAmounts = Array.from({ length: analysisMonths }, (_, i) => {
        const spent = month(out?.monthlyAmounts, i);
        const received = month(inc?.monthlyAmounts, i);
        if (source.categoryType === "transfer") return roundMoney(spent);
        return roundMoney(isIncome ? received - spent : spent - received);
      });
      results.push({
        categoryId: source.categoryId,
        categoryName: source.categoryName,
        isIncome,
        categoryType: source.categoryType,
        ...this.monthlyStatistics(monthlyAmounts),
      });
    }
    return results.sort((a, b) => b.median - a.median);
  }

  /**
   * The mean of the monthly outflows less the monthly inflows of one
   * category, each history one figure per month of the same window.
   */
  private netMonthlyAverage(
    outflows: readonly number[] | undefined,
    inflows: readonly number[] | undefined,
    analysisMonths: number,
  ): number {
    const net = Array.from({ length: analysisMonths }, (_unused, i) =>
      roundMoney((outflows?.[i] ?? 0) - (inflows?.[i] ?? 0)),
    );
    return roundMoney(this.mean(net));
  }

  /** The statistics of one history of monthly amounts. */
  private monthlyStatistics(
    monthlyAmounts: number[],
  ): Pick<
    CategoryAnalysis,
    | "average"
    | "median"
    | "p25"
    | "p75"
    | "min"
    | "max"
    | "stdDev"
    | "monthlyAmounts"
    | "monthlyOccurrences"
    | "isFixed"
    | "seasonalMonths"
  > {
    const sorted = [...monthlyAmounts].sort((a, b) => a - b);
    return {
      average: roundMoney(this.mean(monthlyAmounts)),
      median: roundMoney(this.percentile(sorted, 50)),
      p25: roundMoney(this.percentile(sorted, 25)),
      p75: roundMoney(this.percentile(sorted, 75)),
      min: roundMoney(sorted[0] ?? 0),
      max: roundMoney(sorted[sorted.length - 1] ?? 0),
      stdDev: roundMoney(this.standardDeviation(monthlyAmounts)),
      monthlyAmounts,
      monthlyOccurrences: monthlyAmounts.filter((m) => m > 0).length,
      isFixed: this.isFixedExpense(monthlyAmounts),
      seasonalMonths: this.detectSeasonalPeaks(monthlyAmounts),
    };
  }

  /** The person's categories, for the parents of the analysed ones. */
  private readCategoryTree(userId: string): Promise<
    Array<{
      id: string;
      parentId: string | null;
      categoryName: string;
      categoryType: CategoryType;
    }>
  > {
    return withScopedDb(this.dataSource, (m) =>
      m.query(
        `SELECT c.id::text AS id, c.parent_id::text AS "parentId",
                CASE WHEN p.name IS NOT NULL THEN p.name || ': ' || c.name ELSE c.name END AS "categoryName",
                c.category_type AS "categoryType"
           FROM categories c
           LEFT JOIN categories p ON p.id = c.parent_id
          WHERE c.user_id = $1`,
        [userId],
      ),
    );
  }

  /**
   * For every category with an analysed descendant, the line that includes
   * its subcategories: its own monthly amounts and each analysed
   * descendant's, summed month by month (each is one history over the same
   * window), with the statistics and the suggestion recomputed over the sums.
   */
  buildRollups(
    analysed: readonly Omit<CategoryAnalysis, "suggested">[],
    tree: ReadonlyArray<{
      id: string;
      parentId: string | null;
      categoryName: string;
      categoryType: CategoryType;
    }>,
    profile: BudgetProfile,
  ): CategoryRollupAnalysis[] {
    const nodes = new Map(tree.map((node) => [node.id, node]));
    const byId = new Map(analysed.map((cat) => [cat.categoryId, cat]));
    const descendants = new Map<string, string[]>();
    for (const cat of analysed) {
      const seen = new Set<string>([cat.categoryId]);
      let ancestor = nodes.get(cat.categoryId)?.parentId ?? null;
      while (ancestor !== null && !seen.has(ancestor)) {
        seen.add(ancestor);
        descendants.set(ancestor, [
          ...(descendants.get(ancestor) ?? []),
          cat.categoryId,
        ]);
        ancestor = nodes.get(ancestor)?.parentId ?? null;
      }
    }

    const rollups: CategoryRollupAnalysis[] = [];
    for (const [parentId, subcategoryIds] of descendants) {
      const parent = nodes.get(parentId);
      if (!parent) continue;
      const histories = [parentId, ...subcategoryIds]
        .map((id) => byId.get(id)?.monthlyAmounts)
        .filter((amounts): amounts is number[] => amounts !== undefined);
      const months = Math.max(...histories.map((h) => h.length));
      const monthlyAmounts = Array.from({ length: months }, (_, i) =>
        sumMoney(histories.map((h) => h[i] ?? 0)),
      );
      const stats = this.monthlyStatistics(monthlyAmounts);
      const base = {
        categoryId: parentId,
        categoryName: parent.categoryName,
        isIncome: isIncomeCategory(parent),
        categoryType: parent.categoryType,
        parentId: parent.parentId,
        ...stats,
      };
      rollups.push({
        ...base,
        suggested: this.getSuggestedAmount(base, profile),
        subcategoryIds,
      });
    }
    return rollups.sort((a, b) => b.median - a.median);
  }

  private buildMonthlyArray(
    monthlyTotals: Map<string, number>,
    analysisMonths: number,
  ): number[] {
    const result: number[] = [];
    const now = localDateForColumn(todayYMD());

    for (let i = analysisMonths; i >= 1; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      result.push(monthlyTotals.get(key) || 0);
    }

    return result;
  }

  getSuggestedAmount(
    cat: Omit<CategoryAnalysis, "suggested">,
    profile: BudgetProfile,
  ): number {
    let base: number;
    switch (profile) {
      case BudgetProfile.COMFORTABLE:
        base = cat.p75;
        break;
      case BudgetProfile.AGGRESSIVE:
        base = cat.p25;
        break;
      case BudgetProfile.ON_TRACK:
      default:
        base = cat.median;
    }

    // Fall back to average when the percentile is zero but there is spending.
    // This handles categories that don't occur every month -- the average
    // distributes total spending across all months in the analysis window.
    if (base <= 0 && cat.average > 0) {
      return roundMoney(cat.average);
    }

    // A net history (refunds above purchases) suggests no line, never a
    // negative one.
    return Math.max(0, roundMoney(base));
  }

  percentile(sorted: number[], p: number): number {
    if (sorted.length === 0) return 0;
    if (sorted.length === 1) return sorted[0];

    const index = (p / 100) * (sorted.length - 1);
    const lower = Math.floor(index);
    const upper = Math.ceil(index);
    const fraction = index - lower;

    if (lower === upper) return sorted[lower];
    return sorted[lower] + fraction * (sorted[upper] - sorted[lower]);
  }

  mean(values: number[]): number {
    if (values.length === 0) return 0;
    return values.reduce((sum, v) => sum + v, 0) / values.length;
  }

  standardDeviation(values: number[]): number {
    if (values.length <= 1) return 0;
    const avg = this.mean(values);
    const squaredDiffs = values.map((v) => (v - avg) ** 2);
    const variance =
      squaredDiffs.reduce((sum, v) => sum + v, 0) / values.length;
    return Math.sqrt(variance);
  }

  isFixedExpense(monthlyAmounts: number[]): boolean {
    const nonZero = monthlyAmounts.filter((m) => m > 0);
    if (nonZero.length < 2) return false;

    const avg = this.mean(nonZero);
    if (avg === 0) return false;

    const cv = this.standardDeviation(nonZero) / avg;
    return cv < 0.1;
  }

  detectSeasonalPeaks(monthlyAmounts: number[]): number[] {
    if (monthlyAmounts.length < 3) return [];

    const avg = this.mean(monthlyAmounts);
    const stdDev = this.standardDeviation(monthlyAmounts);

    if (stdDev === 0 || avg === 0) return [];

    const threshold = avg + 1.5 * stdDev;
    const peaks: number[] = [];

    const now = localDateForColumn(todayYMD());
    for (let i = 0; i < monthlyAmounts.length; i++) {
      if (monthlyAmounts[i] > threshold) {
        const monthDate = new Date(
          now.getFullYear(),
          now.getMonth() - (monthlyAmounts.length - i),
          1,
        );
        peaks.push(monthDate.getMonth() + 1);
      }
    }

    return peaks;
  }

  private async getTransfersByDestination(
    userId: string,
    startDate: string,
    endDate: string,
    analysisMonths: number,
  ): Promise<Omit<TransferAnalysis, "suggested">[]> {
    // No destination filter: this sweeps every account transfers land in.
    // Both transfer shapes -- whole-row transfers and split lines carrying a
    // transfer_account_id -- or a savings habit recorded inside a split
    // paycheque never surfaces as a suggested budget (review #1131).
    const window = { userId, periodStart: startDate, periodEnd: endDate };
    const [parentRows, splitRows] = await withScopedDb(
      this.dataSource,
      async (m) => {
        const parents = await outgoingParentTransfers(
          m.getRepository(Transaction),
          window,
        )
          .innerJoin("lt.account", "a")
          // A leg holding a Transfer category is suggested on that
          // category's own line (the expense analysis above), and the line
          // wins over the account's once applied (docs/specs/
          // transfer-categories.md section 6.3), so it is not planned twice.
          .andWhere(NOT_TRANSFER_CATEGORY("t.category_id"))
          .select("a.id", "accountId")
          .addSelect("a.name", "accountName")
          .addSelect("a.account_type", "accountType")
          .addSelect("EXTRACT(YEAR FROM t.transaction_date)::int", "year")
          .addSelect("EXTRACT(MONTH FROM t.transaction_date)::int", "month")
          .addSelect(`ABS(SUM(${PARENT_TRANSFER_AMOUNT}))`, "total")
          .groupBy("a.id")
          .addGroupBy("a.name")
          .addGroupBy("a.account_type")
          .addGroupBy("EXTRACT(YEAR FROM t.transaction_date)")
          .addGroupBy("EXTRACT(MONTH FROM t.transaction_date)")
          .getRawMany();
        const splits = await outgoingSplitTransfers(
          m.getRepository(TransactionSplit),
          window,
        )
          .innerJoin("s.transferAccount", "a")
          .andWhere(NOT_TRANSFER_CATEGORY("s.category_id"))
          .select("a.id", "accountId")
          .addSelect("a.name", "accountName")
          .addSelect("a.account_type", "accountType")
          .addSelect("EXTRACT(YEAR FROM t.transaction_date)::int", "year")
          .addSelect("EXTRACT(MONTH FROM t.transaction_date)::int", "month")
          .addSelect(`ABS(SUM(${SPLIT_TRANSFER_AMOUNT}))`, "total")
          .groupBy("a.id")
          .addGroupBy("a.name")
          .addGroupBy("a.account_type")
          .addGroupBy("EXTRACT(YEAR FROM t.transaction_date)")
          .addGroupBy("EXTRACT(MONTH FROM t.transaction_date)")
          .getRawMany();
        return [parents, splits] as const;
      },
    );
    return this.toTransferAnalyses(
      [...parentRows, ...splitRows],
      analysisMonths,
    );
  }

  /**
   * The sources of the user's transfers in, per month: the signed net of the
   * legs in their other accounts whose counterpart is the source, through the
   * builders a transfer income line reads (`incomingParentTransfers`). Each
   * month is clamped at zero, as a period's actual is, and a source that never
   * paid in is left out. Only the user's own accounts: `apply` refuses any
   * other as a source.
   *
   * A suggestion is a starting amount, not a forecast of the line's actual.
   * The analysis runs before the wizard knows the budget's excluded accounts,
   * so a leg into an account the budget will exclude (HISA -> RRSP with both
   * excluded) is still counted here, though the line will never count it. And
   * like the outgoing analysis, legs into accounts of different currencies are
   * summed as raw amounts, unconverted.
   */
  private async getTransfersBySource(
    userId: string,
    startDate: string,
    endDate: string,
    analysisMonths: number,
    linedTransferCategoryIds: readonly string[] = [],
  ): Promise<Omit<TransferAnalysis, "suggested">[]> {
    const window = { userId, periodStart: startDate, periodEnd: endDate };
    const notLined = (column: string): [string, Record<string, unknown>] =>
      linedTransferCategoryIds.length === 0
        ? ["TRUE", {}]
        : [
            `(${column} IS NULL OR ${column} NOT IN (:...linedTransferCategoryIds))`,
            { linedTransferCategoryIds: [...linedTransferCategoryIds] },
          ];
    const [parentRows, splitRows] = await withScopedDb(
      this.dataSource,
      async (m) => {
        const parents = await incomingParentTransfers(
          m.getRepository(Transaction),
          window,
        )
          .innerJoin("lt.account", "a")
          .andWhere("a.user_id = :userId")
          .andWhere(...notLined("t.category_id"))
          .select("a.id", "accountId")
          .addSelect("a.name", "accountName")
          .addSelect("a.account_type", "accountType")
          .addSelect("EXTRACT(YEAR FROM t.transaction_date)::int", "year")
          .addSelect("EXTRACT(MONTH FROM t.transaction_date)::int", "month")
          .addSelect(`SUM(${PARENT_TRANSFER_AMOUNT})`, "total")
          .groupBy("a.id")
          .addGroupBy("a.name")
          .addGroupBy("a.account_type")
          .addGroupBy("EXTRACT(YEAR FROM t.transaction_date)")
          .addGroupBy("EXTRACT(MONTH FROM t.transaction_date)")
          .getRawMany();
        const splits = await incomingSplitTransfers(
          m.getRepository(TransactionSplit),
          window,
        )
          .innerJoin("s.transferAccount", "a")
          .andWhere("a.user_id = :userId")
          .andWhere(...notLined("s.category_id"))
          .select("a.id", "accountId")
          .addSelect("a.name", "accountName")
          .addSelect("a.account_type", "accountType")
          .addSelect("EXTRACT(YEAR FROM t.transaction_date)::int", "year")
          .addSelect("EXTRACT(MONTH FROM t.transaction_date)::int", "month")
          .addSelect(`SUM(${SPLIT_TRANSFER_AMOUNT})`, "total")
          .groupBy("a.id")
          .addGroupBy("a.name")
          .addGroupBy("a.account_type")
          .addGroupBy("EXTRACT(YEAR FROM t.transaction_date)")
          .addGroupBy("EXTRACT(MONTH FROM t.transaction_date)")
          .getRawMany();
        return [parents, splits] as const;
      },
    );
    return this.toTransferAnalyses(
      [...parentRows, ...splitRows],
      analysisMonths,
      { clampMonthsAtZero: true },
    ).filter((t) => t.monthlyOccurrences > 0);
  }

  /** Per-account monthly statistics of transfer rows grouped by month. */
  private toTransferAnalyses(
    rows: Array<{
      accountId: string;
      accountName: string;
      accountType: string;
      year: number;
      month: number;
      total: string | null;
    }>,
    analysisMonths: number,
    { clampMonthsAtZero = false }: { clampMonthsAtZero?: boolean } = {},
  ): Omit<TransferAnalysis, "suggested">[] {
    const accountMap = new Map<
      string,
      {
        accountId: string;
        accountName: string;
        accountType: string;
        monthlyTotals: Map<string, number>;
      }
    >();

    for (const row of rows) {
      const key = row.accountId;
      if (!accountMap.has(key)) {
        accountMap.set(key, {
          accountId: row.accountId,
          accountName: row.accountName,
          accountType: row.accountType,
          monthlyTotals: new Map(),
        });
      }

      const entry = accountMap.get(key)!;
      const monthKey = `${row.year}-${String(row.month).padStart(2, "0")}`;
      const existing = entry.monthlyTotals.get(monthKey) || 0;
      entry.monthlyTotals.set(
        monthKey,
        roundMoney(existing + parseFloat(row.total || "0")),
      );
    }

    const results: Omit<TransferAnalysis, "suggested">[] = [];

    for (const entry of accountMap.values()) {
      const monthlyAmounts = this.buildMonthlyArray(
        entry.monthlyTotals,
        analysisMonths,
      ).map((amount) => (clampMonthsAtZero ? Math.max(amount, 0) : amount));

      const nonZeroMonths = monthlyAmounts.filter((m) => m > 0).length;
      const sortedForPercentiles = [...monthlyAmounts].sort((a, b) => a - b);

      results.push({
        accountId: entry.accountId,
        accountName: entry.accountName,
        accountType: entry.accountType,
        average: roundMoney(this.mean(monthlyAmounts)),
        median: roundMoney(this.percentile(sortedForPercentiles, 50)),
        p25: roundMoney(this.percentile(sortedForPercentiles, 25)),
        p75: roundMoney(this.percentile(sortedForPercentiles, 75)),
        min: roundMoney(sortedForPercentiles[0] ?? 0),
        max: roundMoney(
          sortedForPercentiles[sortedForPercentiles.length - 1] ?? 0,
        ),
        stdDev: roundMoney(this.standardDeviation(monthlyAmounts)),
        monthlyAmounts,
        monthlyOccurrences: nonZeroMonths,
        isFixed: this.isFixedExpense(monthlyAmounts),
        seasonalMonths: this.detectSeasonalPeaks(monthlyAmounts),
      });
    }

    return results.sort((a, b) => b.median - a.median);
  }

  private getSuggestedAmountFromStats(
    stats: { p25: number; median: number; p75: number; average: number },
    profile: BudgetProfile,
  ): number {
    let base: number;
    switch (profile) {
      case BudgetProfile.COMFORTABLE:
        base = stats.p75;
        break;
      case BudgetProfile.AGGRESSIVE:
        base = stats.p25;
        break;
      case BudgetProfile.ON_TRACK:
      default:
        base = stats.median;
    }

    if (base === 0 && stats.average > 0) {
      return roundMoney(stats.average);
    }

    return roundMoney(base);
  }

  private formatDate(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
}
