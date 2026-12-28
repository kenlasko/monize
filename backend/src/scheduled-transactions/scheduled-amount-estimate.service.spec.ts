import { DataSource } from "typeorm";
import {
  ScheduleEstimateBasis,
  ScheduledAmountEstimateService,
  estimateBasisOf,
  estimateReadModel,
  estimatedAmountFor,
  estimatedOccurrenceFor,
  occurrenceFollowsEstimate,
} from "./scheduled-amount-estimate.service";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import { applyFxConversion } from "../common/fx-entry.util";
import { Currency } from "../currencies/entities/currency.entity";
import {
  createScopedDbMocks,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

const TODAY = "2026-11-09";
const basis = {
  payeeId: "payee-1",
  categoryId: "cat-1",
  currencyCode: "CAD",
};

describe("ScheduledAmountEstimateService", () => {
  let manager: ManagerMock;
  let service: ScheduledAmountEstimateService;
  let exchangeRates: { getRateForDate: jest.Mock };
  let currencyRepo: { find: jest.Mock };

  const historyRow = (
    date: string,
    amount: number,
    currency = "CAD",
    payeeId = "payee-1",
    categoryId = "cat-1",
  ) => ({
    payee_id: payeeId,
    category_id: categoryId,
    tx_date: date,
    currency_code: currency,
    amount: String(amount),
  });

  beforeEach(() => {
    currencyRepo = {
      find: jest.fn().mockResolvedValue([
        { code: "CAD", decimalPlaces: 2 },
        { code: "USD", decimalPlaces: 2 },
      ]),
    };
    const mocks = createScopedDbMocks([[Currency, currencyRepo]]);
    manager = mocks.manager;
    manager.query.mockResolvedValue([]);
    exchangeRates = { getRateForDate: jest.fn().mockResolvedValue(1.4) };
    service = new ScheduledAmountEstimateService(
      mocks.dataSource as unknown as DataSource,
      exchangeRates as unknown as ExchangeRateService,
    );
  });

  it("estimates from the matched history in the schedule's currency", async () => {
    manager.query.mockResolvedValue([
      historyRow("2026-08-15", -100),
      historyRow("2026-09-15", -110),
      historyRow("2026-10-15", -120),
    ]);

    const estimate = await service.estimateFor("user-1", basis, TODAY);

    expect(estimate.status).toBe("estimated");
    expect(estimatedAmountFor(estimate, "2026-12-15")).toBe(-110);
    // One statement for the whole call, keyed on the payee and category pair,
    // inside the 24-month window.
    expect(manager.query).toHaveBeenCalledTimes(1);
    const [sql, params] = manager.query.mock.calls[0];
    expect(sql).toContain("transaction_splits");
    expect(sql).toContain("'VOID'");
    expect(params).toEqual([
      "user-1",
      ["payee-1"],
      ["cat-1"],
      "2024-11-09",
      TODAY,
    ]);
    expect(exchangeRates.getRateForDate).not.toHaveBeenCalled();
  });

  it("converts another currency's payments at the current rate", async () => {
    manager.query.mockResolvedValue([
      historyRow("2026-09-15", -100, "USD"),
      historyRow("2026-10-15", -100, "CAD"),
    ]);

    const estimate = await service.estimateFor("user-1", basis, TODAY);

    // (-140 - 100) / 2 at today's 1.4.
    expect(estimatedAmountFor(estimate, "2026-12-15")).toBe(-120);
    // From what is stored: this read runs on every list, expansion and cron.
    expect(exchangeRates.getRateForDate).toHaveBeenCalledWith(
      "USD",
      "CAD",
      TODAY,
      { fetchMissing: false },
    );
  });

  it("is unknown and names the pair when a payment has no current rate", async () => {
    exchangeRates.getRateForDate.mockResolvedValue(null);
    manager.query.mockResolvedValue([
      historyRow("2026-09-15", -100, "USD"),
      historyRow("2026-10-15", -100, "CAD"),
    ]);

    const estimate = await service.estimateFor("user-1", basis, TODAY);

    expect(estimate).toMatchObject({
      status: "missing-rate",
      missingPair: { from: "USD", to: "CAD" },
      profile: null,
    });
    expect(estimatedAmountFor(estimate, "2026-12-15")).toBeNull();
  });

  it("is no-history with nothing matched and no-basis without a category", async () => {
    const result = await service.estimateMany(
      "user-1",
      new Map<string, ScheduleEstimateBasis>([
        ["a", basis],
        ["b", { ...basis, categoryId: null }],
      ]),
      TODAY,
    );
    expect(result.get("a")!.status).toBe("no-history");
    expect(result.get("b")!.status).toBe("no-basis");
    // Only the matchable pair is asked for.
    expect(manager.query.mock.calls[0][1][2]).toEqual(["cat-1"]);
  });

  it("keeps each schedule's history to its own payee and category", async () => {
    manager.query.mockResolvedValue([
      historyRow("2026-10-15", -50),
      historyRow("2026-10-15", -900, "CAD", "payee-2", "cat-2"),
    ]);

    const result = await service.estimateMany(
      "user-1",
      new Map([
        ["a", basis],
        ["b", { ...basis, payeeId: "payee-2", categoryId: "cat-2" }],
      ]),
      TODAY,
    );

    expect(estimatedAmountFor(result.get("a")!, "2026-12-01")).toBe(-50);
    expect(estimatedAmountFor(result.get("b")!, "2026-12-01")).toBe(-900);
  });

  it("publishes a month per entry from the month before today", async () => {
    manager.query.mockResolvedValue([historyRow("2026-10-15", -80)]);

    const model = estimateReadModel(
      await service.estimateFor("user-1", basis, TODAY),
      TODAY,
    );

    const months = Object.keys(model.months);
    expect(months[0]).toBe("2026-10");
    expect(months[months.length - 1]).toBe("2028-11");
    expect(model.months["2026-12"]).toEqual({ amount: -80, basis: "recent" });
    expect(model).toMatchObject({
      status: "estimated",
      paymentCount: 1,
      levelPaymentCount: 1,
      levelRule: "year",
      seasonal: false,
      latestPaymentDate: "2026-10-15",
      growthRate: null,
      historyMonths: 24,
    });
  });

  it("reaches back to an overdue next occurrence's month, at most two years", async () => {
    manager.query.mockResolvedValue([historyRow("2026-10-15", -80)]);
    const estimate = await service.estimateFor("user-1", basis, TODAY);

    const overdue = estimateReadModel(estimate, TODAY, "2026-07-20");
    expect(Object.keys(overdue.months)[0]).toBe("2026-07");
    expect(overdue.months["2026-07"]).toEqual({ amount: -80, basis: "recent" });

    const ancient = estimateReadModel(estimate, TODAY, "2019-01-01");
    expect(Object.keys(ancient.months)[0]).toBe("2024-11");
  });

  it("lets an override's stated amount or own lines govern its occurrence", () => {
    const estimated = { amountIsEstimated: true };
    expect(occurrenceFollowsEstimate(estimated, null)).toBe(true);
    expect(
      occurrenceFollowsEstimate(estimated, { amount: null, isSplit: false }),
    ).toBe(true);
    expect(
      occurrenceFollowsEstimate(estimated, { amount: -250, isSplit: false }),
    ).toBe(false);
    expect(
      occurrenceFollowsEstimate(estimated, { amount: null, isSplit: true }),
    ).toBe(false);
    expect(occurrenceFollowsEstimate({ amountIsEstimated: false }, null)).toBe(
      false,
    );
  });

  describe("an estimated transfer (issue #2164)", () => {
    const NOV_19 = "2026-11-19";
    const transferBasis = (
      overrides: Partial<NonNullable<ScheduleEstimateBasis["transfer"]>> = {},
    ): ScheduleEstimateBasis => ({
      payeeId: null,
      categoryId: null,
      currencyCode: "CAD",
      transfer: {
        accountId: "acc-chequing",
        transferAccountId: "acc-card",
        frequency: "MONTHLY",
        nextOccurrenceDueDate: "2026-11-26",
        ...overrides,
      },
    });
    const transferRow = (date: string, amount: number, currency = "CAD") => ({
      account_id: "acc-chequing",
      transfer_account_id: "acc-card",
      tx_date: date,
      currency_code: currency,
      amount: String(amount),
    });
    /** The issue's card: closes on the 5th, due on the 26th. */
    const cardRow = {
      id: "acc-card",
      account_type: "CREDIT_CARD",
      statement_settlement_day: 5,
      statement_due_day: 26,
      currency_code: "CAD",
    };

    /**
     * Answers each read by what it asks: the destination, its balances, its
     * credits since the statement and the transfer history.
     */
    const ledger = (opts: {
      account?: Record<string, unknown> | null;
      balances?: Record<string, number>;
      credits?: number;
      creditsAhead?: number;
      history?: ReturnType<typeof transferRow>[];
      /** The settlement dates a reconciliation of the card is stamped with. */
      reconciledOn?: string[];
    }) => {
      manager.query.mockImplementation(async (sql: string) => {
        if (sql.includes("t.reconciled_date = d.settled_on")) {
          return (opts.reconciledOn ?? []).map((settled_on) => ({
            account_id: "acc-card",
            settled_on,
          }));
        }
        if (sql.includes("statement_settlement_day")) {
          return opts.account === null ? [] : [opts.account ?? cardRow];
        }
        if (sql.includes("AS balance_today")) {
          // One row per account carrying both balances, as the one-pass read
          // answers: today's, and the closed statement's (any other date).
          const entries = Object.entries(opts.balances ?? {});
          if (entries.length === 0) return [];
          const settled = entries.find(([asOf]) => asOf !== NOV_19);
          return [
            {
              account_id: "acc-card",
              balance_today: String(opts.balances?.[NOV_19] ?? 0),
              balance_at_settlement: settled ? String(settled[1]) : null,
            },
          ];
        }
        if (sql.includes("AS credits_since")) {
          return [
            {
              account_id: "acc-card",
              credits_since: String(opts.credits ?? 0),
              credits_ahead: String(opts.creditsAhead ?? 0),
            },
          ];
        }
        if (sql.includes("linked_transaction_id")) {
          return (
            opts.history ?? [
              transferRow("2026-08-26", -1900),
              transferRow("2026-09-26", -2000),
              transferRow("2026-10-26", -2100),
            ]
          );
        }
        return [];
      });
    };

    it("matches the transfers between the two accounts and raises the next cycles to the card's debt", async () => {
      // The Nov 5 statement owed 2700; the card owes 4800 today.
      ledger({ balances: { [NOV_19]: -4800, "2026-11-05": -2700 } });

      const estimate = await service.estimateFor(
        "user-1",
        transferBasis(),
        NOV_19,
      );

      expect(estimate.status).toBe("estimated");
      // The closed statement, what lies beyond it, then the baseline.
      expect(estimatedOccurrenceFor(estimate, "2026-11-26")).toEqual({
        amount: -2700,
        basis: "balance",
      });
      // 2100 beyond the statement, plus 2000 x 16/30 for the days the cycle
      // closing Dec 5 has left.
      expect(estimatedOccurrenceFor(estimate, "2026-12-26")).toEqual({
        amount: -3166.67,
        basis: "projected",
      });
      expect(estimatedOccurrenceFor(estimate, "2027-01-26")).toEqual({
        amount: -2000,
        basis: "recent",
      });

      const history = manager.query.mock.calls.find(([sql]) =>
        String(sql).includes("linked_transaction_id"),
      )!;
      expect(history[0]).toContain("'VOID'");
      // Only money sent to the destination: what came back is not a payment.
      expect(history[0]).toContain("t.amount < 0");
      expect(history[1]).toEqual([
        "user-1",
        ["acc-chequing"],
        ["acc-card"],
        "2024-11-19",
        NOV_19,
      ]);
      const balanceReads = manager.query.mock.calls.filter(([sql]) =>
        String(sql).includes("AS balance_today"),
      );
      // Both balances of the card in one pass over its ledger, not one
      // full-history sum per as-of date.
      expect(balanceReads).toHaveLength(1);
      const [balanceSql, balanceParams] = balanceReads[0];
      expect(balanceParams).toEqual([
        "user-1",
        ["acc-card"],
        NOV_19,
        ["2026-11-05"],
        [false],
        "RECONCILED",
      ]);
      expect(balanceSql).toContain("GREATEST($3::date, d.settled_on)");
      expect(balanceSql).toContain(
        "FILTER (WHERE t.transaction_date <= d.settled_on)",
      );
      expect(balanceSql).toContain("'VOID'");
      const credits = manager.query.mock.calls.find(([sql]) =>
        String(sql).includes("AS credits"),
      )!;
      expect(credits[1]).toEqual([
        "user-1",
        ["acc-card"],
        ["2026-11-05"],
        NOV_19,
        [false],
        "RECONCILED",
      ]);
      // No payee history is read for a transfer.
      expect(
        manager.query.mock.calls.some(([sql]) =>
          String(sql).includes("transaction_splits"),
        ),
      ).toBe(false);
    });

    it("raises only the next occurrence outside a card's statement cycle", async () => {
      ledger({
        account: {
          ...cardRow,
          account_type: "LINE_OF_CREDIT",
          statement_settlement_day: null,
          statement_due_day: null,
        },
        balances: { [NOV_19]: -3456.78 },
      });

      const estimate = await service.estimateFor(
        "user-1",
        transferBasis(),
        NOV_19,
      );

      expect(estimatedAmountFor(estimate, "2026-11-26")).toBe(-3456.78);
      expect(estimatedAmountFor(estimate, "2026-12-26")).toBe(-2000);
      // With no statement, credits are read from today on.
      const credits = manager.query.mock.calls.find(([sql]) =>
        String(sql).includes("AS credits_since"),
      )!;
      expect(credits[1]).toEqual([
        "user-1",
        ["acc-card"],
        [NOV_19],
        NOV_19,
        [false],
        "RECONCILED",
      ]);
    });

    it("counts a payment posted ahead of its date against the debt", async () => {
      // 3456.78 owed today; 3000 of it paid by a transfer dated next week.
      ledger({
        account: {
          ...cardRow,
          account_type: "LINE_OF_CREDIT",
          statement_settlement_day: null,
          statement_due_day: null,
        },
        balances: { [NOV_19]: -3456.78 },
        creditsAhead: 3000,
      });

      const estimate = await service.estimateFor(
        "user-1",
        transferBasis(),
        NOV_19,
      );

      // 456.78 left, under the baseline.
      expect(estimatedAmountFor(estimate, "2026-11-26")).toBe(-2000);
    });

    it("reads no floor for an account the user does not own", async () => {
      ledger({ account: null });

      const estimate = await service.estimateFor(
        "user-1",
        transferBasis(),
        NOV_19,
      );

      expect(estimate.floors).toEqual([]);
      expect(estimatedAmountFor(estimate, "2026-11-26")).toBe(-2000);
    });

    it("is no-basis without a destination and no-history without transfers", async () => {
      ledger({ history: [], balances: { [NOV_19]: -4800 } });

      const result = await service.estimateMany(
        "user-1",
        new Map([
          ["a", transferBasis({ transferAccountId: null })],
          ["b", transferBasis()],
        ]),
        NOV_19,
      );

      expect(result.get("a")!.status).toBe("no-basis");
      expect(result.get("b")!.status).toBe("no-history");
      expect(estimatedAmountFor(result.get("b")!, "2026-11-26")).toBeNull();
    });

    it("converts at the ten places a rate is stored at, not at a raw reciprocal", async () => {
      exchangeRates.getRateForDate.mockResolvedValue(1 / 184.37);
      ledger({
        account: { ...cardRow, currency_code: "JPY" },
        balances: { [NOV_19]: -300000000, "2026-11-05": -100000000 },
      });

      const estimate = await service.estimateFor(
        "user-1",
        transferBasis(),
        NOV_19,
      );

      // The raw reciprocal reads 542387.5902.
      expect(estimate!.floors.map((floor) => floor.owed)).toContain(542387.59);
    });

    it("converts a destination's debt in another currency at the current rate", async () => {
      ledger({
        account: { ...cardRow, currency_code: "USD" },
        balances: { [NOV_19]: -3000, "2026-11-05": -2000 },
      });

      const estimate = await service.estimateFor(
        "user-1",
        transferBasis(),
        NOV_19,
      );

      // 2000 USD owed on the statement at 1.4.
      expect(estimatedAmountFor(estimate, "2026-11-26")).toBe(-2800);
      expect(exchangeRates.getRateForDate).toHaveBeenCalledWith(
        "USD",
        "CAD",
        NOV_19,
        { fetchMissing: false },
      );
    });

    it("is unknown and names the pair when the destination's currency has no current rate", async () => {
      exchangeRates.getRateForDate.mockResolvedValue(null);
      ledger({
        account: { ...cardRow, currency_code: "USD" },
        balances: { [NOV_19]: -3000, "2026-11-05": -2000 },
      });

      const estimate = await service.estimateFor(
        "user-1",
        transferBasis(),
        NOV_19,
      );

      expect(estimate).toMatchObject({
        status: "missing-rate",
        missingPair: { from: "USD", to: "CAD" },
        floors: [],
      });
    });

    it("publishes each floor's months raised, never the debt itself", async () => {
      ledger({ balances: { [NOV_19]: -4800, "2026-11-05": -1500 } });

      const model = estimateReadModel(
        await service.estimateFor("user-1", transferBasis(), NOV_19),
        NOV_19,
        "2026-11-26",
      );

      expect(model.months["2026-11"]).toEqual({
        amount: -2000,
        basis: "recent",
      });
      expect(model.floors).toEqual([
        {
          after: "2026-11-05",
          through: "2026-12-05",
          // The statement's 1500 is under the baseline: it reads as the baseline.
          months: {
            "2026-11": { amount: -2000, basis: "recent" },
            "2026-12": { amount: -2000, basis: "recent" },
          },
        },
        {
          after: "2026-12-05",
          through: "2027-01-05",
          months: {
            // 3300 beyond the statement plus 2000 x 16/30.
            "2026-12": { amount: -4366.67, basis: "projected" },
            "2027-01": { amount: -4366.67, basis: "projected" },
          },
        },
      ]);
    });

    it("reads a statement reconciled on its settlement date from the reconciliation", async () => {
      ledger({
        balances: { [NOV_19]: -4800, "2026-11-05": -2700 },
        reconciledOn: ["2026-11-05"],
      });

      await service.estimateFor("user-1", transferBasis(), NOV_19);

      const balances = manager.query.mock.calls.find(([sql]) =>
        String(sql).includes("AS balance_today"),
      )!;
      // The statement's balance is its reconciled rows, not every row dated
      // on or before the settlement.
      expect(balances[0]).toContain("WHEN d.reconciled THEN");
      expect(balances[0]).toContain("t.status = $6");
      expect(balances[1]).toEqual([
        "user-1",
        ["acc-card"],
        NOV_19,
        ["2026-11-05"],
        [true],
        "RECONCILED",
      ]);
      const credits = manager.query.mock.calls.find(([sql]) =>
        String(sql).includes("AS credits_since"),
      )!;
      expect(credits[1]).toEqual([
        "user-1",
        ["acc-card"],
        ["2026-11-05"],
        NOV_19,
        [true],
        "RECONCILED",
      ]);
    });

    it("closes the statement settling today once it is reconciled, and projects the next cycle", async () => {
      // Nov 5, the settlement day: the statement owes 2700 and is reconciled;
      // 5000 was charged afterwards, dated today.
      ledger({
        balances: { [NOV_19]: -7700, "2026-11-05": -2700 },
        reconciledOn: ["2026-11-05"],
      });

      const estimate = await service.estimateFor(
        "user-1",
        transferBasis(),
        "2026-11-05",
      );

      expect(estimatedOccurrenceFor(estimate, "2026-11-26")).toEqual({
        amount: -2700,
        basis: "balance",
      });
      // The new charge plus a whole baseline: the cycle has every day left.
      expect(estimatedOccurrenceFor(estimate, "2026-12-26")).toEqual({
        amount: -7000,
        basis: "projected",
      });
      const balances = manager.query.mock.calls.find(([sql]) =>
        String(sql).includes("AS balance_today"),
      )!;
      expect(balances[1][3]).toEqual(["2026-11-05"]);
    });

    it("leaves the cycle settling today open while its statement is not reconciled", async () => {
      ledger({
        balances: { [NOV_19]: -7700, "2026-10-05": -1000 },
        credits: 1000,
      });

      const estimate = await service.estimateFor(
        "user-1",
        transferBasis(),
        "2026-11-05",
      );

      expect(estimatedAmountFor(estimate, "2026-11-26")).toBe(-7700);
      expect(estimatedAmountFor(estimate, "2026-12-26")).toBe(-2000);
    });

    it("builds a transfer's basis from the schedule, at where an override moved its next occurrence", () => {
      const schedule = {
        payeeId: "payee-1",
        categoryId: "cat-1",
        currencyCode: "CAD",
        accountId: "acc-chequing",
        isTransfer: true,
        transferAccountId: "acc-card",
        frequency: "MONTHLY" as const,
        nextDueDate: "2026-11-26",
      };
      expect(estimateBasisOf(schedule, "2026-11-28").transfer).toEqual({
        accountId: "acc-chequing",
        transferAccountId: "acc-card",
        frequency: "MONTHLY",
        nextOccurrenceDueDate: "2026-11-28",
      });
      expect(
        estimateBasisOf(schedule, "2026-11-20").transfer!.nextOccurrenceDueDate,
      ).toBe("2026-11-20");
      expect(estimateBasisOf(schedule).transfer!.nextOccurrenceDueDate).toBe(
        "2026-11-26",
      );
      expect(
        estimateBasisOf({ ...schedule, isTransfer: false }).transfer,
      ).toBeUndefined();
    });
  });
  describe("a foreign-currency bill (issue #2458)", () => {
    const foreignBasis: ScheduleEstimateBasis = {
      ...basis,
      entry: { currencyCode: "USD", accountId: "acc-cad" },
    };
    const rates: Record<string, number | null> = {
      "USD->CAD": 1.4,
      "CAD->USD": 0.7,
    };
    let fxFee: string | null;

    beforeEach(() => {
      fxFee = null;
      exchangeRates.getRateForDate.mockImplementation(
        async (from: string, to: string) => rates[`${from}->${to}`] ?? null,
      );
    });

    const answer = (history: unknown[]) =>
      manager.query.mockImplementation(async (sql: string) =>
        sql.includes("fx_fee_percent")
          ? [{ id: "acc-cad", fx_fee_percent: fxFee }]
          : history,
      );

    it("builds an entry basis only for a plain bill in another currency", () => {
      const schedule = {
        payeeId: "payee-1",
        categoryId: "cat-1",
        currencyCode: "CAD",
        accountId: "acc-cad",
        frequency: "MONTHLY" as const,
        nextDueDate: "2026-11-26",
      };
      expect(
        estimateBasisOf({ ...schedule, originalCurrencyCode: "usd" }).entry,
      ).toEqual({ currencyCode: "USD", accountId: "acc-cad" });
      expect(
        estimateBasisOf({ ...schedule, originalCurrencyCode: "CAD" }).entry,
      ).toBeUndefined();
      expect(
        estimateBasisOf({ ...schedule, originalCurrencyCode: null }).entry,
      ).toBeUndefined();
      expect(
        estimateBasisOf({
          ...schedule,
          originalCurrencyCode: "USD",
          isTransfer: true,
          transferAccountId: "acc-card",
        }).entry,
      ).toBeUndefined();
    });

    it("prices the history in the biller's currency and converts each occurrence", async () => {
      answer([
        // Paid from the CAD account in USD: the charged USD 50 counts.
        {
          ...historyRow("2026-08-15", -70),
          original_currency_code: "USD",
          original_amount: "-50",
        },
        // Paid from a USD account.
        historyRow("2026-09-15", -60, "USD"),
        // Paid in CAD with no USD figure: converted at today's CAD->USD.
        historyRow("2026-10-15", -84),
      ]);

      const estimate = await service.estimateFor("user-1", foreignBasis, TODAY);

      // USD (-50 - 60 - 58.80) / 3 = -56.27; CAD -56.27 x 1.4 = -78.778.
      expect(estimatedOccurrenceFor(estimate, "2026-12-15")).toEqual({
        amount: -78.778,
        basis: "recent",
        originalAmount: -56.27,
      });
      expect(estimate.currencyCode).toBe("CAD");
      expect(estimate.entry).toMatchObject({ currencyCode: "USD", rate: 1.4 });

      const model = estimateReadModel(estimate, TODAY);
      expect(model).toMatchObject({
        currencyCode: "CAD",
        originalCurrencyCode: "USD",
        exchangeRate: 1.4,
      });
      expect(model.months["2027-01"]).toEqual({
        amount: -78.778,
        basis: "recent",
        originalAmount: -56.27,
      });
    });

    it("applies the account's FX fee, as the nightly refresh does", async () => {
      fxFee = "2.5";
      answer([historyRow("2026-10-15", -100, "USD")]);

      const estimate = await service.estimateFor("user-1", foreignBasis, TODAY);

      expect(estimatedAmountFor(estimate, "2026-12-15")).toBe(
        applyFxConversion(-100, 1.4, 2.5, { toDecimals: 4 }).amount,
      );
      expect(estimatedAmountFor(estimate, "2026-12-15")).toBe(-143.5);
    });

    it("is unknown and names the pair with no rate into the account's currency", async () => {
      rates["USD->CAD"] = null;
      answer([historyRow("2026-10-15", -100, "USD")]);

      const estimate = await service.estimateFor("user-1", foreignBasis, TODAY);
      rates["USD->CAD"] = 1.4;

      expect(estimate).toMatchObject({
        status: "missing-rate",
        missingPair: { from: "USD", to: "CAD" },
        profile: null,
      });
      expect(estimatedOccurrenceFor(estimate, "2026-12-15")).toBeNull();
      expect(estimateReadModel(estimate, TODAY)).toMatchObject({
        originalCurrencyCode: null,
        exchangeRate: null,
        months: {},
      });
    });

    it("keeps an account-currency bill's payment at its account amount", async () => {
      answer([
        {
          ...historyRow("2026-10-15", -70),
          original_currency_code: "USD",
          original_amount: "-50",
        },
      ]);

      const estimate = await service.estimateFor("user-1", basis, TODAY);

      expect(estimatedOccurrenceFor(estimate, "2026-12-15")).toEqual({
        amount: -70,
        basis: "recent",
      });
    });
  });
});
