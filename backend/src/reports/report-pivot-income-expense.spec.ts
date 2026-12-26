import { BadRequestException } from "@nestjs/common";
import { FxConversion } from "../common/fx-conversion";
import type { Category } from "../categories/entities/category.entity";
import type { CategoryType } from "../categories/category-type.util";
import type { Transaction } from "../transactions/entities/transaction.entity";
import type { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import {
  DirectionFilter,
  MetricType,
  PivotField,
  PivotPercentOf,
  ReportCategoryType,
  PivotSortBy,
  SortDirection,
  type PivotConfig,
  type ReportConfig,
} from "./entities/custom-report.entity";
import {
  buildPivot,
  validatePivotLayout,
  type PivotConverter,
} from "./report-pivot";
import type { PivotFigure, PivotResult } from "./dto/pivot-result.dto";

const category = (
  id: string,
  name: string,
  categoryType: CategoryType,
  parentId: string | null = null,
): Category => ({ id, name, categoryType, parentId, color: null }) as Category;

const categoryMap = new Map(
  [
    category("c-pensions", "Pensions", "income"),
    category("c-car", "Car", "expense"),
    category("c-fuel", "Fuel", "expense", "c-car"),
    category("c-insurance", "Insurance", "expense", "c-car"),
    category("c-household", "Household", "expense"),
    category("c-savings", "Savings", "transfer"),
    // A row from before types were inherited: its own type is not its parent's.
    category("c-rebate", "Rebate", "income", "c-car"),
  ].map((c) => [c.id, c]),
);

const JAN = "2026-01-15";
const FEB = "2026-02-15";

let seq = 0;
function tx(
  amount: number,
  categoryId: string | null,
  transactionDate = JAN,
  fields: Omit<Partial<Transaction>, "splits"> & {
    splits?: Partial<TransactionSplit>[];
  } = {},
): Transaction {
  seq += 1;
  return {
    id: `tx-${seq}`,
    amount,
    currencyCode: "EUR",
    transactionDate,
    accountId: "acc-1",
    account: { name: "Chequing", accountType: "CHEQUING" },
    categoryId,
    payeeId: null,
    payeeName: null,
    isTransfer: false,
    isSplit: !!fields.splits,
    tags: [],
    ...fields,
  } as unknown as Transaction;
}

/** The issue's example: Income 6,200, Expenses 3,100, Net income 3,100. */
const issueExample = () => [
  tx(3000, "c-pensions", JAN),
  tx(3200, "c-pensions", FEB),
  tx(-200, "c-fuel", JAN),
  tx(-250, "c-fuel", FEB),
  tx(-300, "c-insurance", JAN),
  tx(-350, "c-insurance", FEB),
  tx(-1000, "c-household", JAN),
  tx(-1000, "c-household", FEB),
];

const converter: PivotConverter = {
  places: 2,
  convert: (line) =>
    line.currency === "XXX" ? null : FxConversion.identity(line.amount),
  onLeftOut: () => undefined,
  onProvisional: () => undefined,
};

const byMonth: PivotConfig = {
  rows: { field: PivotField.INCOME_EXPENSE },
  columns: { field: PivotField.MONTH },
};

function run(
  transactions: Transaction[],
  pivot: PivotConfig = byMonth,
  overrides: Partial<ReportConfig> = {},
  categories = categoryMap,
) {
  return buildPivot({
    transactions,
    config: {
      metric: MetricType.TOTAL_AMOUNT,
      includeTransfers: false,
      direction: DirectionFilter.BOTH,
      ...overrides,
    },
    pivot,
    conv: converter,
    ctx: {
      categoryMap: categories,
      payeeMap: new Map(),
      transferMeasure: false,
    },
    truncated: false,
  });
}

/** The table as the reader sees it: depth, label, each column, the total. */
function table(pivot: PivotResult): unknown[][] {
  const read = (figure: PivotFigure | undefined | null) =>
    figure ? figure.value : undefined;
  const columns = pivot.columns.headers.map((h) => h.key);
  return [
    ...pivot.rows.headers.map((row) => [
      row.depth,
      row.label,
      ...columns.map((c) => read(pivot.cells[row.key][c])),
      read(pivot.rowTotals[row.key]),
    ]),
    [
      0,
      pivot.rows.total?.label ?? "Total",
      ...columns.map((c) => read(pivot.columnTotals[c])),
      read(pivot.grandTotal),
    ],
  ];
}

describe("pivot table: Income and expenses", () => {
  it("lays out the issue's example, an expense read as a cost and the table closing on Net income", () => {
    const { pivot, summary } = run(issueExample());

    expect(pivot.columns.headers.map((h) => h.key)).toEqual([
      "2026-01",
      "2026-02",
    ]);
    expect(table(pivot)).toEqual([
      [0, "Income", 3000, 3200, 6200],
      [1, "Pensions", 3000, 3200, 6200],
      [0, "Expenses", 1500, 1600, 3100],
      [1, "Car", 500, 600, 1100],
      [2, "Fuel", 200, 250, 450],
      [2, "Insurance", 300, 350, 650],
      [1, "Household", 1000, 1000, 2000],
      [0, "Net income", 1500, 1600, 3100],
    ]);
    expect(
      pivot.rows.headers.filter((h) => h.subtotal).map((h) => h.label),
    ).toEqual(["Income", "Expenses", "Car"]);
    expect(pivot.rows.total?.special).toBe("netIncome");
    expect(summary.total).toBe(3100);
  });

  it("keeps a transfer out of Net income, in a section of its own above the Overall total", () => {
    const { pivot, summary } = run(
      [...issueExample(), tx(-400, null, JAN, { isTransfer: true })],
      byMonth,
      { includeTransfers: true },
    );

    expect(table(pivot).slice(-5)).toEqual([
      [1, "Household", 1000, 1000, 2000],
      [0, "Net income", 1500, 1600, 3100],
      [0, "Transfers", -400, undefined, -400],
      [1, "No category", -400, undefined, -400],
      [0, "Overall total", 1100, 1600, 2700],
    ]);
    expect(pivot.rows.total).toMatchObject({
      special: "overallTotal",
      drill: {},
    });
    expect(summary.total).toBe(2700);
  });

  it("files a transfer leg under Transfers whatever category it holds, a split's transfer line too", () => {
    const { pivot } = run(
      [
        tx(-400, "c-household", JAN, { isTransfer: true }),
        tx(-90, null, JAN, {
          splits: [
            { amount: -60, categoryId: "c-household", transferAccountId: null },
            {
              amount: -30,
              categoryId: "c-savings",
              transferAccountId: "acc-2",
            },
          ],
        }),
      ],
      byMonth,
      { includeTransfers: true },
    );

    expect(table(pivot)).toEqual([
      [0, "Expenses", 60, 60],
      [1, "Household", 60, 60],
      [0, "Net income", -60, -60],
      [0, "Transfers", -430, -430],
      [1, "Household", -400, -400],
      [1, "Savings", -30, -30],
      [0, "Overall total", -490, -490],
    ]);
  });

  describe("a line with no category", () => {
    it("goes to Income, whole, when its lines net above zero over the report", () => {
      const { pivot } = run([
        tx(-10, "c-household", JAN),
        tx(500, null, JAN),
        tx(-100, null, FEB),
      ]);
      expect(table(pivot)).toEqual([
        [0, "Income", 500, -100, 400],
        [1, "Uncategorized", 500, -100, 400],
        [0, "Expenses", 10, undefined, 10],
        [1, "Household", 10, undefined, 10],
        [0, "Net income", 490, -100, 390],
      ]);
    });

    it("goes to Expenses when they do not, a split's line with it", () => {
      const { pivot } = run([
        tx(20, null, JAN),
        tx(-100, null, JAN, {
          splits: [
            { amount: -70, categoryId: "c-household" },
            { amount: -30, categoryId: null },
          ],
        }),
      ]);
      expect(table(pivot)).toEqual([
        [0, "Expenses", 80, 80],
        [1, "Household", 70, 70],
        [1, "Uncategorized", 10, 10],
        [0, "Net income", -80, -80],
      ]);
    });
  });

  it("reads a category whose refunds exceed its spending as a negative cost", () => {
    const { pivot } = run([tx(-30, "c-fuel"), tx(80, "c-fuel")]);
    expect(table(pivot)).toEqual([
      [0, "Expenses", -50, -50],
      [1, "Car", -50, -50],
      [2, "Fuel", -50, -50],
      [0, "Net income", 50, 50],
    ]);
  });

  it("keeps a tree in one section, by the type at its top", () => {
    const { pivot } = run([tx(-200, "c-fuel"), tx(25, "c-rebate")]);
    expect(table(pivot)).toEqual([
      [0, "Expenses", 175, 175],
      [1, "Car", 175, 175],
      [2, "Fuel", 200, 200],
      [2, "Rebate", -25, -25],
      [0, "Net income", -175, -175],
    ]);
  });

  it("orders categories inside each section by the cost shown, Income still first", () => {
    const { pivot } = run([...issueExample()], {
      ...byMonth,
      rows: {
        field: PivotField.INCOME_EXPENSE,
        sortBy: PivotSortBy.TOTAL,
        sortDirection: SortDirection.DESC,
      },
    });
    expect(pivot.rows.headers.map((h) => h.label)).toEqual([
      "Income",
      "Pensions",
      "Expenses",
      "Household",
      "Car",
      "Insurance",
      "Fuel",
    ]);
  });

  it("goes across the columns as well as down the rows", () => {
    const { pivot } = run(issueExample(), {
      rows: { field: PivotField.MONTH },
      columns: { field: PivotField.INCOME_EXPENSE },
    });
    expect(pivot.columns.headers.map((h) => h.label)).toEqual([
      "Income",
      "Pensions",
      "Expenses",
      "Car",
      "Fuel",
      "Insurance",
      "Household",
    ]);
    expect(pivot.cells["2026-01"].expense.value).toBe(1500);
    expect(pivot.columnTotals.expense.value).toBe(3100);
    expect(pivot.rowTotals["2026-01"].value).toBe(1500);
    expect(pivot.columns.total?.label).toBe("Net income");
    expect(pivot.rows.total).toBeUndefined();
  });

  describe("without a net", () => {
    it("counts transactions, unsigned, and closes on Total", () => {
      const { pivot } = run(
        [...issueExample(), tx(-400, null, JAN, { isTransfer: true })],
        byMonth,
        { metric: MetricType.COUNT, includeTransfers: true },
      );
      expect(pivot.rows.headers.map((h) => h.special).filter(Boolean)).toEqual([
        "income",
        "expense",
        "transfers",
        "noCategory",
      ]);
      expect(pivot.rowTotals.expense.value).toBe(6);
      expect(pivot.rows.total).toBeUndefined();
      expect(pivot.grandTotal?.value).toBe(9);
    });

    it("averages an expense as a cost and closes on Total", () => {
      const { pivot } = run(issueExample(), byMonth, {
        metric: MetricType.AVERAGE,
      });
      expect(pivot.rowTotals["expense/c-fuel"].value).toBe(225);
      expect(pivot.rowTotals.income.value).toBe(3100);
      expect(pivot.rows.total).toBeUndefined();
      expect(pivot.grandTotal?.value).toBe(387.5);
    });

    it.each<[string, Partial<ReportConfig>]>([
      ["one direction", { direction: DirectionFilter.OUTGOING }],
      ["one category type", { categoryType: ReportCategoryType.EXPENSE }],
    ])(
      "closes a report that reads %s on Total, a cost where Expenses is all it sums",
      (_name, config) => {
        const spending = issueExample().filter((row) => Number(row.amount) < 0);
        const { pivot, summary } = run(spending, byMonth, config);
        expect(table(pivot)[0]).toEqual([0, "Expenses", 1500, 1600, 3100]);
        expect(table(pivot).slice(-1)[0]).toEqual([
          0,
          "Total",
          1500,
          1600,
          3100,
        ]);
        // The headline is the report's own, in the ledger's sign.
        expect(summary.total).toBe(-3100);
      },
    );

    /** Each column's top-level lines, added up as a reader would. */
    const topLevelSums = (pivot: PivotResult) => {
      const lines = table(pivot)
        .slice(0, -1)
        .filter(([depth]) => depth === 0);
      return lines[0]
        .slice(2)
        .map((_, column) =>
          lines.reduce((sum, line) => sum + Number(line[column + 2] ?? 0), 0),
        );
    };

    it.each<[string, Partial<ReportConfig>]>([
      ["one category type", { categoryType: ReportCategoryType.EXPENSE }],
      ["one direction", { direction: DirectionFilter.OUTGOING }],
    ])(
      "adds expenses and transfers up to the Total of a report that reads %s",
      (_name, config) => {
        const { pivot } = run(
          [
            tx(-170, "c-household"),
            tx(-5, "c-household", FEB, { isTransfer: true }),
            tx(-400, "c-household", JAN, { isTransfer: true }),
          ],
          byMonth,
          { includeTransfers: true, ...config },
        );
        expect(table(pivot)).toEqual([
          [0, "Expenses", -170, undefined, -170],
          [1, "Household", -170, undefined, -170],
          [0, "Transfers", -400, -5, -405],
          [1, "Household", -400, -5, -405],
          [0, "Total", -570, -5, -575],
        ]);
        expect(topLevelSums(pivot)).toEqual([-570, -5, -575]);
      },
    );

    it("adds a negative income line and expenses up to the Total of money out", () => {
      const lines = [tx(-30, "c-pensions"), tx(-170, "c-household")];
      const { pivot } = run(lines, byMonth, {
        direction: DirectionFilter.OUTGOING,
      });
      expect(table(pivot)).toEqual([
        [0, "Income", -30, -30],
        [1, "Pensions", -30, -30],
        [0, "Expenses", -170, -170],
        [1, "Household", -170, -170],
        [0, "Total", -200, -200],
      ]);
      expect(topLevelSums(pivot)).toEqual([-200, -200]);

      // The same across the columns, whose Total is the last one.
      const across = run(
        lines,
        {
          rows: { field: PivotField.MONTH },
          columns: { field: PivotField.INCOME_EXPENSE },
        },
        { direction: DirectionFilter.OUTGOING },
      ).pivot;
      expect(across.columnTotals.income.value).toBe(-30);
      expect(across.columnTotals.expense.value).toBe(-170);
      expect(across.rowTotals["2026-01"].value).toBe(-200);
    });

    it("keeps Net income where both sides are read and only one has lines", () => {
      const { pivot } = run([tx(-200, "c-fuel")]);
      expect(table(pivot).slice(-1)[0]).toEqual([0, "Net income", -200, -200]);
    });

    it("shows a transfer measure as Transfers alone", () => {
      const { pivot } = run(
        [
          tx(-400, null, JAN, { isTransfer: true }),
          tx(-50, "c-savings", JAN, { isTransfer: true }),
        ],
        byMonth,
        {
          transferMeasure: "OUTGOING" as ReportConfig["transferMeasure"],
          direction: DirectionFilter.EXPENSES_ONLY,
          includeTransfers: true,
        },
      );
      expect(table(pivot)).toEqual([
        [0, "Transfers", 450, 450],
        [1, "Savings", 50, 50],
        [1, "No category", 400, 400],
        [0, "Total", 450, 450],
      ]);
    });
  });

  describe("shares", () => {
    const shares = (percentOf: PivotPercentOf) =>
      run(issueExample(), { ...byMonth, percentOf }).pivot;

    it("takes a share of the column or the grand total from the header's own section", () => {
      const column = shares(PivotPercentOf.COLUMN);
      expect(column.cells["expense/c-fuel"]["2026-01"].percentage).toBeCloseTo(
        (200 / 1500) * 100,
      );
      expect(column.cells.expense["2026-01"].percentage).toBe(100);
      expect(column.rowTotals["expense/c-fuel"].percentage).toBeCloseTo(
        (450 / 3100) * 100,
      );

      const grand = shares(PivotPercentOf.GRAND);
      expect(grand.cells["expense/c-fuel"]["2026-01"].percentage).toBeCloseTo(
        (200 / 3100) * 100,
      );
      expect(
        grand.cells["income/c-pensions"]["2026-01"].percentage,
      ).toBeCloseTo((3000 / 6200) * 100);
    });

    it("leaves a share of the row as it is", () => {
      const row = shares(PivotPercentOf.ROW);
      expect(row.cells["expense/c-fuel"]["2026-01"].percentage).toBeCloseTo(
        (200 / 450) * 100,
      );
    });

    it("does the same with the field across the columns", () => {
      const swapped: PivotConfig = {
        rows: { field: PivotField.MONTH },
        columns: { field: PivotField.INCOME_EXPENSE },
      };
      const row = run(issueExample(), {
        ...swapped,
        percentOf: PivotPercentOf.ROW,
      }).pivot;
      expect(row.cells["2026-01"]["expense/c-fuel"].percentage).toBeCloseTo(
        (200 / 1500) * 100,
      );
      const grand = run(issueExample(), {
        ...swapped,
        percentOf: PivotPercentOf.GRAND,
      }).pivot;
      expect(grand.cells["2026-01"]["expense/c-fuel"].percentage).toBeCloseTo(
        (200 / 3100) * 100,
      );
      expect(grand.columnTotals["expense/c-fuel"].percentage).toBeCloseTo(
        (450 / 3100) * 100,
      );
    });
  });

  it("withholds the section and the net a missing rate reaches, and nothing beside them", () => {
    const { pivot, summary } = run([
      tx(3000, "c-pensions"),
      tx(-200, "c-household"),
      tx(-100, "c-fuel", JAN, { currencyCode: "XXX" }),
    ]);
    expect(pivot.rowTotals.income).toEqual({ value: 3000, count: 1 });
    expect(pivot.rowTotals["expense/c-household"].value).toBe(200);
    expect(pivot.rowTotals.expense).toMatchObject({
      value: null,
      knownValue: 200,
      incomplete: true,
    });
    expect(pivot.grandTotal).toMatchObject({ value: null, knownValue: 2800 });
    expect(summary.total).toBeNull();
  });

  describe("drill-down", () => {
    const typedByTree = new Map(categoryMap);
    typedByTree.delete("c-rebate");
    const drills = (
      transactions: Transaction[],
      categories = typedByTree,
      config: Partial<ReportConfig> = {},
    ) => {
      const { pivot } = run(
        transactions,
        byMonth,
        { includeTransfers: true, ...config },
        categories,
      );
      const { headers, total } = pivot.rows;
      return Object.fromEntries(
        [...headers, ...(total ? [total] : [])].map((h) => [h.key, h.drill]),
      );
    };

    it("pins a section's types, and the categories its lines hold", () => {
      const held = drills([
        tx(3000, "c-pensions"),
        tx(-10, "c-fuel"),
        tx(-10, null),
        tx(-50, "c-savings", JAN, { isTransfer: true }),
      ]);
      expect(held.income).toEqual({
        categoryTypes: ["income"],
        heldCategoryIds: ["c-pensions"],
        transfers: false,
      });
      expect(held.expense).toEqual({
        categoryTypes: ["expense", "uncategorized"],
        heldCategoryIds: ["c-fuel", "uncategorized"],
        transfers: false,
      });
      expect(held.net).toEqual({
        categoryTypes: ["income", "expense", "uncategorized"],
        heldCategoryIds: ["c-pensions", "c-fuel", "uncategorized"],
        transfers: false,
      });
      expect(held.transfer).toEqual({
        categoryTypes: ["transfer"],
        heldCategoryIds: ["c-savings"],
        transfers: true,
      });
      expect(held["expense/c-fuel"]).toEqual({
        categoryId: "c-fuel",
        transfers: false,
      });
      expect(held.total).toEqual({});
    });

    it("pins the categories where a type filter would list another section's", () => {
      // Rebate is of type income, and its lines count in Expenses under Car.
      const held = drills(
        [tx(3000, "c-pensions"), tx(-60, "c-fuel"), tx(25, "c-rebate")],
        categoryMap,
      );
      expect(held.income).toEqual({
        heldCategoryIds: ["c-pensions"],
        transfers: false,
      });
      expect(held.expense).toEqual({
        heldCategoryIds: ["c-fuel", "c-rebate"],
        transfers: false,
      });
      // Both types together list the same categories either way.
      expect(held.total).toMatchObject({
        categoryTypes: ["income", "expense"],
      });
    });

    it("tells a category's transfer legs from its other lines", () => {
      const held = drills([
        tx(-60, "c-household"),
        tx(-400, "c-household", JAN, { isTransfer: true }),
      ]);
      expect(held["expense/c-household"]).toEqual({
        categoryId: "c-household",
        transfers: false,
      });
      expect(held["transfer/c-household"]).toEqual({
        categoryId: "c-household",
        transfers: true,
      });
    });

    it("pins the categories where the report reads one category type", () => {
      const expenses = drills(
        [tx(-20, "c-fuel"), tx(-400, "c-household", JAN, { isTransfer: true })],
        typedByTree,
        { categoryType: ReportCategoryType.EXPENSE },
      );
      expect(expenses.expense).toEqual({
        heldCategoryIds: ["c-fuel"],
        transfers: false,
      });
      expect(expenses.transfer).toEqual({
        heldCategoryIds: ["c-household"],
        transfers: true,
      });
      const uncategorized = drills(
        [tx(-20, null), tx(-400, null, JAN, { isTransfer: true })],
        typedByTree,
        { categoryType: ReportCategoryType.UNCATEGORIZED },
      );
      expect(uncategorized.expense).toEqual({
        heldCategoryIds: ["uncategorized"],
        transfers: false,
      });
      // Neither the type nor a category names these, so there is no link.
      expect(uncategorized.transfer).toBeUndefined();
    });

    it("names no categories for transfers the register cannot name them of", () => {
      const held = drills([tx(-50, null, JAN, { isTransfer: true })]);
      expect(held.transfer).toEqual({
        categoryTypes: ["transfer"],
        transfers: true,
      });
      expect(held["transfer/uncategorized"]).toBeUndefined();
    });

    it("pins both sides on the closing line when it is Net income", () => {
      const held = drills([tx(3000, "c-pensions"), tx(-10, "c-fuel")]);
      expect(held.total).toEqual({
        categoryTypes: ["income", "expense"],
        heldCategoryIds: ["c-pensions", "c-fuel"],
        transfers: false,
      });
    });
  });

  it("is refused beside Category, which is the same tree", () => {
    for (const [rows, columns] of [
      [PivotField.INCOME_EXPENSE, PivotField.CATEGORY],
      [PivotField.CATEGORY, PivotField.INCOME_EXPENSE],
      [PivotField.INCOME_EXPENSE, PivotField.INCOME_EXPENSE],
    ]) {
      expect(() =>
        validatePivotLayout("PIVOT_TABLE", {
          pivot: { rows: { field: rows }, columns: { field: columns } },
        }),
      ).toThrow(BadRequestException);
    }
    expect(() =>
      validatePivotLayout("PIVOT_TABLE", { pivot: byMonth }),
    ).not.toThrow();
  });
});
