import { BadRequestException } from "@nestjs/common";
import { FxConversion } from "../common/fx-conversion";
import type { Category } from "../categories/entities/category.entity";
import type { Tag } from "../tags/entities/tag.entity";
import type { Transaction } from "../transactions/entities/transaction.entity";
import type { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import {
  DirectionFilter,
  MetricType,
  PivotField,
  PivotPercentOf,
  PivotSortBy,
  ReportCategoryType,
  SortDirection,
  type PivotConfig,
  type ReportConfig,
} from "./entities/custom-report.entity";
import {
  buildPivot,
  MAX_PIVOT_COLUMNS,
  MAX_PIVOT_ROWS,
  validatePivotLayout,
  type PivotConverter,
} from "./report-pivot";
import type { PivotAxisContext } from "./report-pivot-axes";

const tag = (id: string, name: string): Tag => ({ id, name }) as Tag;
const category = (id: string, name: string, parentId?: string): Category =>
  ({ id, name, parentId: parentId ?? null, color: null }) as Category;

const TRANSPORT = category("c-transport", "Transport");
const FUEL = category("c-fuel", "Fuel", "c-transport");
const TOLLS = category("c-tolls", "Tolls", "c-transport");
const LODGING = category("c-lodging", "Accommodation");
const categoryMap = new Map(
  [TRANSPORT, FUEL, TOLLS, LODGING].map((c) => [c.id, c]),
);
const TRIP_A = tag("t-a", "Project:Trip A");
const TRIP_B = tag("t-b", "Project:Trip B");
const OFFICE = tag("t-o", "CostCentre:Office");

let seq = 0;
function tx(
  amount: number,
  fields: Omit<Partial<Transaction>, "splits"> & {
    splits?: Partial<TransactionSplit>[];
  } = {},
): Transaction {
  seq += 1;
  return {
    id: `tx-${seq}`,
    amount,
    currencyCode: "EUR",
    transactionDate: "2026-03-10",
    accountId: "acc-1",
    account: { name: "Chequing", accountType: "CHEQUING" },
    categoryId: null,
    payeeId: null,
    payeeName: null,
    isTransfer: false,
    isSplit: !!fields.splits,
    tags: [],
    ...fields,
  } as unknown as Transaction;
}

const identity: PivotConverter = {
  places: 2,
  convert: (line) =>
    line.currency === "XXX" ? null : FxConversion.identity(line.amount),
  onLeftOut: () => undefined,
  onProvisional: () => undefined,
};

const ctx: PivotAxisContext = {
  categoryMap,
  payeeMap: new Map(),
  transferMeasure: false,
};

const config = (overrides: Partial<ReportConfig> = {}): ReportConfig => ({
  metric: MetricType.TOTAL_AMOUNT,
  includeTransfers: false,
  direction: DirectionFilter.EXPENSES_ONLY,
  ...overrides,
});

const byProject: PivotConfig = {
  rows: { field: PivotField.CATEGORY },
  columns: { field: PivotField.TAG_KEY, tagKey: "project" },
};

function run(
  transactions: Transaction[],
  pivot: PivotConfig = byProject,
  overrides: Partial<ReportConfig> = {},
  conv: PivotConverter = identity,
  truncated = false,
) {
  return buildPivot({
    transactions,
    config: config(overrides),
    pivot,
    conv,
    ctx,
    truncated,
  });
}

describe("buildPivot", () => {
  it("lays out the issue's example: categories in their hierarchy by project", () => {
    const { pivot, summary } = run([
      tx(-100, { categoryId: "c-fuel", tags: [TRIP_A] }),
      tx(-60, { categoryId: "c-fuel", tags: [TRIP_B] }),
      tx(-20, { categoryId: "c-tolls", tags: [TRIP_A] }),
      tx(-30, { categoryId: "c-tolls", tags: [TRIP_B] }),
      tx(-300, { categoryId: "c-lodging", tags: [TRIP_A] }),
      tx(-400, { categoryId: "c-lodging", tags: [TRIP_B] }),
    ]);

    expect(
      pivot.rows.headers.map((h) => [h.label, h.depth, !!h.subtotal]),
    ).toEqual([
      ["Accommodation", 0, false],
      ["Transport", 0, true],
      ["Fuel", 1, false],
      ["Tolls", 1, false],
    ]);
    expect(pivot.columns.headers.map((h) => h.label)).toEqual([
      "Trip A",
      "Trip B",
    ]);
    const [a, b] = pivot.columns.headers.map((h) => h.key);
    const value = (row: string, column: string) =>
      pivot.cells[row]?.[column]?.value;
    expect(value("tree:c-transport", a)).toBe(120);
    expect(value("tree:c-transport", b)).toBe(90);
    expect(value("c-fuel", a)).toBe(100);
    expect(value("c-tolls", b)).toBe(30);
    expect(value("c-lodging", b)).toBe(400);
    expect(pivot.rowTotals["tree:c-transport"].value).toBe(210);
    expect(pivot.rowTotals["c-lodging"].value).toBe(700);
    expect(pivot.columnTotals[a].value).toBe(420);
    expect(pivot.columnTotals[b].value).toBe(490);
    expect(pivot.grandTotal?.value).toBe(910);
    expect(summary).toEqual({
      total: 910,
      knownTotal: 910,
      count: 6,
      average: 151.67,
    });
  });

  it("signs the figures of an expense report as it is stored (Both, expense categories)", () => {
    // A saved "Expenses" report runs as Both + Expense: money out is
    // negative, and a refund nets against its purchase in the same cell.
    const { pivot, summary } = run(
      [
        tx(-100, { categoryId: "c-fuel", tags: [TRIP_A] }),
        tx(30, { categoryId: "c-fuel", tags: [TRIP_A] }),
        tx(-20, { categoryId: "c-tolls", tags: [TRIP_B] }),
        tx(-300, { categoryId: "c-lodging", tags: [TRIP_A] }),
      ],
      byProject,
      {
        direction: DirectionFilter.BOTH,
        categoryType: ReportCategoryType.EXPENSE,
      },
    );
    const [a, b] = pivot.columns.headers.map((h) => h.key);
    expect(pivot.cells["c-fuel"][a].value).toBe(-70);
    expect(pivot.cells["tree:c-transport"][b].value).toBe(-20);
    expect(pivot.rowTotals["tree:c-transport"].value).toBe(-90);
    expect(pivot.columnTotals[a].value).toBe(-370);
    expect(pivot.grandTotal?.value).toBe(-390);
    expect(summary.total).toBe(-390);

    const shares = run(
      [
        tx(-100, { categoryId: "c-fuel", tags: [TRIP_A] }),
        tx(-300, { categoryId: "c-lodging", tags: [TRIP_A] }),
      ],
      { ...byProject, percentOf: PivotPercentOf.GRAND },
      { direction: DirectionFilter.BOTH },
    ).pivot;
    // A signed share of a signed whole: -100 of -400 is 25%.
    expect(shares.cells["c-fuel"][a].percentage).toBeCloseTo(25);
  });

  it("reads a tag key from every tag of a line, while a tag axis keeps the loaded ones", () => {
    const vacation = tag("t-v", "Vacation");
    // Loaded under a "Vacation" filter: the row carries only that tag.
    const filtered = tx(-100, { categoryId: "c-lodging", tags: [vacation] });
    const allTags = {
      byTransaction: new Map([[filtered.id, [vacation, TRIP_A]]]),
      bySplit: new Map(),
    };
    const { pivot } = buildPivot({
      transactions: [filtered],
      config: config({ direction: DirectionFilter.BOTH }),
      pivot: {
        rows: { field: PivotField.TAG },
        columns: { field: PivotField.TAG_KEY, tagKey: "Project" },
      },
      conv: identity,
      ctx: { ...ctx, allTags },
      truncated: false,
    });
    expect(pivot.rows.headers.map((h) => h.label)).toEqual(["Vacation"]);
    expect(pivot.columns.headers.map((h) => h.label)).toEqual(["Trip A"]);
    expect(pivot.cells["t-v"]["value:trip a"].value).toBe(-100);
  });

  it("puts each split line under its own project", () => {
    const { pivot } = run([
      tx(-100, {
        categoryId: null,
        splits: [
          { amount: -60, categoryId: "c-lodging", tags: [TRIP_A] },
          { amount: -40, categoryId: "c-lodging", tags: [TRIP_B] },
        ],
      }),
    ]);
    const [a, b] = pivot.columns.headers.map((h) => h.key);
    expect(pivot.cells["c-lodging"][a].value).toBe(60);
    expect(pivot.cells["c-lodging"][b].value).toBe(40);
    expect(pivot.grandTotal?.value).toBe(100);
    expect(pivot.grandTotal?.count).toBe(1);
  });

  it("shows a posting under every matching tag but counts it once in every total", () => {
    const { pivot } = run([
      tx(-50, { categoryId: "c-lodging", tags: [TRIP_A, TRIP_B] }),
    ]);
    expect(pivot.columns.overlapping).toBe(true);
    const [a, b] = pivot.columns.headers.map((h) => h.key);
    expect(pivot.cells["c-lodging"][a].value).toBe(50);
    expect(pivot.cells["c-lodging"][b].value).toBe(50);
    expect(pivot.rowTotals["c-lodging"].value).toBe(50);
    expect(pivot.grandTotal?.value).toBe(50);
  });

  it("files lines with no value of the key under a trailing no-value column", () => {
    const { pivot } = run([
      tx(-10, { categoryId: "c-lodging", tags: [OFFICE] }),
      tx(-20, { categoryId: "c-lodging", tags: [TRIP_A] }),
    ]);
    const last = pivot.columns.headers[pivot.columns.headers.length - 1];
    expect(last).toMatchObject({ key: "none", special: "noValue" });
    expect(pivot.cells["c-lodging"].none.value).toBe(10);
  });

  it("merges tags that spell one value differently into one header", () => {
    const { pivot } = run([
      tx(-10, {
        categoryId: "c-lodging",
        tags: [tag("t-1", "Project:Trip A")],
      }),
      tx(-5, {
        categoryId: "c-lodging",
        tags: [tag("t-2", "project: trip a")],
      }),
    ]);
    expect(pivot.columns.headers).toHaveLength(1);
    expect(pivot.columns.headers[0].drill?.tagIds).toEqual(["t-1", "t-2"]);
    expect(pivot.grandTotal?.value).toBe(15);
  });

  it("lists a parent's own postings under its subtotal, before its children", () => {
    const { pivot } = run([
      tx(-5, { categoryId: "c-transport", tags: [TRIP_A] }),
      tx(-7, { categoryId: "c-fuel", tags: [TRIP_A] }),
    ]);
    expect(pivot.rows.headers.map((h) => [h.key, !!h.own])).toEqual([
      ["tree:c-transport", false],
      ["c-transport", true],
      ["c-fuel", false],
    ]);
    expect(pivot.rowTotals["tree:c-transport"].value).toBe(12);
    expect(pivot.rowTotals["c-transport"].value).toBe(5);
  });

  it("withholds a figure a missing rate leaves partial and names its known part", () => {
    const { pivot, summary } = run([
      tx(-10, { categoryId: "c-lodging", tags: [TRIP_A] }),
      tx(-10, { categoryId: "c-fuel", tags: [TRIP_A], currencyCode: "XXX" }),
    ]);
    const a = pivot.columns.headers[0].key;
    expect(pivot.cells["c-lodging"][a]).toEqual({ value: 10, count: 1 });
    expect(pivot.columnTotals[a]).toMatchObject({
      value: null,
      knownValue: 10,
      incomplete: true,
    });
    expect(summary.total).toBeNull();
    expect(summary.knownTotal).toBe(10);
  });

  it("marks every figure a subtotal when the read was truncated", () => {
    const { pivot, summary } = run(
      [tx(-10, { categoryId: "c-lodging", tags: [TRIP_A] })],
      byProject,
      {},
      identity,
      true,
    );
    expect(pivot.grandTotal).toMatchObject({ value: null, knownValue: 10 });
    expect(summary.total).toBeNull();
  });

  it("gives each cell its share of the row, column or grand total", () => {
    const transactions = [
      tx(-30, { categoryId: "c-lodging", tags: [TRIP_A] }),
      tx(-10, { categoryId: "c-lodging", tags: [TRIP_B] }),
      tx(-60, { categoryId: "c-fuel", tags: [TRIP_A] }),
    ];
    const [a] = ["value:trip a"];
    const share = (percentOf: PivotPercentOf) =>
      run(transactions, { ...byProject, percentOf }).pivot.cells["c-lodging"][a]
        .percentage;
    expect(share(PivotPercentOf.ROW)).toBeCloseTo(75);
    expect(share(PivotPercentOf.COLUMN)).toBeCloseTo(33.333);
    expect(share(PivotPercentOf.GRAND)).toBeCloseTo(30);
    expect(share(PivotPercentOf.NONE)).toBeUndefined();
  });

  it("offers no share of an average", () => {
    const { pivot } = run(
      [tx(-30, { categoryId: "c-lodging", tags: [TRIP_A] })],
      { ...byProject, percentOf: PivotPercentOf.ROW },
      { metric: MetricType.AVERAGE },
    );
    expect(pivot.percentOf).toBe(PivotPercentOf.NONE);
  });

  it("counts transactions under the count metric", () => {
    const { pivot, summary } = run(
      [
        tx(-30, { categoryId: "c-lodging", tags: [TRIP_A] }),
        tx(-20, {
          categoryId: "c-lodging",
          tags: [TRIP_A],
          currencyCode: "XXX",
        }),
      ],
      byProject,
      { metric: MetricType.COUNT },
    );
    expect(pivot.grandTotal?.value).toBe(2);
    expect(summary.total).toBe(2);
  });

  it("orders time columns chronologically and other axes by their total", () => {
    const { pivot } = run(
      [
        tx(-5, { categoryId: "c-lodging", transactionDate: "2026-11-02" }),
        tx(-50, { categoryId: "c-fuel", transactionDate: "2026-02-15" }),
      ],
      {
        rows: {
          field: PivotField.CATEGORY,
          sortBy: PivotSortBy.TOTAL,
          sortDirection: SortDirection.DESC,
        },
        columns: { field: PivotField.QUARTER },
      },
    );
    expect(pivot.columns.headers.map((h) => [h.label, h.drill])).toEqual([
      ["Q1 2026", { startDate: "2026-01-01", endDate: "2026-03-31" }],
      ["Q4 2026", { startDate: "2026-10-01", endDate: "2026-12-31" }],
    ]);
    expect(pivot.rows.headers[0].key).toBe("tree:c-transport");
  });

  it("groups by account and account type, naming the accounts a type holds", () => {
    const { pivot } = run(
      [
        tx(-5, { accountId: "acc-1", categoryId: "c-lodging" }),
        tx(-7, {
          accountId: "acc-2",
          account: { name: "Visa", accountType: "CREDIT_CARD" },
          categoryId: "c-lodging",
        } as Partial<Transaction>),
      ],
      {
        rows: { field: PivotField.ACCOUNT },
        columns: { field: PivotField.ACCOUNT_TYPE },
      },
    );
    expect(pivot.rows.headers.map((h) => h.label)).toEqual([
      "Chequing",
      "Visa",
    ]);
    expect(
      pivot.columns.headers.map((h) => [h.key, h.drill?.accountIds]),
    ).toEqual([
      ["CHEQUING", ["acc-1"]],
      ["CREDIT_CARD", ["acc-2"]],
    ]);
  });

  it("refuses more columns than it can lay out", () => {
    const many = Array.from({ length: MAX_PIVOT_COLUMNS + 1 }, (_, i) =>
      tx(-1, {
        categoryId: "c-lodging",
        tags: [tag(`t-${i}`, `Project:${i}`)],
      }),
    );
    expect(() => run(many)).toThrow(BadRequestException);
  });

  it("refuses more rows than it can lay out, and lays out the most it can", () => {
    const payees = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        tx(-1, { categoryId: "c-lodging", payeeName: `Shop ${i}` }),
      );
    const byPayee: PivotConfig = {
      rows: { field: PivotField.PAYEE },
      columns: { field: PivotField.YEAR },
    };
    expect(() => run(payees(MAX_PIVOT_ROWS + 1), byPayee)).toThrow(
      BadRequestException,
    );
    expect(
      run(payees(MAX_PIVOT_ROWS), byPayee).pivot.rows.headers,
    ).toHaveLength(MAX_PIVOT_ROWS);
  });
});

describe("validatePivotLayout", () => {
  it("ignores every other view", () => {
    expect(() => validatePivotLayout("TABLE", {})).not.toThrow();
  });

  it("requires a layout", () => {
    expect(() => validatePivotLayout("PIVOT_TABLE", {})).toThrow(
      BadRequestException,
    );
  });

  it("refuses a transaction list and a budget variance", () => {
    for (const metric of [MetricType.NONE, MetricType.BUDGET_VARIANCE]) {
      expect(() =>
        validatePivotLayout("PIVOT_TABLE", { metric, pivot: byProject }),
      ).toThrow(BadRequestException);
    }
  });

  it("refuses one field on both axes, but two tag keys are two fields", () => {
    const same: PivotConfig = {
      rows: { field: PivotField.MONTH },
      columns: { field: PivotField.MONTH },
    };
    expect(() => validatePivotLayout("PIVOT_TABLE", { pivot: same })).toThrow(
      BadRequestException,
    );
    const keys: PivotConfig = {
      rows: { field: PivotField.TAG_KEY, tagKey: "project" },
      columns: { field: PivotField.TAG_KEY, tagKey: "costcentre" },
    };
    expect(() =>
      validatePivotLayout("PIVOT_TABLE", { pivot: keys }),
    ).not.toThrow();
  });

  it("takes a reconciliation only with one tag key to reconcile", () => {
    const month = { field: PivotField.MONTH };
    const key = (tagKey: string) => ({ field: PivotField.TAG_KEY, tagKey });
    const check = (rows: PivotConfig["rows"], columns: PivotConfig["rows"]) =>
      validatePivotLayout("PIVOT_TABLE", {
        pivot: { rows, columns, reconcileAccounts: true },
      });
    expect(() => check(month, key("bucket"))).not.toThrow();
    expect(() => check(key("bucket"), month)).not.toThrow();
    expect(() => check(month, { field: PivotField.TAG })).toThrow(
      BadRequestException,
    );
    expect(() => check(key("bucket"), key("project"))).toThrow(
      BadRequestException,
    );
    // Off, it asks nothing of the axes.
    expect(() =>
      validatePivotLayout("PIVOT_TABLE", {
        pivot: {
          rows: month,
          columns: { field: PivotField.TAG },
          reconcileAccounts: false,
        },
      }),
    ).not.toThrow();
  });
});
