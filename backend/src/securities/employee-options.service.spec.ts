import { BadRequestException, ConflictException } from "@nestjs/common";
import { DataSource } from "typeorm";
import { EmployeeOptionsService } from "./employee-options.service";
import { InvestmentAction } from "./entities/investment-transaction.entity";
import { InvestmentChargeKind } from "./entities/investment-transaction-charge.entity";
import { Security } from "./entities/security.entity";
import { Transaction } from "../transactions/entities/transaction.entity";
import { InvestmentTransactionsService } from "./investment-transactions.service";
import { HoldingsService } from "./holdings.service";
import { SecurityPriceService } from "./security-price.service";
import { SecuritiesService } from "./securities.service";
import { ActionHistoryService } from "../action-history/action-history.service";
import { assertSecuritiesActiveIn } from "./inactive-security.util";
import { lockHoldingScope } from "../common/db/locks";
import {
  EmployeeExercisePlan,
  assertEmployeeOptionAccount,
  resolveEmployeeExercise,
} from "./employee-option-write";
import {
  CreateEmployeeOptionGrantDto,
  EmployeeOptionExerciseDto,
} from "./dto/employee-option.dto";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);
jest.mock("../common/db/locks", () => ({
  lockHoldingScope: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("../common/users-by-timezone.util", () => ({
  userTodayYMD: jest.fn().mockResolvedValue("2026-01-15"),
}));
jest.mock("./inactive-security.util", () => ({
  assertSecuritiesActiveIn: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("./investment-charge-lines", () => ({
  fitInvestmentCategories: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("./security-option-terms", () => ({
  ...jest.requireActual("./security-option-terms"),
  assertUnderlyingSecurity: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("./employee-option-write", () => ({
  ...jest.requireActual("./employee-option-write"),
  assertEmployeeOptionAccount: jest.fn().mockResolvedValue(undefined),
  resolveEmployeeExercise: jest.fn(),
}));

/**
 * docs/specs/stock-options.md sections 6.4 and 8, at the mock level: what the
 * service writes and in which order. The rows themselves, the cash, the
 * holdings and the refusals against a real database are in
 * test/integration/employee-options.integration.spec.ts.
 */

const USER = "u1";
const stock = {
  id: "stock",
  userId: USER,
  symbol: "ACME",
  name: "Acme Corp",
  currencyCode: "USD",
  securityType: "STOCK",
};
const grantSecurity = {
  id: "grant",
  userId: USER,
  symbol: "ACME ESO",
  name: "Acme 2024 grant",
  currencyCode: "USD",
  securityType: "EMPLOYEE_OPTION",
  underlyingSecurityId: "stock",
  strikePrice: "4",
  expirationDate: "2034-04-19",
  grantDate: "2024-04-19",
  optionTaxKind: "NSO",
};

function makeHarness() {
  let saved = 0;
  const securityRepo = {
    find: jest.fn(),
    findOneOrFail: jest.fn().mockResolvedValue(stock),
    count: jest.fn().mockResolvedValue(0),
  };
  const transactionRepo = {
    findOne: jest.fn().mockResolvedValue({ id: "cash-1", amount: -5610 }),
  };
  const manager = {
    query: jest.fn(),
    getRepository: jest.fn((entity: unknown) =>
      entity === Security
        ? securityRepo
        : entity === Transaction
          ? transactionRepo
          : {},
    ),
    create: jest.fn((_entity: unknown, data: Record<string, any>) => ({
      ...data,
    })),
    save: jest.fn(async (row: Record<string, any>) => ({
      id: `row-${++saved}`,
      ...row,
    })),
    update: jest.fn().mockResolvedValue(undefined),
  };
  const dataSource = {
    transaction: jest.fn((fn: (m: unknown) => unknown) => fn(manager)),
  };
  let created = 0;
  const investmentTransactionsService = {
    create: jest.fn(async (..._args: any[]) => ({ id: `leg-${++created}` })),
    findOne: jest.fn(async (_u: string, id: string) => ({
      id,
      transactionId: id === "leg-1" ? "cash-1" : null,
    })),
    triggerRecalcWithCashAccount: jest.fn(),
  };
  const holdingsService = {
    rebuildScopesFromTransactions: jest.fn().mockResolvedValue(undefined),
    validateNoNegativeHoldingsHistory: jest.fn().mockResolvedValue(undefined),
  };
  const securityPriceService = {
    upsertTransactionPrice: jest.fn().mockResolvedValue(undefined),
  };
  const securitiesService = {
    recomputeBondPricesAfterWrite: jest.fn().mockResolvedValue(undefined),
  };
  const actionHistoryService = { record: jest.fn().mockResolvedValue({}) };
  const service = new EmployeeOptionsService(
    dataSource as unknown as DataSource,
    investmentTransactionsService as unknown as InvestmentTransactionsService,
    holdingsService as unknown as HoldingsService,
    securityPriceService as unknown as SecurityPriceService,
    securitiesService as unknown as SecuritiesService,
    actionHistoryService as unknown as ActionHistoryService,
  );
  return {
    service,
    manager,
    securityRepo,
    investmentTransactionsService,
    holdingsService,
    securityPriceService,
    securitiesService,
    actionHistoryService,
  };
}

// Its own two queries would shift the ones these specs answer in order; the
// closed-account refusal is proved against PostgreSQL in
// test/integration/account-close-holdings.integration.spec.ts.
const closedLedgers = { verify: jest.fn() };
jest.mock("./closed-ledger-guard", () => ({
  beginClosedLedgerGuard: jest.fn(async () => closedLedgers),
}));

describe("EmployeeOptionsService", () => {
  beforeEach(() => jest.clearAllMocks());

  describe("getSummary", () => {
    it("answers no grants without reading a security", async () => {
      const h = makeHarness();
      h.manager.query.mockResolvedValueOnce([]);
      await expect(h.service.getSummary(USER)).resolves.toEqual({
        asOf: "2026-01-15",
        grants: [],
      });
      expect(h.securityRepo.find).not.toHaveBeenCalled();
    });

    it("folds each grant and account with the underlying's close on the day", async () => {
      const h = makeHarness();
      const row = (
        accountId: string,
        accountName: string,
        action: string,
        date: string,
        qty: string,
      ) => ({
        security_id: "grant",
        account_id: accountId,
        account_name: accountName,
        action,
        transaction_date: date,
        quantity: qty,
        status: "UNRECONCILED",
      });
      h.manager.query
        .mockResolvedValueOnce([
          row("b", "Beta", "OPTION_GRANT", "2024-04-19", "100"),
          row("a", "Alpha", "OPTION_GRANT", "2024-04-19", "1000"),
          row("a", "Alpha", "OPTION_VEST", "2025-04-19", "250"),
          row("a", "Alpha", "OPTION_VEST", "2026-04-19", "250"),
        ])
        .mockResolvedValueOnce([
          { security_id: "stock", price_date: "2025-06-02", close_price: "12" },
        ]);
      h.securityRepo.find
        .mockResolvedValueOnce([grantSecurity])
        .mockResolvedValueOnce([stock]);

      const result = await h.service.getSummary(USER, "2025-06-02");

      expect(result.asOf).toBe("2025-06-02");
      expect(result.grants.map((g) => g.accountName)).toEqual([
        "Alpha",
        "Beta",
      ]);
      expect(result.grants[0]).toMatchObject({
        securityId: "grant",
        symbol: "ACME ESO",
        strikePrice: 4,
        taxKind: "NSO",
        underlying: { id: "stock", symbol: "ACME", name: "Acme Corp" },
        granted: 1000,
        vested: 250,
        vestedOutstanding: 250,
        unvested: 750,
        nextVest: { date: "2026-04-19", quantity: 250 },
        underlyingPrice: 12,
        underlyingPriceDate: "2025-06-02",
        vestedIntrinsicValue: 2000,
        unvestedIntrinsicValue: 6000,
        valuationComplete: true,
        missingReason: null,
      });
      // The close is read on or before the day and no more than 14 days
      // older (BOUNDARY_LAG_DAYS), for the underlying only.
      expect(h.manager.query.mock.calls[1][1]).toEqual([
        ["stock"],
        "2025-06-02",
        "2025-05-19",
      ]);
      expect(h.manager.query.mock.calls[1][0]).toContain(
        "sp.price_date >= $3::date",
      );
    });

    it("withholds the price of a grant in another currency than its stock", async () => {
      const h = makeHarness();
      h.manager.query
        .mockResolvedValueOnce([
          {
            security_id: "grant",
            account_id: "a",
            account_name: "Alpha",
            action: "OPTION_GRANT",
            transaction_date: "2024-04-19",
            quantity: "10",
            status: "UNRECONCILED",
          },
        ])
        .mockResolvedValueOnce([
          { security_id: "stock", price_date: "2025-06-02", close_price: "12" },
        ]);
      h.securityRepo.find
        .mockResolvedValueOnce([{ ...grantSecurity, currencyCode: "CAD" }])
        .mockResolvedValueOnce([stock]);

      const result = await h.service.getSummary(USER, "2025-06-02");

      expect(h.securityRepo.find.mock.calls[1][0].select).toContain(
        "currencyCode",
      );
      expect(result.grants[0]).toMatchObject({
        currencyCode: "CAD",
        underlying: { id: "stock", symbol: "ACME", currencyCode: "USD" },
        underlyingPrice: null,
        vestedIntrinsicValue: 0,
        unvestedIntrinsicValue: null,
        valuationComplete: false,
        missingReason: "CURRENCY_MISMATCH",
      });
    });

    it("names a grant with no linked stock and reads no close", async () => {
      const h = makeHarness();
      h.manager.query.mockResolvedValueOnce([
        {
          security_id: "grant",
          account_id: "a",
          account_name: "Alpha",
          action: "OPTION_GRANT",
          transaction_date: "2024-04-19",
          quantity: "10",
          status: "UNRECONCILED",
        },
        {
          security_id: "gone",
          account_id: "a",
          account_name: "Alpha",
          action: "OPTION_GRANT",
          transaction_date: "2024-04-19",
          quantity: "10",
          status: "UNRECONCILED",
        },
      ]);
      h.securityRepo.find.mockResolvedValueOnce([
        {
          ...grantSecurity,
          underlyingSecurityId: null,
          strikePrice: null,
          optionTaxKind: null,
          grantDate: null,
        },
      ]);

      const result = await h.service.getSummary(USER, "2025-06-02");

      expect(result.grants).toHaveLength(1);
      expect(result.grants[0]).toMatchObject({
        underlying: null,
        strikePrice: null,
        taxKind: null,
        valuationComplete: false,
        missingReason: "NO_UNDERLYING",
      });
      expect(h.manager.query).toHaveBeenCalledTimes(1);
    });
  });

  describe("createGrant", () => {
    const dto: CreateEmployeeOptionGrantDto = {
      accountId: "acc",
      underlyingSecurityId: "stock",
      name: "Acme 2024 grant",
      grantDate: "2024-04-19",
      quantity: 1000,
      strikePrice: 4,
      expirationDate: "2034-04-19",
      taxKind: "NSO",
      vesting: {
        firstVestMonths: 12,
        firstVestPercent: 25,
        nextVestPercent: 25,
        nextVestPeriodMonths: 12,
      },
    };

    it("refuses an expiry on or before the grant date before any read", async () => {
      const h = makeHarness();
      await expect(
        h.service.createGrant(USER, { ...dto, expirationDate: "2024-04-19" }),
      ).rejects.toThrow(BadRequestException);
      expect(lockHoldingScope).not.toHaveBeenCalled();
    });

    it("writes the security, the grant row and one vest row per tranche", async () => {
      const h = makeHarness();
      const result = await h.service.createGrant(USER, dto);

      expect(assertEmployeeOptionAccount).toHaveBeenCalledWith(
        h.manager,
        USER,
        "acc",
      );
      expect(assertSecuritiesActiveIn).toHaveBeenCalledWith(h.manager, USER, [
        "stock",
      ]);
      const saved = h.manager.save.mock.calls.map((c) => c[0]);
      expect(saved[0]).toMatchObject({
        symbol: "ACME ESO",
        securityType: "EMPLOYEE_OPTION",
        currencyCode: "USD",
        skipPriceUpdates: true,
        underlyingSecurityId: "stock",
        strikePrice: 4,
        contractSize: 1,
        grantDate: "2024-04-19",
        optionTaxKind: "NSO",
      });
      expect(saved[1]).toMatchObject({
        action: InvestmentAction.OPTION_GRANT,
        quantity: 1000,
        price: 4,
        totalAmount: 0,
      });
      expect(
        saved.slice(2).map((r) => [r.transactionDate, r.quantity]),
      ).toEqual([
        ["2025-04-19", 250],
        ["2026-04-19", 250],
        ["2027-04-19", 250],
        ["2028-04-19", 250],
      ]);
      // Each row one millisecond after the one before (replay order).
      const stamps = saved.slice(1).map((r) => r.createdAt.getTime());
      expect(stamps.slice(1).map((t, i) => t - stamps[i])).toEqual([
        1, 1, 1, 1,
      ]);
      expect(result).toEqual({
        securityId: "row-1",
        grantTransactionId: "row-2",
        vestTransactionIds: ["row-3", "row-4", "row-5", "row-6"],
      });
    });

    it("numbers the default symbol when it is taken", async () => {
      const h = makeHarness();
      h.securityRepo.count
        .mockResolvedValueOnce(1)
        .mockResolvedValueOnce(1)
        .mockResolvedValueOnce(0);
      await h.service.createGrant(USER, dto);
      expect(h.manager.save.mock.calls[0][0].symbol).toBe("ACME ESO 3");
    });

    it("keeps a free symbol the person gives and refuses a taken one", async () => {
      const h = makeHarness();
      await h.service.createGrant(USER, { ...dto, symbol: "ACME-24" });
      expect(h.manager.save.mock.calls[0][0].symbol).toBe("ACME-24");

      h.securityRepo.count.mockResolvedValueOnce(1);
      h.manager.save.mockClear();
      await expect(
        h.service.createGrant(USER, { ...dto, symbol: "ACME-24" }),
      ).rejects.toThrow(ConflictException);
      expect(h.manager.save).not.toHaveBeenCalled();
    });
  });

  describe("exercise", () => {
    const basePlan: EmployeeExercisePlan = {
      grantSecurityId: "grant",
      symbol: "ACME ESO",
      underlyingSecurityId: "stock",
      strike: 4,
      taxKind: "NSO",
      quantity: 1000,
      settlementAccountId: "acc",
      commission: 10,
      basisAdjustment: 8000,
      sale: null,
      withholding: null,
    };
    const dto: EmployeeOptionExerciseDto = {
      accountId: "acc",
      transactionDate: "2026-01-15",
      quantity: 1000,
      form: "HOLD",
      marketPrice: 12,
      commission: 10,
    } as EmployeeOptionExerciseDto;

    it("holds: a BUY at the strike with the fee, linked both ways with the spread", async () => {
      const h = makeHarness();
      jest.mocked(resolveEmployeeExercise).mockResolvedValue(basePlan);

      const result = await h.service.exercise(USER, "grant", dto);

      expect(lockHoldingScope).toHaveBeenCalledWith(h.manager, ["acc", "acc"]);
      expect(h.investmentTransactionsService.create).toHaveBeenCalledTimes(1);
      expect(h.investmentTransactionsService.create.mock.calls[0]).toEqual([
        USER,
        expect.objectContaining({
          action: InvestmentAction.BUY,
          securityId: "stock",
          quantity: 1000,
          price: 4,
          commission: 10,
        }),
        expect.objectContaining({ outerWrite: true, recordHistory: false }),
      ]);
      expect(h.manager.save.mock.calls[0][0]).toMatchObject({
        action: InvestmentAction.OPTION_EXERCISE,
        securityId: "grant",
        quantity: 1000,
        price: 4,
        totalAmount: 0,
        linkedTransactionId: "leg-1",
      });
      expect(h.manager.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: "leg-1", userId: USER },
        {
          linkedTransactionId: "row-1",
          exerciseLeg: true,
          basisAdjustment: 8000,
        },
      );
      expect(
        h.holdingsService.validateNoNegativeHoldingsHistory,
      ).toHaveBeenCalledWith(USER, h.manager, ["acc"], ["stock"]);
      expect(
        h.securityPriceService.upsertTransactionPrice,
      ).not.toHaveBeenCalled();
      expect(h.actionHistoryService.record).toHaveBeenCalledWith(
        USER,
        expect.objectContaining({
          entityId: "row-1",
          action: "create",
          afterData: expect.objectContaining({
            id: "row-1",
            linkedGroupLegs: [
              expect.objectContaining({
                id: "leg-1",
                linkedCashTransaction: { id: "cash-1", amount: -5610 },
              }),
            ],
          }),
        }),
      );
      expect(result).toEqual({
        exerciseTransactionId: "row-1",
        legTransactionIds: ["leg-1"],
      });
    });

    it("sells to cover: the fee moves to the SELL, the SELL stores a zero adjustment, the withholding is a TAX line", async () => {
      const h = makeHarness();
      jest.mocked(resolveEmployeeExercise).mockResolvedValue({
        ...basePlan,
        sale: { quantity: 500, price: 12 },
        withholding: { amount: 2000, categoryId: "cat" },
      });

      const result = await h.service.exercise(USER, "grant", {
        ...dto,
        form: "SELL_TO_COVER",
      } as EmployeeOptionExerciseDto);

      const calls = h.investmentTransactionsService.create.mock.calls;
      expect(calls.map((c) => [c[1].action, c[1].commission])).toEqual([
        [InvestmentAction.BUY, 0],
        [InvestmentAction.SELL, 10],
        [InvestmentAction.MISC_EXPENSE, undefined],
      ]);
      expect(calls[2][1].charges).toEqual([
        { kind: InvestmentChargeKind.TAX, amount: 2000, categoryId: "cat" },
      ]);
      const stamps = calls.map((c) => c[2].createdAt.getTime());
      expect([stamps[1] - stamps[0], stamps[2] - stamps[1]]).toEqual([1, 1]);
      expect(h.manager.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: "leg-2", userId: USER },
        { linkedTransactionId: "row-1", exerciseLeg: true, basisAdjustment: 0 },
      );
      expect(h.manager.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: "leg-3", userId: USER },
        { linkedTransactionId: "row-1", exerciseLeg: true },
      );
      expect(
        h.securityPriceService.upsertTransactionPrice,
      ).toHaveBeenCalledWith("stock", "2026-01-15");
      expect(result.legTransactionIds).toEqual(["leg-1", "leg-2", "leg-3"]);
    });

    it("carries a stated exchange rate to every leg, and none when omitted", async () => {
      const h = makeHarness();
      jest.mocked(resolveEmployeeExercise).mockResolvedValue({
        ...basePlan,
        sale: { quantity: 500, price: 12 },
        withholding: { amount: 2000, categoryId: "cat" },
      });

      await h.service.exercise(USER, "grant", {
        ...dto,
        form: "SELL_TO_COVER",
        exchangeRate: 1.37,
      } as EmployeeOptionExerciseDto);
      expect(
        h.investmentTransactionsService.create.mock.calls.map(
          (c) => c[1].exchangeRate,
        ),
      ).toEqual([1.37, 1.37, 1.37]);

      const plain = makeHarness();
      jest.mocked(resolveEmployeeExercise).mockResolvedValue(basePlan);
      await plain.service.exercise(USER, "grant", dto);
      expect(
        plain.investmentTransactionsService.create.mock.calls[0][1]
          .exchangeRate,
      ).toBeUndefined();
    });

    it("logs, and does not fail, when the transaction-derived price cannot be stored", async () => {
      const h = makeHarness();
      jest.mocked(resolveEmployeeExercise).mockResolvedValue({
        ...basePlan,
        sale: { quantity: 1000, price: 12 },
      });
      h.securityPriceService.upsertTransactionPrice.mockRejectedValueOnce(
        new Error("down"),
      );
      await expect(
        h.service.exercise(USER, "grant", {
          ...dto,
          form: "SAME_DAY_SALE",
        } as EmployeeOptionExerciseDto),
      ).resolves.toMatchObject({ exerciseTransactionId: "row-1" });
    });

    it("writes nothing when the exercise is refused", async () => {
      const h = makeHarness();
      jest
        .mocked(resolveEmployeeExercise)
        .mockRejectedValue(new BadRequestException("no"));
      await expect(h.service.exercise(USER, "grant", dto)).rejects.toThrow(
        BadRequestException,
      );
      expect(h.investmentTransactionsService.create).not.toHaveBeenCalled();
      expect(h.manager.save).not.toHaveBeenCalled();
      expect(h.actionHistoryService.record).not.toHaveBeenCalled();
    });
  });
});
