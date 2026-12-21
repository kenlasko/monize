import { InvestmentAction } from "./entities/investment-transaction.entity";
import {
  EmployeeOptionRow,
  EmployeeOptionTerms,
  firstOverExercise,
  foldEmployeeOption,
  isGrantPastExpiry,
} from "./employee-option-summary.util";
import { addMonthsClamped } from "../common/recurrence";

const TERMS: EmployeeOptionTerms = {
  strikePrice: 350,
  expirationDate: "2029-04-16",
  hasUnderlying: true,
};

function row(
  action: InvestmentAction,
  transactionDate: string,
  quantity: number,
  status: string | null = "UNRECONCILED",
): EmployeeOptionRow {
  return { action, transactionDate, quantity, status };
}

/** Spec table E: 50 granted, 16 vested after a year, 32 more over 22 months. */
function tableE(): EmployeeOptionRow[] {
  const rows = [
    row(InvestmentAction.OPTION_GRANT, "2019-04-16", 50),
    row(InvestmentAction.OPTION_VEST, "2020-04-16", 16),
  ];
  // 22 monthly vests, 32 in all: ten of 2 and twelve of 1.
  for (let i = 1; i <= 22; i++) {
    rows.push(
      row(
        InvestmentAction.OPTION_VEST,
        addMonthsClamped("2020-04-16", i),
        i <= 10 ? 2 : 1,
      ),
    );
  }
  return rows;
}

describe("foldEmployeeOption (stock-options spec table E)", () => {
  const close = { price: 420, date: "2023-06-30" };

  it("reads the grant row alone as 50 unvested", () => {
    const fold = foldEmployeeOption(tableE(), TERMS, "2019-04-16", close);
    expect(fold).toMatchObject({
      granted: 50,
      vested: 0,
      vestedOutstanding: 0,
      unvested: 50,
      outstanding: 50,
      nextVest: { date: "2020-04-16", quantity: 16 },
    });
  });

  it("reads the first vest as 16 vested and 34 unvested", () => {
    const fold = foldEmployeeOption(tableE(), TERMS, "2020-04-16", close);
    expect(fold).toMatchObject({
      vestedOutstanding: 16,
      unvested: 34,
      outstanding: 50,
      nextVest: { date: "2020-05-16", quantity: 2 },
    });
  });

  it("reads every vest as 48 vested and 2 unvested (Money's rounding)", () => {
    const fold = foldEmployeeOption(tableE(), TERMS, "2022-12-31", close);
    expect(fold).toMatchObject({
      vested: 48,
      vestedOutstanding: 48,
      unvested: 2,
      outstanding: 50,
      nextVest: null,
    });
  });

  it("reads an exercise of 16 as 32 vested, 2 unvested, 34 outstanding, valued per spec section 10", () => {
    const rows = [
      ...tableE(),
      row(InvestmentAction.OPTION_EXERCISE, "2023-01-10", 16),
    ];
    const fold = foldEmployeeOption(rows, TERMS, "2023-06-30", close);
    expect(fold).toMatchObject({
      exercised: 16,
      vestedOutstanding: 32,
      unvested: 2,
      outstanding: 34,
      expired: 0,
      underlyingPrice: 420,
      underlyingPriceDate: "2023-06-30",
      vestedIntrinsicValue: 2240,
      unvestedIntrinsicValue: 140,
      valuationComplete: true,
      missingReason: null,
    });
  });

  it("reads everything outstanding as expired after the expiry with no Expire row", () => {
    const rows = [
      ...tableE(),
      row(InvestmentAction.OPTION_EXERCISE, "2023-01-10", 16),
    ];
    const fold = foldEmployeeOption(rows, TERMS, "2029-04-17", close);
    expect(fold).toMatchObject({
      expired: 34,
      outstanding: 0,
      vestedOutstanding: 0,
      unvested: 0,
      vestedIntrinsicValue: 0,
      unvestedIntrinsicValue: 0,
      nextVest: null,
    });
  });

  it("reads the expiry day itself as still exercisable", () => {
    const rows = [
      ...tableE(),
      row(InvestmentAction.OPTION_EXERCISE, "2023-01-10", 16),
    ];
    const fold = foldEmployeeOption(rows, TERMS, "2029-04-16", close);
    expect(fold.outstanding).toBe(34);
    expect(isGrantPastExpiry("2029-04-16", "2029-04-16")).toBe(false);
    expect(isGrantPastExpiry("2029-04-16", "2029-04-17")).toBe(true);
  });

  it("reads Money's grant of 50 vesting 48 with its Expire row of 48 as 50 expired after the expiry", () => {
    const rows = [
      ...tableE(),
      row(InvestmentAction.OPTION_EXPIRE, "2029-04-16", 48),
    ];
    const before = foldEmployeeOption(rows, TERMS, "2029-04-15", close);
    expect(before).toMatchObject({
      vestedOutstanding: 48,
      unvested: 2,
      expired: 0,
    });
    const after = foldEmployeeOption(rows, TERMS, "2029-04-17", close);
    expect(after).toMatchObject({
      expired: 50,
      outstanding: 0,
      unvested: 0,
      vestedOutstanding: 0,
    });
  });

  it("counts a future-dated vest as unvested until its day", () => {
    const rows = [
      row(InvestmentAction.OPTION_GRANT, "2026-01-01", 100),
      row(InvestmentAction.OPTION_VEST, "2027-01-01", 25),
      row(InvestmentAction.OPTION_VEST, "2028-01-01", 75),
    ];
    const terms = { ...TERMS, expirationDate: "2036-01-01" };
    expect(foldEmployeeOption(rows, terms, "2026-12-31", close)).toMatchObject({
      vestedOutstanding: 0,
      unvested: 100,
      nextVest: { date: "2027-01-01", quantity: 25 },
    });
    expect(foldEmployeeOption(rows, terms, "2027-01-01", close)).toMatchObject({
      vestedOutstanding: 25,
      unvested: 75,
      nextVest: { date: "2028-01-01", quantity: 75 },
    });
  });

  it("does not count a VOID row", () => {
    const rows = [
      row(InvestmentAction.OPTION_GRANT, "2026-01-01", 10),
      row(InvestmentAction.OPTION_VEST, "2026-02-01", 10, "VOID"),
    ];
    const fold = foldEmployeeOption(rows, TERMS, "2026-06-01", close);
    expect(fold).toMatchObject({ vested: 0, unvested: 10 });
  });

  it("names a missing price and leaves the intrinsic values unknown", () => {
    const fold = foldEmployeeOption(tableE(), TERMS, "2022-12-31", null);
    expect(fold).toMatchObject({
      underlyingPrice: null,
      underlyingPriceDate: null,
      vestedIntrinsicValue: null,
      unvestedIntrinsicValue: null,
      valuationComplete: false,
      missingReason: "NO_PRICE",
      vestedOutstanding: 48,
    });
  });

  it("names a missing underlying ahead of the price and shows the counts", () => {
    const fold = foldEmployeeOption(
      tableE(),
      { ...TERMS, hasUnderlying: false },
      "2022-12-31",
      null,
    );
    expect(fold).toMatchObject({
      missingReason: "NO_UNDERLYING",
      valuationComplete: false,
      vestedIntrinsicValue: null,
      granted: 50,
    });
  });

  it("names a missing strike", () => {
    const fold = foldEmployeeOption(
      tableE(),
      { ...TERMS, strikePrice: null },
      "2022-12-31",
      close,
    );
    expect(fold).toMatchObject({
      missingReason: "NO_STRIKE",
      valuationComplete: false,
      vestedIntrinsicValue: null,
      underlyingPrice: 420,
    });
  });

  it("withholds the price and values of a grant in another currency than its stock", () => {
    // The finding's case: a USD stock at 400 under a grant moved to CAD.
    // 400 - 350 is neither a CAD nor a USD spread, so nothing is valued.
    const fold = foldEmployeeOption(
      tableE(),
      { ...TERMS, currencyMismatch: true },
      "2022-12-31",
      { price: 400, date: "2022-12-30" },
    );
    expect(fold).toMatchObject({
      missingReason: "CURRENCY_MISMATCH",
      valuationComplete: false,
      underlyingPrice: null,
      underlyingPriceDate: null,
      vestedIntrinsicValue: null,
      unvestedIntrinsicValue: null,
      vestedOutstanding: 48,
    });
  });

  it("names a currency mismatch after a missing underlying and before a missing strike or price", () => {
    const reason = (terms: Partial<typeof TERMS>, withClose: boolean) =>
      foldEmployeeOption(
        tableE(),
        { ...TERMS, currencyMismatch: true, ...terms },
        "2022-12-31",
        withClose ? close : null,
      ).missingReason;
    expect([
      reason({ hasUnderlying: false }, true),
      reason({ strikePrice: null }, true),
      reason({}, false),
      reason({ currencyMismatch: false, strikePrice: null }, false),
    ]).toEqual([
      "NO_UNDERLYING",
      "CURRENCY_MISMATCH",
      "CURRENCY_MISMATCH",
      "NO_STRIKE",
    ]);
  });

  it("values an out-of-the-money grant at zero, not negative", () => {
    const fold = foldEmployeeOption(tableE(), TERMS, "2022-12-31", {
      price: 300,
      date: "2022-12-30",
    });
    expect(fold.vestedIntrinsicValue).toBe(0);
    expect(fold.unvestedIntrinsicValue).toBe(0);
    expect(fold.valuationComplete).toBe(true);
  });

  it("reads a grant with no expiration date as never expiring", () => {
    const fold = foldEmployeeOption(
      tableE(),
      { ...TERMS, expirationDate: null },
      "2099-01-01",
      close,
    );
    expect(fold).toMatchObject({ expired: 0, outstanding: 50 });
  });
});

describe("firstOverExercise", () => {
  const ev = (
    action: InvestmentAction,
    transactionDate: string,
    quantity: number,
    status: string | null = null,
  ): EmployeeOptionRow => ({ action, transactionDate, quantity, status });
  const history = [
    ev(InvestmentAction.OPTION_GRANT, "2025-01-01", 100),
    ev(InvestmentAction.OPTION_VEST, "2025-07-01", 50),
    ev(InvestmentAction.OPTION_VEST, "2026-07-01", 50),
    ev(InvestmentAction.OPTION_EXERCISE, "2025-12-01", 50),
  ];

  it("finds a back-dated exercise that spends options a later one already spent", () => {
    expect(
      firstOverExercise(
        [...history, ev(InvestmentAction.OPTION_EXERCISE, "2025-08-01", 50)],
        "2035-01-01",
      ),
    ).toEqual({ date: "2025-12-01", vested: 50, exercised: 100 });
  });

  it("accepts exercises within what had vested on each date", () => {
    expect(
      firstOverExercise(
        [...history, ev(InvestmentAction.OPTION_EXERCISE, "2026-08-01", 50)],
        "2035-01-01",
      ),
    ).toBeNull();
  });

  it("finds an exercise left standing on a vest that was removed or voided", () => {
    const voided = history.map((row) =>
      row.transactionDate === "2025-07-01" ? { ...row, status: "VOID" } : row,
    );
    expect(firstOverExercise(voided, null)).toEqual({
      date: "2025-12-01",
      vested: 0,
      exercised: 50,
    });
  });

  it("counts a vest and an exercise on the same day together, and ignores rows after the expiry", () => {
    expect(
      firstOverExercise(
        [
          ev(InvestmentAction.OPTION_VEST, "2025-07-01", 10),
          ev(InvestmentAction.OPTION_EXERCISE, "2025-07-01", 10),
          ev(InvestmentAction.OPTION_EXERCISE, "2031-01-01", 10),
        ],
        "2030-12-31",
      ),
    ).toBeNull();
  });
});
