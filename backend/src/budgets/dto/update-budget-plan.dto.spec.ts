import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";

import { BudgetPlanCellDto } from "./update-budget-plan.dto";

const LINE = "7b0c4c9e-3f2a-4d55-9a61-0d2b8f9b6c11";

const errorsOf = (cell: Record<string, unknown>) =>
  validateSync(plainToInstance(BudgetPlanCellDto, cell), {
    whitelist: true,
    forbidNonWhitelisted: true,
  }).map((e) => e.property);

describe("BudgetPlanCellDto", () => {
  it("takes a month of the years the annual report covers, and null to clear it", () => {
    expect(
      errorsOf({ budgetCategoryId: LINE, month: "2027-04", amount: 4000 }),
    ).toEqual([]);
    expect(
      errorsOf({ budgetCategoryId: LINE, month: "1900-01", amount: null }),
    ).toEqual([]);
  });

  it("refuses a month PostgreSQL cannot hold as a date, or no month at all", () => {
    for (const month of [
      "0000-01",
      "2100-01",
      "2027-13",
      "2027-4",
      "2027-04-01",
    ]) {
      expect(errorsOf({ budgetCategoryId: LINE, month, amount: 1 })).toEqual([
        "month",
      ]);
    }
  });

  it("refuses a negative amount and one past the line amount's bound", () => {
    expect(
      errorsOf({ budgetCategoryId: LINE, month: "2027-04", amount: -1 }),
    ).toEqual(["amount"]);
    expect(
      errorsOf({
        budgetCategoryId: LINE,
        month: "2027-04",
        amount: 1_000_000_000_000,
      }),
    ).toEqual(["amount"]);
  });
});
