import type { EntityManager } from "typeorm";
import { FIRST_ACTIVITY_SQL } from "../common/account-inception.util";
import { FxConversion } from "../common/fx-conversion";
import {
  LEDGER_BALANCE_EXPRESSION,
  LEDGER_MOVEMENT_PREDICATE,
  ledgerBalanceJoin,
} from "../common/ledger-balance.sql";
import type {
  RawRateBasis,
  ReportConverter,
} from "../built-in-reports/report-currency.service";
import { tagValuesArrayExpr } from "../built-in-reports/tag-values-sql";
import type { PivotReconciliationFigures } from "./dto/pivot-result.dto";
import {
  PivotField,
  type FilterCondition,
  type FilterGroup,
} from "./entities/custom-report.entity";
import {
  buildReconciliation,
  loadReconcileRows,
  RECONCILE_SQL,
  reconcilePivot,
  reconcileScope,
  reconcileTagKeyOf,
  type ReconcileRow,
} from "./report-pivot-reconcile";

/**
 * What only PostgreSQL can show (split lines, VOID and later rows, transfers,
 * the shared ledger and tag SQL agreeing) is in
 * test/integration/report-pivot-reconcile.integration.spec.ts.
 */
const AS_OF = "2026-06-30";

let seq = 0;
function account(fields: Partial<ReconcileRow> = {}): ReconcileRow {
  seq += 1;
  return {
    id: `acc-${seq}`,
    name: `Account ${seq}`,
    currencyCode: "CAD",
    balance: 0,
    balanceCount: 1,
    tagged: 0,
    taggedCount: 1,
    untaggedCount: 0,
    provisionalCount: 0,
    ...fields,
  };
}

/** The existing converter's contract over a table of rates into CAD. */
function currencyWith(rates: Record<string, number> = {}) {
  const buildConverter = jest.fn(
    async (_rows: readonly RawRateBasis[]): Promise<ReportConverter> =>
      (amount, row) => {
        if (row.currency_code === "CAD") return FxConversion.identity(amount);
        const rate = rates[row.currency_code];
        return rate === undefined ? null : FxConversion.multiply(amount, rate);
      },
  );
  return { currency: "CAD", places: 2, buildConverter };
}

async function reconcile(
  rows: ReconcileRow[],
  rates: Record<string, number> = {},
) {
  return (await buildReconciliation(
    rows,
    "Bucket",
    AS_OF,
    currencyWith(rates),
  )) as PivotReconciliationFigures;
}

const WORKED_EXAMPLE = () => [
  account({ name: "WS Joint Spending", balance: 3517.77, tagged: 3517.77 }),
  account({ name: "WS Joint Savings", balance: 49491.51, tagged: 49491.51 }),
  account({ name: "Tangerine Savings", balance: 28426.36, tagged: 28426.36 }),
];

describe("buildReconciliation", () => {
  it("lays out the worked example, leaving nothing unassigned", async () => {
    const result = await reconcile(WORKED_EXAMPLE());

    expect(result.accounts.map((a) => [a.name, a.figure.value])).toEqual([
      ["WS Joint Spending", 3517.77],
      ["WS Joint Savings", 49491.51],
      ["Tangerine Savings", 28426.36],
    ]);
    expect(result.accountsTotal).toEqual({ value: 81435.64, count: 3 });
    expect(result.taggedTotal).toEqual({ value: 81435.64, count: 3 });
    expect(result.unassigned).toEqual({ value: 0, count: 0 });
    expect(result).toMatchObject({
      tagKey: "Bucket",
      asOf: AS_OF,
      rateDate: AS_OF,
      missingCurrencies: [],
      provisionalCount: 0,
    });
  });

  it("leaves an untagged deposit unassigned", async () => {
    const [spending, savings, tangerine] = WORKED_EXAMPLE();
    const result = await reconcile([
      spending,
      savings,
      { ...tangerine, balance: 28476.36, balanceCount: 2, untaggedCount: 1 },
    ]);

    expect(result.accounts[2].figure).toEqual({ value: 28476.36, count: 2 });
    expect(result.accountsTotal.value).toBe(81485.64);
    expect(result.taggedTotal.value).toBe(81435.64);
    expect(result.unassigned).toEqual({ value: 50, count: 1 });
  });

  it("reads a bucket total above the balances as a negative figure", async () => {
    const result = await reconcile([account({ balance: 100, tagged: 130 })]);
    expect(result.unassigned.value).toBe(-30);
  });

  it("converts both sides of an account at the end date's rate", async () => {
    const usd = account({ currencyCode: "USD", balance: 100, tagged: 60 });
    const currency = currencyWith({ USD: 1.4 });
    const result = await buildReconciliation(
      [account({ balance: 10, tagged: 10 }), usd],
      "Bucket",
      AS_OF,
      currency,
    );

    expect(result).toMatchObject({
      accountsTotal: { value: 150 },
      taggedTotal: { value: 94 },
      unassigned: { value: 56 },
    });
    expect(currency.buildConverter).toHaveBeenCalledWith([
      { currency_code: "CAD", tx_date: null, own_rate: null },
      { currency_code: "USD", tx_date: AS_OF, own_rate: null },
    ]);
  });

  it("converts at today's rate while the end date is still to come", async () => {
    // A rate is good for 45 days, so one asked for next year's end finds none.
    jest.useFakeTimers({ now: new Date("2026-06-15T12:00:00Z") });
    try {
      const currency = currencyWith({ USD: 1.4 });
      const result = await buildReconciliation(
        [account({ currencyCode: "USD", balance: 100, tagged: 60 })],
        "Bucket",
        "2027-12-31",
        currency,
      );

      expect(currency.buildConverter).toHaveBeenCalledWith([
        { currency_code: "USD", tx_date: "2026-06-15", own_rate: null },
      ]);
      expect(result).toMatchObject({
        asOf: "2027-12-31",
        rateDate: "2026-06-15",
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it("rounds each total once, from the unrounded conversions", async () => {
    // 1.005 + 1.005 = 2.01; rounding each account first would read 2.02.
    const rows = [1, 2].map(() =>
      account({ currencyCode: "USD", balance: 0.67, tagged: 0 }),
    );
    const result = await reconcile(rows, { USD: 1.5 });
    expect(result.accounts[0].figure.value).toBe(1.01);
    expect(result.accountsTotal.value).toBe(2.01);
  });

  it("withholds every figure a missing rate reaches, never at 1:1", async () => {
    const result = await reconcile([
      account({ balance: 100, tagged: 80 }),
      account({ currencyCode: "USD", balance: 500, tagged: 500 }),
    ]);

    expect(result.accounts[0].figure).toEqual({ value: 100, count: 1 });
    expect(result.accounts[1].figure).toEqual({
      value: null,
      incomplete: true,
      count: 1,
    });
    const withheld = (knownValue: number) =>
      expect.objectContaining({ value: null, knownValue, incomplete: true });
    expect(result.accountsTotal).toEqual(withheld(100));
    expect(result.taggedTotal).toEqual(withheld(80));
    expect(result.unassigned).toEqual(withheld(20));
    expect(result.missingCurrencies).toEqual(["USD"]);
  });

  it("withholds Unassigned when only the tagged side has no rate", async () => {
    // The balance is a known zero; what was tagged in it is not known.
    const result = await reconcile([
      account({ currencyCode: "USD", balance: 0, tagged: 25 }),
    ]);
    expect(result.accountsTotal.value).toBe(0);
    expect(result.taggedTotal.value).toBeNull();
    expect(result.unassigned.value).toBeNull();
    expect(result.missingCurrencies).toEqual(["USD"]);
  });

  it("needs no rate for an account that holds nothing", async () => {
    const currency = currencyWith();
    const result = await buildReconciliation(
      [account({ currencyCode: "USD" })],
      "Bucket",
      AS_OF,
      currency,
    );
    expect(result).toMatchObject({
      accountsTotal: { value: 0 },
      unassigned: { value: 0 },
      missingCurrencies: [],
    });
    expect(currency.buildConverter).toHaveBeenCalledWith([]);
  });

  it("counts the estimates inside the balances that converted", async () => {
    const result = await reconcile([
      account({ balance: 10, provisionalCount: 2 }),
      account({ currencyCode: "USD", balance: 10, provisionalCount: 1 }),
    ]);
    expect(result.provisionalCount).toBe(2);
  });
});

const A = "11111111-1111-4111-8111-111111111111";
const B = "11111111-1111-4111-8111-222222222222";
const on = (value: string | string[]): FilterCondition => ({
  field: "account",
  value,
});
const group = (...conditions: FilterCondition[]): FilterGroup => ({
  conditions,
});

describe("reconcileScope", () => {
  it("takes every account of one group of Account conditions", () => {
    expect(
      reconcileScope({ filterGroups: [group(on([A, B]), on(A))] }),
    ).toEqual({ accountIds: [A, B] });
  });

  it("reads the accounts of a report saved before filter groups", () => {
    expect(reconcileScope({ accountIds: [A, B, A] })).toEqual({
      accountIds: [A, B],
    });
    // Groups replace the legacy filters, as the report's own query has it.
    expect(
      reconcileScope({
        accountIds: [A],
        filterGroups: [group({ field: "payee", value: ["p"] })],
      }),
    ).toEqual({ reason: "noAccount" });
  });

  it("lets an AND group of other conditions narrow the table only", () => {
    expect(
      reconcileScope({
        filterGroups: [
          group(on(A)),
          group({ field: "category", value: ["c"] }),
        ],
        categoryGroupIds: ["g"],
      }),
    ).toEqual({ accountIds: [A] });
  });

  it("refuses a report that names no account", () => {
    expect(reconcileScope({})).toEqual({ reason: "noAccount" });
    expect(reconcileScope({ filterGroups: [group(on([]))] })).toEqual({
      reason: "noAccount",
    });
  });

  it.each<[string, FilterCondition]>([
    ["a category", { field: "category", value: ["c"] }],
    ["Uncategorized", { field: "category", value: ["uncategorized"] }],
    ["a payee", { field: "payee", value: ["p"] }],
    ["every payee", { field: "payee", value: [], exclude: true }],
    ["a tag", { field: "tag", value: ["t"] }],
    ["a text", { field: "text", value: "rent" }],
    [
      "a tag pattern",
      {
        field: "tagPattern",
        value: [],
        tagRules: [{ part: "name", op: "contains", term: "x" }] as never,
      },
    ],
  ])("refuses accounts ORed with %s", (_name, other) => {
    expect(reconcileScope({ filterGroups: [group(on(A), other)] })).toEqual({
      reason: "mixedGroup",
    });
  });

  it("ignores a half-finished condition, which adds no SQL", () => {
    expect(
      reconcileScope({
        filterGroups: [
          group(
            on(A),
            { field: "text", value: " " },
            { field: "text", value: "ref:" },
            { field: "text", value: ["ref:", "rent"] },
            { field: "category", value: [] },
            { field: "tagPattern", value: [], tagRules: [] },
          ),
        ],
      }),
    ).toEqual({ accountIds: [A] });
  });

  it("refuses Account conditions in more than one AND group", () => {
    expect(
      reconcileScope({ filterGroups: [group(on([A, B])), group(on(B))] }),
    ).toEqual({ reason: "severalGroups" });
  });
});

describe("reconcileTagKeyOf", () => {
  const keyed = (tagKey: string) => ({ field: PivotField.TAG_KEY, tagKey });
  const month = { field: PivotField.MONTH };

  it("reads the one Tag key axis, on either side", () => {
    expect(reconcileTagKeyOf({ rows: month, columns: keyed(" Bucket ") })).toBe(
      "Bucket",
    );
    expect(reconcileTagKeyOf({ rows: keyed("Bucket"), columns: month })).toBe(
      "Bucket",
    );
  });

  it("names none without one, or with two to choose between", () => {
    expect(
      reconcileTagKeyOf({ rows: month, columns: { field: PivotField.TAG } }),
    ).toBeUndefined();
    expect(
      reconcileTagKeyOf({ rows: keyed("Bucket"), columns: keyed("Project") }),
    ).toBeUndefined();
  });
});

describe("the reconciliation query", () => {
  it("composes the shared ledger and tag definitions (INV-BALANCE-001)", () => {
    expect(RECONCILE_SQL).toContain(LEDGER_BALANCE_EXPRESSION);
    expect(RECONCILE_SQL).toContain(ledgerBalanceJoin("$3::date"));
    expect(RECONCILE_SQL).toContain(FIRST_ACTIVITY_SQL);
    // Once in the balance's join, once in the first movement, once over the
    // lines.
    expect(RECONCILE_SQL.split(LEDGER_MOVEMENT_PREDICATE)).toHaveLength(4);
    expect(RECONCILE_SQL).toContain(tagValuesArrayExpr("t", "ts", "$4::text"));
  });

  it("reads its numerics and the provisional counts at the boundary", async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([
        {
          id: A,
          name: "Savings",
          currency_code: "CAD",
          balance: "10.50000000",
          balance_count: "3",
          account_type: "SAVINGS",
          date_acquired: null,
          first_activity: "2026-01-05",
          tagged: "8.00000000",
          tagged_count: "2",
          untagged_count: "1",
        },
      ])
      .mockResolvedValueOnce([{ as_of: AS_OF, account_id: A, count: "1" }]);
    const rows = await loadReconcileRows(
      { query } as unknown as EntityManager,
      "user-1",
      [A],
      "Bucket",
      AS_OF,
    );

    expect(rows).toEqual([
      {
        id: A,
        name: "Savings",
        currencyCode: "CAD",
        balance: 10.5,
        balanceCount: 3,
        tagged: 8,
        taggedCount: 2,
        untaggedCount: 1,
        provisionalCount: 1,
      },
    ]);
    expect(query.mock.calls[0]).toEqual([
      RECONCILE_SQL,
      ["user-1", [A], AS_OF, "Bucket"],
    ]);
  });

  it("reads nothing in an asset before the day it was acquired", async () => {
    // Its acquisition date wins over an earlier row, tagged or not.
    const query = jest
      .fn()
      .mockResolvedValueOnce([
        {
          id: A,
          name: "House",
          currency_code: "CAD",
          balance: "500000.00000000",
          balance_count: "1",
          account_type: "ASSET",
          date_acquired: "2026-07-01",
          first_activity: "2026-01-05",
          tagged: "20.00000000",
          tagged_count: "1",
          untagged_count: "0",
        },
      ])
      .mockResolvedValueOnce([{ as_of: AS_OF, account_id: A, count: "1" }]);
    const rows = await loadReconcileRows(
      { query } as unknown as EntityManager,
      "user-1",
      [A],
      "Bucket",
      AS_OF,
    );
    expect(rows).toEqual([
      {
        id: A,
        name: "House",
        currencyCode: "CAD",
        balance: 0,
        balanceCount: 0,
        tagged: 0,
        taggedCount: 0,
        untaggedCount: 0,
        provisionalCount: 0,
      },
    ]);
  });
});

describe("reconcilePivot", () => {
  it("refuses before reading anything, with a reason and no figure", async () => {
    const currency = currencyWith();
    const result = await reconcilePivot(
      {} as never,
      { userId: "user-1", filters: {}, tagKey: "Bucket", endDate: AS_OF },
      currency,
    );
    expect(result).toEqual({
      tagKey: "Bucket",
      asOf: AS_OF,
      notComputedReason: "noAccount",
    });
    expect(currency.buildConverter).not.toHaveBeenCalled();
  });
});
