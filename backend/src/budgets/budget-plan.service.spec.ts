import { BadRequestException, NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";
import {
  createScopedDbMocks,
  DataSourceMock,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";
import {
  BudgetPlanService,
  budgetTakesMonthlyPlan,
} from "./budget-plan.service";
import { BudgetsService } from "./budgets.service";
import { Budget, BudgetStrategy, BudgetType } from "./entities/budget.entity";
import {
  BudgetCategory,
  RolloverType,
} from "./entities/budget-category.entity";
import { BudgetCategoryMonth } from "./entities/budget-category-month.entity";
import { BudgetPeriod } from "./entities/budget-period.entity";
import { BudgetPeriodCategory } from "./entities/budget-period-category.entity";
import { Currency } from "../currencies/entities/currency.entity";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

const LINE = "11111111-1111-4111-8111-111111111111";
const INCOME = "22222222-2222-4222-8222-222222222222";

describe("BudgetPlanService (INV-BUDGET-007)", () => {
  let service: BudgetPlanService;
  let manager: ManagerMock;
  let dataSource: DataSourceMock;
  let budgets: Record<string, jest.Mock>;
  let lines: Record<string, jest.Mock>;
  let months: Record<string, jest.Mock>;
  let periods: Record<string, jest.Mock>;
  let periodLines: Record<string, jest.Mock>;
  let budgetsService: Record<string, jest.Mock>;

  const budget = (over: Partial<Budget> = {}) =>
    ({
      id: "budget-1",
      userId: "user-1",
      strategy: BudgetStrategy.FIXED,
      incomeLinked: false,
      budgetType: BudgetType.MONTHLY,
      currencyCode: "EUR",
      ...over,
    }) as Budget;

  const line = (over: Partial<BudgetCategory> = {}) =>
    ({
      id: LINE,
      budgetId: "budget-1",
      amount: 500,
      isIncome: false,
      rolloverType: RolloverType.NONE,
      ...over,
    }) as BudgetCategory;

  beforeEach(() => {
    budgets = { findOne: jest.fn().mockResolvedValue(budget()) };
    lines = { find: jest.fn().mockResolvedValue([line()]) };
    months = { delete: jest.fn() };
    periods = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
    };
    periodLines = { find: jest.fn().mockResolvedValue([]), update: jest.fn() };
    const currencies = {
      query: jest.fn().mockResolvedValue([{ code: "EUR", decimal_places: 2 }]),
    };
    ({ manager, dataSource } = createScopedDbMocks([
      [Budget, budgets],
      [BudgetCategory, lines],
      [BudgetCategoryMonth, months],
      [BudgetPeriod, periods],
      [BudgetPeriodCategory, periodLines],
      [Currency, currencies],
    ]));
    budgetsService = {
      invalidateCategoryActuals: jest.fn(),
      findOneWithGroups: jest.fn().mockResolvedValue({ id: "budget-1" }),
    };
    service = new BudgetPlanService(
      dataSource as unknown as DataSource,
      budgetsService as unknown as BudgetsService,
    );
  });

  const writes = () =>
    manager.query.mock.calls.length +
    months.delete.mock.calls.length +
    periodLines.update.mock.calls.length;

  it("takes a plan only on a Fixed, monthly budget that is not income-linked", () => {
    expect(budgetTakesMonthlyPlan(budget())).toBe(true);
    expect(
      budgetTakesMonthlyPlan(budget({ strategy: BudgetStrategy.ROLLOVER })),
    ).toBe(false);
    expect(budgetTakesMonthlyPlan(budget({ incomeLinked: true }))).toBe(false);
    expect(
      budgetTakesMonthlyPlan(budget({ budgetType: BudgetType.ANNUAL })),
    ).toBe(false);
  });

  it("stores a month amount at the currency's places and locks the budget first", async () => {
    await service.savePlan("user-1", "budget-1", [
      { budgetCategoryId: LINE, month: "2027-01", amount: 1200.123456 },
    ]);
    // FOR NO KEY UPDATE: a close's foreign-key check on this row is not blocked.
    expect(budgets.findOne).toHaveBeenCalledWith({
      where: { id: "budget-1", userId: "user-1" },
      lock: { mode: "for_no_key_update" },
    });
    // Then the open period, so a save queues behind a close in progress.
    expect(periods.findOne).toHaveBeenCalledWith({
      where: { budgetId: "budget-1", status: "OPEN" },
      lock: { mode: "pessimistic_write" },
    });
    // And the lines, so a concurrent update cannot turn rollover on between
    // the check and the write.
    expect(lines.find).toHaveBeenCalledWith(
      expect.objectContaining({ lock: { mode: "pessimistic_write" } }),
    );
    const insert = manager.query.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO budget_category_months"),
    );
    expect(insert?.[1]).toEqual([LINE, "2027-01-01", 1200.1235]);
    expect(String(insert?.[0])).toContain("ON CONFLICT");
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(budgetsService.invalidateCategoryActuals).toHaveBeenCalledWith(
      "budget-1",
    );
  });

  it("clears a month with null", async () => {
    await service.savePlan("user-1", "budget-1", [
      { budgetCategoryId: LINE, month: "2027-02", amount: null },
    ]);
    expect(months.delete).toHaveBeenCalledWith({
      budgetCategoryId: LINE,
      month: "2027-02-01",
    });
    expect(manager.query).not.toHaveBeenCalled();
  });

  it.each([
    ["a non-Fixed budget", budget({ strategy: BudgetStrategy.ZERO_BASED })],
    ["an income-linked budget", budget({ incomeLinked: true })],
  ])("refuses %s, writing nothing", async (_label, refused) => {
    budgets.findOne.mockResolvedValue(refused);
    await expect(
      service.savePlan("user-1", "budget-1", [
        { budgetCategoryId: LINE, month: "2027-01", amount: 1 },
      ]),
    ).rejects.toThrow(BadRequestException);
    expect(writes()).toBe(0);
  });

  it("refuses a rolling line, writing nothing", async () => {
    lines.find.mockResolvedValue([
      line({ rolloverType: RolloverType.MONTHLY }),
    ]);
    await expect(
      service.savePlan("user-1", "budget-1", [
        { budgetCategoryId: LINE, month: "2027-01", amount: 1 },
      ]),
    ).rejects.toThrow(BadRequestException);
    expect(writes()).toBe(0);
  });

  it("404s a line of another budget, writing nothing", async () => {
    lines.find.mockResolvedValue([]);
    await expect(
      service.savePlan("user-1", "budget-1", [
        { budgetCategoryId: LINE, month: "2027-01", amount: 1 },
      ]),
    ).rejects.toThrow(NotFoundException);
    expect(writes()).toBe(0);
  });

  it("404s a budget the caller does not own", async () => {
    budgets.findOne.mockResolvedValue(null);
    await expect(
      service.savePlan("user-1", "budget-1", [
        { budgetCategoryId: LINE, month: "2027-01", amount: 1 },
      ]),
    ).rejects.toThrow(NotFoundException);
    expect(writes()).toBe(0);
  });

  it("refuses the same cell twice, writing nothing", async () => {
    await expect(
      service.savePlan("user-1", "budget-1", [
        { budgetCategoryId: LINE, month: "2027-01", amount: 1 },
        { budgetCategoryId: LINE, month: "2027-01", amount: 2 },
      ]),
    ).rejects.toThrow(BadRequestException);
    expect(writes()).toBe(0);
  });

  it("restates an existing period's record of an expense line and its total by the difference", async () => {
    periods.find.mockResolvedValue([{ id: "p-1", periodStart: "2027-01-01" }]);
    periodLines.find.mockResolvedValue([
      {
        id: "pc-1",
        budgetPeriodId: "p-1",
        budgetCategoryId: LINE,
        budgetedAmount: 500,
        rolloverIn: 25,
      },
    ]);
    await service.savePlan("user-1", "budget-1", [
      { budgetCategoryId: LINE, month: "2027-01", amount: 1700 },
    ]);
    expect(periods.find).toHaveBeenCalledWith(
      expect.objectContaining({ lock: { mode: "pessimistic_write" } }),
    );
    expect(periodLines.update).toHaveBeenCalledWith(
      { id: "pc-1" },
      { budgetedAmount: 1700, effectiveBudget: 1725 },
    );
    const total = manager.query.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE budget_periods"),
    );
    expect(total?.[1]).toEqual([1200, "p-1"]);
  });

  it("restates a cleared month back to the line's amount", async () => {
    periods.find.mockResolvedValue([{ id: "p-1", periodStart: "2027-01-01" }]);
    periodLines.find.mockResolvedValue([
      {
        id: "pc-1",
        budgetPeriodId: "p-1",
        budgetCategoryId: LINE,
        budgetedAmount: 1700,
        rolloverIn: 0,
      },
    ]);
    await service.savePlan("user-1", "budget-1", [
      { budgetCategoryId: LINE, month: "2027-01", amount: null },
    ]);
    expect(periodLines.update).toHaveBeenCalledWith(
      { id: "pc-1" },
      { budgetedAmount: 500, effectiveBudget: 500 },
    );
    const total = manager.query.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE budget_periods"),
    );
    expect(total?.[1]).toEqual([-1200, "p-1"]);
  });

  it("leaves an income line's period total alone and skips an unchanged record", async () => {
    lines.find.mockResolvedValue([
      line({ id: INCOME, isIncome: true, amount: 2000 }),
      line(),
    ]);
    periods.find.mockResolvedValue([{ id: "p-1", periodStart: "2027-04-01" }]);
    periodLines.find.mockResolvedValue([
      {
        id: "pc-i",
        budgetPeriodId: "p-1",
        budgetCategoryId: INCOME,
        budgetedAmount: 2000,
        rolloverIn: 0,
      },
      {
        id: "pc-e",
        budgetPeriodId: "p-1",
        budgetCategoryId: LINE,
        budgetedAmount: 500,
        rolloverIn: 0,
      },
    ]);
    await service.savePlan("user-1", "budget-1", [
      { budgetCategoryId: INCOME, month: "2027-04", amount: 4000 },
      { budgetCategoryId: LINE, month: "2027-04", amount: 500 },
    ]);
    expect(periodLines.update).toHaveBeenCalledTimes(1);
    expect(periodLines.update).toHaveBeenCalledWith(
      { id: "pc-i" },
      { budgetedAmount: 4000, effectiveBudget: 4000 },
    );
    expect(
      manager.query.mock.calls.some(([sql]) =>
        String(sql).includes("UPDATE budget_periods"),
      ),
    ).toBe(false);
  });

  it("writes nothing for an empty request but still checks the budget", async () => {
    await service.savePlan("user-1", "budget-1", []);
    expect(budgets.findOne).toHaveBeenCalled();
    expect(writes()).toBe(0);
  });
});
