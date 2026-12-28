import { FxConversion } from "../common/fx-conversion";
import type { Category } from "../categories/entities/category.entity";
import type { Transaction } from "../transactions/entities/transaction.entity";
import {
  DirectionFilter,
  MetricType,
  PivotField,
  PivotPercentOf,
  type PivotConfig,
} from "./entities/custom-report.entity";
import { buildPivot, type PivotConverter } from "./report-pivot";
import type { PivotSale } from "./report-realized-sales";
import type { PivotFigure, PivotResult } from "./dto/pivot-result.dto";

/** Realized gains in an Income and expenses pivot: specification section 10. */

const JAN = "2026-01-15";
const FEB = "2026-02-15";

const categoryMap = new Map(
  (
    [
      ["c-pensions", "Pensions", "income"],
      ["c-housing", "Housing", "expense"],
      ["c-other", "Other expenses", "expense"],
    ] as const
  ).map(([id, name, categoryType]) => [
    id,
    { id, name, categoryType, parentId: null, color: null } as Category,
  ]),
);

let seq = 0;
const tx = (
  amount: number,
  categoryId: string | null,
  transactionDate = JAN,
  fields: Partial<Transaction> = {},
): Transaction =>
  ({
    id: `tx-${(seq += 1)}`,
    amount,
    currencyCode: "EUR",
    transactionDate,
    accountId: "acc-1",
    account: { name: "Chequing", accountType: "CHEQUING" },
    categoryId,
    payeeId: null,
    payeeName: null,
    isTransfer: false,
    isSplit: false,
    tags: [],
    ...fields,
  }) as unknown as Transaction;

const sale = (
  gain: number | null,
  date = JAN,
  fields: Partial<PivotSale> = {},
): PivotSale => ({
  id: `sale-${(seq += 1)}`,
  date,
  transactionDate: date,
  gain,
  currency: "EUR",
  symbol: "ACME",
  missingRatePairs: [],
  accountId: "acc-broker",
  account: { name: "Broker", accountType: "INVESTMENT" },
  ...fields,
});

/** The issue's example (issue #3379). */
const ledger = () => [
  tx(3000, "c-pensions", JAN),
  tx(3000, "c-pensions", FEB),
  tx(-1200, "c-housing", JAN),
  tx(-1300, "c-housing", FEB),
  tx(-800, "c-other", JAN),
  tx(-900, "c-other", FEB),
];
const sales = () => [
  sale(500, JAN),
  sale(-100, JAN),
  sale(300, FEB),
  sale(-200, FEB),
];

const converter: PivotConverter = {
  places: 2,
  convert: (line) => FxConversion.identity(line.amount),
  onLeftOut: () => undefined,
  onProvisional: () => undefined,
};

const byMonth: PivotConfig = {
  rows: { field: PivotField.INCOME_EXPENSE },
  columns: { field: PivotField.MONTH },
  includeRealizedGains: true,
};

function run(
  transactions: Transaction[],
  held: PivotSale[] | undefined,
  pivot: PivotConfig = byMonth,
  truncated = false,
) {
  return buildPivot({
    transactions,
    sales: held,
    config: {
      metric: MetricType.TOTAL_AMOUNT,
      includeTransfers: false,
      direction: DirectionFilter.BOTH,
    },
    pivot,
    conv: converter,
    ctx: { categoryMap, payeeMap: new Map(), transferMeasure: false },
    truncated,
  });
}

/** Label, each column, the total; the closing line last. */
function table(pivot: PivotResult): unknown[][] {
  const read = (figure: PivotFigure | undefined | null) => figure?.value;
  const columns = pivot.columns.headers.map((h) => h.key);
  return [
    ...pivot.rows.headers.map((row) => [
      row.label,
      ...columns.map((c) => read(pivot.cells[row.key][c])),
      read(pivot.rowTotals[row.key]),
    ]),
    [
      pivot.rows.total?.label ?? "Total",
      ...columns.map((c) => read(pivot.columnTotals[c])),
      read(pivot.grandTotal),
    ],
  ];
}

describe("pivot table: Income and expenses with realized gains", () => {
  it("lays out the issue's example, closing on the Overall result", () => {
    const { pivot, summary } = run(ledger(), sales());
    expect(table(pivot)).toEqual([
      ["Income", 3000, 3000, 6000],
      ["Pensions", 3000, 3000, 6000],
      ["Expenses", 2000, 2200, 4200],
      ["Housing", 1200, 1300, 2500],
      ["Other expenses", 800, 900, 1700],
      ["Operating result", 1000, 800, 1800],
      ["Realized capital gains", 500, 300, 800],
      ["Realized capital losses", -100, -200, -300],
      ["Overall result", 1400, 900, 2300],
    ]);
    expect(summary.total).toBe(2300);
  });

  it("changes nothing of a report that does not ask for them", () => {
    expect(table(run(ledger(), undefined).pivot).slice(-1)[0]).toEqual([
      "Net income",
      1000,
      800,
      1800,
    ]);
  });

  it("keeps a transfer out of the Overall result, below it and in the Overall total", () => {
    const { pivot } = run(
      [...ledger(), tx(-400, null, JAN, { isTransfer: true })],
      sales(),
    );
    expect(table(pivot).slice(5)).toEqual([
      ["Operating result", 1000, 800, 1800],
      ["Realized capital gains", 500, 300, 800],
      ["Realized capital losses", -100, -200, -300],
      ["Overall result", 1400, 900, 2300],
      ["Transfers", -400, undefined, -400],
      ["No category", -400, undefined, -400],
      ["Overall total", 1000, 900, 1900],
    ]);
  });

  it("goes across the columns as well as down the rows", () => {
    const { pivot } = run(ledger(), sales(), {
      rows: byMonth.columns,
      columns: byMonth.rows,
    });
    const jan = pivot.rows.headers[0].key;
    expect(
      pivot.columns.headers.map((h) => [
        h.label,
        pivot.cells[jan][h.key]?.value,
      ]),
    ).toEqual([
      ["Income", 3000],
      ["Pensions", 3000],
      ["Expenses", 2000],
      ["Housing", 1200],
      ["Other expenses", 800],
      ["Operating result", 1000],
      ["Realized capital gains", 500],
      ["Realized capital losses", -100],
    ]);
    expect(pivot.columns.total?.special).toBe("overallResult");
    expect(pivot.rowTotals[jan].value).toBe(1400);
  });

  it("gives a period or an account that only has sales a column of its own", () => {
    const byAccount = run(ledger(), sales(), {
      ...byMonth,
      columns: { field: PivotField.ACCOUNT_TYPE },
    }).pivot;
    expect(byAccount.columns.headers.map((h) => h.label)).toEqual([
      "CHEQUING",
      "INVESTMENT",
    ]);
    expect(table(byAccount).slice(-1)[0]).toEqual([
      "Overall result",
      1800,
      500,
      2300,
    ]);
    expect(
      table(run(ledger(), [sale(50, "2026-03-02")]).pivot).slice(-1)[0],
    ).toEqual(["Overall result", 1000, 800, 50, 1850]);
  });

  it("shows zero for a line with nothing in it", () => {
    expect(table(run(ledger(), []).pivot).slice(5)).toEqual([
      ["Operating result", 1000, 800, 1800],
      ["Realized capital gains", undefined, undefined, 0],
      ["Realized capital losses", undefined, undefined, 0],
      ["Overall result", 1000, 800, 1800],
    ]);
    expect(table(run([], [sale(70)]).pivot)).toEqual([
      ["Operating result", undefined, 0],
      ["Realized capital gains", 70, 70],
      ["Realized capital losses", undefined, 0],
      ["Overall result", 70, 70],
    ]);
  });

  it("withholds the gains, the losses and the result a sale with no known gain could be in, and nothing beside them", () => {
    const { pivot, summary } = run(ledger(), [...sales(), sale(null, FEB)]);
    const [jan, feb] = pivot.columns.headers.map((h) => h.key);
    expect(pivot.cells.gains[jan]).toEqual({ value: 500, count: 1 });
    expect(pivot.cells.gains[feb]).toMatchObject({
      value: null,
      knownValue: 300,
      incomplete: true,
    });
    expect(pivot.rowTotals.losses).toMatchObject({
      value: null,
      knownValue: -300,
    });
    expect(pivot.columnTotals[feb]).toMatchObject({
      value: null,
      knownValue: 900,
    });
    expect(pivot.rowTotals.net.value).toBe(1800);
    expect(summary).toMatchObject({ total: null, knownTotal: 2300 });
  });

  it("rounds a total once, from unrounded gains", () => {
    const { pivot } = run([], [sale(0.004), sale(0.004)]);
    expect(pivot.rowTotals.gains.value).toBe(0.01);
    expect(pivot.grandTotal?.value).toBe(0.01);
  });

  it("links the Operating result to its lines, and no figure holding a gain", () => {
    const { pivot } = run(ledger(), sales());
    const drillOf = (key: string) =>
      pivot.rows.headers.find((h) => h.key === key)?.drill;
    expect(drillOf("net")?.categoryTypes).toEqual(["income", "expense"]);
    expect(drillOf("gains")).toBeUndefined();
    expect(drillOf("losses")).toBeUndefined();
    expect(pivot.rows.total).not.toHaveProperty("drill");

    const withTransfer = run(
      [tx(-400, null, JAN, { isTransfer: true })],
      sales(),
    ).pivot;
    expect(withTransfer.rows.total).not.toHaveProperty("drill");
    expect(
      withTransfer.rows.headers.find((h) => h.key === "net")?.drill,
    ).toBeUndefined();
  });

  it("takes each line's share of itself, and a period's of the line", () => {
    const { pivot } = run(ledger(), sales(), {
      ...byMonth,
      percentOf: PivotPercentOf.ROW,
    });
    const jan = pivot.columns.headers[0].key;
    expect(pivot.cells.gains[jan].percentage).toBe(62.5);
    const ofGrand = run(ledger(), sales(), {
      ...byMonth,
      percentOf: PivotPercentOf.GRAND,
    }).pivot;
    expect(ofGrand.rowTotals.losses.percentage).toBe(100);
    // Fuel or Pensions is still a part of its own section.
    expect(ofGrand.rowTotals["income/c-pensions"].percentage).toBe(100);
  });

  it("withholds every figure of a truncated read", () => {
    const { pivot } = run(ledger(), sales(), byMonth, true);
    expect(pivot.grandTotal).toMatchObject({ value: null, knownValue: 2300 });
  });
});
