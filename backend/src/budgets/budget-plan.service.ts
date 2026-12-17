import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DataSource, EntityManager, In } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { roundMoney } from "../common/round.util";
import {
  loadCurrencyPlaces,
  moneyDecimalsForCode,
} from "../common/currency-places.util";
import { tr } from "../i18n/translate";
import { Budget, BudgetStrategy, BudgetType } from "./entities/budget.entity";
import {
  BudgetCategory,
  RolloverType,
} from "./entities/budget-category.entity";
import { BudgetCategoryMonth } from "./entities/budget-category-month.entity";
import { BudgetPeriod } from "./entities/budget-period.entity";
import { BudgetPeriodCategory } from "./entities/budget-period-category.entity";
import { effectiveLineBudget } from "./budget-rollover.util";
import { BudgetsService } from "./budgets.service";
import { BudgetPlanCellDto } from "./dto/update-budget-plan.dto";

/**
 * Whether `budget` takes a monthly plan (docs/specs/budget-monthly-plan.md
 * section 2): a Fixed, monthly budget that is not income-linked. The client's
 * `budgetPlanEditable` mirrors this as a hint; this is the rule.
 */
export function budgetTakesMonthlyPlan(
  budget: Pick<Budget, "strategy" | "incomeLinked" | "budgetType">,
): boolean {
  return (
    budget.strategy === BudgetStrategy.FIXED &&
    !budget.incomeLinked &&
    budget.budgetType === BudgetType.MONTHLY
  );
}

/**
 * The write of a budget's monthly plan (INV-BUDGET-007). Every refusal runs
 * inside the transaction that writes, before the first write, so a refused
 * request has written nothing.
 */
@Injectable()
export class BudgetPlanService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly budgetsService: BudgetsService,
  ) {}

  async savePlan(
    userId: string,
    budgetId: string,
    cells: BudgetPlanCellDto[],
  ): Promise<Budget> {
    await withScopedDb(this.dataSource, (m) =>
      this.writePlan(m, userId, budgetId, cells),
    );
    this.budgetsService.invalidateCategoryActuals(budgetId);
    return this.budgetsService.findOneWithGroups(userId, budgetId);
  }

  private async writePlan(
    m: EntityManager,
    userId: string,
    budgetId: string,
    cells: BudgetPlanCellDto[],
  ): Promise<void> {
    // The budget row first, as `addCategory` locks it before the open
    // period: a concurrent strategy change cannot land between the check
    // below and the writes, and the order matches the other budget writers.
    const budget = await m.getRepository(Budget).findOne({
      where: { id: budgetId, userId },
      lock: { mode: "pessimistic_write" },
    });
    if (!budget) {
      throw new NotFoundException(
        tr("errors.budgets.notFound", `Budget with ID ${budgetId} not found`, {
          id: budgetId,
        }),
      );
    }
    if (!budgetTakesMonthlyPlan(budget)) {
      throw new BadRequestException(
        tr(
          "errors.budgets.planNeedsFixedBudget",
          "Monthly amounts can only be planned on a Fixed monthly budget that is not income-linked.",
        ),
      );
    }
    if (cells.length === 0) return;

    const seen = new Set<string>();
    for (const cell of cells) {
      const key = `${cell.budgetCategoryId}|${cell.month}`;
      if (seen.has(key)) {
        throw new BadRequestException(
          tr(
            "errors.budgets.planDuplicateCell",
            "The same line and month were sent twice.",
          ),
        );
      }
      seen.add(key);
    }

    const lineIds = [...new Set(cells.map((c) => c.budgetCategoryId))];
    const lines = await m.getRepository(BudgetCategory).find({
      where: { id: In(lineIds), budgetId },
    });
    const lineById = new Map(lines.map((line) => [line.id, line]));
    for (const id of lineIds) {
      if (!lineById.has(id)) {
        throw new NotFoundException(
          tr(
            "errors.budgets.budgetCategoryNotFound",
            `Budget category with ID ${id} not found`,
            { id },
          ),
        );
      }
    }
    // A rolling line carries its balance into the next month: a changed
    // past month would leave every later carry wrong (spec section 2).
    if (lines.some((line) => line.rolloverType !== RolloverType.NONE)) {
      throw new BadRequestException(
        tr(
          "errors.budgets.planRollingLine",
          "A line that rolls over cannot have monthly amounts. Turn off its rollover first.",
        ),
      );
    }

    const places = await loadCurrencyPlaces(m, [budget.currencyCode]);
    const decimals = moneyDecimalsForCode(places, budget.currencyCode);
    const planOf = (cell: BudgetPlanCellDto): number =>
      cell.amount === null
        ? Number(lineById.get(cell.budgetCategoryId)!.amount)
        : roundMoney(cell.amount, decimals);

    for (const cell of cells) {
      const month = `${cell.month}-01`;
      if (cell.amount === null) {
        await m
          .getRepository(BudgetCategoryMonth)
          .delete({ budgetCategoryId: cell.budgetCategoryId, month });
      } else {
        await m.query(
          `INSERT INTO budget_category_months (budget_category_id, month, amount)
           VALUES ($1, $2::DATE, $3)
           ON CONFLICT (budget_category_id, month)
           DO UPDATE SET amount = EXCLUDED.amount`,
          [cell.budgetCategoryId, month, roundMoney(cell.amount, decimals)],
        );
      }
    }

    await this.restatePeriods(
      m,
      budgetId,
      cells.map((cell) => ({
        line: lineById.get(cell.budgetCategoryId)!,
        month: `${cell.month}-01`,
        planned: planOf(cell),
      })),
      decimals,
    );
  }

  /**
   * A month that already has a budget period keeps its record of the line in
   * step with the plan (spec section 2, decision 6): the line's
   * `budgeted_amount` and `effective_budget`, and the period's
   * `total_budgeted` by the same difference for an expense line. The period
   * rows are locked before they are read, the order a close takes them in.
   */
  private async restatePeriods(
    m: EntityManager,
    budgetId: string,
    changes: { line: BudgetCategory; month: string; planned: number }[],
    decimals: number,
  ): Promise<void> {
    const months = [...new Set(changes.map((c) => c.month))];
    const periods = await m.getRepository(BudgetPeriod).find({
      where: { budgetId, periodStart: In(months) },
      lock: { mode: "pessimistic_write" },
    });
    if (periods.length === 0) return;
    const periodByMonth = new Map(periods.map((p) => [p.periodStart, p]));
    const records = await m.getRepository(BudgetPeriodCategory).find({
      where: {
        budgetPeriodId: In(periods.map((p) => p.id)),
        budgetCategoryId: In([...new Set(changes.map((c) => c.line.id))]),
      },
    });
    const recordOf = new Map(
      records.map((r) => [`${r.budgetPeriodId}|${r.budgetCategoryId}`, r]),
    );

    for (const change of changes) {
      const period = periodByMonth.get(change.month);
      if (!period) continue;
      const record = recordOf.get(`${period.id}|${change.line.id}`);
      // A line added after the period opened has no record to restate.
      if (!record) continue;
      const delta = roundMoney(
        change.planned - Number(record.budgetedAmount),
        decimals,
      );
      if (delta === 0) continue;
      await m.getRepository(BudgetPeriodCategory).update(
        { id: record.id },
        {
          budgetedAmount: change.planned,
          effectiveBudget: effectiveLineBudget(
            change.planned,
            Number(record.rolloverIn),
          ),
        },
      );
      if (!change.line.isIncome) {
        await m.query(
          `UPDATE budget_periods
              SET total_budgeted = COALESCE(total_budgeted, 0) + $1
            WHERE id = $2`,
          [delta, period.id],
        );
      }
    }
  }
}
