import { BadRequestException, NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";
import { Account } from "../accounts/entities/account.entity";
import { Category } from "../categories/entities/category.entity";
import { Currency } from "../currencies/entities/currency.entity";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import { UserPreference } from "../users/entities/user-preference.entity";
import { UpdateSuperannuationSettingsDto } from "./dto/superannuation.dto";
import { SuperannuationFund } from "./entities/superannuation-fund.entity";
import { SuperannuationSettings } from "./entities/superannuation-settings.entity";
import {
  DEFAULT_CONCESSIONAL_CAP,
  DEFAULT_NON_CONCESSIONAL_CAP,
  SuperannuationService,
} from "./superannuation.service";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

jest.mock("../common/date-utils", () => ({
  ...jest.requireActual("../common/date-utils"),
  todayYMD: () => "2026-12-06",
}));

/**
 * `SuperannuationService` (docs/specs/superannuation.md section 6): every
 * refusal runs before the write, a cash half is keyed by its brokerage, and
 * the settings answer defaults until the owner saves their own.
 */
describe("SuperannuationService", () => {
  const userId = "user-1";
  let accounts: Record<string, jest.Mock>;
  let categories: Record<string, jest.Mock>;
  let currencies: Record<string, jest.Mock>;
  let prefs: Record<string, jest.Mock>;
  let funds: Record<string, jest.Mock>;
  let settings: Record<string, jest.Mock>;
  let scoped: ReturnType<typeof createScopedDbMocks>;
  let service: SuperannuationService;

  const dto = (
    overrides: Partial<UpdateSuperannuationSettingsDto> = {},
  ): UpdateSuperannuationSettingsDto =>
    ({
      concessionalCap: 30000,
      nonConcessionalCap: 120000,
      currencyCode: "AUD",
      employerCategoryId: "cat-employer",
      salarySacrificeCategoryId: null,
      personalConcessionalCategoryId: null,
      nonConcessionalCategoryId: null,
      feesCategoryId: "cat-fees",
      insuranceCategoryId: null,
      taxCategoryId: null,
      ...overrides,
    }) as UpdateSuperannuationSettingsDto;

  const fundRow = {
    id: "fund-1",
    account_id: "acc-brokerage",
    name: "AustralianSuper",
    currency_code: "AUD",
    is_closed: false,
    preservation_date: "2045-07-01",
  };

  beforeEach(() => {
    accounts = { findOne: jest.fn() };
    categories = { count: jest.fn().mockResolvedValue(1) };
    currencies = { findOne: jest.fn().mockResolvedValue({ code: "AUD" }) };
    prefs = {
      findOne: jest.fn().mockResolvedValue({ defaultCurrency: "AUD" }),
    };
    funds = { upsert: jest.fn(), delete: jest.fn() };
    settings = {
      findOne: jest.fn().mockResolvedValue(null),
      upsert: jest.fn(),
    };
    scoped = createScopedDbMocks([
      [Account, accounts],
      [Category, categories],
      [Currency, currencies],
      [UserPreference, prefs],
      [SuperannuationFund, funds],
      [SuperannuationSettings, settings],
    ]);
    scoped.manager.query.mockResolvedValue([]);
    service = new SuperannuationService(
      scoped.dataSource as unknown as DataSource,
    );
  });

  describe("settings", () => {
    it("answers the default caps in the reader's currency before a save", async () => {
      const result = await service.getSettings(userId);
      expect(result).toEqual(
        expect.objectContaining({
          concessionalCap: DEFAULT_CONCESSIONAL_CAP,
          nonConcessionalCap: DEFAULT_NON_CONCESSIONAL_CAP,
          currencyCode: "AUD",
          employerCategoryId: null,
          saved: false,
        }),
      );
    });

    it("answers the saved row once there is one", async () => {
      settings.findOne.mockResolvedValue({
        concessionalCap: "30000.00000000",
        nonConcessionalCap: 120000,
        currencyCode: "AUD",
        employerCategoryId: "cat-employer",
      });
      const result = await service.getSettings(userId);
      expect(result).toEqual(
        expect.objectContaining({
          concessionalCap: 30000,
          employerCategoryId: "cat-employer",
          feesCategoryId: null,
          saved: true,
        }),
      );
      expect(prefs.findOne).not.toHaveBeenCalled();
    });

    it("upserts one row per owner after checking every category", async () => {
      await service.updateSettings(userId, dto());
      expect(categories.count).toHaveBeenCalledTimes(2);
      expect(settings.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          userId,
          concessionalCap: 30000,
          employerCategoryId: "cat-employer",
          feesCategoryId: "cat-fees",
          taxCategoryId: null,
        }),
        ["userId"],
      );
    });

    it("refuses one category in two roles before writing", async () => {
      await expect(
        service.updateSettings(
          userId,
          dto({ salarySacrificeCategoryId: "cat-employer" }),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(settings.upsert).not.toHaveBeenCalled();
    });

    it("refuses another owner's category before writing", async () => {
      categories.count.mockResolvedValue(0);
      await expect(
        service.updateSettings(userId, dto()),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(settings.upsert).not.toHaveBeenCalled();
    });

    it("refuses an unknown currency before writing", async () => {
      currencies.findOne.mockResolvedValue(null);
      await expect(
        service.updateSettings(userId, dto({ currencyCode: "ZZZ" })),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(settings.upsert).not.toHaveBeenCalled();
    });
  });

  describe("funds", () => {
    it("keys a cash half by its brokerage", async () => {
      accounts.findOne.mockResolvedValue({
        id: "acc-cash",
        accountType: "INVESTMENT",
        accountSubType: "INVESTMENT_CASH",
        linkedAccountId: "acc-brokerage",
      });
      scoped.manager.query.mockResolvedValue([fundRow]);
      const result = await service.upsertFund(userId, "acc-cash", {
        preservationDate: "2045-07-01",
      });
      expect(funds.upsert).toHaveBeenCalledWith(
        {
          userId,
          accountId: "acc-brokerage",
          preservationDate: "2045-07-01",
        },
        ["accountId"],
      );
      expect(result).toEqual({
        id: "fund-1",
        accountId: "acc-brokerage",
        accountName: "AustralianSuper",
        currencyCode: "AUD",
        isClosed: false,
        preservationDate: "2045-07-01",
      });
    });

    it("refuses an account that is not an investment account", async () => {
      accounts.findOne.mockResolvedValue({
        id: "acc-chq",
        accountType: "CHEQUING",
      });
      await expect(
        service.upsertFund(userId, "acc-chq", { preservationDate: null }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(funds.upsert).not.toHaveBeenCalled();
    });

    it("refuses an account the owner does not have", async () => {
      accounts.findOne.mockResolvedValue(null);
      await expect(service.removeFund(userId, "acc-x")).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(funds.delete).not.toHaveBeenCalled();
    });

    it("removes a standalone investment account's fund by its own id", async () => {
      accounts.findOne.mockResolvedValue({
        id: "acc-solo",
        accountType: "INVESTMENT",
        accountSubType: null,
        linkedAccountId: null,
      });
      await service.removeFund(userId, "acc-solo");
      expect(funds.delete).toHaveBeenCalledWith({
        userId,
        accountId: "acc-solo",
      });
    });

    it("lists the funds with their account names", async () => {
      scoped.manager.query.mockResolvedValue([fundRow]);
      const result = await service.listFunds(userId);
      expect(result[0].accountName).toBe("AustralianSuper");
      expect(scoped.manager.query.mock.calls[0][1]).toEqual([userId]);
    });
  });

  describe("summary", () => {
    it("reads nothing from the ledger without a fund", async () => {
      const result = await service.summary(userId);
      expect(result.financialYear).toBe(2027);
      expect(result.funds).toEqual([]);
      // Only the fund list was read.
      expect(scoped.manager.query).toHaveBeenCalledTimes(1);
    });

    it("skips the category read when no role is chosen, but still reports transfers", async () => {
      scoped.manager.query
        .mockResolvedValueOnce([fundRow])
        .mockResolvedValueOnce([
          { fund_id: "fund-1", count: 2, amount: "750.50000000" },
        ]);
      const result = await service.summary(userId, 2026);
      expect(result.startDate).toBe("2025-07-01");
      expect(scoped.manager.query).toHaveBeenCalledTimes(2);
      expect(scoped.manager.query.mock.calls[1][1]).toEqual([
        userId,
        "2025-07-01",
        "2026-06-30",
      ]);
      expect(result.funds[0].uncategorisedTransfersIn).toEqual({
        count: 2,
        amount: 750.5,
      });
    });

    it("sums the role categories over the year", async () => {
      settings.findOne.mockResolvedValue({
        concessionalCap: 30000,
        nonConcessionalCap: 120000,
        currencyCode: "AUD",
        employerCategoryId: "cat-employer",
        feesCategoryId: "cat-fees",
      });
      scoped.manager.query
        .mockResolvedValueOnce([fundRow])
        .mockResolvedValueOnce([
          {
            fund_id: "fund-1",
            category_id: "cat-employer",
            amount: "7200.00000000",
          },
          { fund_id: "fund-1", category_id: "cat-fees", amount: "-60" },
        ])
        .mockResolvedValueOnce([]);
      const result = await service.summary(userId);
      expect(scoped.manager.query.mock.calls[1][1]).toEqual([
        userId,
        "2026-07-01",
        "2027-06-30",
        ["cat-employer", "cat-fees"],
      ]);
      expect(result.concessional.remaining).toBe(22800);
      expect(result.funds[0].amounts.fees).toBe(60);
      expect(result.funds[0].preserved).toBe(true);
    });
  });
});
