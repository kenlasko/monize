import { JointAccountsService } from "../delegation/joint-accounts.service";
import { requestContextStorage } from "../common/request-context";
import { LoanFee } from "../loan-fees/entities/loan-fee.entity";
import {
  CURRENCY_KIND_READ,
  currencyKindRows,
  isCurrencyKindRead,
} from "../test-helpers/currency-kind-testing";
import { Test, TestingModule } from "@nestjs/testing";
import { I18nContext } from "nestjs-i18n";
import { getRepositoryToken } from "@nestjs/typeorm";
import {
  NotFoundException,
  BadRequestException,
  ConflictException,
} from "@nestjs/common";
import { AccountsService } from "./accounts.service";
import {
  Account,
  AccountType,
  AccountSubType,
} from "./entities/account.entity";
import {
  Transaction,
  TransactionStatus,
} from "../transactions/entities/transaction.entity";
import { InvestmentTransaction } from "../securities/entities/investment-transaction.entity";
import { Institution } from "../institutions/entities/institution.entity";
import { Category } from "../categories/entities/category.entity";
import { Payee } from "../payees/entities/payee.entity";
import { ScheduledTransactionsService } from "../scheduled-transactions/scheduled-transactions.service";
import { NetWorthService } from "../net-worth/net-worth.service";
import {
  AccountMarketValue,
  PortfolioService,
} from "../securities/portfolio.service";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import { UserPreference } from "../users/entities/user-preference.entity";
import { LoanMortgageAccountService } from "./loan-mortgage-account.service";
import { LoanRateChangesService } from "../loan-rate-changes/loan-rate-changes.service";
import { LoanPaymentDetectorService } from "./loan-payment-detector.service";
import { LoanPaymentMatchingService } from "./loan-payment-matching.service";
import { constantLinearPrincipal } from "./mortgage-installment.util";
import { ledgerMovementPredicate } from "../common/ledger-balance.sql";
import { DataSource, IsNull, Not } from "typeorm";
import { ActionHistoryService } from "../action-history/action-history.service";
import { ScheduledOccurrenceService } from "../scheduled-transactions/scheduled-occurrence.service";
import { ScheduledTransaction } from "../scheduled-transactions/entities/scheduled-transaction.entity";
import { AccountStatement } from "./entities/account-statement.entity";
import { ScheduledTransactionSplit } from "../scheduled-transactions/entities/scheduled-transaction-split.entity";
import { SplitKind } from "../transactions/entities/split-kind.enum";
import { LoanRateChange } from "../loan-rate-changes/entities/loan-rate-change.entity";
import {
  createScopedDbMocks,
  DataSourceMock,
} from "../test-helpers/scoped-db-testing";
import { Currency } from "../currencies/entities/currency.entity";
import { currencyPlacesRepoMock } from "../test-helpers/currency-places-testing";
import {
  isProvisionalCountQuery,
  provisionalCountRows,
} from "../test-helpers/provisional-count-testing";
import { todayYMD } from "../common/date-utils";
import { portfolioSummaryMemo } from "../securities/portfolio-summary-memo";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

type LatestNetWorth = NonNullable<
  Awaited<ReturnType<NetWorthService["getLatestNetWorth"]>>
>;

/** What `getLatestNetWorth` answers for a month that converted completely. */
const latestNetWorth = (
  overrides: Partial<LatestNetWorth> = {},
): LatestNetWorth => ({
  assets: 0,
  liabilities: 0,
  netWorth: 0,
  fxComplete: true,
  missingRatePairs: [],
  assetsFxComplete: true,
  liabilitiesFxComplete: true,
  provisionalCount: 0,
  assetsProvisionalCount: 0,
  liabilitiesProvisionalCount: 0,
  ...overrides,
});

/** A brokerage whose every position was priced and converted. */
const marketValueOf = (
  marketValue: number,
  overrides: Partial<AccountMarketValue> = {},
): AccountMarketValue => ({
  marketValue,
  knownMarketValueSubtotal: marketValue,
  pricesComplete: true,
  unpricedSecurityIds: [],
  unpricedSymbols: [],
  fxComplete: true,
  missingRatePairs: [],
  valuationComplete: true,
  ...overrides,
});

describe("AccountsService", () => {
  /**
   * The columns the linked investment half was written with: a targeted
   * update of the changed columns, never a save of its unlocked read
   * (A26-M13).
   */
  const linkedUpdate = (id: string): Record<string, unknown> | undefined =>
    (mockQueryRunner.manager.update.mock.calls as unknown[][]).find(
      (call) => call[1] === id || (call[1] as { id?: string })?.id === id,
    )?.[2] as Record<string, unknown> | undefined;

  let service: AccountsService;
  let accountsRepository: Record<string, jest.Mock>;
  let transactionRepository: Record<string, jest.Mock>;
  let investmentTxRepository: Record<string, jest.Mock>;
  let institutionsRepository: Record<string, jest.Mock>;
  let scheduledTransactionsService: Record<string, jest.Mock>;
  let categoriesRepository: Record<string, jest.Mock>;
  let payeesRepository: Record<string, jest.Mock>;
  let netWorthService: Record<string, jest.Mock>;
  let mockQueryRunner: Record<string, any>;
  let mockDataSource: DataSourceMock;
  let userPreferenceRepository: Record<string, jest.Mock>;
  let exchangeRateService: Record<string, jest.Mock>;
  let mockActionHistoryService: Record<string, jest.Mock>;
  let scheduledOccurrenceService: { expand: jest.Mock };
  let jointAccountsService: {
    jointAccountsFor: jest.Mock;
    jointGrantsFor: jest.Mock;
    jointAccessFor: jest.Mock;
  };
  let scheduleRepository: { find: jest.Mock; findOne: jest.Mock };
  let splitRepository: { find: jest.Mock; save: jest.Mock };
  let rateChangeRepository: { find: jest.Mock };
  let loanRateChangesService: Record<string, jest.Mock>;
  // loanMortgageService uses the real class with mocked repositories

  const mockAccount = {
    id: "account-1",
    userId: "user-1",
    name: "Checking",
    accountType: "CHEQUING",
    currencyCode: "USD",
    openingBalance: 1000,
    currentBalance: 1500,
    isClosed: false,
    linkedAccountId: null,
    accountSubType: null,
    scheduledTransactionId: null,
    excludeFromNetWorth: false,
    // The column default every row carries; a mortgage case overrides it.
    mortgageType: "ANNUITY",
  };

  beforeEach(async () => {
    accountsRepository = {
      create: jest
        .fn()
        .mockImplementation((data) => ({ ...data, id: "new-account" })),
      save: jest.fn().mockImplementation((data) => data),
      findOne: jest.fn(),
      findOneOrFail: jest.fn(),
      find: jest.fn(),
      remove: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
      query: jest.fn(),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      })),
    };

    transactionRepository = {
      count: jest.fn().mockResolvedValue(0),
      createQueryBuilder: jest.fn(() => ({
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue([]),
      })),
    };

    investmentTxRepository = {
      count: jest.fn().mockResolvedValue(0),
      createQueryBuilder: jest.fn(() => ({
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue([]),
      })),
    };

    scheduledTransactionsService = {
      create: jest.fn().mockResolvedValue({ id: "sched-tx-1" }),
      createWithoutHistory: jest.fn().mockResolvedValue({ id: "sched-tx-1" }),
      update: jest.fn().mockResolvedValue({}),
      recordCreated: jest.fn(),
      remove: jest.fn(),
      removeWithoutHistory: jest
        .fn()
        .mockImplementation((_userId: string, id: string) =>
          Promise.resolve({ id, name: "Loan payment" }),
        ),
      recordRemoved: jest.fn(),
      repriceLoanTemplate: jest.fn().mockResolvedValue(undefined),
    };

    loanRateChangesService = {
      create: jest.fn().mockImplementation((_userId, _accountId, dto) =>
        Promise.resolve({
          id: "rate-change-1",
          effectiveDate: dto.effectiveDate,
          annualRate: dto.annualRate,
          newPaymentAmount:
            dto.newPaymentAmount ?? (dto.recalculatePayment ? 1450.25 : null),
          source: "manual",
        }),
      ),
    };

    // The interest category is the caller's unless a case says otherwise.
    categoriesRepository = {
      findOne: jest
        .fn()
        .mockImplementation(({ where }: any) =>
          Promise.resolve({ id: where.id, userId: where.userId }),
        ),
      // The ownership count: the caller's category unless a case says otherwise.
      count: jest.fn().mockResolvedValue(1),
    };
    payeesRepository = { count: jest.fn().mockResolvedValue(1) };

    netWorthService = {
      recalculateAccount: jest.fn().mockResolvedValue(undefined),
      getMonthlyNetWorth: jest.fn().mockResolvedValue([]),
      getLatestNetWorth: jest.fn().mockResolvedValue(null),
    };

    mockActionHistoryService = {
      record: jest.fn().mockResolvedValue(null),
    };
    scheduledOccurrenceService = { expand: jest.fn().mockResolvedValue([]) };
    jointAccountsService = {
      jointAccountsFor: jest.fn().mockResolvedValue([]),
      jointGrantsFor: jest.fn().mockResolvedValue(new Map()),
      jointAccessFor: jest.fn(),
    };

    institutionsRepository = {
      findOne: jest.fn().mockResolvedValue({ id: "inst-1" }),
      find: jest.fn().mockResolvedValue([]),
    };

    userPreferenceRepository = {
      findOne: jest.fn().mockResolvedValue({ defaultCurrency: "USD" }),
    };
    exchangeRateService = {
      getRateForDate: jest.fn().mockResolvedValue(null),
      getLatestRate: jest.fn().mockResolvedValue(null),
    };

    scheduleRepository = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
    };
    splitRepository = {
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn().mockImplementation((split) => Promise.resolve(split)),
    };
    rateChangeRepository = { find: jest.fn().mockResolvedValue([]) };
    const { manager: txManager, dataSource } = createScopedDbMocks([
      [Currency, currencyPlacesRepoMock({ BTC: 8 })],
      [LoanFee, { find: jest.fn().mockResolvedValue([]) }],
      [Account, accountsRepository],
      [Transaction, transactionRepository],
      [InvestmentTransaction, investmentTxRepository],
      [Institution, institutionsRepository],
      [UserPreference, userPreferenceRepository],
      [ScheduledTransaction, scheduleRepository],
      [LoanRateChange, rateChangeRepository],
      [Category, categoriesRepository],
      [Payee, payeesRepository],
      [ScheduledTransactionSplit, splitRepository],
    ]);
    mockDataSource = dataSource;
    txManager.save.mockImplementation((data) => data);
    txManager.remove.mockImplementation((data) => data);
    txManager.count.mockResolvedValue(0);
    // A COUNT always answers one row; the close path's pending-row count
    // (A26-M12) reads it. The `currencies` kind read (INV-CRYPTO-001) answers
    // BTC as a coin. Every other raw query answers no rows by default.
    txManager.query.mockImplementation(
      async (sql: string, params?: unknown[]) =>
        currencyKindRows(sql, params) ??
        (typeof sql === "string" && sql.includes("count(*)::int AS n")
          ? [{ n: 0 }]
          : []),
    );
    // Transaction-block tests address the manager through this legacy alias.
    mockQueryRunner = { manager: txManager, query: txManager.query };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AccountsService,
        LoanMortgageAccountService,
        { provide: getRepositoryToken(Account), useValue: accountsRepository },
        {
          provide: getRepositoryToken(Transaction),
          useValue: transactionRepository,
        },
        {
          provide: getRepositoryToken(InvestmentTransaction),
          useValue: investmentTxRepository,
        },
        {
          provide: getRepositoryToken(Institution),
          useValue: institutionsRepository,
        },
        {
          provide: ScheduledTransactionsService,
          useValue: scheduledTransactionsService,
        },
        { provide: NetWorthService, useValue: netWorthService },
        {
          provide: PortfolioService,
          useValue: {
            getAccountMarketValues: jest.fn().mockResolvedValue(new Map()),
          },
        },
        {
          provide: ActionHistoryService,
          useValue: mockActionHistoryService,
        },
        { provide: ExchangeRateService, useValue: exchangeRateService },
        LoanMortgageAccountService,
        {
          provide: LoanRateChangesService,
          useValue: loanRateChangesService,
        },
        { provide: LoanPaymentDetectorService, useValue: {} },
        { provide: LoanPaymentMatchingService, useValue: {} },
        {
          provide: DataSource,
          useValue: mockDataSource,
        },
        {
          provide: ScheduledOccurrenceService,
          useValue: scheduledOccurrenceService,
        },
        { provide: JointAccountsService, useValue: jointAccountsService },
      ],
    }).compile();

    service = module.get<AccountsService>(AccountsService);
  });

  describe("findOne", () => {
    it("returns account when found and belongs to user", async () => {
      accountsRepository.findOne.mockResolvedValue(mockAccount);

      const result = await service.findOne("user-1", "account-1");
      expect(result).toEqual(mockAccount);
    });

    it("throws NotFoundException when account not found", async () => {
      accountsRepository.findOne.mockResolvedValue(null);

      await expect(service.findOne("user-1", "nonexistent")).rejects.toThrow(
        NotFoundException,
      );
    });

    it("throws NotFoundException when account belongs to different user", async () => {
      accountsRepository.findOne.mockResolvedValue(null);

      await expect(service.findOne("user-1", "account-1")).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe("create", () => {
    it.each([
      ["interestCategoryId", "category"],
      ["overpaymentCategoryId", "category"],
      ["overpaymentPayeeId", "payee"],
    ] as const)("refuses a foreign %s before writing", async (field, kind) => {
      if (kind === "payee") payeesRepository.count.mockResolvedValue(0);
      else {
        categoriesRepository.count.mockResolvedValue(0);
        categoriesRepository.findOne.mockResolvedValue(null);
      }

      await expect(
        service.create("user-1", {
          name: "Debt",
          accountType: AccountType.LOAN,
          currencyCode: "CAD",
          openingBalance: -1000,
          [field]: "foreign",
        } as any),
      ).rejects.toThrow();
      expect(accountsRepository.save).not.toHaveBeenCalled();
      expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
    });

    it.each([
      ["a loan", { accountType: AccountType.LOAN }],
      [
        "a mortgage without its scheduled payment",
        { accountType: AccountType.MORTGAGE },
      ],
    ])(
      "refuses fees on %s before anything is written",
      async (_label, shape) => {
        await expect(
          service.create("user-1", {
            name: "Debt",
            currencyCode: "CAD",
            openingBalance: 1000,
            ...shape,
            loanFees: [
              {
                categoryId: "cat-tax",
                name: "Tax",
                calculation: "FIXED",
                basis: "PER_PAYMENT",
                amount: 10,
              },
            ],
          } as any),
        ).rejects.toThrow(BadRequestException);
        expect(accountsRepository.save).not.toHaveBeenCalled();
      },
    );

    describe("INV-CRYPTO-001: the account type and the currency kind agree", () => {
      it("creates a CRYPTO account in a CRYPTO currency", async () => {
        await service.create("user-1", {
          name: "Bitcoin Wallet",
          accountType: AccountType.CRYPTO,
          currencyCode: "BTC",
          openingBalance: 0.0125,
        } as any);
        expect(mockQueryRunner.query).toHaveBeenCalledWith(
          expect.stringMatching(CURRENCY_KIND_READ),
          ["BTC"],
        );
        expect(accountsRepository.save).toHaveBeenCalled();
      });

      it("stores a BTC opening balance at eight places unchanged (INV-MONEY-001)", async () => {
        await service.create("user-1", {
          name: "Bitcoin Wallet",
          accountType: AccountType.CRYPTO,
          currencyCode: "BTC",
          openingBalance: 0.01249993,
        } as any);
        expect(accountsRepository.create).toHaveBeenCalledWith(
          expect.objectContaining({
            openingBalance: 0.01249993,
            currentBalance: 0.01249993,
          }),
        );
      });

      it("refuses a CAD opening balance at five places before anything is written", async () => {
        await expect(
          service.create("user-1", {
            name: "Chequing",
            accountType: AccountType.CHEQUING,
            currencyCode: "CAD",
            openingBalance: 12.34567,
          } as any),
        ).rejects.toThrow(/more decimal places than CAD carries \(4\)/);
        expect(accountsRepository.save).not.toHaveBeenCalled();
      });

      it("refuses a loan's opening balance at five places, before the loan path runs", async () => {
        await expect(
          service.create("user-1", {
            name: "Car loan",
            accountType: AccountType.LOAN,
            currencyCode: "CAD",
            openingBalance: -20000.12345,
          } as any),
        ).rejects.toThrow(/more decimal places than CAD carries \(4\)/);
        expect(accountsRepository.save).not.toHaveBeenCalled();
      });

      it.each([
        ["a CRYPTO account in CAD", AccountType.CRYPTO, "CAD"],
        ["a CHEQUING account in BTC", AccountType.CHEQUING, "BTC"],
        ["an INVESTMENT account in BTC", AccountType.INVESTMENT, "BTC"],
      ])(
        "refuses %s before anything is written",
        async (_label, accountType, currencyCode) => {
          await expect(
            service.create("user-1", {
              name: "Wallet",
              accountType,
              currencyCode,
            } as any),
          ).rejects.toThrow(/currency, which a .* account cannot hold/);
          expect(accountsRepository.save).not.toHaveBeenCalled();
        },
      );

      it("refuses an investment pair in BTC before either half is written", async () => {
        await expect(
          service.create("user-1", {
            name: "Coins",
            accountType: AccountType.INVESTMENT,
            currencyCode: "BTC",
            createInvestmentPair: true,
          } as any),
        ).rejects.toThrow(BadRequestException);
        expect(accountsRepository.save).not.toHaveBeenCalled();
      });
    });

    it("creates a basic account with opening balance", async () => {
      await service.create("user-1", {
        name: "New Account",
        accountType: AccountType.CHEQUING,
        currencyCode: "USD",
        openingBalance: 500,
      } as any);

      const createCall = accountsRepository.create.mock.calls[0][0];
      expect(createCall.openingBalance).toBe(500);
      expect(createCall.currentBalance).toBe(500);
      expect(createCall.userId).toBe("user-1");
      expect(accountsRepository.save).toHaveBeenCalled();
    });

    it("assigns a valid owned institution", async () => {
      await service.create("user-1", {
        name: "Bank Account",
        accountType: AccountType.CHEQUING,
        currencyCode: "USD",
        institutionId: "inst-1",
      } as any);

      expect(institutionsRepository.findOne).toHaveBeenCalledWith({
        where: { id: "inst-1", userId: "user-1" },
        select: { id: true },
      });
      const createCall = accountsRepository.create.mock.calls[0][0];
      expect(createCall.institutionId).toBe("inst-1");
    });

    it("rejects an institution that does not belong to the user", async () => {
      institutionsRepository.findOne.mockResolvedValue(null);

      await expect(
        service.create("user-1", {
          name: "Bank Account",
          accountType: AccountType.CHEQUING,
          currencyCode: "USD",
          institutionId: "someone-elses",
        } as any),
      ).rejects.toThrow(BadRequestException);
      expect(accountsRepository.save).not.toHaveBeenCalled();
    });

    it("refuses payment matching on an account that is not a mortgage or loan, writing nothing", async () => {
      await expect(
        service.create("user-1", {
          name: "Chequing",
          accountType: AccountType.CHEQUING,
          currencyCode: "USD",
          paymentMatching: { payeePattern: "ING*" },
        } as any),
      ).rejects.toThrow(BadRequestException);
      expect(accountsRepository.save).not.toHaveBeenCalled();
    });

    it("refuses payment matching on a mortgage created without its scheduled payment, writing nothing", async () => {
      await expect(
        service.create("user-1", {
          name: "Hypotheek",
          accountType: AccountType.MORTGAGE,
          currencyCode: "EUR",
          openingBalance: -300000,
          paymentMatching: { payeePattern: "ING*" },
        } as any),
      ).rejects.toThrow(BadRequestException);
      expect(accountsRepository.save).not.toHaveBeenCalled();
    });

    it("stores originalPrincipal on a mortgage created without its scheduled payment", async () => {
      await service.create("user-1", {
        name: "Hypotheek",
        accountType: AccountType.MORTGAGE,
        currencyCode: "EUR",
        openingBalance: -260000,
        originalPrincipal: 300000,
      } as any);

      expect(accountsRepository.create.mock.calls[0][0]).toMatchObject({
        openingBalance: -260000,
        originalPrincipal: 300000,
      });
    });

    it("defaults opening balance to 0", async () => {
      await service.create("user-1", {
        name: "Zero Balance",
        accountType: AccountType.SAVINGS,
        currencyCode: "USD",
      } as any);

      const createCall = accountsRepository.create.mock.calls[0][0];
      expect(createCall.openingBalance).toBe(0);
      expect(createCall.currentBalance).toBe(0);
    });

    it("creates an account with a foreign-transaction fee percentage", async () => {
      await service.create("user-1", {
        name: "Travel Card",
        accountType: AccountType.CREDIT_CARD,
        currencyCode: "USD",
        fxFeePercent: 2.5,
      } as any);

      const createCall = accountsRepository.create.mock.calls[0][0];
      expect(createCall.fxFeePercent).toBe(2.5);
    });

    it("writes a bare mortgage's type, and no type elsewhere", async () => {
      await service.create("user-1", {
        name: "Mortgage without a schedule",
        accountType: AccountType.MORTGAGE,
        currencyCode: "CAD",
        mortgageType: "CANADIAN_FIXED",
      } as any);
      await service.create("user-1", {
        name: "Savings",
        accountType: AccountType.SAVINGS,
        currencyCode: "CAD",
        mortgageType: "CANADIAN_FIXED",
      } as any);
      await service.create("user-1", {
        name: "Mortgage naming no type",
        accountType: AccountType.MORTGAGE,
        currencyCode: "CAD",
      } as any);

      const [mortgage, savings, untyped] =
        accountsRepository.create.mock.calls.map(([row]) => row);
      expect(mortgage).toMatchObject({ mortgageType: "CANADIAN_FIXED" });
      // Any other account takes the column default.
      expect(savings).not.toHaveProperty("mortgageType");
      expect(untyped).toMatchObject({ mortgageType: "ANNUITY" });
    });

    it("refuses a bare LINEAR mortgage without the terms its method prices from", async () => {
      // docs/specs/mortgage-types.md section 8: no N, no calendar, no cadence.
      await expect(
        service.create("user-1", {
          name: "Hypotheek",
          accountType: AccountType.MORTGAGE,
          currencyCode: "EUR",
          openingBalance: 300000,
          mortgageType: "LINEAR",
        } as any),
      ).rejects.toThrow(
        /requires amortizationMonths, paymentStartDate, paymentFrequency/,
      );
      expect(accountsRepository.create).not.toHaveBeenCalled();
    });

    it("stores the mortgage form's cadence for a bare LINEAR mortgage that sent only that", async () => {
      // No source account, so the full mortgage path is skipped; the request
      // named its cadence as mortgagePaymentFrequency, and the refusal must
      // not ask for a paymentFrequency it never used.
      await service.create("user-1", {
        name: "Hypotheek",
        accountType: AccountType.MORTGAGE,
        currencyCode: "EUR",
        openingBalance: 300000,
        mortgageType: "LINEAR",
        mortgagePaymentFrequency: "SEMI_MONTHLY",
        paymentStartDate: "2024-01-01",
        amortizationMonths: 360,
      } as any);
      expect(accountsRepository.create.mock.calls[0][0]).toMatchObject({
        mortgageType: "LINEAR",
        paymentFrequency: "SEMI_MONTHLY",
      });

      await expect(
        service.create("user-1", {
          name: "Hypotheek",
          accountType: AccountType.MORTGAGE,
          currencyCode: "EUR",
          openingBalance: 300000,
          mortgageType: "LINEAR",
          mortgagePaymentFrequency: "ACCELERATED_BIWEEKLY",
          paymentStartDate: "2024-01-01",
          amortizationMonths: 360,
        } as any),
      ).rejects.toThrow(/cannot be paid ACCELERATED_BIWEEKLY/);
    });

    it("stores no payment for a bare LINEAR mortgage, and its mode", async () => {
      await service.create("user-1", {
        name: "Hypotheek",
        accountType: AccountType.MORTGAGE,
        currencyCode: "EUR",
        openingBalance: 300000,
        mortgageType: "LINEAR",
        prepaymentMode: "LOWER_INSTALLMENT",
        // A form resends the payment field; the method has no constant one.
        paymentAmount: 1333.33,
        paymentFrequency: "MONTHLY",
        paymentStartDate: "2024-01-01",
        amortizationMonths: 360,
      } as any);
      await service.create("user-1", {
        name: "Savings",
        accountType: AccountType.SAVINGS,
        currencyCode: "EUR",
        prepaymentMode: "LOWER_INSTALLMENT",
      } as any);

      const [mortgage, savings] = accountsRepository.create.mock.calls.map(
        ([row]) => row,
      );
      expect(mortgage).toMatchObject({
        mortgageType: "LINEAR",
        prepaymentMode: "LOWER_INSTALLMENT",
      });
      expect(mortgage).not.toHaveProperty("paymentAmount");
      expect(savings).not.toHaveProperty("prepaymentMode");
    });

    it("creates a credit card account with statement date fields", async () => {
      await service.create("user-1", {
        name: "Visa Card",
        accountType: AccountType.CREDIT_CARD,
        currencyCode: "USD",
        creditLimit: 5000,
        statementDueDay: 15,
        statementSettlementDay: 25,
      } as any);

      const createCall = accountsRepository.create.mock.calls[0][0];
      expect(createCall.statementDueDay).toBe(15);
      expect(createCall.statementSettlementDay).toBe(25);
      expect(createCall.accountType).toBe(AccountType.CREDIT_CARD);
    });

    it("creates a credit card account without statement date fields", async () => {
      await service.create("user-1", {
        name: "Mastercard",
        accountType: AccountType.CREDIT_CARD,
        currencyCode: "USD",
        creditLimit: 10000,
      } as any);

      const createCall = accountsRepository.create.mock.calls[0][0];
      expect(createCall.statementDueDay).toBeUndefined();
      expect(createCall.statementSettlementDay).toBeUndefined();
    });

    it("strips statement date fields from non-credit-card accounts", async () => {
      await service.create("user-1", {
        name: "My Savings",
        accountType: AccountType.SAVINGS,
        currencyCode: "USD",
        statementDueDay: 15,
        statementSettlementDay: 25,
      } as any);

      const createCall = accountsRepository.create.mock.calls[0][0];
      expect(createCall.statementDueDay).toBeUndefined();
      expect(createCall.statementSettlementDay).toBeUndefined();
    });

    it("records action history on create", async () => {
      await service.create("user-1", {
        name: "New Account",
        accountType: AccountType.CHEQUING,
        currencyCode: "USD",
      } as any);

      expect(mockActionHistoryService.record).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({
          entityType: "account",
          action: "create",
          description: expect.stringContaining("New Account"),
        }),
      );
    });
  });

  describe("updateBalance", () => {
    /**
     * The guarded UPDATE reports whether it matched a row.
     *
     * `is_closed = false` is a predicate of the write, not of a read that came
     * before it: a separate check let a mutation of an existing transaction read
     * the account as open, wait behind `close()`, and then add its delta to a row
     * that had since been closed at zero (audit P4-008). So the double has to
     * answer the way the statement does -- a row, or nothing.
     */
    function stageBalanceUpdate(matched: boolean): void {
      mockQueryRunner.query.mockImplementation(async (sql: string) =>
        String(sql).includes("UPDATE accounts") && matched
          ? [[{ id: "account-1" }], 1]
          : [[], 0],
      );
    }

    it("adds positive amount to balance", async () => {
      stageBalanceUpdate(true);
      accountsRepository.findOneOrFail.mockResolvedValue({
        ...mockAccount,
        currentBalance: 1500,
      });

      const result = await service.updateBalance("account-1", 500);

      const [sql, params] = mockQueryRunner.query.mock.calls[0];
      expect(sql).toContain("current_balance AS numeric) + $1");
      expect(sql).toContain("is_closed = false");
      expect(sql).toContain("RETURNING");
      expect(params).toEqual([500, "account-1"]);
      expect(result.currentBalance).toBe(1500);
    });

    it("subtracts negative amount from balance", async () => {
      stageBalanceUpdate(true);
      accountsRepository.findOneOrFail.mockResolvedValue({
        ...mockAccount,
        currentBalance: 700,
      });

      const result = await service.updateBalance("account-1", -300);

      expect(mockQueryRunner.query.mock.calls[0][1]).toEqual([
        -300,
        "account-1",
      ]);
      expect(result.currentBalance).toBe(700);
    });

    it("throws NotFoundException when account not found", async () => {
      stageBalanceUpdate(false);
      accountsRepository.findOne.mockResolvedValue(null);

      await expect(service.updateBalance("nonexistent", 100)).rejects.toThrow(
        NotFoundException,
      );
    });

    it("throws BadRequestException for closed accounts", async () => {
      // No row matched and the account exists: it is closed. Told apart so the
      // caller gets 400 rather than one ambiguous error.
      stageBalanceUpdate(false);
      accountsRepository.findOne.mockResolvedValue({
        ...mockAccount,
        isClosed: true,
      });

      await expect(service.updateBalance("account-1", 100)).rejects.toThrow(
        "Cannot modify balance of a closed account",
      );
    });

    it("refuses the delta when close() committed while the ledger write waited", async () => {
      // The regression guard for P4-008: an unvoid read the account as open, the
      // close committed at zero, and the delta then landed on the closed row --
      // a closed account holding -10.00. Re-evaluating the predicate after the
      // row lock refuses instead, and the throw rolls the ledger mutation back
      // with it.
      stageBalanceUpdate(false);
      accountsRepository.findOne.mockResolvedValue({
        ...mockAccount,
        isClosed: true,
      });

      await expect(
        service.updateBalance("account-1", -10),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(accountsRepository.findOneOrFail).not.toHaveBeenCalled();
    });

    it("rounds the delta at the account currency's precision, not the statement at four", async () => {
      stageBalanceUpdate(true);
      accountsRepository.findOneOrFail.mockResolvedValue({
        ...mockAccount,
        currentBalance: 20.3,
      });

      // A fiat delta carrying float residue is rounded at its four places.
      const result = await service.updateBalance("account-1", 0.1 + 0.2, 4);

      const [sql, params] = mockQueryRunner.query.mock.calls[0];
      expect(sql).not.toMatch(/ROUND\(/);
      expect(params).toEqual([0.3, "account-1"]);
      expect(result.currentBalance).toBe(20.3);
    });

    it("lands a BTC delta of -0.00002500 exactly (INV-MONEY-001)", async () => {
      stageBalanceUpdate(true);
      accountsRepository.findOneOrFail.mockResolvedValue({
        ...mockAccount,
        currencyCode: "BTC",
        currentBalance: 0.01247493,
      });

      await service.updateBalance("account-1", -0.000025, 8);

      // The old ROUND(..., 4) moved this wallet by zero.
      const [sql, params] = mockQueryRunner.query.mock.calls[0];
      expect(sql).toContain(
        "SET current_balance = CAST(current_balance AS numeric) + $1",
      );
      expect(params).toEqual([-0.000025, "account-1"]);
    });

    it("keeps a coin's places when the caller names no precision", async () => {
      stageBalanceUpdate(true);
      accountsRepository.findOneOrFail.mockResolvedValue({ ...mockAccount });

      await service.updateBalance("account-1", -0.000025);

      expect(mockQueryRunner.query.mock.calls[0][1]).toEqual([
        -0.000025,
        "account-1",
      ]);
    });

    it("uses atomic SQL arithmetic to prevent race conditions", async () => {
      stageBalanceUpdate(true);
      accountsRepository.findOneOrFail.mockResolvedValue({
        ...mockAccount,
        currentBalance: 1100,
      });

      await service.updateBalance("account-1", 100);

      expect(mockQueryRunner.query).toHaveBeenCalledWith(
        expect.stringContaining("UPDATE accounts"),
        [100, "account-1"],
      );
    });
  });

  describe("touchAccount", () => {
    it("advances updated_at with an owner-scoped UPDATE and no balance change", async () => {
      // The crash-recovery backstop for net-worth snapshots: a snapshot-only
      // change (a past-dated row moved to another past month) leaves
      // current_balance untouched, so nothing would bump accounts.updated_at and
      // sweepStaleSnapshots could never find the stale snapshot. touchAccount
      // advances the timestamp -- owner-scoped, and it must not write the balance.
      mockQueryRunner.query.mockResolvedValue(undefined);

      await service.touchAccount("user-1", "account-1");

      const [sql, params] = mockQueryRunner.query.mock.calls[0];
      expect(sql).toContain("UPDATE accounts SET updated_at = now()");
      expect(sql).toContain("WHERE id = $1 AND user_id = $2");
      expect(sql).not.toContain("current_balance");
      expect(params).toEqual(["account-1", "user-1"]);
    });
  });

  describe("getTransactionCount", () => {
    it("returns counts and canDelete=true when no transactions", async () => {
      accountsRepository.findOne.mockResolvedValue(mockAccount);
      transactionRepository.count.mockResolvedValue(0);
      investmentTxRepository.count.mockResolvedValue(0);

      const result = await service.getTransactionCount("user-1", "account-1");

      expect(result.transactionCount).toBe(0);
      expect(result.investmentTransactionCount).toBe(0);
      expect(result.canDelete).toBe(true);
    });

    it("returns canDelete=false when transactions exist", async () => {
      accountsRepository.findOne.mockResolvedValue(mockAccount);
      transactionRepository.count.mockResolvedValue(5);
      investmentTxRepository.count.mockResolvedValue(0);
      mockQueryRunner.query.mockImplementation(async (sql: string) =>
        String(sql).includes("FROM transactions WHERE") ? [{ count: 5 }] : [],
      );

      const result = await service.getTransactionCount("user-1", "account-1");

      expect(result.canDelete).toBe(false);
    });

    it("returns canDelete=false when investment transactions exist", async () => {
      accountsRepository.findOne.mockResolvedValue(mockAccount);
      transactionRepository.count.mockResolvedValue(0);
      investmentTxRepository.count.mockResolvedValue(3);
      mockQueryRunner.query.mockImplementation(async (sql: string) =>
        String(sql).includes("FROM investment_transactions WHERE")
          ? [{ count: 3 }]
          : [],
      );

      const result = await service.getTransactionCount("user-1", "account-1");

      expect(result.canDelete).toBe(false);
    });

    it("returns canDelete=false for a reference only the delete's finder sees, such as a bank sync link", async () => {
      accountsRepository.findOne.mockResolvedValue(mockAccount);
      mockQueryRunner.query.mockImplementation(async (sql: string) =>
        String(sql).includes("FROM bank_sync_accounts") ? [{ count: 1 }] : [],
      );

      const result = await service.getTransactionCount("user-1", "account-1");

      expect(result.transactionCount).toBe(0);
      expect(result.canDelete).toBe(false);
    });

    it("returns canDelete=false when a scheduled transaction names the account (#2028)", async () => {
      accountsRepository.findOne.mockResolvedValue(mockAccount);
      mockQueryRunner.query.mockImplementation(async (sql: string) =>
        typeof sql === "string" &&
        sql.includes("COUNT(DISTINCT refs.schedule_id)")
          ? [{ accountId: "account-1", cnt: "2" }]
          : [],
      );

      const result = await service.getTransactionCount("user-1", "account-1");

      expect(result.transactionCount).toBe(0);
      expect(result.investmentTransactionCount).toBe(0);
      expect(result.scheduledTransactionCount).toBe(2);
      expect(result.canDelete).toBe(false);
    });
  });

  describe("update", () => {
    describe("INV-CRYPTO-001: the account type and the currency kind agree", () => {
      const fresh = {
        ...mockAccount,
        openingBalance: 0,
        linkedAccountId: null,
      };

      it("refuses a CHEQUING account moved to BTC, before any write", async () => {
        mockQueryRunner.manager.findOne.mockResolvedValue({ ...fresh });
        await expect(
          service.update("user-1", "account-1", { currencyCode: "BTC" }),
        ).rejects.toThrow(BadRequestException);
        expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
      });

      it("refuses a CHEQUING account re-typed to CRYPTO in its fiat currency", async () => {
        mockQueryRunner.manager.findOne.mockResolvedValue({ ...fresh });
        await expect(
          service.update("user-1", "account-1", {
            accountType: AccountType.CRYPTO,
          }),
        ).rejects.toThrow(BadRequestException);
        expect(mockQueryRunner.query).toHaveBeenCalledWith(
          expect.stringMatching(CURRENCY_KIND_READ),
          [fresh.currencyCode],
        );
        expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
      });

      it("accepts a re-type to CRYPTO together with a move to BTC", async () => {
        mockQueryRunner.manager.findOne.mockResolvedValue({ ...fresh });
        const result = await service.update("user-1", "account-1", {
          accountType: AccountType.CRYPTO,
          currencyCode: "BTC",
        });
        expect(result.accountType).toBe(AccountType.CRYPTO);
        expect(result.currencyCode).toBe("BTC");
      });

      it("refuses a CRYPTO account moved to a fiat currency", async () => {
        mockQueryRunner.manager.findOne.mockResolvedValue({
          ...fresh,
          accountType: AccountType.CRYPTO,
          currencyCode: "BTC",
        });
        await expect(
          service.update("user-1", "account-1", { currencyCode: "CAD" }),
        ).rejects.toThrow(BadRequestException);
        expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
      });

      it("does not read the currency when neither the type nor the currency moves", async () => {
        mockQueryRunner.manager.findOne.mockResolvedValue({ ...fresh });
        await service.update("user-1", "account-1", {
          name: "Renamed",
          accountType: AccountType.CHEQUING,
          currencyCode: fresh.currencyCode,
        });
        expect(
          mockQueryRunner.query.mock.calls.some(([sql]: unknown[]) =>
            isCurrencyKindRead(sql),
          ),
        ).toBe(false);
      });

      it("refuses a pair half re-typed to CRYPTO in BTC: its INVESTMENT partner would be mirrored into a coin", async () => {
        mockQueryRunner.manager.findOne.mockResolvedValue({
          ...fresh,
          accountType: AccountType.INVESTMENT,
          accountSubType: "INVESTMENT_CASH",
          linkedAccountId: "brokerage-1",
        });
        await expect(
          service.update("user-1", "account-1", {
            accountType: AccountType.CRYPTO,
            currencyCode: "BTC",
          }),
        ).rejects.toThrow(
          /BTC is a CRYPTO currency, which a INVESTMENT account/,
        );
        expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
      });
    });

    it("updates account name", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({ ...mockAccount });

      const result = await service.update("user-1", "account-1", {
        name: "Updated Name",
      });

      expect(result.name).toBe("Updated Name");
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });

    it("refuses a currency change on an account with an opening balance", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({ ...mockAccount });

      await expect(
        service.update("user-1", "account-1", { currencyCode: "EUR" }),
      ).rejects.toThrow(BadRequestException);
    });

    it("refuses a currency change on an account with a schedule", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        openingBalance: 0,
      });
      mockQueryRunner.manager.count.mockImplementation(
        async (entity: unknown) => (entity === ScheduledTransaction ? 1 : 0),
      );

      await expect(
        service.update("user-1", "account-1", { currencyCode: "EUR" }),
      ).rejects.toThrow(BadRequestException);
    });

    it("refuses a currency change on an account with a statement that records a balance", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        openingBalance: 0,
      });
      mockQueryRunner.manager.count.mockImplementation(
        async (entity: unknown) => (entity === AccountStatement ? 1 : 0),
      );

      await expect(
        service.update("user-1", "account-1", { currencyCode: "EUR" }),
      ).rejects.toThrow(/statements with a recorded balance/);
      expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
    });

    it("counts only statements with a balance when guarding a currency change", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        openingBalance: 0,
      });
      // The database holds only a statement without a balance: the filtered
      // count is 0.
      mockQueryRunner.manager.count.mockImplementation(
        async (
          entity: unknown,
          options?: { where?: { statementBalance?: unknown } },
        ) =>
          entity === AccountStatement &&
          options?.where?.statementBalance === undefined
            ? 1
            : 0,
      );

      const result = await service.update("user-1", "account-1", {
        currencyCode: "EUR",
      });

      expect(result.currencyCode).toBe("EUR");
      expect(mockQueryRunner.manager.count).toHaveBeenCalledWith(
        AccountStatement,
        {
          where: { accountId: "account-1", statementBalance: Not(IsNull()) },
        },
      );
    });

    it("counts only active schedules when guarding a currency change", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        openingBalance: 0,
      });
      // The database holds only an inactive schedule: the filtered count is 0.
      mockQueryRunner.manager.count.mockImplementation(
        async (
          entity: unknown,
          options?: { where?: { isActive?: boolean } },
        ) =>
          entity === ScheduledTransaction && options?.where?.isActive !== true
            ? 1
            : 0,
      );

      const result = await service.update("user-1", "account-1", {
        currencyCode: "EUR",
      });

      expect(result.currencyCode).toBe("EUR");
    });

    it("lets a new opening balance sent with the new currency replace the stored one", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({ ...mockAccount });

      const result = await service.update("user-1", "account-1", {
        currencyCode: "EUR",
        openingBalance: 0,
      });

      expect(result.currencyCode).toBe("EUR");
    });

    it("refuses a currency change when the form resends the unchanged opening balance", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        openingBalance: 1000,
      });

      await expect(
        service.update("user-1", "account-1", {
          currencyCode: "EUR",
          openingBalance: 1000,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it("allows a currency change when the opening balance sent differs from the stored one", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        openingBalance: 1000,
      });

      const result = await service.update("user-1", "account-1", {
        currencyCode: "EUR",
        openingBalance: 800,
      });

      expect(result.currencyCode).toBe("EUR");
    });

    it("allows a currency change on a fresh zero-balance account", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        openingBalance: 0,
      });

      const result = await service.update("user-1", "account-1", {
        currencyCode: "EUR",
      });

      expect(result.currencyCode).toBe("EUR");
    });

    it("assigns an owned institution on update", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({ ...mockAccount });

      await service.update("user-1", "account-1", { institutionId: "inst-1" });

      const saved = mockQueryRunner.manager.save.mock.calls[0][0];
      expect(saved.institutionId).toBe("inst-1");
      expect(institutionsRepository.findOne).toHaveBeenCalled();
    });

    it("rejects an unowned institution on update", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({ ...mockAccount });
      institutionsRepository.findOne.mockResolvedValue(null);

      await expect(
        service.update("user-1", "account-1", { institutionId: "x" }),
      ).rejects.toThrow(BadRequestException);
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });

    it("links and unlinks a loan account for the equity view", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({ ...mockAccount });
      await service.update("user-1", "account-1", {
        linkedLoanAccountId: "loan-1",
      });
      expect(
        mockQueryRunner.manager.save.mock.calls[0][0].linkedLoanAccountId,
      ).toBe("loan-1");

      mockQueryRunner.manager.save.mockClear();
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        linkedLoanAccountId: "loan-1",
      });
      await service.update("user-1", "account-1", {
        linkedLoanAccountId: null,
      });
      expect(
        mockQueryRunner.manager.save.mock.calls[0][0].linkedLoanAccountId,
      ).toBeNull();
    });

    describe("payment source account", () => {
      const mortgage = {
        ...mockAccount,
        id: "mortgage-1",
        accountType: "MORTGAGE",
        sourceAccountId: "chequing-old",
        scheduledTransactionId: "sched-1",
      };

      it("moves the linked schedule to a changed source account", async () => {
        mockQueryRunner.manager.findOne
          .mockResolvedValueOnce({ ...mortgage })
          .mockResolvedValueOnce({
            id: "chequing-new",
            isClosed: false,
            currencyCode: "USD",
          })
          .mockResolvedValueOnce({ id: "sched-1", accountId: "chequing-old" });
        mockQueryRunner.manager.find.mockResolvedValue([]);

        await service.update("user-1", "mortgage-1", {
          sourceAccountId: "chequing-new",
        });

        expect(
          mockQueryRunner.manager.save.mock.calls[0][0].sourceAccountId,
        ).toBe("chequing-new");
        expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
          expect.anything(),
          { id: "sched-1", userId: "user-1" },
          { accountId: "chequing-new" },
        );
      });

      it("refuses an unowned source account before writing", async () => {
        mockQueryRunner.manager.findOne
          .mockResolvedValueOnce({ ...mortgage })
          .mockResolvedValueOnce(null);

        await expect(
          service.update("user-1", "mortgage-1", {
            sourceAccountId: "someone-elses",
          }),
        ).rejects.toThrow(BadRequestException);
        expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
      });

      it("refuses a source account in another currency than the loan before writing", async () => {
        mockQueryRunner.manager.findOne
          .mockResolvedValueOnce({ ...mortgage, currencyCode: "CAD" })
          .mockResolvedValueOnce({
            id: "chequing-eur",
            isClosed: false,
            currencyCode: "EUR",
          });

        await expect(
          service.update("user-1", "mortgage-1", {
            sourceAccountId: "chequing-eur",
          }),
        ).rejects.toThrow(BadRequestException);
        expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
      });

      it("refuses a currency change that strands the unchanged source before writing", async () => {
        mockQueryRunner.manager.count.mockResolvedValue(0);
        mockQueryRunner.manager.findOne
          .mockResolvedValueOnce({ ...mortgage, currencyCode: "CAD" })
          .mockResolvedValueOnce({
            id: "chequing-old",
            isClosed: false,
            currencyCode: "CAD",
          });

        await expect(
          service.update("user-1", "mortgage-1", { currencyCode: "EUR" }),
        ).rejects.toThrow(BadRequestException);
        expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
      });

      it("touches nothing when the form resends the stored source", async () => {
        mockQueryRunner.manager.findOne.mockResolvedValue({ ...mortgage });

        await service.update("user-1", "mortgage-1", {
          sourceAccountId: "chequing-old",
        });

        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
        expect(mockQueryRunner.manager.findOne).toHaveBeenCalledTimes(1);
      });
    });

    describe("stored loan reference ids belong to the caller", () => {
      it.each([
        ["principalCategoryId", "category"],
        ["overpaymentCategoryId", "category"],
        ["overpaymentPayeeId", "payee"],
      ] as const)(
        "refuses a foreign %s before writing",
        async (field, kind) => {
          mockQueryRunner.manager.findOne.mockResolvedValue({
            ...mockAccount,
            openingBalance: 0,
            linkedAccountId: null,
          });
          (kind === "payee"
            ? payeesRepository
            : categoriesRepository
          ).count.mockResolvedValue(0);

          await expect(
            service.update("user-1", "account-1", { [field]: "foreign" }),
          ).rejects.toThrow(NotFoundException);
          expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
        },
      );

      it("does not re-check an id the row already holds", async () => {
        mockQueryRunner.manager.findOne.mockResolvedValue({
          ...mockAccount,
          openingBalance: 0,
          linkedAccountId: null,
          overpaymentPayeeId: "payee-1",
        });
        payeesRepository.count.mockResolvedValue(0);

        await service.update("user-1", "account-1", {
          overpaymentPayeeId: "payee-1",
        });

        expect(payeesRepository.count).not.toHaveBeenCalled();
        expect(mockQueryRunner.manager.save).toHaveBeenCalled();
      });
    });

    describe("interest category", () => {
      const mortgage = {
        ...mockAccount,
        id: "mortgage-1",
        accountType: "MORTGAGE",
        interestCategoryId: "cat-a",
        scheduledTransactionId: "sched-1",
      };
      const principal = {
        id: "s-principal",
        kind: SplitKind.TRANSFER,
        transferAccountId: "mortgage-1",
        categoryId: null,
        amount: -800,
        memo: "Principal",
      };
      const interestLine = (categoryId: string | null) => ({
        id: "s-interest",
        kind: SplitKind.CATEGORY,
        transferAccountId: null,
        categoryId,
        amount: -200,
        memo: "Interest",
      });

      beforeEach(() => {
        scheduleRepository.findOne.mockResolvedValue({
          id: "sched-1",
          userId: "user-1",
        });
      });

      it("moves the template's interest line with a changed category, after the account save", async () => {
        mockQueryRunner.manager.findOne.mockResolvedValue({ ...mortgage });
        splitRepository.find.mockResolvedValue([
          { ...principal },
          interestLine("cat-a"),
        ]);

        await service.update("user-1", "mortgage-1", {
          interestCategoryId: "cat-b",
        });

        expect(categoriesRepository.findOne).toHaveBeenCalledWith({
          where: { id: "cat-b", userId: "user-1" },
        });
        expect(scheduleRepository.findOne).toHaveBeenCalledWith({
          where: { id: "sched-1", userId: "user-1" },
          lock: { mode: "pessimistic_write" },
        });
        expect(
          mockQueryRunner.manager.save.mock.calls[0][0].interestCategoryId,
        ).toBe("cat-b");
        expect(splitRepository.save).toHaveBeenCalledWith(
          expect.objectContaining({
            id: "s-interest",
            categoryId: "cat-b",
            amount: -200,
          }),
        );
        expect(
          mockQueryRunner.manager.save.mock.invocationCallOrder[0],
        ).toBeLessThan(splitRepository.save.mock.invocationCallOrder[0]);
      });

      it("touches nothing when the form resends the stored category", async () => {
        mockQueryRunner.manager.findOne.mockResolvedValue({ ...mortgage });

        await service.update("user-1", "mortgage-1", {
          interestCategoryId: "cat-a",
        });

        expect(categoriesRepository.findOne).not.toHaveBeenCalled();
        expect(scheduleRepository.findOne).not.toHaveBeenCalled();
        expect(splitRepository.save).not.toHaveBeenCalled();
      });

      it("refuses a category the caller does not own before writing", async () => {
        mockQueryRunner.manager.findOne.mockResolvedValue({ ...mortgage });
        categoriesRepository.findOne.mockResolvedValue(null);

        await expect(
          service.update("user-1", "mortgage-1", {
            interestCategoryId: "someone-elses",
          }),
        ).rejects.toThrow(BadRequestException);
        expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
        expect(splitRepository.save).not.toHaveBeenCalled();
      });

      it("saves a cleared category without reading the schedule", async () => {
        mockQueryRunner.manager.findOne.mockResolvedValue({ ...mortgage });

        await service.update("user-1", "mortgage-1", {
          interestCategoryId: null,
        });

        expect(
          mockQueryRunner.manager.save.mock.calls[0][0].interestCategoryId,
        ).toBeNull();
        expect(scheduleRepository.findOne).not.toHaveBeenCalled();
        expect(splitRepository.save).not.toHaveBeenCalled();
      });

      it("saves the account but leaves an escrow line alone when the line is ambiguous", async () => {
        mockQueryRunner.manager.findOne.mockResolvedValue({
          ...mortgage,
          interestCategoryId: null,
        });
        splitRepository.find.mockResolvedValue([
          { ...principal },
          interestLine(null),
          { ...interestLine(null), id: "s-escrow", memo: "Escrow" },
        ]);

        await service.update("user-1", "mortgage-1", {
          interestCategoryId: "cat-b",
        });

        expect(
          mockQueryRunner.manager.save.mock.calls[0][0].interestCategoryId,
        ).toBe("cat-b");
        expect(splitRepository.save).not.toHaveBeenCalled();
      });
    });

    it("throws BadRequestException for closed account", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        isClosed: true,
      });

      await expect(
        service.update("user-1", "account-1", { name: "New" }),
      ).rejects.toThrow(BadRequestException);
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });

    it("adjusts currentBalance when openingBalance changes", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        openingBalance: 1000,
        currentBalance: 1500,
      });

      await service.update("user-1", "account-1", { openingBalance: 1200 });

      const saved = mockQueryRunner.manager.save.mock.calls[0][0];
      expect(saved.currentBalance).toBe(1700);
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });

    it("moves a BTC wallet's balance by an eight-place opening change exactly (INV-MONEY-001)", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: "CRYPTO",
        currencyCode: "BTC",
        openingBalance: 0.0125,
        currentBalance: 0.0125,
      });

      await service.update("user-1", "account-1", {
        openingBalance: 0.01249993,
      });

      const saved = mockQueryRunner.manager.save.mock.calls[0][0];
      // At four places the 7-sat change rounded the balance back to 0.0125.
      expect(saved.openingBalance).toBe(0.01249993);
      expect(saved.currentBalance).toBe(0.01249993);
    });

    it.each([
      ["openingBalance", { openingBalance: 12.34567 }],
      ["lowBalanceThreshold", { lowBalanceThreshold: 100.00001 }],
      ["highBalanceThreshold", { highBalanceThreshold: 5000.12345 }],
    ])(
      "refuses a CAD %s at five places before anything is written",
      async (field, dto) => {
        mockQueryRunner.manager.findOne.mockResolvedValue({
          ...mockAccount,
          currencyCode: "CAD",
        });

        await expect(
          service.update("user-1", "account-1", dto as any),
        ).rejects.toThrow(new RegExp(`"${field}" has more decimal places`));
        expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
      },
    );

    it("accepts a BTC threshold at eight places", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: "CRYPTO",
        currencyCode: "BTC",
      });

      await service.update("user-1", "account-1", {
        lowBalanceThreshold: 0.000025,
      });

      const saved = mockQueryRunner.manager.save.mock.calls[0][0];
      expect(saved.lowBalanceThreshold).toBe(0.000025);
    });

    it("recalculates termEndDate when termMonths changes to a positive value", async () => {
      const startDate = new Date("2025-01-15T12:00:00Z");
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: "MORTGAGE",
        paymentStartDate: startDate,
        termMonths: 60,
        termEndDate: "2030-01-15",
      });

      await service.update("user-1", "account-1", { termMonths: 36 });

      const saved = mockQueryRunner.manager.save.mock.calls[0][0];
      expect(saved.termMonths).toBe(36);
      expect(saved.termEndDate).toBe("2028-01-15");
    });

    describe("a payment start date edited on its own", () => {
      const mortgage = (overrides: Record<string, unknown> = {}) => ({
        ...mockAccount,
        accountType: "MORTGAGE",
        paymentStartDate: "2025-01-15",
        termMonths: 60,
        termEndDate: "2030-01-15",
        ...overrides,
      });
      const savedAfter = async (
        account: Record<string, unknown>,
        dto: Record<string, unknown>,
      ) => {
        mockQueryRunner.manager.findOne.mockResolvedValue(account);
        await service.update("user-1", "account-1", dto);
        return mockQueryRunner.manager.save.mock.calls[0][0];
      };

      it("moves termEndDate with it", async () => {
        const saved = await savedAfter(mortgage(), {
          paymentStartDate: "2025-03-31",
        });
        expect(saved.paymentStartDate).toBe("2025-03-31");
        expect(saved.termEndDate).toBe("2030-03-31");
      });

      it("leaves termEndDate alone when the same date is resent", async () => {
        // A stored end date that differs from the arithmetic stays as it is.
        const saved = await savedAfter(
          mortgage({ termEndDate: "2030-02-01" }),
          {
            paymentStartDate: "2025-01-15",
          },
        );
        expect(saved.termEndDate).toBe("2030-02-01");
      });

      it("keeps the end date of an account that states no term", async () => {
        const saved = await savedAfter(
          mortgage({ termMonths: null, termEndDate: "2030-01-15" }),
          { paymentStartDate: "2025-03-31" },
        );
        expect(saved.termEndDate).toBe("2030-01-15");
      });

      it("clears termEndDate when the start date is cleared", async () => {
        const saved = await savedAfter(mortgage(), { paymentStartDate: null });
        expect(saved.termEndDate).toBeNull();
      });
    });

    it("sets termEndDate to null when termMonths is set to 0", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: "MORTGAGE",
        paymentStartDate: new Date("2025-01-01"),
        termMonths: 60,
        termEndDate: "2030-01-01",
      });

      await service.update("user-1", "account-1", { termMonths: 0 });

      const saved = mockQueryRunner.manager.save.mock.calls[0][0];
      expect(saved.termMonths).toBeNull();
      expect(saved.termEndDate).toBeNull();
    });

    it("writes the requested type and keeps it when a form resends it", async () => {
      const storedFixed = {
        ...mockAccount,
        accountType: "MORTGAGE",
        mortgageType: "CANADIAN_FIXED",
      };

      mockQueryRunner.manager.findOne.mockResolvedValue({ ...storedFixed });
      await service.update("user-1", "account-1", { mortgageType: "ANNUITY" });
      expect(mockQueryRunner.manager.save.mock.calls[0][0]).toMatchObject({
        mortgageType: "ANNUITY",
      });

      // A form resends every field: the same value keeps the same type.
      mockQueryRunner.manager.save.mockClear();
      mockQueryRunner.manager.findOne.mockResolvedValue({ ...storedFixed });
      await service.update("user-1", "account-1", {
        mortgageType: "CANADIAN_FIXED",
      });
      expect(mockQueryRunner.manager.save.mock.calls[0][0]).toMatchObject({
        mortgageType: "CANADIAN_FIXED",
      });
    });

    it("nulls the stored payment when a mortgage moves to LINEAR, keeping its mode", async () => {
      // docs/specs/mortgage-types.md decision 11: the column's CHECK refuses a
      // payment on a LINEAR row, and forms resend every field.
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: "MORTGAGE",
        mortgageType: "ANNUITY",
        paymentAmount: 1108.8584,
        paymentFrequency: "MONTHLY",
        paymentStartDate: "2024-01-01",
        amortizationMonths: 360,
        originalPrincipal: 300000,
      });

      await service.update("user-1", "account-1", {
        mortgageType: "LINEAR",
        prepaymentMode: "LOWER_INSTALLMENT",
        paymentAmount: 1108.8584,
      });

      expect(mockQueryRunner.manager.save.mock.calls[0][0]).toMatchObject({
        mortgageType: "LINEAR",
        prepaymentMode: "LOWER_INSTALLMENT",
        paymentAmount: null,
      });
    });

    it("reprices the linked template in the same transaction when the method changes", async () => {
      // docs/specs/mortgage-types.md section 5.6: the template still holds the
      // previous method's installment, and annuity advancement never lowers it.
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: "MORTGAGE",
        mortgageType: "ANNUITY",
        paymentAmount: 1108.8584,
        paymentFrequency: "MONTHLY",
        paymentStartDate: "2024-01-01",
        amortizationMonths: 360,
        originalPrincipal: 300000,
        scheduledTransactionId: "sched-1",
      });

      await service.update("user-1", "account-1", { mortgageType: "LINEAR" });
      expect(
        scheduledTransactionsService.repriceLoanTemplate,
      ).toHaveBeenCalledWith("sched-1");
      // After the account row it reads is written.
      expect(
        mockQueryRunner.manager.save.mock.invocationCallOrder[0],
      ).toBeLessThan(
        scheduledTransactionsService.repriceLoanTemplate.mock
          .invocationCallOrder[0],
      );

      // A save that keeps the method leaves the template alone.
      scheduledTransactionsService.repriceLoanTemplate.mockClear();
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: "MORTGAGE",
        mortgageType: "ANNUITY",
        scheduledTransactionId: "sched-1",
      });
      await service.update("user-1", "account-1", {
        mortgageType: "CANADIAN_FIXED",
      });
      expect(
        scheduledTransactionsService.repriceLoanTemplate,
      ).not.toHaveBeenCalled();
    });

    describe("originalPrincipal", () => {
      const linear = {
        ...mockAccount,
        accountType: "MORTGAGE",
        mortgageType: "LINEAR",
        paymentAmount: null,
        paymentFrequency: "MONTHLY",
        paymentStartDate: "2024-01-01",
        amortizationMonths: 360,
        openingBalance: -260000,
        originalPrincipal: 260000,
        scheduledTransactionId: "sched-1",
      };

      it("writes it apart from the opening balance and reprices a LINEAR template, after the row it reads", async () => {
        // docs/specs/loan-installment-settlement.md section 14.3: c is the
        // amount originally borrowed over the payment count.
        mockQueryRunner.manager.findOne.mockResolvedValue({ ...linear });

        await service.update("user-1", "account-1", {
          originalPrincipal: 300000,
        });

        const saved = mockQueryRunner.manager.save.mock.calls[0][0];
        expect(saved).toMatchObject({
          originalPrincipal: 300000,
          openingBalance: -260000,
        });
        expect(constantLinearPrincipal(saved)).toBe(833.3333);
        expect(
          scheduledTransactionsService.repriceLoanTemplate,
        ).toHaveBeenCalledWith("sched-1");
        expect(
          mockQueryRunner.manager.save.mock.invocationCallOrder[0],
        ).toBeLessThan(
          scheduledTransactionsService.repriceLoanTemplate.mock
            .invocationCallOrder[0],
        );
      });

      it("leaves the template alone when the form resends the stored amount", async () => {
        mockQueryRunner.manager.findOne.mockResolvedValue({
          ...linear,
          originalPrincipal: "260000.0000",
        });

        await service.update("user-1", "account-1", {
          originalPrincipal: 260000,
        });

        expect(
          scheduledTransactionsService.repriceLoanTemplate,
        ).not.toHaveBeenCalled();
      });

      it("writes it on an annuity mortgage without repricing, which does not read it", async () => {
        mockQueryRunner.manager.findOne.mockResolvedValue({
          ...linear,
          mortgageType: "ANNUITY",
          paymentAmount: 1108.8584,
        });

        await service.update("user-1", "account-1", {
          originalPrincipal: 300000,
        });

        expect(
          mockQueryRunner.manager.save.mock.calls[0][0].originalPrincipal,
        ).toBe(300000);
        expect(
          scheduledTransactionsService.repriceLoanTemplate,
        ).not.toHaveBeenCalled();
      });

      it("clears it with null, and leaves it when the request omits it", async () => {
        mockQueryRunner.manager.findOne.mockResolvedValue({ ...linear });
        await service.update("user-1", "account-1", {
          originalPrincipal: null,
        });
        expect(
          mockQueryRunner.manager.save.mock.calls[0][0].originalPrincipal,
        ).toBeNull();

        mockQueryRunner.manager.save.mockClear();
        mockQueryRunner.manager.findOne.mockResolvedValue({ ...linear });
        await service.update("user-1", "account-1", { name: "Renamed" });
        expect(
          mockQueryRunner.manager.save.mock.calls[0][0].originalPrincipal,
        ).toBe(260000);
      });
    });

    it("refuses to move a mortgage to INTEREST_ONLY without an amortization, writing nothing", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: "MORTGAGE",
        mortgageType: "ANNUITY",
        paymentFrequency: "MONTHLY",
        paymentStartDate: "2024-01-01",
        amortizationMonths: null,
      });

      await expect(
        service.update("user-1", "account-1", {
          mortgageType: "INTEREST_ONLY",
        }),
      ).rejects.toThrow(/requires amortizationMonths/);
      expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
    });

    it("leaves the stored type alone when the request names none", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: "MORTGAGE",
        mortgageType: "CANADIAN_FIXED",
      });
      await service.update("user-1", "account-1", { name: "Renamed" });
      expect(mockQueryRunner.manager.save.mock.calls[0][0]).toMatchObject({
        mortgageType: "CANADIAN_FIXED",
      });
    });

    it("reads a null type as naming none, never writing null to the NOT NULL column", async () => {
      // `@IsOptional()` lets a null through validation; an API or MCP caller
      // sending one must not reach the column or the traits lookup with it.
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: "MORTGAGE",
        mortgageType: "CANADIAN_FIXED",
      });
      await service.update("user-1", "account-1", {
        mortgageType: null,
      } as never);
      expect(mockQueryRunner.manager.save.mock.calls[0][0]).toMatchObject({
        mortgageType: "CANADIAN_FIXED",
      });
    });

    it("resets the type to the default when an edit moves a mortgage to another type", async () => {
      // Every non-mortgage row carries the column default; a stale
      // CANADIAN_FIXED left on a LOAN would describe a mortgage it is not.
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: "MORTGAGE",
        mortgageType: "CANADIAN_FIXED",
      });
      await service.update("user-1", "account-1", {
        accountType: AccountType.LOAN,
      });
      expect(mockQueryRunner.manager.save.mock.calls[0][0]).toMatchObject({
        accountType: AccountType.LOAN,
        mortgageType: "ANNUITY",
      });
    });

    it("writes no requested type on an account that is not a mortgage", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: "LOAN",
        mortgageType: "ANNUITY",
      });
      await service.update("user-1", "account-1", {
        mortgageType: "CANADIAN_FIXED",
      });
      expect(mockQueryRunner.manager.save.mock.calls[0][0]).toMatchObject({
        mortgageType: "ANNUITY",
      });
    });

    it("updates amortizationMonths when provided", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: "MORTGAGE",
        amortizationMonths: 300,
      });

      await service.update("user-1", "account-1", { amortizationMonths: 360 });

      const saved = mockQueryRunner.manager.save.mock.calls[0][0];
      expect(saved.amortizationMonths).toBe(360);
    });

    it("updates overpaymentCategoryId when provided", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: "LOAN",
        overpaymentCategoryId: null,
      });

      await service.update("user-1", "account-1", {
        overpaymentCategoryId: "cat-overpay",
      });

      const saved = mockQueryRunner.manager.save.mock.calls[0][0];
      expect(saved.overpaymentCategoryId).toBe("cat-overpay");
    });

    it("clears overpaymentCategoryId when set to null", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: "LOAN",
        overpaymentCategoryId: "cat-overpay",
      });

      await service.update("user-1", "account-1", {
        overpaymentCategoryId: null,
      });

      const saved = mockQueryRunner.manager.save.mock.calls[0][0];
      expect(saved.overpaymentCategoryId).toBeNull();
    });

    it("updates overpaymentMemo when provided, trimming whitespace", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: "LOAN",
        overpaymentMemo: null,
      });

      await service.update("user-1", "account-1", {
        overpaymentMemo: "  Extra principal  ",
      });

      const saved = mockQueryRunner.manager.save.mock.calls[0][0];
      expect(saved.overpaymentMemo).toBe("Extra principal");
    });

    it("clears overpaymentMemo when set to null or blank", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: "LOAN",
        overpaymentMemo: "Extra principal",
      });

      await service.update("user-1", "account-1", {
        overpaymentMemo: "   ",
      });

      const saved = mockQueryRunner.manager.save.mock.calls[0][0];
      expect(saved.overpaymentMemo).toBeNull();
    });

    it("updates credit card statement date fields", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: "CREDIT_CARD",
        statementDueDay: null,
        statementSettlementDay: null,
      });

      await service.update("user-1", "account-1", {
        statementDueDay: 15,
        statementSettlementDay: 25,
      } as any);

      const saved = mockQueryRunner.manager.save.mock.calls[0][0];
      expect(saved.statementDueDay).toBe(15);
      expect(saved.statementSettlementDay).toBe(25);
    });

    it("updates only statementDueDay without affecting statementSettlementDay", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: "CREDIT_CARD",
        statementDueDay: 10,
        statementSettlementDay: 20,
      });

      await service.update("user-1", "account-1", {
        statementDueDay: 5,
      } as any);

      const saved = mockQueryRunner.manager.save.mock.calls[0][0];
      expect(saved.statementDueDay).toBe(5);
      expect(saved.statementSettlementDay).toBe(20);
    });

    it("ignores statement date fields when updating a non-credit-card account", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: "SAVINGS",
        statementDueDay: null,
        statementSettlementDay: null,
      });

      await service.update("user-1", "account-1", {
        statementDueDay: 15,
        statementSettlementDay: 25,
      } as any);

      const saved = mockQueryRunner.manager.save.mock.calls[0][0];
      expect(saved.statementDueDay).toBeNull();
      expect(saved.statementSettlementDay).toBeNull();
    });

    it("clears statement date fields when account type changes away from credit card", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: "CREDIT_CARD",
        statementDueDay: 15,
        statementSettlementDay: 25,
      });

      await service.update("user-1", "account-1", {
        accountType: AccountType.CHEQUING,
      } as any);

      const saved = mockQueryRunner.manager.save.mock.calls[0][0];
      expect(saved.statementDueDay).toBeNull();
      expect(saved.statementSettlementDay).toBeNull();
    });

    it("records action history with beforeData and afterData on update", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({ ...mockAccount });

      await service.update("user-1", "account-1", {
        name: "Updated Name",
      });

      expect(mockActionHistoryService.record).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({
          entityType: "account",
          entityId: "account-1",
          action: "update",
          beforeData: expect.objectContaining({ name: "Checking" }),
          description: expect.stringContaining("Updated Name"),
        }),
      );
    });

    describe("currency lock", () => {
      it("allows currency change when account has no transactions", async () => {
        mockQueryRunner.manager.findOne.mockResolvedValue({
          ...mockAccount,
          openingBalance: 0,
        });
        mockQueryRunner.manager.count.mockResolvedValue(0);

        await service.update("user-1", "account-1", { currencyCode: "CAD" });

        const saved = mockQueryRunner.manager.save.mock.calls[0][0];
        expect(saved.currencyCode).toBe("CAD");
        expect(mockDataSource.transaction).toHaveBeenCalled();
      });

      it("rejects currency change when account has regular transactions", async () => {
        mockQueryRunner.manager.findOne.mockResolvedValue({ ...mockAccount });
        mockQueryRunner.manager.count
          .mockResolvedValueOnce(3) // transactions
          .mockResolvedValueOnce(0); // investment transactions

        await expect(
          service.update("user-1", "account-1", { currencyCode: "CAD" }),
        ).rejects.toThrow(BadRequestException);
        expect(mockDataSource.transaction).toHaveBeenCalled();
        expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
      });

      it("rejects currency change when account has investment transactions", async () => {
        mockQueryRunner.manager.findOne.mockResolvedValue({ ...mockAccount });
        mockQueryRunner.manager.count
          .mockResolvedValueOnce(0) // transactions
          .mockResolvedValueOnce(2); // investment transactions

        await expect(
          service.update("user-1", "account-1", { currencyCode: "CAD" }),
        ).rejects.toThrow(BadRequestException);
        expect(mockDataSource.transaction).toHaveBeenCalled();
        expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
      });

      it("allows other field updates on accounts with transactions when currency is unchanged", async () => {
        mockQueryRunner.manager.findOne.mockResolvedValue({ ...mockAccount });
        mockQueryRunner.manager.count.mockResolvedValue(5);

        await service.update("user-1", "account-1", { name: "Renamed" });

        const saved = mockQueryRunner.manager.save.mock.calls[0][0];
        expect(saved.name).toBe("Renamed");
        expect(mockDataSource.transaction).toHaveBeenCalled();
      });

      it("allows passing the same currency on an account with transactions (no-op)", async () => {
        mockQueryRunner.manager.findOne.mockResolvedValue({ ...mockAccount });
        mockQueryRunner.manager.count.mockResolvedValue(5);

        await service.update("user-1", "account-1", {
          currencyCode: mockAccount.currencyCode,
        });

        expect(mockDataSource.transaction).toHaveBeenCalled();
      });
    });
  });

  describe("close", () => {
    it.each([
      ["2026-03-31T20:00:00Z", "Pacific/Auckland", "2026-04-01"],
      ["2026-04-01T03:00:00Z", "America/Los_Angeles", "2026-03-31"],
      ["2026-03-31T20:00:00Z", "UTC", "2026-03-31"],
    ])(
      "dates the closure by the user's day: %s in %s -> %s (#2365)",
      async (instant, timezone, expected) => {
        jest.useFakeTimers({ now: new Date(instant) });
        try {
          mockQueryRunner.manager.findOne.mockResolvedValue({
            ...mockAccount,
            currentBalance: 0,
          });

          const result = await requestContextStorage.run(
            { userId: "user-1", timezone },
            () => service.close("user-1", "account-1"),
          );

          expect(result.closedDate).toBe(expected);
        } finally {
          jest.useRealTimers();
        }
      },
    );

    it("closes account with zero balance", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        currentBalance: 0,
      });

      const result = await service.close("user-1", "account-1");

      expect(result.isClosed).toBe(true);
      expect(result.closedDate).toBeDefined();
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });

    it("refuses to close over a non-VOID row dated after today, writing nothing (A26-M12)", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        currentBalance: 0,
      });
      mockQueryRunner.manager.query.mockImplementation(async (sql: string) =>
        typeof sql === "string" && sql.includes("count(*)::int AS n")
          ? [{ n: 1 }]
          : [],
      );

      await expect(service.close("user-1", "account-1")).rejects.toThrow(
        "Cannot close an account with future-dated transactions",
      );
      const [sql, params] = mockQueryRunner.manager.query.mock.calls.find(
        ([q]: [string]) => q.includes("count(*)::int AS n"),
      );
      expect(sql).toContain(ledgerMovementPredicate(""));
      expect(sql).toContain("transaction_date > $3");
      expect(params[0]).toEqual(["account-1"]);
      expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
    });

    it("throws when account already closed", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        isClosed: true,
      });

      await expect(service.close("user-1", "account-1")).rejects.toThrow(
        "Account is already closed",
      );
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });

    it("closes an account that still has a balance, leaving the balance as it was", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        currentBalance: 500,
      });

      const result = await service.close("user-1", "account-1");

      expect(result.isClosed).toBe(true);
      expect(result.closedDate).toBeDefined();
      expect(Number(result.currentBalance)).toBe(500);
      expect(mockQueryRunner.manager.save).toHaveBeenCalledTimes(1);
    });

    it("closes an investment pair whose cash half still holds a balance", async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce({
          ...mockAccount,
          currentBalance: 250,
          accountType: AccountType.INVESTMENT,
          accountSubType: AccountSubType.INVESTMENT_CASH,
          linkedAccountId: "brokerage-1",
        })
        .mockResolvedValueOnce({
          id: "brokerage-1",
          isClosed: false,
          currentBalance: 0,
          userId: "user-1",
        });

      const result = await service.close("user-1", "account-1");

      expect(result.isClosed).toBe(true);
      expect(Number(result.currentBalance)).toBe(250);
      expect(mockQueryRunner.manager.save).toHaveBeenCalledTimes(2);
    });

    it("still refuses a non-zero balance account over a future-dated row (A26-M12)", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        currentBalance: 500,
      });
      mockQueryRunner.manager.query.mockImplementation(async (sql: string) =>
        typeof sql === "string" && sql.includes("count(*)::int AS n")
          ? [{ n: 2 }]
          : [],
      );

      await expect(service.close("user-1", "account-1")).rejects.toThrow(
        "Cannot close an account with future-dated transactions",
      );
      expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
    });

    it("throws NotFoundException when account not found", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue(null);

      await expect(service.close("user-1", "nonexistent")).rejects.toThrow(
        NotFoundException,
      );
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });

    it("also closes linked brokerage account for investment cash", async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce({
          ...mockAccount,
          currentBalance: 0,
          accountType: AccountType.INVESTMENT,
          accountSubType: AccountSubType.INVESTMENT_CASH,
          linkedAccountId: "brokerage-1",
        })
        .mockResolvedValueOnce({
          id: "brokerage-1",
          isClosed: false,
          currentBalance: 0,
          userId: "user-1",
        });

      await service.close("user-1", "account-1");

      expect(mockQueryRunner.manager.save).toHaveBeenCalledTimes(2);
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });
  });

  describe("reopen", () => {
    it("reopens a closed account", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        isClosed: true,
        closedDate: new Date(),
      });

      const result = await service.reopen("user-1", "account-1");

      expect(result.isClosed).toBe(false);
      expect(result.closedDate).toBeNull();
    });

    it("throws when account is not closed", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue(mockAccount);

      await expect(service.reopen("user-1", "account-1")).rejects.toThrow(
        "Account is not closed",
      );
    });
  });

  describe("getBalance", () => {
    it("returns current balance", async () => {
      accountsRepository.findOne.mockResolvedValue(mockAccount);

      const result = await service.getBalance("user-1", "account-1");

      expect(result).toEqual({ balance: 1500 });
    });
  });

  describe("delete", () => {
    it("deletes account with no transactions", async () => {
      accountsRepository.findOne.mockResolvedValue({ ...mockAccount });
      transactionRepository.count.mockResolvedValue(0);
      investmentTxRepository.count.mockResolvedValue(0);

      await service.delete("user-1", "account-1");

      expect(mockQueryRunner.manager.remove).toHaveBeenCalled();
    });

    /** Answers each reference count by a fragment of its SQL. */
    const answerCounts = (counts: Record<string, number>) =>
      mockQueryRunner.query.mockImplementation(async (sql: string) => {
        const hit = Object.entries(counts).find(([needle]) =>
          String(sql).includes(needle),
        );
        return hit ? [{ count: hit[1] }] : [];
      });

    it("refuses with one 409 naming every kind of row that uses the account", async () => {
      accountsRepository.findOne.mockResolvedValue(mockAccount);
      answerCounts({
        "FROM transactions WHERE": 5,
        "FROM investment_transactions WHERE user_id = $1 AND account_id": 2,
      });

      const error = await service.delete("user-1", "account-1").catch((e) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect(error.getResponse()).toMatchObject({
        errorCode: "RECORD_IN_USE",
        errors: [
          { kind: "transactions", count: 5 },
          { kind: "investmentTransactions", count: 2 },
        ],
      });
      expect(error.message).toContain("transactions (5)");
      expect(mockQueryRunner.manager.remove).not.toHaveBeenCalled();
      expect(mockActionHistoryService.record).not.toHaveBeenCalled();
    });

    it("unlinks paired investment account before deletion", async () => {
      accountsRepository.findOne.mockResolvedValueOnce({
        ...mockAccount,
        linkedAccountId: "brokerage-1",
      });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({
        id: "brokerage-1",
        linkedAccountId: "account-1",
      });
      transactionRepository.count.mockResolvedValue(0);
      investmentTxRepository.count.mockResolvedValue(0);

      await service.delete("user-1", "account-1");

      expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ userId: "user-1" }),
        { linkedAccountId: null },
      );
      expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
    });

    it("refuses an account a scheduled transaction names, before anything is removed (#2028)", async () => {
      accountsRepository.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: AccountType.LOAN,
        scheduledTransactionId: "sched-tx-loan",
      });
      mockQueryRunner.query.mockImplementation(async (sql: string) =>
        typeof sql === "string" &&
        sql.includes("COUNT(DISTINCT refs.schedule_id)")
          ? [{ accountId: "account-1", cnt: "2" }]
          : [],
      );

      await expect(service.delete("user-1", "account-1")).rejects.toThrow(
        "scheduledTransactions (2)",
      );

      // The loan's own schedule is removed only after the refusal could fire.
      expect(
        scheduledTransactionsService.removeWithoutHistory,
      ).not.toHaveBeenCalled();
      expect(scheduledTransactionsService.recordRemoved).not.toHaveBeenCalled();
      expect(mockQueryRunner.manager.remove).not.toHaveBeenCalled();
      expect(mockActionHistoryService.record).not.toHaveBeenCalled();
    });

    it("counts the schedules under the account lock, once (#2028)", async () => {
      accountsRepository.findOne.mockResolvedValue({ ...mockAccount });
      mockQueryRunner.query.mockImplementation(async (sql: string) =>
        typeof sql === "string" &&
        sql.includes("COUNT(DISTINCT refs.schedule_id)")
          ? [{ accountId: "account-1", cnt: 1 }]
          : [],
      );

      await expect(service.delete("user-1", "account-1")).rejects.toThrow(
        ConflictException,
      );

      const calls = mockQueryRunner.query.mock.calls.map(
        ([sql]: [string]) => sql,
      );
      const lockCall = calls.findIndex(
        (sql: string) =>
          sql.includes("FROM accounts") && sql.includes("FOR UPDATE"),
      );
      const countCall = calls.findIndex((sql: string) =>
        sql.includes("COUNT(DISTINCT refs.schedule_id)"),
      );
      expect(lockCall).toBeGreaterThanOrEqual(0);
      expect(countCall).toBeGreaterThan(lockCall);
      expect(
        calls.filter((sql: string) =>
          sql.includes("COUNT(DISTINCT refs.schedule_id)"),
        ),
      ).toHaveLength(1);
      expect(mockQueryRunner.manager.remove).not.toHaveBeenCalled();
    });

    it("counts under the account lock inside the deleting transaction (A26-M19)", async () => {
      accountsRepository.findOne.mockResolvedValue({ ...mockAccount });
      // A sync committed a row before the lock was granted.
      answerCounts({ "FROM transactions WHERE": 1 });

      await expect(service.delete("user-1", "account-1")).rejects.toThrow(
        "transactions (1)",
      );

      const calls: [string][] = mockQueryRunner.manager.query.mock.calls;
      const lockCall = calls.findIndex(
        ([sql]) =>
          typeof sql === "string" &&
          sql.includes("FROM accounts") &&
          sql.includes("FOR UPDATE"),
      );
      const countCall = calls.findIndex(([sql]) =>
        String(sql).includes("FROM transactions WHERE"),
      );
      expect(lockCall).toBeGreaterThanOrEqual(0);
      expect(countCall).toBeGreaterThan(lockCall);
      expect(mockQueryRunner.manager.remove).not.toHaveBeenCalled();
    });

    it("records action history on delete", async () => {
      accountsRepository.findOne.mockResolvedValue({ ...mockAccount });
      transactionRepository.count.mockResolvedValue(0);
      investmentTxRepository.count.mockResolvedValue(0);

      await service.delete("user-1", "account-1");

      expect(mockActionHistoryService.record).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({
          entityType: "account",
          entityId: "account-1",
          action: "delete",
          beforeData: expect.objectContaining({ name: "Checking" }),
          description: expect.stringContaining("Checking"),
        }),
      );
    });

    it("records the retirement plan memberships its cascade removes, read under the account lock and before the remove", async () => {
      accountsRepository.findOne.mockResolvedValue({ ...mockAccount });
      const membership = {
        id: "rpa-1",
        planId: "plan-1",
        validFrom: "2020-01-01",
        validTo: null,
      };
      mockQueryRunner.query.mockImplementation(async (sql: string) =>
        String(sql).includes("FROM retirement_plan_accounts")
          ? [membership]
          : [],
      );

      await service.delete("user-1", "account-1");

      const calls: [string, unknown[]][] = mockQueryRunner.query.mock.calls;
      const lockCall = calls.findIndex(
        ([sql]) =>
          String(sql).includes("FROM accounts") &&
          String(sql).includes("FOR UPDATE"),
      );
      const read = calls.findIndex(([sql]) =>
        String(sql).includes("FROM retirement_plan_accounts"),
      );
      expect(calls[read][0]).toContain("FOR UPDATE");
      expect(calls[read][1]).toEqual(["user-1", "account-1"]);
      expect(read).toBeGreaterThan(lockCall);
      expect(mockQueryRunner.query.mock.invocationCallOrder[read]).toBeLessThan(
        mockQueryRunner.manager.remove.mock.invocationCallOrder[0],
      );
      expect(mockActionHistoryService.record).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({
          action: "delete",
          beforeData: expect.objectContaining({
            retirementPlanAccounts: [membership],
          }),
        }),
      );
    });

    it("records no membership list for an account in no plan", async () => {
      accountsRepository.findOne.mockResolvedValue({ ...mockAccount });
      mockQueryRunner.query.mockResolvedValue([]);

      await service.delete("user-1", "account-1");

      const [, entry] = mockActionHistoryService.record.mock.calls[0];
      expect(entry.beforeData).not.toHaveProperty("retirementPlanAccounts");
    });
  });

  describe("findAll", () => {
    it("stays strictly owner-scoped -- AI/MCP listings exclude joint accounts (N2)", async () => {
      // The joint-account union happens only in the HTTP controller. Every
      // other consumer of findAll -- AI tools, MCP, internal summaries --
      // deliberately sees own accounts only (joint-accounts spec, N2 scope
      // cut). This pins the predicate so a widened findAll fails loudly.
      const where = jest.fn().mockReturnThis();
      const getMany = jest.fn().mockResolvedValue([]);
      accountsRepository.createQueryBuilder.mockReturnValue({
        where,
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany,
      });

      await service.findAll("user-1");

      expect(where).toHaveBeenCalledWith("account.userId = :userId", {
        userId: "user-1",
      });
    });

    it("returns accounts with canDelete computed", async () => {
      const getMany = jest.fn().mockResolvedValue([mockAccount]);
      accountsRepository.createQueryBuilder.mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany,
      });

      const result = await service.findAll("user-1");

      expect(result).toHaveLength(1);
      expect(result[0]).toHaveProperty("canDelete");
    });

    it("marks an account a scheduled transaction names as not deletable (#2028)", async () => {
      const getMany = jest
        .fn()
        .mockResolvedValue([mockAccount, { ...mockAccount, id: "account-2" }]);
      accountsRepository.createQueryBuilder.mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany,
      });
      mockQueryRunner.query.mockImplementation(async (sql: string) =>
        typeof sql === "string" &&
        sql.includes("COUNT(DISTINCT refs.schedule_id)")
          ? [{ accountId: "account-1", cnt: "2" }]
          : [],
      );

      const result = await service.findAll("user-1");

      expect(result.find((a) => a.id === "account-1")?.canDelete).toBe(false);
      expect(result.find((a) => a.id === "account-2")?.canDelete).toBe(true);
    });

    it("returns the date each account was last reconciled to, null when never", async () => {
      const getMany = jest
        .fn()
        .mockResolvedValue([mockAccount, { ...mockAccount, id: "account-2" }]);
      accountsRepository.createQueryBuilder.mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany,
      });
      mockQueryRunner.query.mockImplementation(async (sql: string) =>
        sql.includes('as "lastReconciledDate"')
          ? [{ accountId: mockAccount.id, lastReconciledDate: "2026-09-15" }]
          : [],
      );

      const result = await service.findAll("user-1");

      expect(result.map((a) => a.lastReconciledDate)).toEqual([
        "2026-09-15",
        null,
      ]);
      const [sql, params] = (
        mockQueryRunner.query.mock.calls as unknown[][]
      ).find(([q]) => String(q).includes('as "lastReconciledDate"'))!;
      // The statement date a reconcile stamped, falling back to the row's
      // own date for one reconciled without it; split children never count.
      expect(sql).toContain(
        "MAX(COALESCE(t.reconciled_date, t.transaction_date))",
      );
      expect(sql).toContain(ledgerMovementPredicate());
      expect(params).toEqual([
        [mockAccount.id, "account-2"],
        TransactionStatus.RECONCILED,
      ]);
    });

    it("counts each account's unreconciled and cleared rows, zero when none", async () => {
      const getMany = jest
        .fn()
        .mockResolvedValue([mockAccount, { ...mockAccount, id: "account-2" }]);
      accountsRepository.createQueryBuilder.mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany,
      });
      mockQueryRunner.query.mockImplementation(async (sql: string) =>
        sql.includes('as "unreconciledCount"')
          ? [{ accountId: mockAccount.id, unreconciledCount: "7" }]
          : [],
      );

      const result = await service.findAll("user-1");

      expect(result.map((a) => a.unreconciledCount)).toEqual([7, 0]);
      const [sql, params] = (
        mockQueryRunner.query.mock.calls as unknown[][]
      ).find(([q]) => String(q).includes('as "unreconciledCount"'))!;
      // The rows the reconcile screen lists: top-level only, any date.
      expect(sql).toContain("COUNT(t.id)");
      expect(sql).toContain(ledgerMovementPredicate());
      expect(sql).not.toContain("transaction_date");
      expect(params).toEqual([
        [mockAccount.id, "account-2"],
        [TransactionStatus.UNRECONCILED, TransactionStatus.CLEARED],
      ]);
    });

    it("counts each account's provisional legs inside its current balance (design P5)", async () => {
      const getMany = jest
        .fn()
        .mockResolvedValue([mockAccount, { ...mockAccount, id: "account-2" }]);
      accountsRepository.createQueryBuilder.mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany,
      });
      const today = todayYMD();
      mockQueryRunner.query.mockImplementation(
        async (sql: string, params: unknown[]) =>
          isProvisionalCountQuery(sql)
            ? provisionalCountRows(
                [
                  { account_id: mockAccount.id, transaction_date: today },
                  // After today: in futureTransactionsSum, not in the
                  // balance the count speaks for.
                  {
                    account_id: mockAccount.id,
                    transaction_date: "9999-12-31",
                  },
                ],
                params,
              )
            : [],
      );

      const result = await service.findAll("user-1");

      expect(result.map((a) => a.provisionalCount)).toEqual([1, 0]);
      const [, params] = (mockQueryRunner.query.mock.calls as unknown[][]).find(
        ([q]) => isProvisionalCountQuery(String(q)),
      )!;
      expect(params).toEqual([[mockAccount.id, "account-2"], [today], null]);
    });

    it("returns empty array when no accounts", async () => {
      const getMany = jest.fn().mockResolvedValue([]);
      accountsRepository.createQueryBuilder.mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany,
      });

      const result = await service.findAll("user-1");

      expect(result).toHaveLength(0);
    });
  });

  describe("getSummary", () => {
    it("returns account summary by type", async () => {
      accountsRepository.find.mockResolvedValue([
        { ...mockAccount, currentBalance: 1000 },
        {
          ...mockAccount,
          id: "account-2",
          accountType: AccountType.CREDIT_CARD,
          currentBalance: -500,
        },
      ]);

      const result = await service.getSummary("user-1");

      expect(result).toBeDefined();
    });

    it("sums a closed account that still holds a balance, but counts only open accounts", async () => {
      jest.spyOn(service, "findAll").mockResolvedValue([
        { ...mockAccount, id: "open", currentBalance: 1000, isClosed: false },
        {
          ...mockAccount,
          id: "closed-with-balance",
          currentBalance: 250,
          isClosed: true,
        },
        {
          ...mockAccount,
          id: "closed-empty",
          currentBalance: 0,
          isClosed: true,
        },
      ] as never);

      const result = await service.getSummary("user-1");

      expect(result.totalBalance).toBe(1250);
      expect(result.totalAccounts).toBe(1);
    });
  });

  describe("findByIds", () => {
    it("returns accounts matching provided IDs for the user", async () => {
      const accounts = [
        { id: "acc-1", userId: "user-1" },
        { id: "acc-2", userId: "user-1" },
      ];
      accountsRepository.find.mockResolvedValue(accounts);

      const result = await service.findByIds("user-1", ["acc-1", "acc-2"]);

      expect(accountsRepository.find).toHaveBeenCalledWith({
        where: { id: expect.anything(), userId: "user-1" },
      });
      expect(result).toHaveLength(2);
    });

    it("returns empty array when no IDs provided", async () => {
      const result = await service.findByIds("user-1", []);

      expect(accountsRepository.find).not.toHaveBeenCalled();
      expect(result).toEqual([]);
    });

    it("silently skips IDs that do not belong to user", async () => {
      accountsRepository.find.mockResolvedValue([
        { id: "acc-1", userId: "user-1" },
      ]);

      const result = await service.findByIds("user-1", [
        "acc-1",
        "acc-other-user",
      ]);

      expect(result).toHaveLength(1);
    });
  });

  describe("resetBrokerageBalances", () => {
    it("resets all brokerage account balances to 0", async () => {
      accountsRepository.update.mockResolvedValue({ affected: 2 });

      const result = await service.resetBrokerageBalances("user-1");

      expect(result).toBe(2);
      expect(accountsRepository.update).toHaveBeenCalledWith(
        {
          userId: "user-1",
          accountType: AccountType.INVESTMENT,
          accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
        },
        { currentBalance: 0 },
      );
    });

    it("returns 0 when no brokerage accounts", async () => {
      accountsRepository.update.mockResolvedValue({ affected: 0 });

      const result = await service.resetBrokerageBalances("user-1");

      expect(result).toBe(0);
    });
  });

  describe("createInvestmentAccountPair", () => {
    it.each([
      ["overpaymentPayeeId", "payee"],
      ["overpaymentCategoryId", "category"],
    ] as const)(
      "refuses a foreign %s before creating either half",
      async (field, kind) => {
        (kind === "payee"
          ? payeesRepository
          : categoriesRepository
        ).count.mockResolvedValue(0);

        await expect(
          service.createInvestmentAccountPair("user-1", {
            name: "My Investment",
            accountType: AccountType.INVESTMENT,
            currencyCode: "USD",
            openingBalance: 5000,
            [field]: "foreign",
          } as any),
        ).rejects.toThrow(NotFoundException);
        expect(accountsRepository.create).not.toHaveBeenCalled();
        expect(accountsRepository.save).not.toHaveBeenCalled();
      },
    );

    it("creates cash and brokerage accounts linked together", async () => {
      let saveCallCount = 0;
      accountsRepository.save.mockImplementation((data) => {
        saveCallCount++;
        if (saveCallCount === 1) {
          // TypeORM save mutates in-place and returns the entity
          data.id = "cash-account-1";
          return data;
        }
        if (saveCallCount === 2) {
          data.id = "brokerage-account-1";
          return data;
        }
        return data;
      });

      const result = await service.createInvestmentAccountPair("user-1", {
        name: "My Investment",
        accountType: AccountType.INVESTMENT,
        currencyCode: "USD",
        openingBalance: 5000,
      } as any);

      expect(result.cashAccount).toBeDefined();
      expect(result.brokerageAccount).toBeDefined();

      // First create call should be cash account
      const cashCreate = accountsRepository.create.mock.calls[0][0];
      expect(cashCreate.name).toBe("My Investment - Cash");
      expect(cashCreate.accountSubType).toBe(AccountSubType.INVESTMENT_CASH);
      expect(cashCreate.openingBalance).toBe(5000);
      expect(cashCreate.currentBalance).toBe(5000);
      expect(cashCreate.userId).toBe("user-1");

      // Second create call should be brokerage account
      const brokerageCreate = accountsRepository.create.mock.calls[1][0];
      expect(brokerageCreate.name).toBe("My Investment - Brokerage");
      expect(brokerageCreate.accountSubType).toBe(
        AccountSubType.INVESTMENT_BROKERAGE,
      );
      expect(brokerageCreate.openingBalance).toBe(0);
      expect(brokerageCreate.currentBalance).toBe(0);
      // Linked to cash account via id assigned during save
      expect(brokerageCreate.linkedAccountId).toBe("cash-account-1");

      // Three saves: cash, brokerage, cash again (to set linkedAccountId)
      expect(accountsRepository.save).toHaveBeenCalledTimes(3);

      // Third save updates cash account with link back to brokerage
      expect(result.cashAccount.linkedAccountId).toBe("brokerage-account-1");

      // Verify transactional behavior
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });

    it("defaults opening balance to 0 when not provided", async () => {
      accountsRepository.save.mockImplementation((data) => ({
        ...data,
        id: data.id || "gen-id",
      }));

      await service.createInvestmentAccountPair("user-1", {
        name: "Zero Balance Investment",
        accountType: AccountType.INVESTMENT,
        currencyCode: "CAD",
      } as any);

      const cashCreate = accountsRepository.create.mock.calls[0][0];
      expect(cashCreate.openingBalance).toBe(0);
      expect(cashCreate.currentBalance).toBe(0);
    });

    it("localizes the cash and brokerage suffixes to the request locale", async () => {
      const localized: Record<string, string> = {
        "common.accountSuffix.cash": "Bargeld",
        "common.accountSuffix.brokerage": "Depot",
      };
      jest.spyOn(I18nContext, "current").mockReturnValue({
        t: (key: string) => localized[key] ?? key,
      } as never);

      accountsRepository.save.mockImplementation((data) => ({
        ...data,
        id: data.id || "gen-id",
      }));

      await service.createInvestmentAccountPair("user-1", {
        name: "Depotkonto",
        accountType: AccountType.INVESTMENT,
        currencyCode: "EUR",
      } as any);

      const cashCreate = accountsRepository.create.mock.calls[0][0];
      const brokerageCreate = accountsRepository.create.mock.calls[1][0];
      expect(cashCreate.name).toBe("Depotkonto - Bargeld");
      expect(brokerageCreate.name).toBe("Depotkonto - Depot");
    });
  });

  describe("create - investment pair delegation", () => {
    it("delegates to createInvestmentAccountPair when INVESTMENT with createInvestmentPair", async () => {
      let saveCallCount = 0;
      accountsRepository.save.mockImplementation((data) => {
        saveCallCount++;
        return { ...data, id: `account-${saveCallCount}` };
      });
      accountsRepository.create.mockImplementation((data) => ({ ...data }));

      const result = await service.create("user-1", {
        name: "My Portfolio",
        accountType: AccountType.INVESTMENT,
        currencyCode: "USD",
        openingBalance: 1000,
        createInvestmentPair: true,
      } as any);

      // Should return the pair object
      expect(result).toHaveProperty("cashAccount");
      expect(result).toHaveProperty("brokerageAccount");
    });

    it("creates regular account when INVESTMENT without createInvestmentPair", async () => {
      const result = await service.create("user-1", {
        name: "Regular Investment",
        accountType: AccountType.INVESTMENT,
        currencyCode: "USD",
        openingBalance: 500,
      } as any);

      // Should return a single account, not a pair
      expect(result).not.toHaveProperty("cashAccount");
      expect(result).toHaveProperty("id");
    });
  });

  describe("create - loan delegation", () => {
    it("delegates to createLoanAccount when LOAN with all loan fields", async () => {
      accountsRepository.findOne.mockResolvedValue({
        ...mockAccount,
        id: "source-1",
      });
      accountsRepository.create.mockImplementation((data) => ({
        ...data,
        id: "loan-1",
      }));
      accountsRepository.save.mockImplementation((data) => data);

      const result = await service.create("user-1", {
        name: "Car Loan",
        accountType: AccountType.LOAN,
        currencyCode: "USD",
        openingBalance: 20000,
        paymentAmount: 500,
        paymentFrequency: "MONTHLY",
        paymentStartDate: "2025-01-01",
        sourceAccountId: "source-1",
        interestRate: 5.5,
        institution: "Bank of Test",
        interestCategoryId: "interest-cat-1",
      } as any);

      // Should have created the account with negative balance (liability)
      const createCall = accountsRepository.create.mock.calls[0][0];
      expect(createCall.openingBalance).toBe(-20000);
      expect(createCall.currentBalance).toBe(-20000);
      expect(createCall.interestRate).toBe(5.5);
      expect(createCall.institution).toBe("Bank of Test");
      expect(result).toHaveProperty("id");
    });
  });

  describe("create - mortgage delegation", () => {
    it("delegates to createMortgageAccount when MORTGAGE with required mortgage fields", async () => {
      accountsRepository.findOne.mockResolvedValue({
        ...mockAccount,
        id: "source-1",
      });
      accountsRepository.create.mockImplementation((data) => ({
        ...data,
        id: "mortgage-1",
      }));
      accountsRepository.save.mockImplementation((data) => data);

      const result = await service.create("user-1", {
        name: "Home Mortgage",
        accountType: AccountType.MORTGAGE,
        currencyCode: "USD",
        openingBalance: 300000,
        mortgagePaymentFrequency: "MONTHLY",
        paymentStartDate: "2025-01-01",
        sourceAccountId: "source-1",
        amortizationMonths: 300,
        interestRate: 4.5,
        institution: "Mortgage Bank",
        interestCategoryId: "interest-cat-1",
      } as any);

      const createCall = accountsRepository.create.mock.calls[0][0];
      expect(createCall.openingBalance).toBe(-300000);
      expect(createCall.currentBalance).toBe(-300000);
      expect(createCall.amortizationMonths).toBe(300);
      expect(result).toHaveProperty("id");
    });
  });

  describe("createLoanAccount", () => {
    const baseLoanDto = {
      name: "Personal Loan",
      accountType: AccountType.LOAN,
      currencyCode: "USD",
      openingBalance: 10000,
      paymentAmount: 250,
      paymentFrequency: "MONTHLY",
      paymentStartDate: "2025-03-01",
      sourceAccountId: "source-1",
      interestRate: 6.0,
      institution: "Test Bank",
      interestCategoryId: "interest-cat-1",
    };

    beforeEach(() => {
      accountsRepository.findOne.mockResolvedValue({
        ...mockAccount,
        id: "source-1",
      });
      accountsRepository.create.mockImplementation((data) => ({
        ...data,
        id: "loan-account-1",
        name: data.name || "Personal Loan",
      }));
      accountsRepository.save.mockImplementation((data) => data);
    });

    it.each([
      ["overpaymentPayeeId", "payee"],
      ["overpaymentCategoryId", "category"],
    ] as const)(
      "refuses a foreign %s before the account is written",
      async (field, kind) => {
        (kind === "payee"
          ? payeesRepository
          : categoriesRepository
        ).count.mockResolvedValue(0);

        await expect(
          service.createLoanAccount("user-1", {
            ...baseLoanDto,
            [field]: "foreign",
          } as any),
        ).rejects.toThrow(NotFoundException);
        expect(accountsRepository.create).not.toHaveBeenCalled();
        expect(accountsRepository.save).not.toHaveBeenCalled();
      },
    );

    it("refuses a loan in a CRYPTO currency before the account is written (INV-CRYPTO-001)", async () => {
      // The payment account is in BTC too, so the source-currency check passes
      // and the kind check is the one that refuses.
      accountsRepository.findOne.mockResolvedValue({
        ...mockAccount,
        id: "source-1",
        currencyCode: "BTC",
      });
      await expect(
        service.createLoanAccount("user-1", {
          ...baseLoanDto,
          currencyCode: "BTC",
        } as any),
      ).rejects.toThrow(/BTC is a CRYPTO currency, which a LOAN account/);
      expect(accountsRepository.save).not.toHaveBeenCalled();
    });

    it("throws BadRequestException when paymentAmount is missing", async () => {
      await expect(
        service.createLoanAccount("user-1", {
          ...baseLoanDto,
          paymentAmount: undefined,
        } as any),
      ).rejects.toThrow(BadRequestException);
    });

    it("throws BadRequestException when paymentFrequency is missing", async () => {
      await expect(
        service.createLoanAccount("user-1", {
          ...baseLoanDto,
          paymentFrequency: undefined,
        } as any),
      ).rejects.toThrow(BadRequestException);
    });

    it("throws BadRequestException when paymentStartDate is missing", async () => {
      await expect(
        service.createLoanAccount("user-1", {
          ...baseLoanDto,
          paymentStartDate: undefined,
        } as any),
      ).rejects.toThrow(BadRequestException);
    });

    it("throws BadRequestException when sourceAccountId is missing", async () => {
      await expect(
        service.createLoanAccount("user-1", {
          ...baseLoanDto,
          sourceAccountId: undefined,
        } as any),
      ).rejects.toThrow(BadRequestException);
    });

    it("throws BadRequestException when interestRate is missing", async () => {
      await expect(
        service.createLoanAccount("user-1", {
          ...baseLoanDto,
          interestRate: undefined,
        } as any),
      ).rejects.toThrow("Loan accounts require an interest rate");
    });

    it("throws BadRequestException when institution is missing", async () => {
      await expect(
        service.createLoanAccount("user-1", {
          ...baseLoanDto,
          institution: undefined,
        } as any),
      ).rejects.toThrow("Loan accounts require an institution name");
    });

    it("verifies source account belongs to user", async () => {
      accountsRepository.findOne.mockResolvedValue(null);

      await expect(
        service.createLoanAccount("user-1", baseLoanDto as any),
      ).rejects.toThrow(NotFoundException);
    });

    it("refuses a loan without an interest category, writing nothing", async () => {
      const { interestCategoryId: _omit, ...withoutCategory } = baseLoanDto;
      await expect(
        service.createLoanAccount("user-1", withoutCategory as any),
      ).rejects.toThrow(BadRequestException);
      expect(accountsRepository.create).not.toHaveBeenCalled();
    });

    it("uses provided interestCategoryId when given", async () => {
      await service.createLoanAccount("user-1", {
        ...baseLoanDto,
        interestCategoryId: "custom-cat-1",
      } as any);

      expect(categoriesRepository.findOne).toHaveBeenCalledWith({
        where: { id: "custom-cat-1", userId: "user-1" },
      });
      const createCall = accountsRepository.create.mock.calls[0][0];
      expect(createCall.interestCategoryId).toBe("custom-cat-1");
    });

    it("stores loan balance as negative (liability)", async () => {
      await service.createLoanAccount("user-1", baseLoanDto as any);

      const createCall = accountsRepository.create.mock.calls[0][0];
      expect(createCall.openingBalance).toBe(-10000);
      expect(createCall.currentBalance).toBe(-10000);
    });

    it("creates a scheduled transaction for loan payments", async () => {
      await service.createLoanAccount("user-1", baseLoanDto as any);

      expect(
        scheduledTransactionsService.createWithoutHistory,
      ).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({
          accountId: "source-1",
          name: expect.stringContaining("Loan Payment"),
          payeeName: "Test Bank",
          amount: -250,
          currencyCode: "USD",
          frequency: "MONTHLY",
          isActive: true,
          autoPost: false,
          splits: expect.arrayContaining([
            expect.objectContaining({ memo: "Principal" }),
            expect.objectContaining({ memo: "Interest" }),
          ]),
        }),
      );
    });

    it("updates account with scheduled transaction reference", async () => {
      const result = await service.createLoanAccount(
        "user-1",
        baseLoanDto as any,
      );

      expect(result.scheduledTransactionId).toBe("sched-tx-1");
      // save called twice: once for account creation, once for scheduledTransactionId update
      expect(accountsRepository.save).toHaveBeenCalledTimes(2);
    });

    it("handles negative openingBalance by taking absolute value", async () => {
      await service.createLoanAccount("user-1", {
        ...baseLoanDto,
        openingBalance: -15000,
      } as any);

      const createCall = accountsRepository.create.mock.calls[0][0];
      expect(createCall.openingBalance).toBe(-15000);
      expect(createCall.currentBalance).toBe(-15000);
    });
  });

  describe("createMortgageAccount", () => {
    const baseMortgageDto = {
      name: "Home Mortgage",
      accountType: AccountType.MORTGAGE,
      currencyCode: "CAD",
      openingBalance: 400000,
      mortgagePaymentFrequency: "MONTHLY",
      paymentStartDate: "2025-01-01",
      sourceAccountId: "source-1",
      amortizationMonths: 300,
      interestRate: 5.0,
      institution: "Big Bank",
      interestCategoryId: "interest-cat-1",
    };

    beforeEach(() => {
      accountsRepository.findOne.mockResolvedValue({
        ...mockAccount,
        id: "source-1",
        // The payment account is in the mortgage's currency (A26-S15-10).
        currencyCode: "CAD",
      });
      accountsRepository.create.mockImplementation((data) => ({
        ...data,
        id: "mortgage-1",
        name: data.name || "Home Mortgage",
      }));
      accountsRepository.save.mockImplementation((data) => data);
    });

    it.each([
      ["overpaymentPayeeId", "payee"],
      ["overpaymentCategoryId", "category"],
    ] as const)(
      "refuses a foreign %s before the account is written",
      async (field, kind) => {
        (kind === "payee"
          ? payeesRepository
          : categoriesRepository
        ).count.mockResolvedValue(0);

        await expect(
          service.createMortgageAccount("user-1", {
            ...baseMortgageDto,
            [field]: "foreign",
          } as any),
        ).rejects.toThrow(NotFoundException);
        expect(accountsRepository.create).not.toHaveBeenCalled();
        expect(accountsRepository.save).not.toHaveBeenCalled();
      },
    );

    it("throws BadRequestException when mortgagePaymentFrequency is missing", async () => {
      await expect(
        service.createMortgageAccount("user-1", {
          ...baseMortgageDto,
          mortgagePaymentFrequency: undefined,
        } as any),
      ).rejects.toThrow(BadRequestException);
    });

    it("throws BadRequestException when paymentStartDate is missing", async () => {
      await expect(
        service.createMortgageAccount("user-1", {
          ...baseMortgageDto,
          paymentStartDate: undefined,
        } as any),
      ).rejects.toThrow(BadRequestException);
    });

    it("throws BadRequestException when sourceAccountId is missing", async () => {
      await expect(
        service.createMortgageAccount("user-1", {
          ...baseMortgageDto,
          sourceAccountId: undefined,
        } as any),
      ).rejects.toThrow(BadRequestException);
    });

    it("throws BadRequestException when amortizationMonths is missing", async () => {
      await expect(
        service.createMortgageAccount("user-1", {
          ...baseMortgageDto,
          amortizationMonths: undefined,
        } as any),
      ).rejects.toThrow(BadRequestException);
    });

    it("throws BadRequestException when interestRate is missing", async () => {
      await expect(
        service.createMortgageAccount("user-1", {
          ...baseMortgageDto,
          interestRate: undefined,
        } as any),
      ).rejects.toThrow("Mortgage accounts require an interest rate");
    });

    it("throws BadRequestException when institution is missing", async () => {
      await expect(
        service.createMortgageAccount("user-1", {
          ...baseMortgageDto,
          institution: undefined,
        } as any),
      ).rejects.toThrow("Mortgage accounts require an institution name");
    });

    it("verifies source account belongs to user", async () => {
      accountsRepository.findOne.mockResolvedValue(null);

      await expect(
        service.createMortgageAccount("user-1", baseMortgageDto as any),
      ).rejects.toThrow(NotFoundException);
    });

    it("refuses a mortgage without an interest category, writing nothing", async () => {
      const { interestCategoryId: _omit, ...withoutCategory } = baseMortgageDto;
      await expect(
        service.createMortgageAccount("user-1", withoutCategory as any),
      ).rejects.toThrow(BadRequestException);
      expect(accountsRepository.create).not.toHaveBeenCalled();
    });

    it("uses provided interestCategoryId when given", async () => {
      await service.createMortgageAccount("user-1", {
        ...baseMortgageDto,
        interestCategoryId: "custom-interest-cat",
      } as any);

      const createCall = accountsRepository.create.mock.calls[0][0];
      expect(createCall.interestCategoryId).toBe("custom-interest-cat");
    });

    it("stores mortgage balance as negative (liability)", async () => {
      await service.createMortgageAccount("user-1", baseMortgageDto as any);

      const createCall = accountsRepository.create.mock.calls[0][0];
      expect(createCall.openingBalance).toBe(-400000);
      expect(createCall.currentBalance).toBe(-400000);
    });

    it("sets mortgage-specific fields on the account", async () => {
      await service.createMortgageAccount("user-1", {
        ...baseMortgageDto,
        mortgageType: "CANADIAN_FIXED",
        termMonths: 60,
      } as any);

      const createCall = accountsRepository.create.mock.calls[0][0];
      expect(createCall.mortgageType).toBe("CANADIAN_FIXED");
      expect(createCall.termMonths).toBe(60);
      expect(createCall.amortizationMonths).toBe(300);
      expect(createCall.originalPrincipal).toBe(400000);
    });

    it("stores ANNUITY when the request names no type", async () => {
      await service.createMortgageAccount("user-1", baseMortgageDto as any);

      expect(accountsRepository.create.mock.calls[0][0]).toMatchObject({
        mortgageType: "ANNUITY",
      });
    });

    it("calculates termEndDate when termMonths provided", async () => {
      await service.createMortgageAccount("user-1", {
        ...baseMortgageDto,
        termMonths: 60,
      } as any);

      const createCall = accountsRepository.create.mock.calls[0][0];
      expect(createCall.termEndDate).toBeDefined();
      expect(createCall.termEndDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it("sets termEndDate to null when termMonths not provided", async () => {
      await service.createMortgageAccount("user-1", baseMortgageDto as any);

      const createCall = accountsRepository.create.mock.calls[0][0];
      expect(createCall.termEndDate).toBeNull();
    });

    it("creates scheduled transaction for mortgage payments", async () => {
      await service.createMortgageAccount("user-1", baseMortgageDto as any);

      expect(
        scheduledTransactionsService.createWithoutHistory,
      ).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({
          accountId: "source-1",
          name: expect.stringContaining("Mortgage Payment"),
          payeeName: "Big Bank",
          currencyCode: "CAD",
          frequency: "MONTHLY",
          isActive: true,
          autoPost: false,
          splits: expect.arrayContaining([
            expect.objectContaining({
              memo: "Principal",
              transferAccountId: "mortgage-1",
            }),
            expect.objectContaining({ memo: "Interest" }),
          ]),
        }),
      );
    });

    it("maps accelerated biweekly frequency to BIWEEKLY for scheduled transaction", async () => {
      await service.createMortgageAccount("user-1", {
        ...baseMortgageDto,
        mortgagePaymentFrequency: "ACCELERATED_BIWEEKLY",
      } as any);

      expect(
        scheduledTransactionsService.createWithoutHistory,
      ).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({
          frequency: "BIWEEKLY",
        }),
      );
    });

    it("maps accelerated weekly frequency to WEEKLY for scheduled transaction", async () => {
      await service.createMortgageAccount("user-1", {
        ...baseMortgageDto,
        mortgagePaymentFrequency: "ACCELERATED_WEEKLY",
      } as any);

      expect(
        scheduledTransactionsService.createWithoutHistory,
      ).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({
          frequency: "WEEKLY",
        }),
      );
    });

    it("updates account with scheduled transaction reference", async () => {
      const result = await service.createMortgageAccount(
        "user-1",
        baseMortgageDto as any,
      );

      expect(result.scheduledTransactionId).toBe("sched-tx-1");
      expect(accountsRepository.save).toHaveBeenCalledTimes(2);
    });

    it("creates Canadian mortgage with correct parameters", async () => {
      await service.createMortgageAccount("user-1", {
        ...baseMortgageDto,
        mortgageType: "CANADIAN_FIXED",
      } as any);

      const createCall = accountsRepository.create.mock.calls[0][0];
      expect(createCall.mortgageType).toBe("CANADIAN_FIXED");
      // Payment amount should be calculated by the amortization utility
      expect(createCall.paymentAmount).toBeDefined();
      expect(typeof createCall.paymentAmount).toBe("number");
    });
  });

  describe("previewMortgageAmortization", () => {
    it("returns amortization result with expected properties", () => {
      const result = service.previewMortgageAmortization(
        300000,
        5.0,
        300,
        "MONTHLY" as any,
        new Date("2025-01-01"),
        "ANNUITY",
      );

      expect(result).toHaveProperty("paymentAmount");
      expect(result).toHaveProperty("principalPayment");
      expect(result).toHaveProperty("interestPayment");
      expect(result).toHaveProperty("totalPayments");
      expect(result).toHaveProperty("endDate");
      expect(result).toHaveProperty("totalInterest");
      expect(result).toHaveProperty("effectiveAnnualRate");
      expect(result.paymentAmount).toBeGreaterThan(0);
      expect(result.totalPayments).toBe(300);
    });

    it("uses absolute value of mortgage amount", () => {
      const resultPositive = service.previewMortgageAmortization(
        200000,
        4.0,
        300,
        "MONTHLY" as any,
        new Date("2025-01-01"),
        "ANNUITY",
      );
      const resultNegative = service.previewMortgageAmortization(
        -200000,
        4.0,
        300,
        "MONTHLY" as any,
        new Date("2025-01-01"),
        "ANNUITY",
      );

      expect(resultPositive.paymentAmount).toBe(resultNegative.paymentAmount);
    });

    it("supports Canadian mortgage calculation", () => {
      const resultCanadian = service.previewMortgageAmortization(
        300000,
        5.0,
        300,
        "MONTHLY" as any,
        new Date("2025-01-01"),
        "CANADIAN_FIXED",
      );
      const resultUS = service.previewMortgageAmortization(
        300000,
        5.0,
        300,
        "MONTHLY" as any,
        new Date("2025-01-01"),
        "ANNUITY",
      );

      // Canadian and US should produce different payment amounts
      // due to semi-annual compounding vs monthly compounding
      expect(resultCanadian.paymentAmount).not.toBe(resultUS.paymentAmount);
    });
  });

  describe("previewLoanAmortization", () => {
    it("returns amortization result with expected properties", () => {
      const result = service.previewLoanAmortization(
        10000,
        5.5,
        250,
        "MONTHLY" as any,
        new Date("2025-01-01"),
      );

      expect(result).toHaveProperty("principalPayment");
      expect(result).toHaveProperty("interestPayment");
      expect(result).toHaveProperty("remainingBalance");
      expect(result).toHaveProperty("totalPayments");
      expect(result).toHaveProperty("endDate");
      expect(result.principalPayment).toBeGreaterThan(0);
      expect(result.interestPayment).toBeGreaterThan(0);
    });

    it("uses absolute value of loan amount", () => {
      const resultPositive = service.previewLoanAmortization(
        10000,
        5.0,
        300,
        "MONTHLY" as any,
        new Date("2025-01-01"),
      );
      const resultNegative = service.previewLoanAmortization(
        -10000,
        5.0,
        300,
        "MONTHLY" as any,
        new Date("2025-01-01"),
      );

      expect(resultPositive.principalPayment).toBe(
        resultNegative.principalPayment,
      );
      expect(resultPositive.interestPayment).toBe(
        resultNegative.interestPayment,
      );
    });
  });

  describe("updateMortgageRate", () => {
    const mockMortgageAccount = {
      ...mockAccount,
      id: "mortgage-1",
      accountType: AccountType.MORTGAGE,
      currentBalance: -250000,
      interestRate: 5.0,
      paymentAmount: 1500,
      paymentFrequency: "MONTHLY",
      paymentStartDate: new Date("2024-01-01"),
      amortizationMonths: 300,
      mortgageType: "ANNUITY",
      scheduledTransactionId: "sched-tx-1",
      interestCategoryId: "interest-cat-1",
      isClosed: false,
    };

    beforeEach(() => {
      // The ledger debt through the effective date (`datedLoanDebt`), equal
      // here to the fixture's current balance.
      (mockQueryRunner.manager as unknown as { query: jest.Mock }).query = jest
        .fn()
        .mockResolvedValue([{ balance: "-250000" }]);
    });

    it("throws BadRequestException when account is not a mortgage", async () => {
      accountsRepository.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: AccountType.CHEQUING,
      });

      await expect(
        service.updateMortgageRate(
          "user-1",
          "account-1",
          4.5,
          new Date("2025-06-01"),
        ),
      ).rejects.toThrow("This operation is only valid for mortgage accounts");
    });

    it("throws BadRequestException when account is closed", async () => {
      accountsRepository.findOne.mockResolvedValue({
        ...mockMortgageAccount,
        isClosed: true,
      });

      await expect(
        service.updateMortgageRate(
          "user-1",
          "mortgage-1",
          4.5,
          new Date("2025-06-01"),
        ),
      ).rejects.toThrow("Cannot update rate on a closed account");
    });

    it("auto-calculates new payment when newPaymentAmount not provided", async () => {
      accountsRepository.findOne.mockResolvedValue({
        ...mockMortgageAccount,
      });

      const result = await service.updateMortgageRate(
        "user-1",
        "mortgage-1",
        4.0,
        new Date("2025-06-01"),
      );

      expect(result.newRate).toBe(4.0);
      expect(result.paymentAmount).toBeGreaterThan(0);
      expect(result.principalPayment).toBeGreaterThan(0);
      expect(result.interestPayment).toBeGreaterThan(0);
      expect(result.effectiveDate).toBe("2025-06-01");
    });

    it("uses manual payment when newPaymentAmount is provided", async () => {
      accountsRepository.findOne.mockResolvedValue({
        ...mockMortgageAccount,
      });

      const result = await service.updateMortgageRate(
        "user-1",
        "mortgage-1",
        4.0,
        new Date("2025-06-01"),
        2000,
      );

      expect(result.paymentAmount).toBe(2000);
      expect(result.principalPayment).toBeGreaterThan(0);
      expect(result.interestPayment).toBeGreaterThan(0);
    });

    it("records a rate-history row via the rate-changes service", async () => {
      accountsRepository.findOne.mockResolvedValue({
        ...mockMortgageAccount,
      });

      await service.updateMortgageRate(
        "user-1",
        "mortgage-1",
        4.0,
        new Date("2025-06-01"),
      );

      expect(loanRateChangesService.create).toHaveBeenCalledWith(
        "user-1",
        "mortgage-1",
        {
          effectiveDate: "2025-06-01",
          annualRate: 4.0,
          newPaymentAmount: null,
          recalculatePayment: true,
        },
      );
    });

    it("passes an explicit payment through without recalculation", async () => {
      accountsRepository.findOne.mockResolvedValue({
        ...mockMortgageAccount,
      });

      await service.updateMortgageRate(
        "user-1",
        "mortgage-1",
        4.0,
        new Date("2025-06-01"),
        2000,
      );

      expect(loanRateChangesService.create).toHaveBeenCalledWith(
        "user-1",
        "mortgage-1",
        {
          effectiveDate: "2025-06-01",
          annualRate: 4.0,
          newPaymentAmount: 2000,
          recalculatePayment: false,
        },
      );
    });
  });

  describe("getInvestmentAccountPair", () => {
    it("returns cash/brokerage pair when account is INVESTMENT_CASH", async () => {
      const cashAccount = {
        ...mockAccount,
        id: "cash-1",
        accountType: AccountType.INVESTMENT,
        accountSubType: AccountSubType.INVESTMENT_CASH,
        linkedAccountId: "brokerage-1",
      };
      const brokerageAccount = {
        ...mockAccount,
        id: "brokerage-1",
        accountType: AccountType.INVESTMENT,
        accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
        linkedAccountId: "cash-1",
      };

      accountsRepository.findOne
        .mockResolvedValueOnce(cashAccount)
        .mockResolvedValueOnce(brokerageAccount);

      const result = await service.getInvestmentAccountPair("user-1", "cash-1");

      expect(result.cashAccount.id).toBe("cash-1");
      expect(result.brokerageAccount.id).toBe("brokerage-1");
    });

    it("returns cash/brokerage pair when account is INVESTMENT_BROKERAGE", async () => {
      const brokerageAccount = {
        ...mockAccount,
        id: "brokerage-1",
        accountType: AccountType.INVESTMENT,
        accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
        linkedAccountId: "cash-1",
      };
      const cashAccount = {
        ...mockAccount,
        id: "cash-1",
        accountType: AccountType.INVESTMENT,
        accountSubType: AccountSubType.INVESTMENT_CASH,
        linkedAccountId: "brokerage-1",
      };

      accountsRepository.findOne
        .mockResolvedValueOnce(brokerageAccount)
        .mockResolvedValueOnce(cashAccount);

      const result = await service.getInvestmentAccountPair(
        "user-1",
        "brokerage-1",
      );

      expect(result.cashAccount.id).toBe("cash-1");
      expect(result.brokerageAccount.id).toBe("brokerage-1");
    });

    it("throws BadRequestException when account is not an investment type", async () => {
      accountsRepository.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: AccountType.CHEQUING,
        accountSubType: null,
      });

      await expect(
        service.getInvestmentAccountPair("user-1", "account-1"),
      ).rejects.toThrow(
        "This account is not part of an investment account pair",
      );
    });

    it("throws BadRequestException when investment account has no subType", async () => {
      accountsRepository.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: AccountType.INVESTMENT,
        accountSubType: null,
      });

      await expect(
        service.getInvestmentAccountPair("user-1", "account-1"),
      ).rejects.toThrow(
        "This account is not part of an investment account pair",
      );
    });

    it("throws BadRequestException when no linked account exists", async () => {
      accountsRepository.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: AccountType.INVESTMENT,
        accountSubType: AccountSubType.INVESTMENT_CASH,
        linkedAccountId: null,
      });

      await expect(
        service.getInvestmentAccountPair("user-1", "account-1"),
      ).rejects.toThrow(
        "This investment account does not have a linked account",
      );
    });
  });

  describe("update - currency sync on investment account", () => {
    it("syncs currency to linked account when currency changes on investment account", async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce({
          ...mockAccount,
          openingBalance: 0,
          accountType: AccountType.INVESTMENT,
          linkedAccountId: "brokerage-1",
          currencyCode: "USD",
        })
        .mockResolvedValueOnce({
          id: "brokerage-1",
          userId: "user-1",
          currencyCode: "USD",
        });
      mockQueryRunner.manager.save.mockImplementation((data) => data);

      await service.update("user-1", "account-1", { currencyCode: "CAD" });

      // The linked half gets a targeted update of the synced columns.
      const linked = mockQueryRunner.manager.update.mock.calls.find(
        (call: unknown[]) =>
          (call[2] as { currencyCode?: string })?.currencyCode === "CAD",
      );
      expect(linked).toBeDefined();
      expect(linked[2]).not.toHaveProperty("currentBalance");
      expect(mockQueryRunner.manager.save).toHaveBeenCalledTimes(1);
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });

    it("does not sync currency when account is not investment type", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        openingBalance: 0,
        accountType: AccountType.CHEQUING,
        linkedAccountId: null,
      });
      mockQueryRunner.manager.save.mockImplementation((data) => data);

      await service.update("user-1", "account-1", { currencyCode: "CAD" });

      // Only one save call for the main account
      expect(mockQueryRunner.manager.save).toHaveBeenCalledTimes(1);
    });
  });

  describe("update - renaming a pair", () => {
    // An earlier test in this file spies on I18nContext without restoring it,
    // so the ambient locale here depends on test order. Pin it rather than
    // inherit it: which words the server appends is part of what these
    // assertions are about.
    beforeEach(() => {
      const localized: Record<string, string> = {
        "common.accountSuffix.cash": "Bargeld",
        "common.accountSuffix.brokerage": "Depot",
      };
      jest.spyOn(I18nContext, "current").mockReturnValue({
        t: (key: string) => localized[key] ?? key,
      } as never);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    const half = (
      id: string,
      subType: AccountSubType,
      name: string,
      linkedTo: string,
    ) => ({
      ...mockAccount,
      id,
      name,
      accountType: AccountType.INVESTMENT,
      accountSubType: subType,
      linkedAccountId: linkedTo,
    });

    // A pair is one account with one name, stored twice. Renaming only the
    // half the user happened to open leaves the two disagreeing, and the row
    // shows whichever half it is built from.
    it("renames the cash half when the brokerage half is renamed", async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce(
          half(
            "brok-1",
            AccountSubType.INVESTMENT_BROKERAGE,
            "TFSA - Brokerage",
            "cash-1",
          ),
        )
        .mockResolvedValueOnce(
          half(
            "cash-1",
            AccountSubType.INVESTMENT_CASH,
            "TFSA - Cash",
            "brok-1",
          ),
        );

      await service.update("user-1", "brok-1", { name: "RRSP" });

      const [brokerageSave] = mockQueryRunner.manager.save.mock.calls.map(
        (c) => c[0],
      );
      expect(brokerageSave.name).toBe("RRSP - Depot");
      expect(linkedUpdate("cash-1")).toEqual(
        expect.objectContaining({ name: "RRSP - Bargeld" }),
      );
      expect(linkedUpdate("cash-1")).not.toHaveProperty("currentBalance");
    });

    it("renames the brokerage half when the cash half is renamed", async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce(
          half(
            "cash-1",
            AccountSubType.INVESTMENT_CASH,
            "TFSA - Cash",
            "brok-1",
          ),
        )
        .mockResolvedValueOnce(
          half(
            "brok-1",
            AccountSubType.INVESTMENT_BROKERAGE,
            "TFSA - Brokerage",
            "cash-1",
          ),
        );

      await service.update("user-1", "cash-1", { name: "RRSP" });

      const [cashSave] = mockQueryRunner.manager.save.mock.calls.map(
        (c) => c[0],
      );
      expect(cashSave.name).toBe("RRSP - Bargeld");
      expect(linkedUpdate("brok-1")?.name).toBe("RRSP - Depot");
    });

    // A client that sends the stored name back rather than the base must not
    // end up with "RRSP - Brokerage - Brokerage".
    it("does not stack a second suffix when sent an already suffixed name", async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce(
          half(
            "brok-1",
            AccountSubType.INVESTMENT_BROKERAGE,
            "TFSA - Brokerage",
            "cash-1",
          ),
        )
        .mockResolvedValueOnce(
          half(
            "cash-1",
            AccountSubType.INVESTMENT_CASH,
            "TFSA - Cash",
            "brok-1",
          ),
        );

      await service.update("user-1", "brok-1", { name: "RRSP - Depot" });

      const [brokerageSave] = mockQueryRunner.manager.save.mock.calls.map(
        (c) => c[0],
      );
      expect(brokerageSave.name).toBe("RRSP - Depot");
      expect(linkedUpdate("cash-1")?.name).toBe("RRSP - Bargeld");
    });

    // The English words are stripped alongside the locale's, so a pair created
    // before the user switched language still re-bases instead of keeping the
    // old suffix inside the new base.
    it("strips the English suffix too, not only the current locale's", async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce(
          half(
            "brok-1",
            AccountSubType.INVESTMENT_BROKERAGE,
            "TFSA - Brokerage",
            "cash-1",
          ),
        )
        .mockResolvedValueOnce(
          half(
            "cash-1",
            AccountSubType.INVESTMENT_CASH,
            "TFSA - Cash",
            "brok-1",
          ),
        );

      await service.update("user-1", "brok-1", { name: "RRSP - Brokerage" });

      const [brokerageSave] = mockQueryRunner.manager.save.mock.calls.map(
        (c) => c[0],
      );
      expect(brokerageSave.name).toBe("RRSP - Depot");
      expect(linkedUpdate("cash-1")?.name).toBe("RRSP - Bargeld");
    });

    // #3501: the pair was stored under a translation that has since been
    // reworded, so neither English nor the current locale names its suffix.
    it("strips the suffix the pair was stored with, whatever language wrote it", async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce(
          half(
            "brok-1",
            AccountSubType.INVESTMENT_BROKERAGE,
            "TFSA - Corretagem",
            "cash-1",
          ),
        )
        .mockResolvedValueOnce(
          half(
            "cash-1",
            AccountSubType.INVESTMENT_CASH,
            "TFSA - Dinheiro",
            "brok-1",
          ),
        );

      await service.update("user-1", "brok-1", { name: "TFSA - Corretagem" });

      const [brokerageSave] = mockQueryRunner.manager.save.mock.calls.map(
        (c) => c[0],
      );
      expect(brokerageSave.name).toBe("TFSA - Depot");
      expect(linkedUpdate("cash-1")?.name).toBe("TFSA - Bargeld");
    });

    it("leaves a standalone investment account name exactly as submitted", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({
        ...mockAccount,
        accountType: AccountType.INVESTMENT,
        accountSubType: null,
        linkedAccountId: null,
      });

      await service.update("user-1", "account-1", { name: "Self-directed" });

      expect(mockQueryRunner.manager.save).toHaveBeenCalledTimes(1);
      expect(mockQueryRunner.manager.save.mock.calls[0][0].name).toBe(
        "Self-directed",
      );
    });

    it("does not touch the partner when the rename is not part of the update", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValueOnce(
        half(
          "brok-1",
          AccountSubType.INVESTMENT_BROKERAGE,
          "TFSA - Brokerage",
          "cash-1",
        ),
      );

      await service.update("user-1", "brok-1", { description: "notes" });

      expect(mockQueryRunner.manager.save).toHaveBeenCalledTimes(1);
    });
  });

  describe("update - net worth recalculation", () => {
    it("triggers net worth recalc when openingBalance changes", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        openingBalance: 1000,
        currentBalance: 1500,
      });
      mockQueryRunner.manager.save.mockImplementation((data) => data);

      await service.update("user-1", "account-1", { openingBalance: 2000 });

      expect(netWorthService.recalculateAccount).toHaveBeenCalledWith(
        "user-1",
        "account-1",
      );
    });

    it("triggers net worth recalc when dateAcquired changes", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({ ...mockAccount });
      mockQueryRunner.manager.save.mockImplementation((data) => data);

      await service.update("user-1", "account-1", {
        dateAcquired: "2024-06-01",
      });

      expect(netWorthService.recalculateAccount).toHaveBeenCalledWith(
        "user-1",
        "account-1",
      );
    });

    it("does not trigger net worth recalc for name-only change", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({ ...mockAccount });
      mockQueryRunner.manager.save.mockImplementation((data) => data);

      await service.update("user-1", "account-1", { name: "New Name" });

      expect(netWorthService.recalculateAccount).not.toHaveBeenCalled();
    });
  });

  describe("close - investment cash account linked behavior", () => {
    it("also closes linked brokerage account for investment cash", async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce({
          ...mockAccount,
          currentBalance: 0,
          accountType: AccountType.INVESTMENT,
          accountSubType: AccountSubType.INVESTMENT_CASH,
          linkedAccountId: "brokerage-1",
        })
        .mockResolvedValueOnce({
          id: "brokerage-1",
          userId: "user-1",
          currentBalance: 0,
          isClosed: false,
        });
      mockQueryRunner.manager.save.mockImplementation((data) => data);

      await service.close("user-1", "account-1");

      // Two saves: one for the cash account, one for the brokerage
      expect(mockQueryRunner.manager.save).toHaveBeenCalledTimes(2);
      const brokerageSave = mockQueryRunner.manager.save.mock.calls[1][0];
      expect(brokerageSave.isClosed).toBe(true);
      expect(brokerageSave.closedDate).toBeDefined();
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });

    it("does not close brokerage if already closed", async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce({
          ...mockAccount,
          currentBalance: 0,
          accountType: AccountType.INVESTMENT,
          accountSubType: AccountSubType.INVESTMENT_CASH,
          linkedAccountId: "brokerage-1",
        })
        .mockResolvedValueOnce({
          id: "brokerage-1",
          userId: "user-1",
          currentBalance: 0,
          isClosed: true,
        });
      mockQueryRunner.manager.save.mockImplementation((data) => data);

      await service.close("user-1", "account-1");

      // Only one save for the cash account
      expect(mockQueryRunner.manager.save).toHaveBeenCalledTimes(1);
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });

    it("does not attempt to close linked account for non-investment account", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        currentBalance: 0,
        accountSubType: null,
        linkedAccountId: null,
      });
      mockQueryRunner.manager.save.mockImplementation((data) => data);

      await service.close("user-1", "account-1");

      expect(mockQueryRunner.manager.save).toHaveBeenCalledTimes(1);
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });
  });

  describe("close/reopen - the pair acts as one account", () => {
    const brokerageHalf = (over: Record<string, unknown> = {}) => ({
      ...mockAccount,
      id: "brokerage-1",
      currentBalance: 0,
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      linkedAccountId: "cash-1",
      isClosed: false,
      ...over,
    });
    const cashHalf = (over: Record<string, unknown> = {}) => ({
      ...mockAccount,
      id: "cash-1",
      currentBalance: 0,
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_CASH,
      linkedAccountId: "brokerage-1",
      isClosed: false,
      ...over,
    });

    // The cascade used to run one way only, so closing the brokerage left its
    // cash half open -- half a closed account, from a UI that offers one row.
    it("closes the cash half when the brokerage half is closed", async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce(brokerageHalf())
        .mockResolvedValueOnce(cashHalf());

      await service.close("user-1", "brokerage-1");

      expect(mockQueryRunner.manager.save).toHaveBeenCalledTimes(2);
      const cashSave = mockQueryRunner.manager.save.mock.calls[1][0];
      expect(cashSave.id).toBe("cash-1");
      expect(cashSave.isClosed).toBe(true);
      expect(cashSave.closedDate).toBeDefined();
    });

    it("reopens the cash half when the brokerage half is reopened", async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce(
          brokerageHalf({ isClosed: true, closedDate: new Date() }),
        )
        .mockResolvedValueOnce(
          cashHalf({ isClosed: true, closedDate: new Date() }),
        );

      await service.reopen("user-1", "brokerage-1");

      expect(mockQueryRunner.manager.save).toHaveBeenCalledTimes(2);
      const cashSave = mockQueryRunner.manager.save.mock.calls[1][0];
      expect(cashSave.id).toBe("cash-1");
      expect(cashSave.isClosed).toBe(false);
      expect(cashSave.closedDate).toBeNull();
    });

    // Closing the brokerage now closes the cash half too, so the balance that
    // blocks the close has to be looked for on both -- otherwise the pair
    // closes over money the user still has.
    it("closes the pair from the brokerage while the cash half still holds a balance", async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce(brokerageHalf())
        .mockResolvedValueOnce(cashHalf({ currentBalance: 250 }));

      await service.close("user-1", "brokerage-1");

      const saved = mockQueryRunner.manager.save.mock.calls.map(
        ([row]: [Account]) => row,
      );
      expect(saved).toHaveLength(2);
      expect(saved.every((row: Account) => row.isClosed)).toBe(true);
      expect(
        Number(
          saved.find((row: Account) => row.id !== "brokerage-1")
            ?.currentBalance,
        ),
      ).toBe(250);
    });

    const answerFutureShares = (n: number) => {
      const fallback = mockQueryRunner.query.getMockImplementation();
      mockQueryRunner.query.mockImplementation(
        async (sql: string, params?: unknown[]) =>
          typeof sql === "string" &&
          sql.includes("FROM investment_transactions")
            ? [{ n }]
            : fallback?.(sql, params),
      );
    };
    const futureSharesQuery = () =>
      mockQueryRunner.query.mock.calls.find(
        ([sql]: [string]) =>
          typeof sql === "string" &&
          sql.includes("FROM investment_transactions"),
      );

    // Issue #3299: securities stop a close no more than cash does.
    it("closes without asking what the account holds", async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce(brokerageHalf())
        .mockResolvedValueOnce(cashHalf());

      await service.close("user-1", "brokerage-1");

      expect(
        mockQueryRunner.query.mock.calls.some(([sql]: [string]) =>
          sql.includes("holdings"),
        ),
      ).toBe(false);
      expect(mockQueryRunner.manager.save).toHaveBeenCalledTimes(2);
    });

    // A share movement with no cash side is in no `transactions` row, and
    // would move the closed account's holdings when its date arrives.
    it("refuses over a future-dated share movement in either half, writing nothing", async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce(cashHalf())
        .mockResolvedValueOnce(brokerageHalf());
      answerFutureShares(2);

      await expect(service.close("user-1", "cash-1")).rejects.toThrow(
        /future-dated transactions. It has 2 transaction/,
      );

      const [sql, params] = futureSharesQuery();
      expect(sql).toContain("status != 'VOID'");
      expect(params[0]).toEqual(["cash-1", "brokerage-1"]);
      expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
    });

    it("closes a standalone investment account holding nothing", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({
        ...mockAccount,
        currentBalance: 0,
        accountType: AccountType.INVESTMENT,
        accountSubType: null,
        linkedAccountId: null,
      });

      await service.close("user-1", "account-1");

      expect(mockQueryRunner.manager.save).toHaveBeenCalledTimes(1);
    });

    it("does not look for share movements when closing a non-investment account", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({
        ...mockAccount,
        currentBalance: 0,
      });

      await service.close("user-1", "account-1");

      expect(futureSharesQuery()).toBeUndefined();
    });
  });

  describe("reopen - investment cash account linked behavior", () => {
    it("also reopens linked brokerage account for investment cash", async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce({
          ...mockAccount,
          isClosed: true,
          closedDate: new Date(),
          accountType: AccountType.INVESTMENT,
          accountSubType: AccountSubType.INVESTMENT_CASH,
          linkedAccountId: "brokerage-1",
        })
        .mockResolvedValueOnce({
          id: "brokerage-1",
          userId: "user-1",
          isClosed: true,
          closedDate: new Date(),
        });

      await service.reopen("user-1", "account-1");

      expect(mockQueryRunner.manager.save).toHaveBeenCalledTimes(2);
      const brokerageSave = mockQueryRunner.manager.save.mock.calls[1][0];
      expect(brokerageSave.isClosed).toBe(false);
      expect(brokerageSave.closedDate).toBeNull();
    });

    it("does not reopen brokerage if already open", async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce({
          ...mockAccount,
          isClosed: true,
          closedDate: new Date(),
          accountType: AccountType.INVESTMENT,
          accountSubType: AccountSubType.INVESTMENT_CASH,
          linkedAccountId: "brokerage-1",
        })
        .mockResolvedValueOnce({
          id: "brokerage-1",
          userId: "user-1",
          isClosed: false,
          closedDate: null,
        });

      await service.reopen("user-1", "account-1");

      // Only one save for the cash account
      expect(mockQueryRunner.manager.save).toHaveBeenCalledTimes(1);
    });

    it("does not attempt to reopen linked account for non-investment account", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        isClosed: true,
        closedDate: new Date(),
        accountSubType: null,
        linkedAccountId: null,
      });

      await service.reopen("user-1", "account-1");

      expect(mockQueryRunner.manager.save).toHaveBeenCalledTimes(1);
    });
  });

  describe("delete - scheduled transaction cleanup", () => {
    const loanAccount = (accountType: AccountType, scheduleId: string) => ({
      ...mockAccount,
      accountType,
      scheduledTransactionId: scheduleId,
      linkedAccountId: null,
    });

    it("removes a loan's own schedule in the deleting transaction, and records it after", async () => {
      accountsRepository.findOne.mockResolvedValue(
        loanAccount(AccountType.LOAN, "sched-tx-to-delete"),
      );

      await service.delete("user-1", "account-1");

      expect(
        scheduledTransactionsService.removeWithoutHistory,
      ).toHaveBeenCalledWith("user-1", "sched-tx-to-delete");
      expect(scheduledTransactionsService.remove).not.toHaveBeenCalled();
      // After the account lock and the count, before the account's removal.
      const lockOrder =
        mockQueryRunner.manager.query.mock.invocationCallOrder[
          mockQueryRunner.manager.query.mock.calls.findIndex(
            ([sql]: [string]) =>
              typeof sql === "string" && sql.includes("FOR UPDATE"),
          )
        ];
      const removeScheduleOrder =
        scheduledTransactionsService.removeWithoutHistory.mock
          .invocationCallOrder[0];
      expect(lockOrder).toBeLessThan(removeScheduleOrder);
      expect(removeScheduleOrder).toBeLessThan(
        mockQueryRunner.manager.remove.mock.invocationCallOrder[0],
      );
      // Left to the schedule's own removal, which reads the link for the undo
      // before it clears it.
      expect(mockQueryRunner.manager.update).not.toHaveBeenCalledWith(
        Account,
        expect.anything(),
        { scheduledTransactionId: null },
      );
      expect(scheduledTransactionsService.recordRemoved).toHaveBeenCalledWith(
        "user-1",
        { id: "sched-tx-to-delete", name: "Loan payment" },
      );
      expect(
        scheduledTransactionsService.recordRemoved.mock.invocationCallOrder[0],
      ).toBeLessThan(
        mockActionHistoryService.record.mock.invocationCallOrder[0],
      );
    });

    it("removes the schedule the locked row names, not the one read before the lock", async () => {
      accountsRepository.findOne
        .mockResolvedValueOnce(loanAccount(AccountType.LOAN, "sched-old"))
        .mockResolvedValue(loanAccount(AccountType.LOAN, "sched-new"));

      await service.delete("user-1", "account-1");

      expect(
        scheduledTransactionsService.removeWithoutHistory,
      ).toHaveBeenCalledWith("user-1", "sched-new");
      expect(
        scheduledTransactionsService.removeWithoutHistory,
      ).toHaveBeenCalledTimes(1);
    });

    it("records the account for undo without its pointer to the removed schedule", async () => {
      accountsRepository.findOne.mockResolvedValue(
        loanAccount(AccountType.LOAN, "sched-tx-to-delete"),
      );
      // As TypeORM's remove does: the entity's id is cleared once it is gone.
      mockQueryRunner.manager.remove.mockImplementation(
        (entity: { id?: string }) => {
          delete entity.id;
          return entity;
        },
      );

      await service.delete("user-1", "account-1");

      const [, entry] = mockActionHistoryService.record.mock.calls.find(
        ([, e]: [string, { entityType: string }]) => e.entityType === "account",
      );
      expect(entry.beforeData.scheduledTransactionId).toBeNull();
      expect(entry.entityId).toBe("account-1");
      expect(entry.beforeData.id).toBe("account-1");
    });

    it("removes a mortgage's own schedule", async () => {
      accountsRepository.findOne.mockResolvedValue(
        loanAccount(AccountType.MORTGAGE, "sched-tx-mortgage"),
      );

      await service.delete("user-1", "account-1");

      expect(
        scheduledTransactionsService.removeWithoutHistory,
      ).toHaveBeenCalledWith("user-1", "sched-tx-mortgage");
    });

    it("continues when the loan's schedule is already gone", async () => {
      accountsRepository.findOne.mockResolvedValue(
        loanAccount(AccountType.LOAN, "sched-tx-gone"),
      );
      scheduledTransactionsService.removeWithoutHistory.mockRejectedValue(
        new NotFoundException("gone"),
      );

      await service.delete("user-1", "account-1");

      expect(mockQueryRunner.manager.remove).toHaveBeenCalled();
      expect(scheduledTransactionsService.recordRemoved).not.toHaveBeenCalled();
      expect(mockActionHistoryService.record).toHaveBeenCalled();
    });

    it("deletes nothing when the loan's schedule cannot be removed", async () => {
      accountsRepository.findOne.mockResolvedValue(
        loanAccount(AccountType.LOAN, "sched-tx-stuck"),
      );
      scheduledTransactionsService.removeWithoutHistory.mockRejectedValue(
        new Error("could not remove"),
      );

      await expect(service.delete("user-1", "account-1")).rejects.toThrow(
        "could not remove",
      );

      expect(mockQueryRunner.manager.remove).not.toHaveBeenCalled();
      expect(scheduledTransactionsService.recordRemoved).not.toHaveBeenCalled();
      expect(mockActionHistoryService.record).not.toHaveBeenCalled();
    });

    it("does not delete scheduled transaction for non-loan/mortgage accounts", async () => {
      accountsRepository.findOne.mockResolvedValue(
        loanAccount(AccountType.CHEQUING, "sched-tx-1"),
      );

      await service.delete("user-1", "account-1");

      expect(
        scheduledTransactionsService.removeWithoutHistory,
      ).not.toHaveBeenCalled();
    });
  });

  describe("delete - linked account unlinking", () => {
    it("unlinks paired investment account before deletion", async () => {
      accountsRepository.findOne.mockResolvedValueOnce({
        ...mockAccount,
        linkedAccountId: "brokerage-1",
      });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({
        id: "brokerage-1",
        linkedAccountId: "account-1",
      });
      transactionRepository.count.mockResolvedValue(0);
      investmentTxRepository.count.mockResolvedValue(0);

      await service.delete("user-1", "account-1");

      expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ userId: "user-1" }),
        { linkedAccountId: null },
      );
      expect(mockQueryRunner.manager.remove).toHaveBeenCalled();
    });

    it("handles case where linked account no longer exists", async () => {
      accountsRepository.findOne.mockResolvedValueOnce({
        ...mockAccount,
        linkedAccountId: "gone-account",
      });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce(null);
      transactionRepository.count.mockResolvedValue(0);
      investmentTxRepository.count.mockResolvedValue(0);

      await service.delete("user-1", "account-1");

      // Should still delete successfully without error
      expect(mockQueryRunner.manager.remove).toHaveBeenCalled();
      // save should not have been called for the linked account
      expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
    });
  });

  describe("findAll - includeInactive", () => {
    it("includes closed accounts when includeInactive is true", async () => {
      const andWhereMock = jest.fn().mockReturnThis();
      const getMany = jest.fn().mockResolvedValue([
        { ...mockAccount, isClosed: false },
        { ...mockAccount, id: "closed-1", isClosed: true },
      ]);
      accountsRepository.createQueryBuilder.mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: andWhereMock,
        orderBy: jest.fn().mockReturnThis(),
        getMany,
      });

      const result = await service.findAll("user-1", true);

      // andWhere should NOT be called with isClosed filter
      expect(andWhereMock).not.toHaveBeenCalled();
      expect(result).toHaveLength(2);
    });

    it("filters out closed accounts when includeInactive is false", async () => {
      const andWhereMock = jest.fn().mockReturnThis();
      const getMany = jest.fn().mockResolvedValue([mockAccount]);
      accountsRepository.createQueryBuilder.mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: andWhereMock,
        orderBy: jest.fn().mockReturnThis(),
        getMany,
      });

      await service.findAll("user-1", false);

      expect(andWhereMock).toHaveBeenCalledWith(
        "account.isClosed = :isClosed",
        { isClosed: false },
      );
    });
  });

  describe("getSummary - net worth derivation", () => {
    const stubAccounts = (accounts: unknown[]) => {
      const getMany = jest.fn().mockResolvedValue(accounts);
      accountsRepository.createQueryBuilder.mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany,
      });
    };

    it("sums currentBalance into totalBalance and counts accounts", async () => {
      stubAccounts([
        { ...mockAccount, id: "a1", currentBalance: 5000 },
        { ...mockAccount, id: "a2", currentBalance: 10000 },
        { ...mockAccount, id: "l1", currentBalance: -2000 },
        { ...mockAccount, id: "l2", currentBalance: -300000 },
      ]);

      const result = await service.getSummary("user-1");

      expect(result.totalBalance).toBe(5000 + 10000 - 2000 - 300000);
      expect(result.totalAccounts).toBe(4);
    });

    it("converts totalBalance into the default currency, or withholds it with the known subtotal and why (#2365 R3)", async () => {
      // Default currency USD; EUR has a rate, GBP has none.
      exchangeRateService.getRateForDate.mockImplementation(
        async (from: string) => (from === "EUR" ? 2 : null),
      );
      const usd = {
        ...mockAccount,
        id: "a1",
        currencyCode: "USD",
        currentBalance: 910,
        provisionalCount: 1,
      };
      const eur = {
        ...mockAccount,
        id: "a2",
        currencyCode: "EUR",
        currentBalance: 520,
        provisionalCount: 2,
      };
      const gbp = {
        ...mockAccount,
        id: "a3",
        currencyCode: "GBP",
        currentBalance: 270,
        provisionalCount: 4,
      };

      // findAll is stubbed: it recomputes each count from the ledger.
      const findAll = jest.spyOn(service, "findAll");
      findAll.mockResolvedValue([usd, eur] as never);
      const complete = await service.getSummary("user-1");
      expect(complete).toMatchObject({
        totalBalance: 1950,
        knownTotalBalanceSubtotal: 1950,
        totalBalanceCurrency: "USD",
        totalBalanceFxComplete: true,
        totalBalanceMissingRatePairs: [],
        totalBalanceProvisionalCount: 3,
      });

      findAll.mockResolvedValue([usd, eur, gbp] as never);
      // A summary read never waits on a provider fetch.
      expect(exchangeRateService.getRateForDate).toHaveBeenCalledWith(
        "EUR",
        "USD",
        expect.any(String),
        { fetchMissing: false },
      );
      const partial = await service.getSummary("user-1");
      expect(partial).toMatchObject({
        totalBalance: null,
        knownTotalBalanceSubtotal: 1950,
        totalBalanceCurrency: "USD",
        totalBalanceFxComplete: false,
        totalBalanceMissingRatePairs: ["GBP->USD"],
        // Deliberate (docs/specs/provisional-amounts.md section 8): the
        // GBP account is outside the subtotal, so its 4 legs are outside the
        // count.
        totalBalanceProvisionalCount: 3,
      });
    });

    it("reads totalBalance at the default currency's places (BTC 8, JPY 0)", async () => {
      exchangeRateService.getRateForDate.mockResolvedValue(0.00001234567);
      const eur = {
        ...mockAccount,
        id: "a1",
        currencyCode: "EUR",
        currentBalance: 1,
      };

      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "BTC",
      });
      stubAccounts([eur]);
      const btc = await service.getSummary("user-1");
      expect(btc.totalBalanceCurrency).toBe("BTC");
      expect(btc.totalBalance).toBe(0.00001235);
      expect(btc.knownTotalBalanceSubtotal).toBe(0.00001235);

      exchangeRateService.getRateForDate.mockResolvedValue(157.4);
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "JPY",
      });
      stubAccounts([eur]);
      const jpy = await service.getSummary("user-1");
      expect(jpy.totalBalance).toBe(157);
    });

    it("derives assets, liabilities and net worth from the latest monthly snapshot", async () => {
      stubAccounts([{ ...mockAccount, id: "a1", currentBalance: 5000 }]);
      // getLatestNetWorth is the canonical source shared with the dashboard
      // widget and get_account_balances; getSummary must report its latest month.
      netWorthService.getLatestNetWorth.mockResolvedValue(
        latestNetWorth({
          assets: 25000,
          liabilities: 302000,
          netWorth: 25000 - 302000,
        }),
      );

      const result = await service.getSummary("user-1");

      expect(result.totalAssets).toBe(25000);
      expect(result.totalLiabilities).toBe(302000);
      expect(result.netWorth).toBe(25000 - 302000);
      expect(result.knownNetWorthSubtotal).toBe(25000 - 302000);
      expect(result.fxComplete).toBe(true);
      expect(result.pricesComplete).toBe(true);
      expect(result.valuationComplete).toBe(true);
      expect(result.missingRatePairs).toEqual([]);
      expect(result.unpricedSymbols).toEqual([]);
    });

    it("carries the provisional counts of the totals beside them, changing no figure", async () => {
      jest.spyOn(service, "findAll").mockResolvedValue([
        { ...mockAccount, id: "a1", currentBalance: 80, provisionalCount: 1 },
        { ...mockAccount, id: "a2", currentBalance: 20, provisionalCount: 2 },
        {
          ...mockAccount,
          id: "closed-empty",
          currentBalance: 0,
          isClosed: true,
          provisionalCount: 0,
        },
      ] as never);
      netWorthService.getLatestNetWorth.mockResolvedValue(
        latestNetWorth({
          assets: 100,
          liabilities: 0,
          netWorth: 100,
          provisionalCount: 3,
          assetsProvisionalCount: 3,
          liabilitiesProvisionalCount: 0,
        }),
      );

      const result = await service.getSummary("user-1");

      expect(result).toMatchObject({
        totalBalance: 100,
        totalBalanceProvisionalCount: 3,
        totalAssets: 100,
        netWorth: 100,
        provisionalCount: 3,
        assetsProvisionalCount: 3,
        liabilitiesProvisionalCount: 0,
      });
    });

    it("counts nothing when there is no snapshot to hold a provisional amount", async () => {
      stubAccounts([]);
      netWorthService.getLatestNetWorth.mockResolvedValue(null);

      const result = await service.getSummary("user-1");

      expect(result).toMatchObject({
        totalBalanceProvisionalCount: 0,
        provisionalCount: 0,
        assetsProvisionalCount: 0,
        liabilitiesProvisionalCount: 0,
      });
    });

    it("does not report a subtotal as net worth when a rate is missing", async () => {
      stubAccounts([{ ...mockAccount, id: "a1", currentBalance: 1000 }]);
      netWorthService.getLatestNetWorth.mockResolvedValue(
        latestNetWorth({
          assets: 1000,
          liabilities: 0,
          netWorth: 1000,
          fxComplete: false,
          missingRatePairs: ["ZZZ->USD"],
          assetsFxComplete: false,
        }),
      );

      const result = await service.getSummary("user-1");

      expect(result.netWorth).toBeNull();
      expect(result.totalAssets).toBeNull();
      // Liabilities converted completely, so they are a total.
      expect(result.totalLiabilities).toBe(0);
      expect(result.knownNetWorthSubtotal).toBe(1000);
      expect(result.knownAssetsSubtotal).toBe(1000);
      expect(result.knownLiabilitiesSubtotal).toBe(0);
      expect(result.fxComplete).toBe(false);
      expect(result.valuationComplete).toBe(false);
      expect(result.missingRatePairs).toEqual(["ZZZ->USD"]);
    });

    it("withholds net worth when a snapshot is complete but a brokerage holds an unpriced position", async () => {
      const brokerage = {
        ...mockAccount,
        id: "b1",
        accountType: AccountType.INVESTMENT,
        accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
        excludeFromNetWorth: false,
        currentBalance: 0,
      };
      stubAccounts([
        { ...mockAccount, id: "a1", currentBalance: 1000 },
        brokerage,
      ]);
      netWorthService.getLatestNetWorth.mockResolvedValue(
        latestNetWorth({ assets: 1000, netWorth: 1000 }),
      );
      (
        service["portfolioService"] as unknown as {
          getAccountMarketValues: jest.Mock;
        }
      ).getAccountMarketValues = jest.fn().mockResolvedValue(
        new Map([
          [
            "b1",
            marketValueOf(0, {
              marketValue: null,
              knownMarketValueSubtotal: 0,
              pricesComplete: false,
              unpricedSecurityIds: ["sec-abc"],
              unpricedSymbols: ["ABC"],
              valuationComplete: false,
            }),
          ],
        ]),
      );

      const result = await service.getSummary("user-1");

      expect(result.pricesComplete).toBe(false);
      expect(result.fxComplete).toBe(true);
      expect(result.valuationComplete).toBe(false);
      expect(result.netWorth).toBeNull();
      expect(result.totalAssets).toBeNull();
      expect(result.totalLiabilities).toBe(0);
      expect(result.knownNetWorthSubtotal).toBe(1000);
      expect(result.unpricedSymbols).toEqual(["ABC"]);
      expect(result.unpricedSecurityIds).toEqual(["sec-abc"]);
    });

    it("withholds the assets when a brokerage position has no rate into the account's currency", async () => {
      const brokerage = {
        ...mockAccount,
        id: "b1",
        accountType: AccountType.INVESTMENT,
        accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
        excludeFromNetWorth: false,
        currentBalance: 0,
      };
      stubAccounts([brokerage]);
      netWorthService.getLatestNetWorth.mockResolvedValue(latestNetWorth());
      (
        service["portfolioService"] as unknown as {
          getAccountMarketValues: jest.Mock;
        }
      ).getAccountMarketValues = jest.fn().mockResolvedValue(
        new Map([
          [
            "b1",
            marketValueOf(0, {
              marketValue: null,
              fxComplete: false,
              missingRatePairs: ["EUR->USD"],
              valuationComplete: false,
            }),
          ],
        ]),
      );

      const result = await service.getSummary("user-1");

      expect(result.fxComplete).toBe(false);
      expect(result.missingRatePairs).toEqual(["EUR->USD"]);
      expect(result.netWorth).toBeNull();
    });

    it("ignores an excluded account's market value", async () => {
      const excluded = {
        ...mockAccount,
        id: "b1",
        accountType: AccountType.INVESTMENT,
        accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
        excludeFromNetWorth: true,
        currentBalance: 0,
      };
      stubAccounts([excluded]);
      netWorthService.getLatestNetWorth.mockResolvedValue(latestNetWorth());
      (
        service["portfolioService"] as unknown as {
          getAccountMarketValues: jest.Mock;
        }
      ).getAccountMarketValues = jest.fn().mockResolvedValue(
        new Map([
          [
            "b1",
            marketValueOf(0, {
              marketValue: null,
              pricesComplete: false,
              unpricedSymbols: ["ABC"],
              unpricedSecurityIds: ["sec-abc"],
              valuationComplete: false,
            }),
          ],
        ]),
      );

      const result = await service.getSummary("user-1");

      expect(result.pricesComplete).toBe(true);
      expect(result.netWorth).toBe(0);
    });

    it("returns zero net worth when no monthly snapshots exist", async () => {
      stubAccounts([{ ...mockAccount, id: "a1", currentBalance: 5000 }]);
      netWorthService.getLatestNetWorth.mockResolvedValue(null);

      const result = await service.getSummary("user-1");

      expect(result.totalAssets).toBe(0);
      expect(result.totalLiabilities).toBe(0);
      expect(result.netWorth).toBe(0);
      // No snapshot at all is a known zero, not an unknown one.
      expect(result.knownNetWorthSubtotal).toBe(0);
      expect(result.valuationComplete).toBe(true);
      // totalBalance still reflects the raw book balance
      expect(result.totalBalance).toBe(5000);
    });

    it("returns zeros across the board when no accounts exist", async () => {
      stubAccounts([]);
      netWorthService.getLatestNetWorth.mockResolvedValue(null);

      const result = await service.getSummary("user-1");

      expect(result.totalAccounts).toBe(0);
      expect(result.totalBalance).toBe(0);
      expect(result.netWorth).toBe(0);
    });
  });

  describe("reorderFavourites()", () => {
    it("applies the new ordering in a single bulk UPDATE scoped to the user", async () => {
      accountsRepository.query.mockResolvedValue(undefined);

      await service.reorderFavourites("user-1", [
        "account-a",
        "account-b",
        "account-c",
      ]);

      expect(mockQueryRunner.query).toHaveBeenCalledTimes(1);
      const [sql, params] = mockQueryRunner.query.mock.calls[0];
      // ids are parameterized, the sort order is the array index, and the
      // userId is the final parameter constraining the update.
      expect(sql).toContain("UPDATE accounts SET favourite_sort_order");
      expect(sql).toContain("accounts.user_id = $4");
      expect(sql).toContain("($1::uuid, 0)");
      expect(sql).toContain("($3::uuid, 2)");
      expect(params).toEqual(["account-a", "account-b", "account-c", "user-1"]);
    });

    it("does nothing when the list is empty", async () => {
      await service.reorderFavourites("user-1", []);
      expect(accountsRepository.query).not.toHaveBeenCalled();
    });

    it("throws BadRequestException when accountIds is not an array", async () => {
      await expect(
        service.reorderFavourites("user-1", "not-array" as unknown as string[]),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // ─── extra branch coverage ────────────────────────────────────────────
  describe("update extra branches", () => {
    it("throws NotFoundException when account is not found", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue(null);
      await expect(
        service.update("user-1", "missing", { name: "x" }),
      ).rejects.toThrow(NotFoundException);
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });

    it("does NOT adjust currentBalance when openingBalance unchanged", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        openingBalance: 1000,
        currentBalance: 1500,
      });
      await service.update("user-1", "account-1", {
        openingBalance: 1000,
      });
      const saved = mockQueryRunner.manager.save.mock.calls[0][0];
      // currentBalance unchanged because diff is zero
      expect(saved.currentBalance).toBe(1500);
    });

    it("updates linked investment account currency when changed", async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce({
          ...mockAccount,
          openingBalance: 0,
          accountType: AccountType.INVESTMENT,
          linkedAccountId: "linked-1",
          currencyCode: "USD",
        })
        .mockResolvedValueOnce({
          id: "linked-1",
          userId: "user-1",
          currencyCode: "USD",
        });
      await service.update("user-1", "account-1", {
        currencyCode: "CAD",
      });
      // The account itself is saved; the linked half gets a targeted update.
      expect(mockQueryRunner.manager.save).toHaveBeenCalledTimes(1);
      expect(linkedUpdate("linked-1")?.currencyCode).toBe("CAD");
    });

    it("does not save linked account when not found", async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce({
          ...mockAccount,
          openingBalance: 0,
          accountType: AccountType.INVESTMENT,
          linkedAccountId: "linked-1",
          currencyCode: "USD",
        })
        .mockResolvedValueOnce(null);
      await service.update("user-1", "account-1", {
        currencyCode: "CAD",
      });
      // Only the main account save runs
      expect(mockQueryRunner.manager.save).toHaveBeenCalledTimes(1);
    });

    it("syncs institution to the linked investment account when changed", async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce({
          ...mockAccount,
          accountType: AccountType.INVESTMENT,
          linkedAccountId: "linked-1",
          institutionId: null,
        })
        .mockResolvedValueOnce({
          id: "linked-1",
          userId: "user-1",
          institutionId: null,
        });
      await service.update("user-1", "account-1", { institutionId: "inst-1" });
      // The account itself is saved; the linked partner gets a targeted update.
      expect(mockQueryRunner.manager.save).toHaveBeenCalledTimes(1);
      expect(linkedUpdate("linked-1")?.institutionId).toBe("inst-1");
    });

    it("sets the account's icon", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        icon: null,
      });
      await service.update("user-1", "account-1", { icon: "piggy-bank" });
      const saved = mockQueryRunner.manager.save.mock.calls[0][0];
      expect(saved.icon).toBe("piggy-bank");
    });

    it("clears the account's icon on an empty string", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        icon: "piggy-bank",
      });
      await service.update("user-1", "account-1", { icon: "" });
      const saved = mockQueryRunner.manager.save.mock.calls[0][0];
      expect(saved.icon).toBeNull();
    });

    it("leaves the icon alone when the update omits it", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        icon: "piggy-bank",
      });
      await service.update("user-1", "account-1", { name: "Renamed" });
      const saved = mockQueryRunner.manager.save.mock.calls[0][0];
      expect(saved.icon).toBe("piggy-bank");
    });

    it("syncs the icon to the linked investment account when changed", async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce({
          ...mockAccount,
          accountType: AccountType.INVESTMENT,
          linkedAccountId: "linked-1",
          icon: null,
        })
        .mockResolvedValueOnce({
          id: "linked-1",
          userId: "user-1",
          icon: null,
        });
      await service.update("user-1", "account-1", { icon: "landmark" });
      expect(linkedUpdate("linked-1")?.icon).toBe("landmark");
    });

    it("sets and clears the tax-advantaged flag", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        isTaxAdvantaged: false,
      });
      await service.update("user-1", "account-1", { isTaxAdvantaged: true });
      expect(
        mockQueryRunner.manager.save.mock.calls[0][0].isTaxAdvantaged,
      ).toBe(true);

      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        isTaxAdvantaged: true,
      });
      await service.update("user-1", "account-1", { isTaxAdvantaged: false });
      expect(
        mockQueryRunner.manager.save.mock.calls[1][0].isTaxAdvantaged,
      ).toBe(false);
    });

    it("leaves the tax-advantaged flag alone when the update omits it", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        isTaxAdvantaged: true,
      });
      await service.update("user-1", "account-1", { name: "Renamed" });
      const saved = mockQueryRunner.manager.save.mock.calls[0][0];
      expect(saved.isTaxAdvantaged).toBe(true);
    });

    it("syncs the tax-advantaged flag to the linked investment account", async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce({
          ...mockAccount,
          accountType: AccountType.INVESTMENT,
          linkedAccountId: "linked-1",
          isTaxAdvantaged: false,
        })
        .mockResolvedValueOnce({
          id: "linked-1",
          userId: "user-1",
          isTaxAdvantaged: false,
        });
      await service.update("user-1", "account-1", { isTaxAdvantaged: true });
      expect(linkedUpdate("linked-1")?.isTaxAdvantaged).toBe(true);
    });

    // Issue #3299: excluding the brokerage left its cash in net worth.
    it.each([true, false])(
      "syncs a net-worth exclusion changed to %s to the linked investment account",
      async (excluded) => {
        mockQueryRunner.manager.findOne
          .mockResolvedValueOnce({
            ...mockAccount,
            accountType: AccountType.INVESTMENT,
            linkedAccountId: "linked-1",
            excludeFromNetWorth: !excluded,
          })
          .mockResolvedValueOnce({
            id: "linked-1",
            userId: "user-1",
            excludeFromNetWorth: !excluded,
          });
        await service.update("user-1", "account-1", {
          excludeFromNetWorth: excluded,
        });
        expect(linkedUpdate("linked-1")?.excludeFromNetWorth).toBe(excluded);
      },
    );

    // Issue #3401: the memoized valuation carries what net worth counts as
    // invested, and this edit moves no balance that would drop it.
    it.each([
      [true, 1],
      [false, 0],
    ])(
      "forgets the memoized valuation only when the exclusion changed (sent %s)",
      async (sent, computedAgain) => {
        const compute = jest.fn().mockResolvedValue("valuation");
        await portfolioSummaryMemo.run("user-1", "issue-3401", compute);
        mockQueryRunner.manager.findOne.mockResolvedValueOnce({
          ...mockAccount,
          excludeFromNetWorth: false,
        });
        await service.update("user-1", "account-1", {
          excludeFromNetWorth: sent,
        });
        await portfolioSummaryMemo.run("user-1", "issue-3401", compute);
        expect(compute).toHaveBeenCalledTimes(1 + computedAgain);
        portfolioSummaryMemo.clearAll();
      },
    );

    // The form resends the flag, so an unchanged one is not a decision about
    // a cash half excluded on its own.
    it("leaves the linked account's exclusion alone when the flag is resent unchanged", async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce({
          ...mockAccount,
          accountType: AccountType.INVESTMENT,
          linkedAccountId: "linked-1",
          excludeFromNetWorth: false,
        })
        .mockResolvedValueOnce({
          id: "linked-1",
          userId: "user-1",
          excludeFromNetWorth: true,
        });
      await service.update("user-1", "account-1", {
        icon: "landmark",
        excludeFromNetWorth: false,
      });
      expect(linkedUpdate("linked-1")).not.toHaveProperty(
        "excludeFromNetWorth",
      );
    });

    it("triggers net-worth recalc when openingBalance changes", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        openingBalance: 1000,
        currentBalance: 1500,
      });
      await service.update("user-1", "account-1", { openingBalance: 1200 });
      // Allow microtask
      await Promise.resolve();
      expect(netWorthService.recalculateAccount).toHaveBeenCalledWith(
        "user-1",
        "account-1",
      );
    });

    it("updates many fields with explicit mapping (description/account number/etc)", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({ ...mockAccount });
      await service.update("user-1", "account-1", {
        description: "desc",
        accountNumber: "123",
        institution: "Bank",
        creditLimit: 5000,
        interestRate: 1.5,
        isFavourite: true,
        excludeFromNetWorth: true,
        favouriteSortOrder: 5,
        paymentAmount: 100,
        paymentFrequency: "MONTHLY",
        paymentStartDate: "2025-01-01",
        sourceAccountId: "src-1",
        principalCategoryId: "p-1",
        interestCategoryId: "i-1",
        assetCategoryId: "a-1",
        dateAcquired: "2024-01-01",
        mortgageType: "CANADIAN_FIXED",
      } as never);
      const saved = mockQueryRunner.manager.save.mock.calls[0][0];
      expect(saved.description).toBe("desc");
      expect(saved.accountNumber).toBe("123");
      expect(saved.institution).toBe("Bank");
      expect(saved.paymentStartDate).toBe("2025-01-01");
      expect(saved.dateAcquired).toBe("2024-01-01");
    });

    it("nulls paymentStartDate and dateAcquired when set to null", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        paymentStartDate: new Date("2024-01-01"),
        dateAcquired: new Date("2024-01-01"),
      });
      await service.update("user-1", "account-1", {
        paymentStartDate: null,
        dateAcquired: null,
      } as never);
      const saved = mockQueryRunner.manager.save.mock.calls[0][0];
      expect(saved.paymentStartDate).toBeNull();
      expect(saved.dateAcquired).toBeNull();
    });

    it("termMonths>0 without paymentStartDate sets termEndDate to null", async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue({
        ...mockAccount,
        accountType: AccountType.MORTGAGE,
        paymentStartDate: null,
      });
      await service.update("user-1", "account-1", {
        termMonths: 24,
      } as never);
      const saved = mockQueryRunner.manager.save.mock.calls[0][0];
      expect(saved.termMonths).toBe(24);
      expect(saved.termEndDate).toBeNull();
    });
  });

  describe("updateBalance", () => {
    it("applies the atomic UPDATE and re-reads the balance in one scoped transaction", async () => {
      // The guarded UPDATE answers as the driver does: a matched row, as a tuple.
      mockQueryRunner.query.mockImplementation(async (sql: string) =>
        String(sql).includes("UPDATE accounts")
          ? [[{ id: "account-1" }], 1]
          : [[], 0],
      );
      accountsRepository.findOneOrFail.mockResolvedValue({
        ...mockAccount,
        currentBalance: 200,
      });
      const result = await service.updateBalance("account-1", 100);
      expect(mockQueryRunner.query).toHaveBeenCalledWith(
        expect.stringContaining("UPDATE accounts"),
        [100, "account-1"],
      );
      expect(result.currentBalance).toBe(200);
    });
  });

  describe("recalculateCurrentBalance", () => {
    /**
     * The recomputation locks the account rows and then reads the ledger.
     *
     * That order is the fix, not a detail: it writes an absolute balance, and
     * under READ COMMITTED its SELECT and its UPDATE are separate statement
     * snapshots -- so a delta committing between them used to be overwritten by a
     * total that never saw it (audit P4-005). The double answers the lock, the
     * sum, and the write in the order the transaction issues them.
     */
    function stageRecalc(balanceRows: unknown[]): jest.Mock {
      const query = jest.fn().mockImplementation(async (sql: string) => {
        if (String(sql).includes("FOR UPDATE")) return [{ id: "account-1" }];
        if (String(sql).includes("COALESCE(SUM(t.amount)")) return balanceRows;
        return [];
      });
      (mockQueryRunner.manager as unknown as { query: jest.Mock }).query =
        query;
      return query;
    }

    it("throws NotFoundException when the account is gone", async () => {
      // The ledger sum joins from `accounts`, so no row means no account.
      stageRecalc([]);
      await expect(
        service.recalculateCurrentBalance("user-1", "nope"),
      ).rejects.toThrow(NotFoundException);
    });

    it("computes the new balance from the summed transactions", async () => {
      stageRecalc([{ balance: "150.5" }]);
      accountsRepository.findOneOrFail.mockResolvedValue({
        ...mockAccount,
        currentBalance: 150.5,
      });

      const result = await service.recalculateCurrentBalance(
        "user-1",
        "account-1",
      );

      expect(result.currentBalance).toBe(150.5);
    });

    it("refuses a closed account under the lock when openOnly, before writing (INV-BALANCE-001)", async () => {
      const query = stageRecalc([{ balance: "150.5", isClosed: true }]);
      await expect(
        service.recalculateCurrentBalance("user-1", "account-1", {
          openOnly: true,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(
        query.mock.calls.some((c) =>
          String(c[0]).startsWith("UPDATE accounts SET current_balance"),
        ),
      ).toBe(false);
    });

    it("recomputes a closed account when openOnly is not asked (a repair, a delete)", async () => {
      const query = stageRecalc([{ balance: "150.5", isClosed: true }]);
      accountsRepository.findOneOrFail.mockResolvedValue({ ...mockAccount });
      await service.recalculateCurrentBalance("user-1", "account-1");
      expect(
        query.mock.calls.some((c) =>
          String(c[0]).startsWith("UPDATE accounts SET current_balance"),
        ),
      ).toBe(true);
    });

    it("writes a BTC wallet's recomputed balance at its eight places (INV-MONEY-001)", async () => {
      const query = stageRecalc([{ balance: "0.01247493", decimalPlaces: 8 }]);
      accountsRepository.findOneOrFail.mockResolvedValue({ ...mockAccount });

      await service.recalculateCurrentBalance("user-1", "account-1");

      const write = query.mock.calls.find((c) =>
        String(c[0]).startsWith("UPDATE accounts SET current_balance"),
      );
      // At four places this wallet was written as 0.0125.
      expect(write![1]).toEqual([0.01247493, "account-1"]);
    });

    it("locks the account before reading the ledger, scoped to the owner", async () => {
      const query = stageRecalc([{ balance: "150.5" }]);
      accountsRepository.findOneOrFail.mockResolvedValue({ ...mockAccount });

      await service.recalculateCurrentBalance("user-1", "account-1");

      const statements = query.mock.calls.map((c) => String(c[0]));
      const lockAt = statements.findIndex((sql) => sql.includes("FOR UPDATE"));
      const sumAt = statements.findIndex((sql) =>
        sql.includes("COALESCE(SUM(t.amount)"),
      );
      expect(lockAt).toBeGreaterThanOrEqual(0);
      expect(lockAt).toBeLessThan(sumAt);

      // The balance-write lock is owner-scoped: an own-context recomputation
      // must never lock an account that is not the caller's (maintainer review,
      // PR #1095). The userId reaches lockAccountsForBalanceWrite and lands in
      // the FOR UPDATE predicate.
      const lockCall = query.mock.calls.find((c) =>
        String(c[0]).includes("FOR UPDATE"),
      );
      expect(String(lockCall![0])).toContain("user_id = $2");
      expect(lockCall![1]).toEqual([["account-1"], "user-1"]);
    });

    it("writes only current_balance, never the whole account row", async () => {
      // Saving the entity read before the transaction would write back every
      // other column from that snapshot, so a concurrent rename or
      // opening-balance edit would be reverted by a balance recalculation.
      const query = stageRecalc([{ balance: "275.5" }]);
      accountsRepository.findOneOrFail.mockResolvedValue({
        ...mockAccount,
        currentBalance: 275.5,
      });

      const result = await service.recalculateCurrentBalance(
        "user-1",
        "account-1",
      );

      expect(result.currentBalance).toBe(275.5);
      expect(accountsRepository.save).not.toHaveBeenCalled();
      const write = query.mock.calls
        .map((c) => String(c[0]))
        .find((sql) => sql.startsWith("UPDATE accounts"));
      expect(write).toBe(
        "UPDATE accounts SET current_balance = $1 WHERE id = $2",
      );
    });

    it("resolves an account with no transactions to its opening balance", async () => {
      // The old implementation fell back to `openingBalance` in code when the
      // sum query returned nothing; the LEFT JOIN + COALESCE now answer that
      // case in SQL, so an empty result means only "no such account". The
      // behaviour the fallback protected -- no ledger rows means the opening
      // balance -- is asserted here through the query's own answer.
      stageRecalc([{ balance: "100" }]);
      accountsRepository.findOneOrFail.mockResolvedValue({
        ...mockAccount,
        openingBalance: 100,
        currentBalance: 100,
      });
      const r = await service.recalculateCurrentBalance("user-1", "account-1");
      expect(r.currentBalance).toBe(100);
    });
  });

  describe("getProjectedBalance", () => {
    it("returns 0 when no rows", async () => {
      const ds = mockQueryRunner.manager as unknown as { query: jest.Mock };
      ds.query = jest.fn().mockResolvedValue([]);
      const v = await service.getProjectedBalance("user-1", "account-1");
      expect(v).toBe(0);
    });

    it("returns rounded balance from query result", async () => {
      const ds = mockQueryRunner.manager as unknown as { query: jest.Mock };
      ds.query = jest.fn().mockResolvedValue([{ balance: "1234.56789" }]);
      const v = await service.getProjectedBalance("user-1", "account-1");
      expect(v).toBe(1234.5679);
    });
  });

  describe("getLlmAccounts", () => {
    const allAccounts = [
      {
        id: "a1",
        userId: "user-1",
        name: "Checking",
        accountType: AccountType.CHEQUING,
        accountSubType: null,
        currencyCode: "USD",
        currentBalance: 100,
        futureTransactionsSum: 0,
        creditLimit: null,
        interestRate: null,
        excludeFromNetWorth: false,
        institutionId: "inst-1",
        accountNumber: "1234",
        isClosed: false,
      },
      {
        id: "a2",
        userId: "user-1",
        name: "Savings",
        accountType: AccountType.SAVINGS,
        accountSubType: null,
        currencyCode: "USD",
        currentBalance: 200,
        futureTransactionsSum: 0,
        creditLimit: 5000,
        interestRate: 1.25,
        excludeFromNetWorth: true,
        institutionId: null,
        accountNumber: null,
        isClosed: true,
      },
      {
        id: "a3",
        userId: "user-1",
        name: "Brokerage",
        accountType: AccountType.INVESTMENT,
        accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
        currencyCode: "USD",
        currentBalance: 500,
        futureTransactionsSum: 0,
        creditLimit: null,
        interestRate: null,
        excludeFromNetWorth: false,
        institutionId: null,
        accountNumber: null,
        isClosed: false,
      },
    ];

    beforeEach(() => {
      jest.spyOn(service, "findAll").mockResolvedValue(allAccounts as never);
      (
        netWorthService as unknown as Record<string, jest.Mock>
      ).getLatestNetWorth = jest
        .fn()
        .mockResolvedValue(
          latestNetWorth({ assets: 800, liabilities: 0, netWorth: 800 }),
        );
      (
        service["portfolioService"] as unknown as {
          getAccountMarketValues: jest.Mock;
        }
      ).getAccountMarketValues = jest
        .fn()
        .mockResolvedValue(new Map([["a3", marketValueOf(750)]]));
      institutionsRepository.find = jest
        .fn()
        .mockResolvedValue([{ id: "inst-1", name: "Big Bank" }]);
    });

    it("carries each row's provisional count and the totals' counts (design P5)", async () => {
      jest
        .spyOn(service, "findAll")
        .mockResolvedValue([
          { ...allAccounts[0], provisionalCount: 2 },
          ...allAccounts.slice(1),
        ] as never);
      (
        netWorthService as unknown as Record<string, jest.Mock>
      ).getLatestNetWorth = jest.fn().mockResolvedValue(
        latestNetWorth({
          assets: 800,
          liabilities: 0,
          netWorth: 800,
          provisionalCount: 2,
          assetsProvisionalCount: 2,
        }),
      );

      const r = await service.getLlmAccounts("user-1", { status: "all" });

      expect(r.accounts.map((a) => [a.id, a.provisionalCount])).toEqual([
        ["a1", 2],
        ["a2", 0],
        ["a3", 0],
      ]);
      expect(r).toMatchObject({
        netWorth: 800,
        provisionalCount: 2,
        assetsProvisionalCount: 2,
        liabilitiesProvisionalCount: 0,
      });
    });

    describe("accounts shared with the user as joint (issue #2953)", () => {
      const jointCash = {
        id: "j1",
        userId: "owner-1",
        name: "Household Cash",
        accountType: AccountType.CASH,
        accountSubType: null,
        currencyCode: "USD",
        currentBalance: 40,
        futureTransactionsSum: 10,
        provisionalCount: 0,
        creditLimit: null,
        interestRate: null,
        excludeFromNetWorth: false,
        institutionId: "owner-inst",
        accountNumber: null,
        isClosed: false,
        isJoint: true,
        ownerLabel: "Alex Owner",
        jointPermissions: { canCreate: true, canEdit: true, canDelete: false },
        canDelete: false,
      };
      const jointBrokerage = {
        ...jointCash,
        id: "j2",
        name: "Shared Brokerage",
        accountType: AccountType.INVESTMENT,
        accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
        jointPermissions: {
          canCreate: false,
          canEdit: false,
          canDelete: false,
        },
      };

      beforeEach(() => {
        jointAccountsService.jointAccountsFor.mockResolvedValue([
          jointCash,
          jointBrokerage,
        ]);
      });

      it("lists them beside the user's own, marked with the owner and the grant", async () => {
        const r = await service.getLlmAccounts("user-1");

        expect(jointAccountsService.jointAccountsFor).toHaveBeenCalledWith(
          "user-1",
        );
        expect(r.accounts.map((a) => a.id)).toEqual(["a1", "a3", "j1", "j2"]);
        expect(r.totalAccounts).toBe(4);
        expect(r.accounts.find((a) => a.id === "j1")).toMatchObject({
          name: "Household Cash",
          balance: 50,
          currentBalance: 40,
          isJoint: true,
          ownerName: "Alex Owner",
          jointPermissions: {
            canCreate: true,
            canEdit: true,
            canDelete: false,
          },
          // Outside the user's own totals, said on the row itself.
          inTotals: false,
          // The owner's institution is not looked up in the user's.
          institutionName: null,
        });
        // The user's own rows carry no joint fields.
        const own = r.accounts.find((a) => a.id === "a1")!;
        expect(own).not.toHaveProperty("isJoint");
        expect(own).not.toHaveProperty("ownerName");
        expect(own).not.toHaveProperty("inTotals");
      });

      it("withholds a joint brokerage's market value instead of reading it as zero", async () => {
        const r = await service.getLlmAccounts("user-1");

        expect(r.accounts.find((a) => a.id === "j2")).toMatchObject({
          balance: null,
          balanceInDefaultCurrency: null,
          valuationComplete: false,
        });
      });

      it("keeps the totals the user's own", async () => {
        const r = await service.getLlmAccounts("user-1");

        expect(r).toMatchObject({ netWorth: 800, totalAssets: 800 });
      });

      it("passes them through the same filters", async () => {
        const byName = await service.getLlmAccounts("user-1", {
          accountNames: ["household cash"],
        });
        expect(byName.accounts.map((a) => a.id)).toEqual(["j1"]);

        const byType = await service.getLlmAccounts("user-1", {
          accountTypes: [AccountType.CHEQUING],
        });
        expect(byType.accounts.map((a) => a.id)).toEqual(["a1"]);
      });

      it("leaves them out while a delegate acts for the user", async () => {
        const r = await requestContextStorage.run(
          { userId: "user-1", realUserId: "delegate-9" },
          () => service.getLlmAccounts("user-1"),
        );

        expect(jointAccountsService.jointAccountsFor).not.toHaveBeenCalled();
        expect(r.accounts.map((a) => a.id)).toEqual(["a1", "a3"]);
      });

      it("lists them in the user's own session", async () => {
        const r = await requestContextStorage.run(
          { userId: "user-1", realUserId: "user-1" },
          () => service.getLlmAccounts("user-1"),
        );

        expect(r.accounts.map((a) => a.id)).toContain("j1");
      });
    });

    it("status defaults to open and filters closed accounts", async () => {
      const r = await service.getLlmAccounts("user-1");
      expect(r.accounts.find((a) => a.name === "Savings")).toBeUndefined();
      expect(r.totalAccounts).toBe(2);
    });

    it("status=closed only returns closed", async () => {
      const r = await service.getLlmAccounts("user-1", { status: "closed" });
      expect(r.accounts.length).toBe(1);
      expect(r.accounts[0].name).toBe("Savings");
      expect(r.totalAccounts).toBe(1);
    });

    it("status=all returns everything", async () => {
      const r = await service.getLlmAccounts("user-1", { status: "all" });
      expect(r.accounts.length).toBe(3);
      expect(r.totalAccounts).toBe(3);
    });

    it("filters by accountTypes", async () => {
      const r = await service.getLlmAccounts("user-1", {
        status: "all",
        accountTypes: [AccountType.CHEQUING],
      });
      expect(r.accounts.length).toBe(1);
      expect(r.accounts[0].name).toBe("Checking");
    });

    it("filters by accountNames (case-insensitive)", async () => {
      const r = await service.getLlmAccounts("user-1", {
        status: "all",
        accountNames: ["checking"],
      });
      expect(r.accounts.length).toBe(1);
      expect(r.accounts[0].name).toBe("Checking");
    });

    it("filters by accountIds", async () => {
      const r = await service.getLlmAccounts("user-1", {
        status: "all",
        accountIds: ["a2"],
      });
      expect(r.accounts.length).toBe(1);
      expect(r.accounts[0].id).toBe("a2");
    });

    it("filters by nameQuery substring (case-insensitive)", async () => {
      const r = await service.getLlmAccounts("user-1", {
        status: "all",
        nameQuery: "ING",
      });
      const names = r.accounts.map((a) => a.name).sort();
      expect(names).toEqual(["Checking", "Savings"]);
    });

    it("carries a mortgage's type, and none on any other account", async () => {
      // The LLM shape is a consumer of the type (AGENTS.md): the assistant and
      // the MCP accounts tool read it from this row.
      const mortgage = {
        ...allAccounts[0],
        accountType: AccountType.MORTGAGE,
        currentBalance: -300000,
      };
      jest.spyOn(service, "findAll").mockResolvedValue([
        {
          ...mortgage,
          id: "m1",
          name: "Canadian fixed",
          mortgageType: "CANADIAN_FIXED",
        },
        {
          ...mortgage,
          id: "m2",
          name: "Annuity",
          mortgageType: "ANNUITY",
        },
        {
          ...allAccounts[0],
          id: "l1",
          name: "Car loan",
          accountType: AccountType.LOAN,
          // The column default every non-mortgage row carries.
          mortgageType: "ANNUITY",
        },
      ] as never);

      const r = await service.getLlmAccounts("user-1");

      expect(
        Object.fromEntries(r.accounts.map((a) => [a.id, a.mortgageType])),
      ).toEqual({
        m1: "CANADIAN_FIXED",
        m2: "ANNUITY",
        l1: null,
      });
    });

    it("carries a dated installment for LINEAR and INTEREST_ONLY, and the bullet", async () => {
      // docs/specs/mortgage-types.md section 5.6: these methods store no
      // payment, so the row names the next installment and its date, and an
      // interest-only row the final payment it would otherwise hide.
      const mortgage = {
        ...allAccounts[0],
        accountType: AccountType.MORTGAGE,
        currentBalance: -265000,
        interestRate: 2,
        paymentAmount: null,
        paymentFrequency: "MONTHLY",
        paymentStartDate: "2024-01-01",
        amortizationMonths: 360,
      };
      jest.spyOn(service, "findAll").mockResolvedValue([
        {
          ...mortgage,
          id: "lin",
          mortgageType: "LINEAR",
          prepaymentMode: null,
          scheduledTransactionId: "sched-lin",
        },
        {
          ...mortgage,
          id: "io",
          mortgageType: "INTEREST_ONLY",
          prepaymentMode: null,
          scheduledTransactionId: "sched-io",
        },
        {
          ...mortgage,
          id: "ann",
          mortgageType: "ANNUITY",
          paymentAmount: 1108.8584,
          scheduledTransactionId: "sched-ann",
        },
      ] as never);
      scheduleRepository.find.mockResolvedValue([
        { id: "sched-lin", splits: [] },
        { id: "sched-io", splits: [] },
      ]);
      scheduledOccurrenceService.expand.mockResolvedValue([
        {
          scheduledTransactionId: "sched-lin",
          dueDate: "2025-07-01",
          amount: -1275,
        },
        {
          scheduledTransactionId: "sched-io",
          dueDate: "2025-07-01",
          amount: -441.6667,
        },
      ]);

      const r = await service.getLlmAccounts("user-1");
      const row = (id: string) => r.accounts.find((a) => a.id === id)!;

      expect(row("lin")).toMatchObject({
        paymentAmount: null,
        mortgageType: "LINEAR",
        prepaymentMode: "SHORTEN_TERM",
        nextInstallment: { dueDate: "2025-07-01", amount: 1275 },
        bullet: null,
      });
      expect(row("io")).toMatchObject({
        paymentAmount: null,
        prepaymentMode: null,
        nextInstallment: { dueDate: "2025-07-01", amount: 441.6667 },
        bullet: { dueDate: "2053-12-01", amount: 265441.6667 },
      });
      expect(row("ann")).toMatchObject({
        paymentAmount: 1108.8584,
        prepaymentMode: null,
        nextInstallment: null,
        bullet: null,
      });
    });

    describe("every balance beside its value in the user's default currency", () => {
      const foreignAccounts = [
        {
          ...allAccounts[0],
          id: "cad-1",
          name: "CAD Chequing",
          currencyCode: "CAD",
          currentBalance: 1000,
          futureTransactionsSum: 250,
        },
        {
          ...allAccounts[0],
          id: "cad-2",
          name: "CAD Savings",
          currencyCode: "CAD",
          currentBalance: 40,
          futureTransactionsSum: 0,
        },
        {
          ...allAccounts[2],
          id: "cad-brokerage",
          name: "CAD Brokerage",
          currencyCode: "CAD",
          currentBalance: 0,
        },
        allAccounts[0],
      ];

      beforeEach(() => {
        jest
          .spyOn(service, "findAll")
          .mockResolvedValue(foreignAccounts as never);
        (
          service["portfolioService"] as unknown as {
            getAccountMarketValues: jest.Mock;
          }
        ).getAccountMarketValues = jest
          .fn()
          .mockResolvedValue(new Map([["cad-brokerage", marketValueOf(2000)]]));
      });

      it("prices a foreign account at today's rate, once per currency", async () => {
        exchangeRateService.getRateForDate.mockResolvedValue(0.73);

        const r = await service.getLlmAccounts("user-1");

        expect(r.defaultCurrency).toBe("USD");
        const chequing = r.accounts.find((a) => a.id === "cad-1")!;
        // balance = current + future, converted; currentBalance converted alone.
        expect(chequing.balance).toBe(1250);
        expect(chequing.balanceInDefaultCurrency).toBe(912.5);
        expect(chequing.currentBalanceInDefaultCurrency).toBe(730);
        expect(chequing.exchangeRate).toBe(0.73);
        // A brokerage's balance is its market value, converted the same way.
        const brokerage = r.accounts.find((a) => a.id === "cad-brokerage")!;
        expect(brokerage.balanceInDefaultCurrency).toBe(1460);
        expect(brokerage.currentBalanceInDefaultCurrency).toBe(0);
        expect(r.missingRatePairs).toEqual([]);
        // Three CAD accounts, one lookup: the resolver is memoized per pair.
        expect(exchangeRateService.getRateForDate).toHaveBeenCalledTimes(1);
        expect(exchangeRateService.getRateForDate).toHaveBeenCalledWith(
          "CAD",
          "USD",
          expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        );
      });

      it("is 1:1 for an account already in the default currency, asking no rate", async () => {
        exchangeRateService.getRateForDate.mockResolvedValue(0.73);

        const r = await service.getLlmAccounts("user-1");

        const usd = r.accounts.find((a) => a.id === "a1")!;
        expect(usd.balanceInDefaultCurrency).toBe(usd.balance);
        expect(usd.currentBalanceInDefaultCurrency).toBe(usd.currentBalance);
        expect(usd.exchangeRate).toBe(1);
        expect(exchangeRateService.getRateForDate).not.toHaveBeenCalledWith(
          "USD",
          "USD",
          expect.anything(),
        );
      });

      it("withholds the converted figure and names the pair when no rate exists", async () => {
        exchangeRateService.getRateForDate.mockResolvedValue(null);

        const r = await service.getLlmAccounts("user-1");

        const chequing = r.accounts.find((a) => a.id === "cad-1")!;
        expect(chequing.balance).toBe(1250);
        expect(chequing.balanceInDefaultCurrency).toBeNull();
        expect(chequing.currentBalanceInDefaultCurrency).toBeNull();
        expect(chequing.exchangeRate).toBeNull();
        expect(r.missingRatePairs).toEqual(["CAD->USD"]);
      });

      it("reports a zero foreign balance as zero, which needs no rate", async () => {
        exchangeRateService.getRateForDate.mockResolvedValue(null);
        jest
          .spyOn(service, "findAll")
          .mockResolvedValue([
            { ...foreignAccounts[1], currentBalance: 0 },
          ] as never);

        const r = await service.getLlmAccounts("user-1");

        expect(r.accounts[0].balanceInDefaultCurrency).toBe(0);
        expect(r.accounts[0].currentBalanceInDefaultCurrency).toBe(0);
        expect(r.missingRatePairs).toEqual([]);
      });

      it("treats a stored rate of zero as absent, never as a rate", async () => {
        exchangeRateService.getRateForDate.mockResolvedValue(0);

        const r = await service.getLlmAccounts("user-1");

        expect(
          r.accounts.find((a) => a.id === "cad-1")!.balanceInDefaultCurrency,
        ).toBeNull();
        expect(r.missingRatePairs).toEqual(["CAD->USD"]);
      });

      it("falls back to the one shared default currency for a user with no preference row", async () => {
        userPreferenceRepository.findOne.mockResolvedValue(null);
        exchangeRateService.getRateForDate.mockResolvedValue(0.73);

        const r = await service.getLlmAccounts("user-1");

        expect(r.defaultCurrency).toBe("USD");
        expect(exchangeRateService.getRateForDate).toHaveBeenCalledWith(
          "CAD",
          "USD",
          expect.any(String),
        );
      });
    });

    it("uses market value for brokerage accounts and currentBalance for others", async () => {
      const r = await service.getLlmAccounts("user-1", { status: "all" });
      const brokerage = r.accounts.find((a) => a.name === "Brokerage")!;
      const checking = r.accounts.find((a) => a.name === "Checking")!;
      expect(brokerage.balance).toBe(750);
      expect(brokerage.currentBalance).toBe(500);
      expect(checking.balance).toBe(100);
    });

    it("exposes full per-account detail incl. null credit/interest/institution", async () => {
      const r = await service.getLlmAccounts("user-1", { status: "all" });
      const checking = r.accounts.find((a) => a.name === "Checking")!;
      const brokerage = r.accounts.find((a) => a.name === "Brokerage")!;
      const savings = r.accounts.find((a) => a.name === "Savings")!;

      expect(checking.creditLimit).toBeNull();
      expect(checking.interestRate).toBeNull();
      expect(checking.institutionName).toBe("Big Bank");
      expect(checking.accountNumber).toBe("1234");
      expect(checking.excludeFromNetWorth).toBe(false);
      // Loan fields are null on non-debt accounts
      expect(checking.paymentAmount).toBeNull();
      expect(checking.paymentFrequency).toBeNull();
      expect(checking.paymentStartDate).toBeNull();
      expect(checking.amortizationMonths).toBeNull();
      expect(checking.originalPrincipal).toBeNull();

      expect(savings.creditLimit).toBe(5000);
      expect(savings.interestRate).toBe(1.25);
      expect(savings.excludeFromNetWorth).toBe(true);
      expect(savings.institutionName).toBeNull();
      expect(savings.accountNumber).toBeNull();

      expect(brokerage.subType).toBe(AccountSubType.INVESTMENT_BROKERAGE);
      expect(brokerage.institutionName).toBeNull();
    });

    it("exposes loan/mortgage schedule fields for debt accounts", async () => {
      const loan = {
        id: "l1",
        userId: "user-1",
        name: "Car Loan",
        accountType: AccountType.LOAN,
        accountSubType: null,
        currencyCode: "USD",
        currentBalance: -8000,
        futureTransactionsSum: 0,
        creditLimit: null,
        interestRate: 6,
        excludeFromNetWorth: false,
        institutionId: null,
        accountNumber: null,
        isClosed: false,
        paymentAmount: 500,
        paymentFrequency: "MONTHLY",
        paymentStartDate: "2024-02-01",
        amortizationMonths: 60,
        originalPrincipal: 20000,
      };
      jest.spyOn(service, "findAll").mockResolvedValue([loan] as never);
      const r = await service.getLlmAccounts("user-1", { status: "all" });
      const car = r.accounts.find((a) => a.name === "Car Loan")!;
      expect(car.paymentAmount).toBe(500);
      expect(car.paymentFrequency).toBe("MONTHLY");
      expect(car.paymentStartDate).toBe("2024-02-01");
      expect(car.amortizationMonths).toBe(60);
      expect(car.originalPrincipal).toBe(20000);
    });

    it("skips the institution lookup when no account references one", async () => {
      const r = await service.getLlmAccounts("user-1", {
        status: "all",
        accountIds: ["a3"],
      });
      expect(institutionsRepository.find).not.toHaveBeenCalled();
      expect(r.accounts[0].institutionName).toBeNull();
    });

    it("returns null institutionName when the institution is not found", async () => {
      institutionsRepository.find = jest.fn().mockResolvedValue([]);
      const r = await service.getLlmAccounts("user-1", {
        status: "all",
        accountIds: ["a1"],
      });
      expect(r.accounts[0].institutionName).toBeNull();
    });

    it("returns totals from the latest net worth snapshot", async () => {
      const r = await service.getLlmAccounts("user-1", { status: "all" });
      expect(r.totalAssets).toBe(800);
      expect(r.totalLiabilities).toBe(0);
      expect(r.netWorth).toBe(800);
    });

    it("carries the same completeness totals as the summary, and a brokerage row with a null balance", async () => {
      (
        netWorthService as unknown as Record<string, jest.Mock>
      ).getLatestNetWorth = jest.fn().mockResolvedValue(
        latestNetWorth({
          assets: 800,
          netWorth: 800,
          fxComplete: false,
          missingRatePairs: ["ZZZ->USD"],
          assetsFxComplete: false,
        }),
      );
      (
        service["portfolioService"] as unknown as {
          getAccountMarketValues: jest.Mock;
        }
      ).getAccountMarketValues = jest.fn().mockResolvedValue(
        new Map([
          [
            "a3",
            marketValueOf(0, {
              marketValue: null,
              knownMarketValueSubtotal: 600,
              pricesComplete: false,
              unpricedSecurityIds: ["sec-abc"],
              unpricedSymbols: ["ABC"],
              valuationComplete: false,
            }),
          ],
        ]),
      );

      const r = await service.getLlmAccounts("user-1");

      expect(r.netWorth).toBeNull();
      expect(r.totalAssets).toBeNull();
      expect(r.totalLiabilities).toBe(0);
      expect(r.knownNetWorthSubtotal).toBe(800);
      expect(r.fxComplete).toBe(false);
      expect(r.pricesComplete).toBe(false);
      expect(r.valuationComplete).toBe(false);
      expect(r.unpricedSymbols).toEqual(["ABC"]);
      expect(r.missingRatePairs).toContain("ZZZ->USD");
      const brokerage = r.accounts.find((a) => a.name === "Brokerage")!;
      expect(brokerage.balance).toBeNull();
      expect(brokerage.balanceInDefaultCurrency).toBeNull();
      expect(brokerage.knownBalanceSubtotal).toBe(600);
      expect(brokerage.valuationComplete).toBe(false);
      const checking = r.accounts.find((a) => a.name === "Checking")!;
      expect(checking.balance).toBe(100);
      expect(checking.knownBalanceSubtotal).toBe(100);
      expect(checking.valuationComplete).toBe(true);
    });

    it("treats a brokerage absent from the market-value map as holding nothing", async () => {
      (
        service["portfolioService"] as unknown as {
          getAccountMarketValues: jest.Mock;
        }
      ).getAccountMarketValues = jest.fn().mockResolvedValue(new Map());

      const r = await service.getLlmAccounts("user-1");

      const brokerage = r.accounts.find((a) => a.name === "Brokerage")!;
      expect(brokerage.balance).toBe(0);
      expect(brokerage.knownBalanceSubtotal).toBe(0);
      expect(brokerage.valuationComplete).toBe(true);
    });

    it("falls back to 0 totals when the net worth snapshot is null", async () => {
      (
        netWorthService as unknown as Record<string, jest.Mock>
      ).getLatestNetWorth = jest.fn().mockResolvedValue(null);
      const r = await service.getLlmAccounts("user-1");
      expect(r.totalAssets).toBe(0);
      expect(r.totalLiabilities).toBe(0);
      expect(r.netWorth).toBe(0);
    });
  });

  describe("resetBrokerageBalances", () => {
    it("returns 0 when affected is undefined", async () => {
      accountsRepository.update.mockResolvedValue({});
      const n = await service.resetBrokerageBalances("user-1");
      expect(n).toBe(0);
    });

    it("returns affected count", async () => {
      accountsRepository.update.mockResolvedValue({ affected: 3 });
      const n = await service.resetBrokerageBalances("user-1");
      expect(n).toBe(3);
    });
  });

  describe("getDailyBalances", () => {
    it("uses provided endDate without extending", async () => {
      const ds = mockQueryRunner.manager as unknown as { query: jest.Mock };
      ds.query = jest.fn().mockResolvedValue([]);
      await service.getDailyBalances("user-1", "2024-01-01", "2024-12-31", [
        "a1",
      ]);
      // Only the main rows query runs; no max-date probing
      expect(ds.query).toHaveBeenCalledTimes(1);
    });

    it("extends end to maxFutureDate when no endDate", async () => {
      const ds = mockQueryRunner.manager as unknown as { query: jest.Mock };
      ds.query = jest
        .fn()
        .mockResolvedValueOnce([{ max_date: "2099-01-01" }])
        .mockResolvedValueOnce([
          {
            date: "2024-01-01",
            balance: "100",
            account_id: "a1",
            currency_code: "USD",
          },
        ]);
      const r = await service.getDailyBalances("user-1");
      expect(r.length).toBe(1);
      expect(r[0].balance).toBe(100);
    });

    it("uses default startDate when none provided", async () => {
      const ds = mockQueryRunner.manager as unknown as { query: jest.Mock };
      ds.query = jest
        .fn()
        .mockResolvedValueOnce([{ max_date: null }])
        .mockResolvedValueOnce([]);
      const r = await service.getDailyBalances("user-1");
      expect(r).toEqual([]);
    });

    it("treats no/empty accountIds as null filter", async () => {
      const ds = mockQueryRunner.manager as unknown as { query: jest.Mock };
      ds.query = jest.fn().mockResolvedValue([]);
      await service.getDailyBalances("user-1", "2024-01-01", "2024-12-31", []);
      expect(ds.query).toHaveBeenCalled();
    });

    it("keeps every day (step 1) for ranges within the point budget", async () => {
      const ds = mockQueryRunner.manager as unknown as { query: jest.Mock };
      ds.query = jest.fn().mockResolvedValue([]);
      await service.getDailyBalances("user-1", "2024-01-01", "2024-12-31", [
        "a1",
      ]);
      const params = ds.query.mock.calls[0][1];
      expect(params[2]).toBe("2024-01-01");
      expect(params[3]).toBe("2024-12-31");
      expect(params[4]).toBe(1); // 366 days <= 400 -> no downsampling
    });

    it("downsamples wide ranges with a step greater than 1", async () => {
      const ds = mockQueryRunner.manager as unknown as { query: jest.Mock };
      ds.query = jest.fn().mockResolvedValue([]);
      await service.getDailyBalances("user-1", "2010-01-01", "2024-12-31", [
        "a1",
      ]);
      const params = ds.query.mock.calls[0][1];
      expect(params[4]).toBeGreaterThan(1); // ~5479 days / 400 -> step 14
    });

    it("keeps today's point when downsampling a range that ends in the future", async () => {
      // A future-dated transaction moves the series' final point past today;
      // with a step > 1, today could fall between samples and the chart's
      // "Current" would read an earlier day's balance instead.
      jest.useFakeTimers({ now: new Date(2026, 9, 8, 12) });
      try {
        const ds = mockQueryRunner.manager as unknown as { query: jest.Mock };
        ds.query = jest
          .fn()
          .mockResolvedValueOnce([{ max_date: "2026-10-17" }])
          .mockResolvedValueOnce([]);
        await service.getDailyBalances("user-1", "2024-09-21", undefined, [
          "a1",
        ]);
        const [sql, params] = ds.query.mock.calls[1];
        expect(params[3]).toBe("2026-10-17");
        expect(params[4]).toBe(2); // 757 days -> step 2
        expect(params[6]).toBe("2026-10-08");
        expect(sql).toMatch(/OR date = \$7::DATE/);
      } finally {
        jest.useRealTimers();
      }
    });

    it("spans earliest to latest transaction when allTime and no startDate", async () => {
      const ds = mockQueryRunner.manager as unknown as { query: jest.Mock };
      ds.query = jest
        .fn()
        // allTime -> combined MIN/MAX probe (no separate future-extension probe)
        .mockResolvedValueOnce([
          { min_date: "2015-06-01", max_date: "2021-03-15" },
        ])
        // main rows query
        .mockResolvedValueOnce([]);
      await service.getDailyBalances(
        "user-1",
        undefined,
        undefined,
        ["a1"],
        true,
      );
      // Only the MIN/MAX probe and the main query run in all-time mode.
      expect(ds.query).toHaveBeenCalledTimes(2);
      const params = ds.query.mock.calls[1][1];
      expect(params[2]).toBe("2015-06-01"); // start = earliest transaction
      expect(params[3]).toBe("2021-03-15"); // end clamped to latest transaction
    });

    it("falls back to the one-year default and today when allTime finds no transactions", async () => {
      const ds = mockQueryRunner.manager as unknown as { query: jest.Mock };
      ds.query = jest
        .fn()
        .mockResolvedValueOnce([{ min_date: null, max_date: null }])
        .mockResolvedValueOnce([]);
      await service.getDailyBalances(
        "user-1",
        undefined,
        undefined,
        ["a1"],
        true,
      );
      const params = ds.query.mock.calls[1][1];
      expect(params[2]).toMatch(/^\d{4}-\d{2}-\d{2}$/); // start = one year ago
      expect(params[3]).toMatch(/^\d{4}-\d{2}-\d{2}$/); // end = today (not clamped)
    });

    it.each([
      ["2026-03-31T20:00:00Z", "Pacific/Auckland", "2025-04-01", "2026-04-01"],
      [
        "2026-04-01T03:00:00Z",
        "America/Los_Angeles",
        "2025-03-31",
        "2026-03-31",
      ],
      ["2026-03-31T20:00:00Z", "UTC", "2025-03-31", "2026-03-31"],
      ["2028-02-29T12:00:00Z", "UTC", "2027-02-28", "2028-02-29"],
    ])(
      "the one-year default is the user's day: %s in %s (#2365)",
      async (instant, timezone, start, end) => {
        jest.useFakeTimers({ now: new Date(instant) });
        try {
          const ds = mockQueryRunner.manager as unknown as {
            query: jest.Mock;
          };
          ds.query = jest
            .fn()
            .mockResolvedValueOnce([{ min_date: null, max_date: null }])
            .mockResolvedValueOnce([]);
          await requestContextStorage.run({ userId: "user-1", timezone }, () =>
            service.getDailyBalances(
              "user-1",
              undefined,
              undefined,
              ["a1"],
              true,
            ),
          );
          const params = ds.query.mock.calls[1][1];
          expect(params[2]).toBe(start);
          expect(params[3]).toBe(end);
        } finally {
          jest.useRealTimers();
        }
      },
    );

    it("does not probe for earliest transaction when startDate is given", async () => {
      const ds = mockQueryRunner.manager as unknown as { query: jest.Mock };
      ds.query = jest.fn().mockResolvedValue([]);
      await service.getDailyBalances(
        "user-1",
        "2024-01-01",
        "2024-12-31",
        ["a1"],
        true,
      );
      // endDate + startDate both supplied -> only the main query runs
      expect(ds.query).toHaveBeenCalledTimes(1);
      expect(ds.query.mock.calls[0][1][2]).toBe("2024-01-01");
    });
  });

  describe("applyDueTransactionBalances cron", () => {
    it("returns early when no users", async () => {
      const ds = mockQueryRunner.manager as unknown as { query: jest.Mock };
      // One sequenced mock serves both the timezone fan-out (still on
      // dataSource.query -- shared util, converted with a later R task) and the
      // per-timezone work that now runs through the withScopedDb manager.
      ds.query = mockDataSource.query = jest.fn().mockResolvedValue([]);
      await service.applyDueTransactionBalances();
      expect(ds.query).toHaveBeenCalledTimes(1);
    });

    it("groups invalid zones under UTC and still checks the next zone", async () => {
      const ds = mockQueryRunner.manager as unknown as { query: jest.Mock };
      ds.query = mockDataSource.query = jest
        .fn()
        .mockResolvedValueOnce([
          { user_id: "u1", timezone: "Invalid/Zone" },
          { user_id: "u2", timezone: null },
          { user_id: "u3", timezone: "browser" },
          { user_id: "u4", timezone: "America/Toronto" },
        ])
        .mockResolvedValue([]);

      await service.applyDueTransactionBalances();

      const groups = ds.query.mock.calls
        .filter(([sql]) => sql.includes("SELECT DISTINCT t.account_id"))
        .map(([, params]) => params[0]);
      expect(groups).toEqual([["u1", "u2", "u3"], ["u4"]]);
    });

    it("processes due balances for valid timezone", async () => {
      const ds = mockQueryRunner.manager as unknown as { query: jest.Mock };
      // One sequenced mock serves both the timezone fan-out (still on
      // dataSource.query -- shared util, converted with a later R task) and the
      // per-timezone work that now runs through the withScopedDb manager.
      ds.query = mockDataSource.query = jest
        .fn()
        // userRows
        .mockResolvedValueOnce([{ user_id: "u1", timezone: "America/Toronto" }])
        // accountRows
        .mockResolvedValueOnce([{ account_id: "a1" }])
        // read-only ledger figure vs the stored balance: a1 differs
        .mockResolvedValueOnce([
          { account_id: "a1", balance: "150", current_balance: "100" },
        ])
        // ...locked FOR UPDATE before the ledger is re-read, so the absolute
        // write cannot overwrite a delta that commits in between (audit P4-005)
        .mockResolvedValueOnce([{ id: "a1" }])
        // balances
        .mockResolvedValueOnce([{ account_id: "a1", balance: "150" }])
        // bulk UPDATE ... FROM (VALUES ...)
        .mockResolvedValueOnce(undefined);
      await service.applyDueTransactionBalances();
      // Balances applied via a single bulk UPDATE, not one update per account
      const bulkUpdateCall = ds.query.mock.calls.find(
        (c) =>
          typeof c[0] === "string" &&
          c[0].includes("UPDATE accounts SET current_balance"),
      );
      expect(bulkUpdateCall).toBeDefined();
      expect(bulkUpdateCall?.[1]).toEqual(["a1", 150]);
      // Catch-up window: a day the backend slept through is still selected.
      const selectCall = ds.query.mock.calls.find((c) =>
        String(c[0]).includes("SELECT DISTINCT t.account_id"),
      );
      expect(String(selectCall?.[0])).toContain("BETWEEN");
      expect(selectCall?.[1][2]).toBe(7);
      expect(accountsRepository.update).not.toHaveBeenCalled();
      // And the lock came first.
      const statements = ds.query.mock.calls.map((c) => String(c[0]));
      expect(
        statements.findIndex((sql) => sql.includes("FOR UPDATE")),
      ).toBeLessThan(
        statements.length -
          1 -
          [...statements]
            .reverse()
            .findIndex((sql) => sql.includes("COALESCE(SUM(t.amount)")),
      );
    });

    it("locks and writes nothing when every stored balance already matches the ledger", async () => {
      const ds = mockQueryRunner.manager as unknown as { query: jest.Mock };
      ds.query = mockDataSource.query = jest
        .fn()
        .mockResolvedValueOnce([{ user_id: "u1", timezone: "America/Toronto" }])
        .mockResolvedValueOnce([{ account_id: "a1" }, { account_id: "a2" }])
        .mockResolvedValueOnce([
          { account_id: "a1", balance: "150.0000", current_balance: "150.00" },
          { account_id: "a2", balance: "10", current_balance: "10" },
        ]);
      await service.applyDueTransactionBalances();
      const statements = ds.query.mock.calls.map((c) => String(c[0]));
      expect(statements.some((sql) => sql.includes("FOR UPDATE"))).toBe(false);
      expect(
        statements.some((sql) => sql.includes("UPDATE accounts SET")),
      ).toBe(false);
    });

    it("logs a failed timezone lookup and stops before balance work", async () => {
      const ds = mockQueryRunner.manager as unknown as { query: jest.Mock };
      ds.query = mockDataSource.query = jest
        .fn()
        .mockRejectedValue(new Error("db down"));
      const error = jest
        .spyOn(service["logger"], "error")
        .mockImplementation(() => undefined);

      try {
        await service.applyDueTransactionBalances();

        expect(ds.query).toHaveBeenCalledTimes(1);
        expect(error).toHaveBeenCalledWith(
          "Failed to apply deferred transaction balances: db down",
        );
      } finally {
        error.mockRestore();
      }
    });
  });

  describe("resolveByName", () => {
    it("returns the open account matching the name case-insensitively", async () => {
      jest.spyOn(service, "findAll").mockResolvedValue([
        { id: "a1", name: "Checking", currencyCode: "USD" },
        { id: "a2", name: "Savings", currencyCode: "CAD" },
      ] as never);

      const result = await service.resolveByName("user-1", "checking");
      expect(service.findAll).toHaveBeenCalledWith("user-1", false);
      expect(result).toEqual({
        id: "a1",
        name: "Checking",
        currencyCode: "USD",
      });
    });

    it("returns undefined when no open account matches", async () => {
      jest
        .spyOn(service, "findAll")
        .mockResolvedValue([
          { id: "a1", name: "Checking", currencyCode: "USD" },
        ] as never);
      const result = await service.resolveByName("user-1", "Nope");
      expect(result).toBeUndefined();
    });
  });

  describe("resolveLedgerReadScope (issue #2953)", () => {
    const joint = {
      id: "j1",
      userId: "owner-1",
      name: "Household",
      isClosed: false,
      ownerLabel: "Alex Owner",
    };

    const grantFor = (ownerUserId: string, ownerLabel: string) => ({
      delegationId: "d1",
      ownerUserId,
      ownerLabel,
      permissions: { canCreate: true, canEdit: true, canDelete: true },
    });

    beforeEach(() => {
      jest
        .spyOn(service, "findAll")
        .mockResolvedValue([
          { id: "a1", name: "Checking", isClosed: false },
        ] as never);
      jointAccountsService.jointGrantsFor.mockResolvedValue(
        new Map([["j1", grantFor("owner-1", "Alex Owner")]]),
      );
      accountsRepository.find.mockResolvedValue([joint]);
      jointAccountsService.jointAccessFor.mockResolvedValue({
        ownerUserId: "owner-1",
      });
    });

    it("reads the user's own accounts as the user, without reading joint ones", async () => {
      await expect(
        service.resolveLedgerReadScope("user-1", ["checking"]),
      ).resolves.toEqual({ readAsUserId: "user-1", accountIds: ["a1"] });
      await expect(service.resolveLedgerReadScope("user-1")).resolves.toEqual({
        readAsUserId: "user-1",
        accountIds: undefined,
      });
      expect(jointAccountsService.jointGrantsFor).not.toHaveBeenCalled();
    });

    it("reads one joint account, by name or id, as its owner", async () => {
      const expected = {
        readAsUserId: "owner-1",
        accountIds: ["j1"],
        jointOwnerName: "Alex Owner",
      };
      await expect(
        service.resolveLedgerReadScope("user-1", ["household"]),
      ).resolves.toEqual(expected);
      await expect(
        service.resolveLedgerReadScope("user-1", ["j1"]),
      ).resolves.toEqual(expected);
      // The register's read decision, not the listing alone.
      expect(jointAccountsService.jointAccessFor).toHaveBeenCalledWith(
        "user-1",
        "j1",
        "read",
      );
    });

    it("refuses a read the register would refuse", async () => {
      jointAccountsService.jointAccessFor.mockRejectedValue(
        new NotFoundException("Account with ID j1 not found"),
      );
      await expect(
        service.resolveLedgerReadScope("user-1", ["Household"]),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it("refuses a joint account named beside another, rather than mixing ledgers", async () => {
      const r = await service.resolveLedgerReadScope("user-1", [
        "Checking",
        "Household",
      ]);
      expect(r.error).toMatch(/"Household" is an account another user shares/);
      expect(r.accountIds).toBeUndefined();
    });

    it("refuses a name two joint accounts share, naming each owner and id", async () => {
      jointAccountsService.jointGrantsFor.mockResolvedValue(
        new Map([
          ["j1", grantFor("owner-1", "Alex Owner")],
          ["j2", grantFor("owner-2", "Sam")],
        ]),
      );
      accountsRepository.find.mockResolvedValue([
        joint,
        { ...joint, id: "j2" },
      ]);
      const r = await service.resolveLedgerReadScope("user-1", ["Household"]);
      expect(r.error).toMatch(/Alex Owner's \(id j1\), Sam's \(id j2\)/);
    });

    it("keeps the unknown-account error for a name that is neither", async () => {
      const r = await service.resolveLedgerReadScope("user-1", ["Ghost"]);
      expect(r.readAsUserId).toBe("user-1");
      expect(r.error).toBeDefined();
    });

    it("reads nothing joint while a delegate acts for the user", async () => {
      const r = await requestContextStorage.run(
        { userId: "user-1", realUserId: "delegate-9" },
        () => service.resolveLedgerReadScope("user-1", ["Household"]),
      );
      expect(r.readAsUserId).toBe("user-1");
      expect(r.error).toBeDefined();
      expect(jointAccountsService.jointGrantsFor).not.toHaveBeenCalled();
    });
  });

  describe("resolveAccountFilter", () => {
    it("returns accountIds: undefined when no names are supplied", async () => {
      const findAllSpy = jest.spyOn(service, "findAll");
      expect(await service.resolveAccountFilter("user-1")).toEqual({
        accountIds: undefined,
      });
      expect(await service.resolveAccountFilter("user-1", [])).toEqual({
        accountIds: undefined,
      });
      expect(findAllSpy).not.toHaveBeenCalled();
    });

    it("maps names to ids case-insensitively over open accounts", async () => {
      jest.spyOn(service, "findAll").mockResolvedValue([
        { id: "a1", name: "Checking", currencyCode: "USD" },
        { id: "a2", name: "RRSP", currencyCode: "CAD" },
      ] as never);

      const result = await service.resolveAccountFilter("user-1", [
        "checking",
        "RRSP",
      ]);
      expect(service.findAll).toHaveBeenCalledWith("user-1", false);
      expect(result).toEqual({ accountIds: ["a1", "a2"] });
    });

    it("rejects a partial historical selection when another name is ambiguous or an ID is unknown", async () => {
      const [first, second, separate, unknown] = [
        "e247d997-a631-43c0-84de-ea53937f4211",
        "77aa8989-5d64-49b6-9fa6-228c0fd0140b",
        "3e52e1f3-34ba-4fc0-b9c0-ee835d666bd0",
        "dcc0f14c-0f8d-400f-8ee1-8b4b31faf027",
      ];
      jest.spyOn(service, "findAll").mockResolvedValue([
        { id: first, name: "Savings", isClosed: true },
        { id: second, name: "SAVINGS", isClosed: true },
        { id: separate, name: "Checking", isClosed: false },
      ] as never);
      for (const names of [
        ["Checking", "savings"],
        ["SAVINGS", "Checking"],
      ]) {
        const result = await service.resolveAccountFilter(
          "user-1",
          names,
          "historical",
        );
        expect(result.accountIds).toBeUndefined();
        expect(result.error).toContain(`Closed: ${first}, ${second}`);
      }
      const result = await service.resolveAccountFilter(
        "user-1",
        [separate, unknown],
        "historical",
      );
      expect(result.accountIds).toBeUndefined();
      expect(result.error).toContain(`Unknown account: ${unknown}`);
      expect(service.findAll).toHaveBeenCalledWith("user-1", true);
    });

    it("asks for an ID when an open and a closed account share a name", async () => {
      const open = "3e52e1f3-34ba-4fc0-b9c0-ee835d666bd0";
      const closed = "e247d997-a631-43c0-84de-ea53937f4211";
      jest.spyOn(service, "findAll").mockResolvedValue([
        { id: open, name: "RRSP", isClosed: false },
        { id: closed, name: "RRSP", isClosed: true },
      ] as never);

      const ambiguous = await service.resolveAccountFilter(
        "user-1",
        ["RRSP"],
        "historical",
      );
      expect(ambiguous.accountIds).toBeUndefined();
      expect(ambiguous.error).toBe(
        `Choose an account ID for "RRSP". Open: ${open}. Closed: ${closed}.`,
      );

      const byId = await service.resolveAccountFilter(
        "user-1",
        [closed],
        "historical",
      );
      expect(byId).toEqual({ accountIds: [closed] });
    });

    it("returns a did-you-mean error when a name does not match", async () => {
      jest.spyOn(service, "findAll").mockResolvedValue([
        { id: "a1", name: "Checking", currencyCode: "USD" },
        { id: "a2", name: "Savings", currencyCode: "USD" },
      ] as never);

      const result = await service.resolveAccountFilter("user-1", ["Savngs"]);
      expect(result.accountIds).toBeUndefined();
      expect(result.error).toContain("Unknown account: Savngs.");
      expect(result.error).toContain("Did you mean 'Savings'?");
      expect(result.error).toContain("Call list_accounts");
    });

    it("errors on any unresolved name rather than running with a partial set", async () => {
      jest
        .spyOn(service, "findAll")
        .mockResolvedValue([
          { id: "a1", name: "Checking", currencyCode: "USD" },
        ] as never);

      const result = await service.resolveAccountFilter("user-1", [
        "Checking",
        "Nope",
      ]);
      expect(result.accountIds).toBeUndefined();
      expect(result.error).toContain("Unknown account: Nope.");
    });
  });

  describe("resolveBrokerageByNameOrId", () => {
    const id = "6b82a102-fe13-44b9-b5d8-5f2158d808c4";
    const accounts = [
      {
        id,
        name: "CA RRSP - Cash",
        currencyCode: "CAD",
        accountType: AccountType.INVESTMENT,
        accountSubType: AccountSubType.INVESTMENT_CASH,
      },
      {
        id: "d87d2a5d-92e4-409f-a8ee-8b6d138068df",
        name: "CA RRSP - Brokerage",
        currencyCode: "CAD",
        accountType: AccountType.INVESTMENT,
        accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      },
    ];

    it("resolves a UUID to the user's open account, case-insensitively", async () => {
      jest.spyOn(service, "findAll").mockResolvedValue(accounts as never);

      const result = await service.resolveBrokerageByNameOrId(
        "user-1",
        ` ${id.toUpperCase()} `,
      );

      expect(result.match).toEqual({
        id,
        name: "CA RRSP - Cash",
        currencyCode: "CAD",
      });
    });

    it("does not resolve a UUID that is not one of the user's open accounts", async () => {
      jest.spyOn(service, "findAll").mockResolvedValue(accounts as never);

      const result = await service.resolveBrokerageByNameOrId(
        "user-1",
        "11111111-1111-4111-8111-111111111111",
      );

      expect(result.match).toBeUndefined();
    });

    it("resolves a base name to its brokerage like resolveBrokerageByName", async () => {
      jest.spyOn(service, "findAll").mockResolvedValue(accounts as never);

      const result = await service.resolveBrokerageByNameOrId(
        "user-1",
        "CA RRSP",
      );

      expect(result.match?.name).toBe("CA RRSP - Brokerage");
    });
  });

  describe("resolveBrokerageByName", () => {
    const rrspBrokerage = {
      id: "b1",
      name: "RRSP - Brokerage",
      currencyCode: "CAD",
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
    };
    const rrspCash = {
      id: "c1",
      name: "RRSP - Cash",
      currencyCode: "CAD",
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_CASH,
    };

    it("returns an exact case-insensitive match over all open accounts", async () => {
      jest
        .spyOn(service, "findAll")
        .mockResolvedValue([
          rrspBrokerage,
          rrspCash,
          { id: "a1", name: "Checking", currencyCode: "USD" },
        ] as never);

      const result = await service.resolveBrokerageByName(
        "user-1",
        "rrsp - brokerage",
      );
      expect(service.findAll).toHaveBeenCalledWith("user-1", false);
      expect(result.match).toEqual({
        id: "b1",
        name: "RRSP - Brokerage",
        currencyCode: "CAD",
      });
      expect(result.candidates).toEqual([]);
    });

    it("resolves the base pair name to its brokerage account", async () => {
      jest
        .spyOn(service, "findAll")
        .mockResolvedValue([rrspBrokerage, rrspCash] as never);

      const result = await service.resolveBrokerageByName("user-1", "RRSP");
      expect(result.match).toEqual({
        id: "b1",
        name: "RRSP - Brokerage",
        currencyCode: "CAD",
      });
      expect(result.candidates).toEqual([]);
    });

    it("resolves the base name of a pair stored in another language", async () => {
      jest
        .spyOn(service, "findAll")
        .mockResolvedValue([
          { ...rrspBrokerage, name: "RRSP - Corretagem" },
        ] as never);

      const result = await service.resolveBrokerageByName("user-1", "RRSP");
      expect(result.match?.id).toBe("b1");
    });

    it("returns candidates when the base name is ambiguous", async () => {
      jest.spyOn(service, "findAll").mockResolvedValue([
        rrspBrokerage,
        {
          id: "b2",
          name: "RRSP - Brokerage",
          currencyCode: "CAD",
          accountType: AccountType.INVESTMENT,
          accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
        },
      ] as never);

      const result = await service.resolveBrokerageByName("user-1", "RRSP");
      expect(result.match).toBeUndefined();
      expect(result.candidates).toEqual([
        { id: "b1", name: "RRSP - Brokerage" },
        { id: "b2", name: "RRSP - Brokerage" },
      ]);
    });

    it("does not match the cash half of the pair by its base name", async () => {
      jest.spyOn(service, "findAll").mockResolvedValue([rrspCash] as never);

      const result = await service.resolveBrokerageByName("user-1", "RRSP");
      expect(result.match).toBeUndefined();
      expect(result.candidates).toEqual([]);
    });

    it("returns no match when nothing matches", async () => {
      jest
        .spyOn(service, "findAll")
        .mockResolvedValue([rrspBrokerage] as never);

      const result = await service.resolveBrokerageByName("user-1", "TFSA");
      expect(result.match).toBeUndefined();
      expect(result.candidates).toEqual([]);
    });
  });
});
