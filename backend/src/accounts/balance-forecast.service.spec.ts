import { Test, TestingModule } from "@nestjs/testing";
import { NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";
import { BalanceForecastService } from "./balance-forecast.service";
import { Account } from "./entities/account.entity";
import { ScheduledTransaction } from "../scheduled-transactions/entities/scheduled-transaction.entity";
import { ScheduledTransactionOverride } from "../scheduled-transactions/entities/scheduled-transaction-override.entity";
import { PayrollDeductionRule } from "../payroll-deductions/entities/payroll-deduction-rule.entity";
import { ScheduledEffectiveAmountService } from "../scheduled-transactions/scheduled-effective-amount.service";
import { ScheduledOccurrenceService } from "../scheduled-transactions/scheduled-occurrence.service";
import { ScheduledAmountEstimateService } from "../scheduled-transactions/scheduled-amount-estimate.service";
import { ScheduledTransactionLoanService } from "../scheduled-transactions/scheduled-transaction-loan.service";
import { InvestmentTransactionsService } from "../securities/investment-transactions.service";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import {
  createInvestmentFxMock,
  InvestmentFxMock,
} from "../test-helpers/investment-fx-testing";
import { todayYMD } from "../common/date-utils";
import { Currency } from "../currencies/entities/currency.entity";
import { currencyPlacesRepoMock } from "../test-helpers/currency-places-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

// Pin only the clock. Replacing the whole module would delete its other
// exports -- `addDaysYMD` among them -- and the forecast would fail on a
// missing function rather than on anything this suite is about.
jest.mock("../common/date-utils", () => ({
  ...jest.requireActual("../common/date-utils"),
  todayYMD: jest.fn(() => "2024-07-08"),
}));
const today = jest.mocked(todayYMD);

describe("BalanceForecastService", () => {
  let service: BalanceForecastService;
  let module: TestingModule;
  let effectiveAmounts: ScheduledEffectiveAmountService;
  let accountsRepo: { findOne: jest.Mock };
  let scheduledRepo: { find: jest.Mock };
  let overridesRepo: { find: jest.Mock };
  let rulesRepo: { find: jest.Mock };
  let dataSource: { query: jest.Mock };
  let investmentTransactionsService: InvestmentFxMock;

  beforeEach(async () => {
    today.mockReturnValue("2024-07-08");
    accountsRepo = { findOne: jest.fn() };
    scheduledRepo = { find: jest.fn() };
    overridesRepo = { find: jest.fn().mockResolvedValue([]) };
    // No payroll rule unless a test says so: every bill is as it is stored.
    rulesRepo = { find: jest.fn().mockResolvedValue([]) };
    const mocks = createScopedDbMocks([
      [Currency, currencyPlacesRepoMock({ BTC: 8 })],
      [Account, accountsRepo],
      [ScheduledTransaction, scheduledRepo],
      [ScheduledTransactionOverride, overridesRepo],
      [PayrollDeductionRule, rulesRepo],
    ]);
    // Raw SQL runs through the transaction manager; tests program it here.
    dataSource = { query: mocks.manager.query };

    // Issue #1247: the projection's amounts and the account each occurrence is
    // charged to come from the real resolver, so the double sits beneath it.
    // Defaults are same-currency and same-account, which is what the
    // pre-existing expectations below assume.
    investmentTransactionsService = createInvestmentFxMock();
    // This suite charts a CAD account, so the uninteresting default is CAD/CAD.
    investmentTransactionsService.resolveSettlementCurrencyPair.mockResolvedValue(
      { from: "CAD", to: "CAD" },
    );

    module = await Test.createTestingModule({
      providers: [
        BalanceForecastService,
        // Both read-side services are real, over a stubbed FX source: the dates,
        // the amounts and the account each occurrence is charged to ARE their
        // output, so a double would test nothing (issue #1247).
        ScheduledOccurrenceService,
        // No estimated schedule unless a test says so (issue #2096); the
        // estimate's own arithmetic is `amount-estimate.spec.ts`'s.
        {
          provide: ScheduledAmountEstimateService,
          useValue: {
            estimateMany: jest.fn().mockResolvedValue(new Map()),
            estimateFor: jest.fn(),
          },
        },
        // No loan bill here: the per-occurrence loan pricing is
        // `scheduled-occurrence.service.spec.ts`'s.
        {
          provide: ScheduledTransactionLoanService,
          useValue: {
            projectLoanOccurrencesMany: jest.fn().mockResolvedValue(new Map()),
          },
        },
        ScheduledEffectiveAmountService,
        {
          provide: InvestmentTransactionsService,
          useValue: investmentTransactionsService,
        },
        { provide: DataSource, useValue: mocks.dataSource },
      ],
    }).compile();

    service = module.get(BalanceForecastService);
    effectiveAmounts = module.get(ScheduledEffectiveAmountService);
  });

  /** The two raw reads the service makes, in order. */
  const stubBalances = (
    startBalance: string,
    futureActuals: { date: string; total: string }[] = [],
  ) => {
    dataSource.query
      .mockResolvedValueOnce([{ balance: startBalance }])
      .mockResolvedValueOnce(futureActuals);
  };

  const chequing = {
    id: "acc-1",
    currencyCode: "CAD",
    openingBalance: 0,
    currentBalance: 1000,
  };

  /** The issue's schedule: 10 x 100 pinned at 1.50 while priced in EUR. */
  const investmentSchedule = (
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    id: "st-inv",
    name: "Monthly ETF buy",
    accountId: "brokerage-1",
    transferAccountId: null,
    // The security-currency cash impact, under the brokerage's own code.
    amount: -1000,
    currencyCode: "CAD",
    frequency: "MONTHLY",
    nextDueDate: "2024-07-20",
    endDate: null,
    occurrencesRemaining: null,
    isActive: true,
    isSplit: false,
    isTransfer: false,
    isInvestment: true,
    investmentAction: "BUY",
    investmentSecurityId: "SEC-1",
    // Funded from the chequing account being charted.
    investmentFundingAccountId: "acc-1",
    investmentQuantity: 10,
    investmentPrice: 100,
    investmentCommission: 0,
    investmentExchangeRate: 1.5,
    investmentExchangeRateFromCurrency: "EUR",
    investmentExchangeRateToCurrency: "CAD",
    splits: [],
    ...overrides,
  });

  it("projects the current balance forward using scheduled occurrences", async () => {
    accountsRepo.findOne.mockResolvedValue({
      id: "acc-1",
      currencyCode: "CAD",
      openingBalance: 0,
      currentBalance: 1000,
    });
    // start-balance query, then future-actuals query.
    stubBalances("1000");
    scheduledRepo.find.mockResolvedValue([
      {
        id: "st-1",
        name: "Rent",
        accountId: "acc-1",
        transferAccountId: null,
        amount: -200,
        // A real row always carries its account's currency, and the projection
        // compares it against the account being charted rather than assuming.
        currencyCode: "CAD",
        frequency: "MONTHLY",
        nextDueDate: "2024-07-20",
        endDate: null,
        occurrencesRemaining: null,
        isInvestment: false,
        isSplit: false,
        splits: [],
      },
    ]);

    const result = await service.getBalanceForecast("user-1", "acc-1", 60);

    expect(result.complete).toBe(true);
    expect(result.gaps).toEqual([]);
    expect(result.accountId).toBe("acc-1");
    expect(result.currencyCode).toBe("CAD");
    // Anchor at today, then -200 on Jul 20 (Aug 20 is past the 60-day horizon).
    expect(result.points[0]).toEqual({ date: "2024-07-08", balance: 1000 });
    expect(result.points).toContainEqual({ date: "2024-07-20", balance: 800 });
  });

  it("projects a BTC wallet at its eight places (INV-MONEY-001)", async () => {
    accountsRepo.findOne.mockResolvedValue({
      id: "acc-1",
      currencyCode: "BTC",
      openingBalance: 0,
      currentBalance: 0.01249993,
    });
    stubBalances("0.01249993");
    // The real resolver reads the settlement pair; a BTC wallet's is BTC/BTC.
    investmentTransactionsService.resolveSettlementCurrencyPair.mockResolvedValue(
      { from: "BTC", to: "BTC" },
    );
    scheduledRepo.find.mockResolvedValue([
      {
        id: "st-1",
        name: "Node hosting",
        accountId: "acc-1",
        transferAccountId: null,
        amount: -0.000025,
        currencyCode: "BTC",
        frequency: "MONTHLY",
        nextDueDate: "2024-07-20",
        endDate: null,
        occurrencesRemaining: null,
        isInvestment: false,
        isSplit: false,
        splits: [],
      },
    ]);

    const result = await service.getBalanceForecast("user-1", "acc-1", 60);

    // At four places the anchor read 0.0125 and the fee moved nothing.
    expect(result.points[0]).toEqual({
      date: "2024-07-08",
      balance: 0.01249993,
    });
    expect(result.points).toContainEqual({
      date: "2024-07-20",
      balance: 0.01247493,
    });
  });

  it("merges future-dated real transactions into the forecast", async () => {
    accountsRepo.findOne.mockResolvedValue({
      id: "acc-1",
      currencyCode: "CAD",
      openingBalance: 0,
      currentBalance: 500,
    });
    stubBalances("500", [{ date: "2024-07-25", total: "300" }]);
    scheduledRepo.find.mockResolvedValue([]);

    const result = await service.getBalanceForecast("user-1", "acc-1", 60);

    expect(result.points).toContainEqual({ date: "2024-07-25", balance: 800 });
    expect(result.complete).toBe(true);
  });

  it("throws NotFound when the account is not owned", async () => {
    accountsRepo.findOne.mockResolvedValue(null);
    await expect(service.getBalanceForecast("user-1", "acc-1")).rejects.toThrow(
      NotFoundException,
    );
  });

  // ---- The effective-amount contract (issue #1247) ----

  describe("investment schedules settle where the cash actually moves", () => {
    it("charges the funding account, at the current rate, not the brokerage", async () => {
      accountsRepo.findOne.mockResolvedValue(chequing);
      stubBalances("1000");
      scheduledRepo.find.mockResolvedValue([investmentSchedule()]);
      // The security is USD now, and USD -> CAD resolves at 1.35.
      investmentTransactionsService.resolveSettlementCurrencyPair.mockResolvedValue(
        { from: "USD", to: "CAD" },
      );
      investmentTransactionsService.resolveCashExchangeRateOrNull.mockResolvedValue(
        1.35,
      );

      const result = await service.getBalanceForecast("user-1", "acc-1", 60);

      // 10 x 100 x 1.35 leaves the chequing account, which the old
      // `accountId`/`transferAccountId` filter could not see at all.
      expect(result.complete).toBe(true);
      expect(result.points).toContainEqual({
        date: "2024-07-20",
        balance: -350,
      });
      // Not the pre-FX impact, and not the stale 1.50 figure.
      expect(result.points).not.toContainEqual({
        date: "2024-07-20",
        balance: 0,
      });
      expect(result.points).not.toContainEqual({
        date: "2024-07-20",
        balance: -500,
      });
    });

    it("leaves the brokerage's own projection alone", async () => {
      accountsRepo.findOne.mockResolvedValue({
        ...chequing,
        id: "brokerage-1",
      });
      stubBalances("1000");
      scheduledRepo.find.mockResolvedValue([investmentSchedule()]);

      const result = await service.getBalanceForecast(
        "user-1",
        "brokerage-1",
        60,
      );

      // The cash settles in the chequing account, so the brokerage's balance
      // does not move -- it used to be charged the security-currency figure.
      expect(result.points).toEqual([{ date: "2024-07-08", balance: 1000 }]);
      expect(result.complete).toBe(true);
    });
  });

  describe("an occurrence nobody can price withholds the series", () => {
    it("returns only today's anchor and names the schedule and pair", async () => {
      accountsRepo.findOne.mockResolvedValue(chequing);
      stubBalances("1000");
      scheduledRepo.find.mockResolvedValue([investmentSchedule()]);
      investmentTransactionsService.resolveSettlementCurrencyPair.mockResolvedValue(
        { from: "USD", to: "CAD" },
      );
      investmentTransactionsService.resolveCashExchangeRateOrNull.mockResolvedValue(
        null,
      );

      const result = await service.getBalanceForecast("user-1", "acc-1", 60);

      // A running balance is cumulative: today is a known fact, nothing after
      // it is. The stale figure appears nowhere.
      expect(result.points).toEqual([{ date: "2024-07-08", balance: 1000 }]);
      expect(result.complete).toBe(false);
      // No rows either: they would be the projection the series withheld.
      expect(result.occurrences).toEqual([]);
      expect(result.gaps).toEqual([
        {
          scheduledTransactionId: "st-inv",
          name: "Monthly ETF buy",
          reason: "unresolvedSettlementRate",
          // The pair that failed, not just "something did".
          fromCurrency: "USD",
          toCurrency: "CAD",
        },
      ]);
    });

    it("names the pair that failed, so the reader can go and fix it", async () => {
      accountsRepo.findOne.mockResolvedValue(chequing);
      stubBalances("1000");
      scheduledRepo.find.mockResolvedValue([investmentSchedule()]);
      investmentTransactionsService.resolveSettlementCurrencyPair.mockResolvedValue(
        { from: "USD", to: "CAD" },
      );
      investmentTransactionsService.resolveCashExchangeRateOrNull.mockResolvedValue(
        null,
      );

      const result = await service.getBalanceForecast("user-1", "acc-1", 60);

      // "no rate from USD to CAD" is actionable; "unavailable" is not.
      expect(result.gaps[0]).toMatchObject({
        reason: "unresolvedSettlementRate",
        fromCurrency: "USD",
        toCurrency: "CAD",
      });
    });

    it("reports an unknown estimate as one, not as a missing settlement rate (issue #2096)", async () => {
      accountsRepo.findOne.mockResolvedValue(chequing);
      stubBalances("1000");
      scheduledRepo.find.mockResolvedValue([
        {
          id: "st-heat",
          name: "Heating",
          accountId: "acc-1",
          transferAccountId: null,
          amount: -999,
          currencyCode: "CAD",
          frequency: "MONTHLY",
          nextDueDate: "2024-07-20",
          isActive: true,
          isSplit: false,
          isTransfer: false,
          isInvestment: false,
          payeeId: "payee-1",
          categoryId: "cat-1",
          amountIsEstimated: true,
          splits: [],
        },
      ]);
      const estimates = module.get(ScheduledAmountEstimateService);
      (estimates.estimateMany as jest.Mock).mockResolvedValue(
        new Map([
          [
            "st-heat",
            {
              status: "missing-rate",
              currencyCode: "CAD",
              profile: null,
              missingPair: { from: "EUR", to: "CAD" },
            },
          ],
        ]),
      );

      const result = await service.getBalanceForecast("user-1", "acc-1", 60);

      expect(result.complete).toBe(false);
      expect(result.gaps).toEqual([
        {
          scheduledTransactionId: "st-heat",
          name: "Heating",
          reason: "unknownEstimate",
          fromCurrency: "EUR",
          toCurrency: "CAD",
        },
      ]);
    });

    it("withholds a transfer arriving from an account in another currency", async () => {
      accountsRepo.findOne.mockResolvedValue(chequing);
      stubBalances("1000");
      scheduledRepo.find.mockResolvedValue([
        {
          id: "st-xfer",
          name: "From USD savings",
          accountId: "usd-savings",
          transferAccountId: "acc-1",
          // The SOURCE account's currency; the arriving amount is resolved when
          // it posts, and this endpoint applies no rate.
          amount: -500,
          currencyCode: "USD",
          frequency: "MONTHLY",
          nextDueDate: "2024-07-20",
          endDate: null,
          occurrencesRemaining: null,
          isActive: true,
          isTransfer: true,
          isInvestment: false,
          isSplit: false,
          splits: [],
        },
      ]);

      const result = await service.getBalanceForecast("user-1", "acc-1", 60);

      // 500 USD is not 500 CAD, so it is reported rather than added.
      expect(result.complete).toBe(false);
      expect(result.points).toEqual([{ date: "2024-07-08", balance: 1000 }]);
      expect(result.gaps[0]).toEqual({
        scheduledTransactionId: "st-xfer",
        name: "From USD savings",
        reason: "crossCurrencyTransfer",
        fromCurrency: "USD",
        toCurrency: "CAD",
      });
    });

    it("still projects a same-currency transfer into this account", async () => {
      accountsRepo.findOne.mockResolvedValue(chequing);
      stubBalances("1000");
      scheduledRepo.find.mockResolvedValue([
        {
          id: "st-xfer",
          name: "From savings",
          accountId: "savings",
          transferAccountId: "acc-1",
          amount: -500,
          currencyCode: "CAD",
          frequency: "MONTHLY",
          nextDueDate: "2024-07-20",
          endDate: null,
          occurrencesRemaining: null,
          isActive: true,
          isTransfer: true,
          isInvestment: false,
          isSplit: false,
          splits: [],
        },
      ]);

      const result = await service.getBalanceForecast("user-1", "acc-1", 60);

      expect(result.complete).toBe(true);
      expect(result.points).toContainEqual({
        date: "2024-07-20",
        balance: 1500,
      });
    });

    it("withholds when the resolved amount is in another currency than the account", async () => {
      // `base.currencyCode` is the settlement account's currency by
      // construction, so this branch should be unreachable -- it is the guard
      // that keeps "one wrong number for another" from ever shipping, and it is
      // tested by making the resolver answer wrongly on purpose.
      accountsRepo.findOne.mockResolvedValue(chequing);
      stubBalances("1000");
      scheduledRepo.find.mockResolvedValue([investmentSchedule()]);
      jest.spyOn(effectiveAmounts, "resolveMany").mockResolvedValue(
        new Map([
          [
            "st-inv",
            {
              base: {
                amount: -1350,
                currencyCode: "USD",
                complete: true,
                directionAmount: -1350,
              },
              settlementAccountId: "acc-1",
              settlementPair: { from: "EUR", to: "USD" },
              investmentForecastExchangeRate: 1.35,
              investmentForecastAmount: null,
              overrides: new Map(),
            },
          ],
        ]),
      );

      const result = await service.getBalanceForecast("user-1", "acc-1", 60);

      expect(result.complete).toBe(false);
      expect(result.gaps[0]).toMatchObject({
        reason: "unresolvedSettlementRate",
        fromCurrency: "USD",
        toCurrency: "CAD",
      });
      expect(result.points).toEqual([{ date: "2024-07-08", balance: 1000 }]);
    });
  });

  describe("a split with a transfer line", () => {
    const splitSchedule = {
      id: "st-split",
      name: "Loan payment",
      accountId: "acc-1",
      transferAccountId: null,
      isTransfer: false,
      amount: -100,
      currencyCode: "CAD",
      frequency: "MONTHLY",
      nextDueDate: "2024-07-20",
      endDate: null,
      occurrencesRemaining: null,
      isActive: true,
      isInvestment: false,
      isSplit: true,
      splits: [
        { transferAccountId: null, amount: -30 },
        { transferAccountId: "acc-2", amount: -70 },
      ],
    };

    it("credits the target account by the negated line amount", async () => {
      accountsRepo.findOne.mockResolvedValue({ ...chequing, id: "acc-2" });
      stubBalances("1000");
      // The candidate-id read, then the schedule read.
      dataSource.query.mockResolvedValueOnce([{ id: "st-split" }]);
      scheduledRepo.find.mockResolvedValue([splitSchedule]);

      const result = await service.getBalanceForecast("user-1", "acc-2", 60);

      expect(result.complete).toBe(true);
      expect(result.points).toContainEqual({
        date: "2024-07-20",
        balance: 1070,
      });
    });

    it("sends a receiving account none of the source's memo, category or split choice", async () => {
      accountsRepo.findOne.mockResolvedValue({ ...chequing, id: "acc-2" });
      stubBalances("1000");
      dataSource.query.mockResolvedValueOnce([{ id: "st-split" }]);
      scheduledRepo.find.mockResolvedValue([
        {
          ...splitSchedule,
          categoryId: "cat-pay",
          description: "Owner's private memo",
        },
      ]);

      const result = await service.getBalanceForecast("user-1", "acc-2", 60);

      expect(result.occurrences.length).toBeGreaterThan(0);
      for (const occurrence of result.occurrences) {
        expect(occurrence).toMatchObject({
          categoryId: null,
          description: null,
          isSplit: false,
        });
      }
    });

    it("keeps the memo and split choice on the account that settles it", async () => {
      accountsRepo.findOne.mockResolvedValue(chequing);
      stubBalances("1000");
      scheduledRepo.find.mockResolvedValue([
        { ...splitSchedule, categoryId: null, description: "Pay day" },
      ]);

      const result = await service.getBalanceForecast("user-1", "acc-1", 60);

      expect(result.occurrences[0]).toMatchObject({
        description: "Pay day",
        isSplit: true,
      });
    });

    it("still charges the source account the whole split", async () => {
      accountsRepo.findOne.mockResolvedValue(chequing);
      stubBalances("1000");
      scheduledRepo.find.mockResolvedValue([splitSchedule]);

      const result = await service.getBalanceForecast("user-1", "acc-1", 60);

      expect(result.points).toContainEqual({
        date: "2024-07-20",
        balance: 900,
      });
    });

    describe("a mortgage-shaped schedule", () => {
      const loanProjection = (principal: number | null) => ({
        scheduledTransactionId: "st-split",
        loanAccountId: "acc-2",
        status: "priced",
        currencyCode: "CAD",
        occurrences: [
          {
            originalDate: "2024-08-20",
            dueDate: "2024-08-20",
            overrideId: null,
            amount: 80,
            principal,
            interest: 20,
            extraPrincipal: principal === null ? null : 0,
          },
        ],
      });
      const arrange = (principal: number | null) => {
        accountsRepo.findOne.mockResolvedValue({
          ...chequing,
          id: "acc-2",
          name: "Mortgage",
        });
        stubBalances("1000");
        dataSource.query.mockResolvedValueOnce([{ id: "st-split" }]);
        scheduledRepo.find.mockResolvedValue([splitSchedule]);
        (
          module.get(ScheduledTransactionLoanService) as unknown as {
            projectLoanOccurrencesMany: jest.Mock;
          }
        ).projectLoanOccurrencesMany.mockResolvedValue(
          new Map([["st-split", loanProjection(principal)]]),
        );
      };

      it("credits the loan the projected principal, not the template's line", async () => {
        arrange(60);
        const result = await service.getBalanceForecast("user-1", "acc-2", 60);
        // The next occurrence keeps the template's 70; the one after is 60.
        expect(result.points).toContainEqual({
          date: "2024-07-20",
          balance: 1070,
        });
        expect(result.points).toContainEqual({
          date: "2024-08-20",
          balance: 1130,
        });
      });

      it("withholds only the loan's chart, not another line target's", async () => {
        arrange(null);
        accountsRepo.findOne.mockReset();
        accountsRepo.findOne.mockResolvedValue({
          ...chequing,
          id: "acc-3",
          name: "Savings",
        });
        stubBalances("1000");
        dataSource.query.mockResolvedValueOnce([{ id: "st-split" }]);
        scheduledRepo.find.mockResolvedValue([
          {
            ...splitSchedule,
            splits: [
              { transferAccountId: null, amount: -30 },
              { transferAccountId: "acc-2", amount: -60 },
              { transferAccountId: "acc-3", amount: -10 },
            ],
          },
        ]);
        const result = await service.getBalanceForecast("user-1", "acc-3", 60);
        // The escrow line is stated: its credit stands though the loan's
        // principal is unknown.
        expect(result.complete).toBe(true);
        expect(result.points).toContainEqual({
          date: "2024-07-20",
          balance: 1010,
        });
        expect(result.points).toContainEqual({
          date: "2024-08-20",
          balance: 1020,
        });
      });

      it("keeps an override's own stated lines, with no gap", async () => {
        arrange(null);
        overridesRepo.find.mockResolvedValue([
          {
            id: "ovr-1",
            scheduledTransactionId: "st-split",
            originalDate: "2024-08-20",
            overrideDate: "2024-08-20",
            amount: -100,
            isSplit: true,
            splits: [
              { categoryId: null, transferAccountId: null, amount: -10 },
              { categoryId: null, transferAccountId: "acc-2", amount: -90 },
            ],
          },
        ]);
        const result = await service.getBalanceForecast("user-1", "acc-2", 60);
        // 07-20 is the template's 70; 08-20 states its own 90, so no principal
        // is needed and nothing is withheld.
        expect(result.complete).toBe(true);
        expect(result.points).toContainEqual({
          date: "2024-08-20",
          balance: 1160,
        });
      });

      it("reports a gap when the projection cannot give the principal", async () => {
        arrange(null);
        const result = await service.getBalanceForecast("user-1", "acc-2", 60);
        expect(result.complete).toBe(false);
        expect(result.gaps).toEqual([
          expect.objectContaining({
            scheduledTransactionId: "st-split",
            reason: "unknownLoanPrincipal",
            accountName: "Mortgage",
          }),
        ]);
      });
    });

    it("reads the override's lines, not the template's", async () => {
      accountsRepo.findOne.mockResolvedValue({ ...chequing, id: "acc-2" });
      stubBalances("1000");
      dataSource.query.mockResolvedValueOnce([{ id: "st-split" }]);
      scheduledRepo.find.mockResolvedValue([splitSchedule]);
      overridesRepo.find.mockResolvedValue([
        {
          id: "ovr-1",
          scheduledTransactionId: "st-split",
          originalDate: "2024-07-20",
          overrideDate: "2024-07-20",
          amount: -100,
          isSplit: true,
          splits: [
            { categoryId: null, transferAccountId: null, amount: -10 },
            { categoryId: null, transferAccountId: "acc-2", amount: -90 },
          ],
        },
      ]);

      const result = await service.getBalanceForecast("user-1", "acc-2", 60);

      expect(result.points).toContainEqual({
        date: "2024-07-20",
        balance: 1090,
      });
    });
    describe("a line into an account in another currency (INV-SCHEDSPLITFX-003)", () => {
      const usdTarget = { ...chequing, id: "acc-2", currencyCode: "USD" };
      const once = { ...splitSchedule, frequency: "ONCE" };
      const overrideLine = (line: Record<string, unknown>) => [
        {
          id: "ovr-fx",
          scheduledTransactionId: "st-split",
          originalDate: "2024-07-20",
          overrideDate: "2024-07-20",
          amount: -100,
          isSplit: true,
          splits: [
            { categoryId: null, transferAccountId: null, amount: -30 },
            {
              categoryId: null,
              transferAccountId: "acc-2",
              amount: -70,
              ...line,
            },
          ],
        },
      ];
      const arrange = () => {
        accountsRepo.findOne.mockResolvedValue(usdTarget);
        (accountsRepo as unknown as { find: jest.Mock }).find = jest
          .fn()
          .mockResolvedValue([
            { id: "acc-1", currencyCode: "CAD" },
            { id: "acc-2", currencyCode: "USD" },
          ]);
        stubBalances("1000");
        dataSource.query.mockResolvedValueOnce([{ id: "st-split" }]);
        scheduledRepo.find.mockResolvedValue([once]);
      };

      it("credits the stated received amount, which needs no rate", async () => {
        arrange();
        overridesRepo.find.mockResolvedValue(
          overrideLine({
            transferTargetAmount: 51.1,
            transferTargetFromCurrency: "CAD",
            transferTargetToCurrency: "USD",
          }),
        );

        const result = await service.getBalanceForecast("user-1", "acc-2", 60);

        // 70 CAD leaves the source; 51.10 USD arrives, never 70.
        expect(result.complete).toBe(true);
        expect(result.points).toContainEqual({
          date: "2024-07-20",
          balance: 1051.1,
        });
      });

      it("keeps the gap, naming the pair, when the line states nothing", async () => {
        arrange();
        overridesRepo.find.mockResolvedValue(overrideLine({}));

        const result = await service.getBalanceForecast("user-1", "acc-2", 60);

        expect(result.complete).toBe(false);
        expect(result.gaps[0]).toMatchObject({
          reason: "crossCurrencyTransfer",
          fromCurrency: "CAD",
          toCurrency: "USD",
        });
      });

      it("keeps the gap for a figure stated for another pair", async () => {
        arrange();
        overridesRepo.find.mockResolvedValue(
          overrideLine({
            transferTargetAmount: 51.1,
            transferTargetFromCurrency: "CAD",
            transferTargetToCurrency: "EUR",
          }),
        );

        const result = await service.getBalanceForecast("user-1", "acc-2", 60);

        expect(result.complete).toBe(false);
        expect(result.gaps[0].reason).toBe("crossCurrencyTransfer");
      });
    });
  });

  describe("per-occurrence overrides", () => {
    it("moves and re-prices an overridden occurrence", async () => {
      accountsRepo.findOne.mockResolvedValue(chequing);
      stubBalances("1000");
      scheduledRepo.find.mockResolvedValue([
        {
          id: "st-1",
          name: "Rent",
          accountId: "acc-1",
          transferAccountId: null,
          amount: -200,
          currencyCode: "CAD",
          frequency: "MONTHLY",
          nextDueDate: "2024-07-20",
          endDate: null,
          occurrencesRemaining: null,
          isActive: true,
          isInvestment: false,
          isSplit: false,
          splits: [],
        },
      ]);
      overridesRepo.find.mockResolvedValue([
        {
          id: "ovr-1",
          scheduledTransactionId: "st-1",
          originalDate: "2024-07-20",
          overrideDate: "2024-07-25",
          amount: -350,
        },
      ]);

      const result = await service.getBalanceForecast("user-1", "acc-1", 60);

      // The account chart now agrees with the cash-flow forecast, which has
      // honoured overrides all along.
      expect(result.points).toContainEqual({
        date: "2024-07-25",
        balance: 650,
      });
      expect(result.points.some((p) => p.date === "2024-07-20")).toBe(false);
    });

    it("withholds the series when an override cannot be priced, base or not", async () => {
      // An override can be unknown while the base occurrence is known -- an
      // investment line added to one occurrence of an ordinary schedule. The
      // occurrence must not quietly fall back to the base amount.
      accountsRepo.findOne.mockResolvedValue(chequing);
      stubBalances("1000");
      scheduledRepo.find.mockResolvedValue([
        {
          id: "st-1",
          name: "Rent",
          accountId: "acc-1",
          transferAccountId: null,
          amount: -200,
          currencyCode: "CAD",
          frequency: "MONTHLY",
          nextDueDate: "2024-07-20",
          endDate: null,
          occurrencesRemaining: null,
          isActive: true,
          isInvestment: false,
          isSplit: false,
          splits: [],
        },
      ]);
      overridesRepo.find.mockResolvedValue([
        {
          id: "ovr-1",
          scheduledTransactionId: "st-1",
          originalDate: "2024-07-20",
          overrideDate: "2024-07-20",
          amount: null,
          isSplit: true,
          splits: [
            {
              id: "osp-1",
              amount: -350,
              investment: {
                securityId: "SEC-1",
                action: "BUY",
                quantity: 10,
                price: 100,
                commission: 0,
                exchangeRate: 1.5,
                exchangeRateFromCurrency: "EUR",
                exchangeRateToCurrency: "CAD",
              },
            },
          ],
        },
      ]);
      // The security is USD now and no USD -> CAD rate resolves.
      investmentTransactionsService.resolveSettlementCurrencyPair.mockResolvedValue(
        { from: "USD", to: "CAD" },
      );
      investmentTransactionsService.resolveCashExchangeRateOrNull.mockResolvedValue(
        null,
      );

      const result = await service.getBalanceForecast("user-1", "acc-1", 60);

      expect(result.complete).toBe(false);
      expect(result.gaps).toHaveLength(1);
      // Neither the base -200 nor the override's stale -350 reaches the series.
      expect(result.points).toEqual([{ date: "2024-07-08", balance: 1000 }]);
    });
  });

  // ---- Overdue occurrences (discussion #1784) ----

  describe("occurrences already due and still unposted", () => {
    const rent = (
      overrides: Record<string, unknown> = {},
    ): Record<string, unknown> => ({
      id: "st-1",
      name: "Rent",
      accountId: "acc-1",
      transferAccountId: null,
      amount: -200,
      currencyCode: "CAD",
      frequency: "MONTHLY",
      nextDueDate: "2024-06-20",
      endDate: null,
      occurrencesRemaining: null,
      isActive: true,
      isInvestment: false,
      isSplit: false,
      splits: [],
      ...overrides,
    });

    beforeEach(() => {
      accountsRepo.findOne.mockResolvedValue(chequing);
      stubBalances("1000");
    });

    it("applies an overdue occurrence on the first projected day and reports it", async () => {
      scheduledRepo.find.mockResolvedValue([rent()]);

      const result = await service.getBalanceForecast("user-1", "acc-1", 60);

      expect(result.complete).toBe(true);
      // Today's anchor is the fact it was; the June bill lands tomorrow.
      expect(result.points).toEqual([
        { date: "2024-07-08", balance: 1000 },
        { date: "2024-07-09", balance: 800 },
        { date: "2024-07-20", balance: 600 },
        { date: "2024-08-20", balance: 400 },
      ]);
      expect(result.overdue).toEqual({
        date: "2024-07-09",
        count: 1,
        amount: -200,
      });
      // The rows behind the line, each at the amount it moved the line by;
      // the overdue one keeps its own date (issue #3131).
      expect(result.occurrences).toEqual([
        {
          scheduledTransactionId: "st-1",
          name: "Rent",
          originalDate: "2024-06-20",
          occurrenceDate: "2024-06-20",
          appliedOn: "2024-07-09",
          overdue: true,
          amount: -200,
          categoryId: null,
          description: null,
          isSplit: false,
        },
        expect.objectContaining({
          occurrenceDate: "2024-07-20",
          appliedOn: "2024-07-20",
          overdue: false,
        }),
        expect.objectContaining({
          occurrenceDate: "2024-08-20",
          appliedOn: "2024-08-20",
        }),
      ]);
    });

    it("lists an occurrence with its override's category and memo, the rest with the schedule's", async () => {
      scheduledRepo.find.mockResolvedValue([
        rent({ categoryId: "cat-rent", description: "Unit 4" }),
      ]);
      overridesRepo.find.mockResolvedValue([
        {
          id: "ovr-jul",
          scheduledTransactionId: "st-1",
          originalDate: "2024-07-20",
          overrideDate: "2024-07-20",
          amount: null,
          categoryId: "cat-parking",
          description: "Parking instead",
          isSplit: null,
          splits: null,
        },
      ]);

      const result = await service.getBalanceForecast("user-1", "acc-1", 60);

      expect(
        result.occurrences.map((o) => [
          o.occurrenceDate,
          o.categoryId,
          o.description,
          o.isSplit,
        ]),
      ).toEqual([
        ["2024-06-20", "cat-rent", "Unit 4", false],
        ["2024-07-20", "cat-parking", "Parking instead", false],
        ["2024-08-20", "cat-rent", "Unit 4", false],
      ]);
    });

    it("counts an auto-post schedule the cron has not posted yet", async () => {
      scheduledRepo.find.mockResolvedValue([rent({ autoPost: true })]);

      const result = await service.getBalanceForecast("user-1", "acc-1", 60);

      expect(result.overdue).toEqual({
        date: "2024-07-09",
        count: 1,
        amount: -200,
      });
    });

    it("moves a bill due today onto tomorrow without calling it overdue", async () => {
      scheduledRepo.find.mockResolvedValue([
        rent({ nextDueDate: "2024-07-08" }),
      ]);

      const result = await service.getBalanceForecast("user-1", "acc-1", 30);

      expect(result.points).toEqual([
        { date: "2024-07-08", balance: 1000 },
        { date: "2024-07-09", balance: 800 },
      ]);
      expect(result.overdue).toBeNull();
    });

    it("applies an overdue slot an override moved into the window on its new date", async () => {
      scheduledRepo.find.mockResolvedValue([
        rent({ nextDueDate: "2024-07-01" }),
      ]);
      overridesRepo.find.mockResolvedValue([
        {
          id: "ovr-1",
          scheduledTransactionId: "st-1",
          originalDate: "2024-07-01",
          overrideDate: "2024-07-15",
          amount: -350,
        },
      ]);

      const result = await service.getBalanceForecast("user-1", "acc-1", 30);

      expect(result.points).toEqual([
        { date: "2024-07-08", balance: 1000 },
        { date: "2024-07-15", balance: 650 },
        // The next slot is the base schedule's, on its own date.
        { date: "2024-08-01", balance: 450 },
      ]);
      expect(result.overdue).toBeNull();
    });

    it("credits an overdue transfer into this account", async () => {
      scheduledRepo.find.mockResolvedValue([
        rent({
          id: "st-xfer",
          name: "From savings",
          accountId: "savings",
          transferAccountId: "acc-1",
          amount: -500,
          isTransfer: true,
          frequency: "ONCE",
        }),
      ]);

      const result = await service.getBalanceForecast("user-1", "acc-1", 30);

      expect(result.points).toContainEqual({
        date: "2024-07-09",
        balance: 1500,
      });
      expect(result.overdue).toEqual({
        date: "2024-07-09",
        count: 1,
        amount: 500,
      });
    });

    it("stops at the schedule's endDate, overdue slots included", async () => {
      scheduledRepo.find.mockResolvedValue([
        rent({ frequency: "WEEKLY", endDate: "2024-06-30" }),
      ]);

      const result = await service.getBalanceForecast("user-1", "acc-1", 60);

      expect(result.points).toEqual([
        { date: "2024-07-08", balance: 1000 },
        { date: "2024-07-09", balance: 600 },
      ]);
      expect(result.overdue).toEqual({
        date: "2024-07-09",
        count: 2,
        amount: -400,
      });
    });

    // Today is 2024-07-08, so the window opens on 2024-06-07: May 20 is read as
    // forgotten and only June 20 is still owed.
    it("carries only the occurrences of the last OVERDUE_CARRY_DAYS", async () => {
      scheduledRepo.find.mockResolvedValue([
        rent({ nextDueDate: "2024-05-20" }),
      ]);

      const result = await service.getBalanceForecast("user-1", "acc-1", 30);

      expect(result.points).toEqual([
        { date: "2024-07-08", balance: 1000 },
        { date: "2024-07-09", balance: 800 },
        { date: "2024-07-20", balance: 600 },
      ]);
      expect(result.overdue).toEqual({
        date: "2024-07-09",
        count: 1,
        amount: -200,
      });
    });

    it("carries an occurrence on the first day of the window, not the day before", async () => {
      scheduledRepo.find.mockResolvedValue([
        rent({ frequency: "ONCE", nextDueDate: "2024-06-07" }),
        rent({ id: "st-2", frequency: "ONCE", nextDueDate: "2024-06-06" }),
      ]);

      const result = await service.getBalanceForecast("user-1", "acc-1", 30);

      expect(result.overdue).toEqual({
        date: "2024-07-09",
        count: 1,
        amount: -200,
      });
    });

    it("spends occurrencesRemaining on the overdue slots first", async () => {
      scheduledRepo.find.mockResolvedValue([rent({ occurrencesRemaining: 2 })]);

      const result = await service.getBalanceForecast("user-1", "acc-1", 60);

      // June (overdue) and July: two, and no August.
      expect(result.points).toEqual([
        { date: "2024-07-08", balance: 1000 },
        { date: "2024-07-09", balance: 800 },
        { date: "2024-07-20", balance: 600 },
      ]);
      expect(result.overdue?.count).toBe(1);
    });

    it("carries nothing for an inactive schedule", async () => {
      // The candidate query asks for active schedules only; this pins that the
      // service relies on it rather than on the expansion.
      scheduledRepo.find.mockResolvedValue([]);

      const result = await service.getBalanceForecast("user-1", "acc-1", 60);

      expect(scheduledRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.arrayContaining([
            expect.objectContaining({ isActive: true }),
          ]),
        }),
      );
      expect(result.overdue).toBeNull();
    });

    it("withholds the series, overdue summary included, when an overdue occurrence cannot be priced", async () => {
      scheduledRepo.find.mockResolvedValue([
        investmentSchedule({ nextDueDate: "2024-06-20", frequency: "ONCE" }),
      ]);
      investmentTransactionsService.resolveSettlementCurrencyPair.mockResolvedValue(
        { from: "USD", to: "CAD" },
      );
      investmentTransactionsService.resolveCashExchangeRateOrNull.mockResolvedValue(
        null,
      );

      const result = await service.getBalanceForecast("user-1", "acc-1", 60);

      expect(result.complete).toBe(false);
      expect(result.points).toEqual([{ date: "2024-07-08", balance: 1000 }]);
      expect(result.overdue).toBeNull();
    });
  });

  it("deducts from the first paycheque after the yearly reset, as the bills page does (INV-PAYROLL-003)", async () => {
    today.mockReturnValue("2026-12-31");
    // Two paycheques a month whose CPP and EI lines were zeroed when the 2026
    // maximums were reached. Left at their templates, the 90 days read 3900
    // too high: 650 on each of six paycheques.
    const paycheque = (id: string, nextDueDate: string, amount: number) => ({
      id,
      name: id,
      accountId: "acc-1",
      transferAccountId: null,
      amount,
      currencyCode: "CAD",
      frequency: "MONTHLY",
      startDate: nextDueDate,
      nextDueDate,
      endDate: null,
      occurrencesRemaining: null,
      isActive: true,
      isInvestment: false,
      isSplit: true,
      splits: [
        { id: `${id}-gross`, categoryId: "salary", amount },
        { id: `${id}-cpp`, categoryId: "cpp", amount: 0 },
        { id: `${id}-ei`, categoryId: "ei", amount: 0 },
      ],
    });
    const bills = [
      paycheque("mid", "2027-01-14", 5000),
      paycheque("end", "2027-01-30", 4000),
    ];
    accountsRepo.findOne.mockResolvedValue(chequing);
    scheduledRepo.find.mockResolvedValue(bills);
    rulesRepo.find.mockResolvedValue(
      bills.flatMap(({ id }) =>
        [
          { categoryId: "cpp", yearlyMaximum: 4500, expectedPerPaycheque: 500 },
          { categoryId: "ei", yearlyMaximum: 1100, expectedPerPaycheque: 150 },
        ].map((figures) => ({
          id: `${id}-${figures.categoryId}`,
          scheduledTransactionId: id,
          resetDate: "2027-01-01",
          periods: [],
          ...figures,
        })),
      ),
    );
    stubBalances("1000");
    dataSource.query.mockImplementation(async (_sql, params: unknown[]) => [
      { total: params[1] === "cpp" ? "-4500" : "-1100", foreign_rows: "0" },
    ]);

    const result = await service.getBalanceForecast("user-1", "acc-1", 90);

    expect(result.complete).toBe(true);
    expect(result.points).toEqual([
      { date: "2026-12-31", balance: 1000 },
      { date: "2027-01-14", balance: 5350 },
      { date: "2027-01-30", balance: 8700 },
      { date: "2027-02-14", balance: 13050 },
      { date: "2027-02-28", balance: 16400 },
      { date: "2027-03-14", balance: 20750 },
      { date: "2027-03-30", balance: 24100 },
    ]);
  });
});
