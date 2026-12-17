import { Test, TestingModule } from "@nestjs/testing";
import { DataSource, QueryFailedError } from "typeorm";
import { NotFoundException, BadRequestException } from "@nestjs/common";
import { ScheduledTransactionOverrideService } from "./scheduled-transaction-override.service";
import { ScheduledTransactionOverride } from "./entities/scheduled-transaction-override.entity";
import { ScheduledTransaction } from "./entities/scheduled-transaction.entity";
import {
  CreateScheduledTransactionOverrideDto,
  UpdateScheduledTransactionOverrideDto,
} from "./dto/scheduled-transaction-override.dto";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import {
  answerCategoryFinds,
  categoryFitRepoMock,
} from "../test-helpers/category-fit-testing";
import { Category } from "../categories/entities/category.entity";
import { Currency } from "../currencies/entities/currency.entity";
import { currencyPlacesRepoMock } from "../test-helpers/currency-places-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

describe("ScheduledTransactionOverrideService", () => {
  let service: ScheduledTransactionOverrideService;
  let overridesRepository: Record<string, jest.Mock>;
  let schedulesRepository: Record<string, jest.Mock>;
  let manager: Record<string, jest.Mock>;

  const scheduledTransactionId = "st-1";
  const overrideId = "override-1";

  const makeOverride = (
    overrides: Partial<ScheduledTransactionOverride> = {},
  ): ScheduledTransactionOverride =>
    ({
      id: overrideId,
      scheduledTransactionId,
      originalDate: "2025-01-15",
      overrideDate: "2025-01-16",
      amount: -100,
      categoryId: "cat-1",
      description: "Override description",
      isSplit: null,
      splits: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...overrides,
    }) as ScheduledTransactionOverride;

  const mockQueryBuilder = (result: any = null) => {
    const qb: Record<string, jest.Mock> = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(result),
    };
    return qb;
  };

  beforeEach(async () => {
    overridesRepository = {
      create: jest.fn().mockImplementation((data: any) => ({
        id: "new-override-id",
        ...data,
      })),
      save: jest
        .fn()
        .mockImplementation((entity: any) => Promise.resolve(entity)),
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      remove: jest.fn().mockResolvedValue(undefined),
      delete: jest.fn().mockResolvedValue({ affected: 0 }),
      count: jest.fn().mockResolvedValue(0),
      createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder()),
    };

    schedulesRepository = {
      findOne: jest.fn().mockResolvedValue({
        id: scheduledTransactionId,
        amountIsEstimated: false,
      }),
    };
    // Every category an override names is the owner's Expense category
    // unless a test says otherwise (the fit helper's reads).
    const categories = categoryFitRepoMock();
    const mocks = createScopedDbMocks([
      [ScheduledTransactionOverride, overridesRepository],
      [ScheduledTransaction, schedulesRepository],
      [Category, categories],
      [Currency, currencyPlacesRepoMock()],
    ]);
    const { dataSource } = mocks;
    manager = mocks.manager as unknown as Record<string, jest.Mock>;
    manager.find.mockImplementation(answerCategoryFinds(categories));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ScheduledTransactionOverrideService,
        { provide: DataSource, useValue: dataSource },
      ],
    }).compile();

    service = module.get<ScheduledTransactionOverrideService>(
      ScheduledTransactionOverrideService,
    );
  });

  describe("createOverride", () => {
    it("refuses opting an estimated occurrence in while it follows the estimate, under a lock on the schedule, writing nothing", async () => {
      schedulesRepository.findOne.mockResolvedValue({
        id: scheduledTransactionId,
        amountIsEstimated: true,
      });

      await expect(
        service.createOverride(scheduledTransactionId, {
          originalDate: "2025-02-15",
          overrideDate: "2025-02-15",
          autoPost: true,
        }),
      ).rejects.toThrow(BadRequestException);

      expect(schedulesRepository.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: scheduledTransactionId },
          lock: { mode: "pessimistic_read" },
        }),
      );
      expect(overridesRepository.save).not.toHaveBeenCalled();
    });

    it("takes the category-owner lock before the schedule's row lock when the override names a category", async () => {
      // `common/db/locks.ts`: the advisory lock first, then the row locks the
      // auto-post check and the fit take.
      await service.createOverride(scheduledTransactionId, {
        originalDate: "2025-02-15",
        overrideDate: "2025-02-15",
        amount: -80,
        categoryId: "cat-1",
        autoPost: true,
      });
      const ownerLock = manager.query.mock.calls.findIndex(([sql]) =>
        String(sql).includes("pg_advisory_xact_lock_shared"),
      );
      const firstRowLock = schedulesRepository.findOne.mock.calls.findIndex(
        ([options]) => options?.lock !== undefined,
      );
      expect(ownerLock).toBeGreaterThanOrEqual(0);
      expect(firstRowLock).toBeGreaterThanOrEqual(0);
      expect(manager.query.mock.invocationCallOrder[ownerLock]).toBeLessThan(
        schedulesRepository.findOne.mock.invocationCallOrder[firstRowLock],
      );
    });

    it("stores an estimated occurrence's opt-in once it states the amount", async () => {
      schedulesRepository.findOne.mockResolvedValue({
        id: scheduledTransactionId,
        amountIsEstimated: true,
      });

      await service.createOverride(scheduledTransactionId, {
        originalDate: "2025-02-15",
        overrideDate: "2025-02-15",
        amount: -80,
        autoPost: true,
      });

      expect(overridesRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ amount: -80, autoPost: true }),
      );
    });

    it("should create an override when no existing override for the date", async () => {
      overridesRepository.createQueryBuilder.mockReturnValue(
        mockQueryBuilder(null),
      );

      const dto: CreateScheduledTransactionOverrideDto = {
        originalDate: "2025-02-15",
        overrideDate: "2025-02-16",
        amount: -150,
        description: "Adjusted payment",
      };

      await service.createOverride(scheduledTransactionId, dto);

      expect(overridesRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          scheduledTransactionId,
          originalDate: "2025-02-15",
          overrideDate: "2025-02-16",
          amount: -150,
          description: "Adjusted payment",
        }),
      );
      expect(overridesRepository.save).toHaveBeenCalled();
    });

    it("should throw BadRequestException when override already exists for the date", async () => {
      overridesRepository.createQueryBuilder.mockReturnValue(
        mockQueryBuilder(makeOverride()),
      );

      const dto: CreateScheduledTransactionOverrideDto = {
        originalDate: "2025-01-15",
        overrideDate: "2025-01-16",
      };

      await expect(
        service.createOverride(scheduledTransactionId, dto),
      ).rejects.toThrow(BadRequestException);
    });

    /**
     * The pre-check is a courtesy; the constraint is the mechanism.
     *
     * Two concurrent creates for one recurrence slot both read no existing row
     * and both proceed -- a SELECT is not a lock. Before migration 168 nothing
     * downstream stopped them either: the table's uniqueness named
     * `override_date`, so two overrides could replace one occurrence and the
     * expander's `byOriginal` map kept whichever it saw first, letting row order
     * choose the amount, category and date a posting used.
     *
     * The loser must see the same 400 the pre-check gives, not a driver error:
     * a caller cannot be asked to tell the two paths apart.
     */
    it("reports the constraint's own refusal as the same bad request", async () => {
      overridesRepository.createQueryBuilder.mockReturnValue(
        mockQueryBuilder(null),
      );
      const conflict = new QueryFailedError("INSERT", [], new Error("dup"));
      (conflict as unknown as { driverError: unknown }).driverError = {
        code: "23505",
        constraint: "uq_sched_txn_overrides_occurrence",
      };
      overridesRepository.save.mockRejectedValueOnce(conflict);

      await expect(
        service.createOverride(scheduledTransactionId, {
          originalDate: "2025-02-15",
          overrideDate: "2025-02-16",
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it("does not claim an occurrence conflict for some other violation", async () => {
      // A message about the wrong thing sends the caller to fix something that
      // is not broken, so the match is on the constraint NAME, not on 23505.
      overridesRepository.createQueryBuilder.mockReturnValue(
        mockQueryBuilder(null),
      );
      const other = new QueryFailedError("INSERT", [], new Error("dup"));
      (other as unknown as { driverError: unknown }).driverError = {
        code: "23505",
        constraint: "some_other_unique_index",
      };
      overridesRepository.save.mockRejectedValueOnce(other);

      await expect(
        service.createOverride(scheduledTransactionId, {
          originalDate: "2025-02-15",
          overrideDate: "2025-02-16",
        }),
      ).rejects.toBe(other);
    });

    it("should handle optional fields being null", async () => {
      overridesRepository.createQueryBuilder.mockReturnValue(
        mockQueryBuilder(null),
      );

      const dto: CreateScheduledTransactionOverrideDto = {
        originalDate: "2025-02-15",
        overrideDate: "2025-02-15",
      };

      await service.createOverride(scheduledTransactionId, dto);

      expect(overridesRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: null,
          categoryId: null,
          description: null,
          isSplit: null,
          splits: null,
        }),
      );
    });

    it("should validate splits when isSplit is true", async () => {
      overridesRepository.createQueryBuilder.mockReturnValue(
        mockQueryBuilder(null),
      );

      const dto: CreateScheduledTransactionOverrideDto = {
        originalDate: "2025-02-15",
        overrideDate: "2025-02-15",
        amount: -100,
        isSplit: true,
        splits: [
          { amount: -60, memo: "Part 1" },
          { amount: -40, memo: "Part 2" },
        ],
      };

      await service.createOverride(scheduledTransactionId, dto);

      expect(overridesRepository.save).toHaveBeenCalled();
    });

    it("should throw BadRequestException when split amounts do not match total", async () => {
      overridesRepository.createQueryBuilder.mockReturnValue(
        mockQueryBuilder(null),
      );

      const dto: CreateScheduledTransactionOverrideDto = {
        originalDate: "2025-02-15",
        overrideDate: "2025-02-15",
        amount: -100,
        isSplit: true,
        splits: [
          { amount: -50, memo: "Part 1" },
          { amount: -40, memo: "Part 2" },
        ],
      };

      await expect(
        service.createOverride(scheduledTransactionId, dto),
      ).rejects.toThrow(BadRequestException);
    });

    it("should throw BadRequestException when isSplit is true but amount is missing", async () => {
      overridesRepository.createQueryBuilder.mockReturnValue(
        mockQueryBuilder(null),
      );

      const dto: CreateScheduledTransactionOverrideDto = {
        originalDate: "2025-02-15",
        overrideDate: "2025-02-15",
        isSplit: true,
        splits: [
          { amount: -60, memo: "Part 1" },
          { amount: -40, memo: "Part 2" },
        ],
      };

      await expect(
        service.createOverride(scheduledTransactionId, dto),
      ).rejects.toThrow(BadRequestException);
    });

    it("should throw BadRequestException when splits have fewer than 2 entries", async () => {
      overridesRepository.createQueryBuilder.mockReturnValue(
        mockQueryBuilder(null),
      );

      const dto: CreateScheduledTransactionOverrideDto = {
        originalDate: "2025-02-15",
        overrideDate: "2025-02-15",
        amount: -100,
        isSplit: true,
        splits: [{ amount: -100, memo: "Only one" }],
      };

      await expect(
        service.createOverride(scheduledTransactionId, dto),
      ).rejects.toThrow(BadRequestException);
    });

    it("should allow zero amount splits when total matches", async () => {
      overridesRepository.createQueryBuilder.mockReturnValue(
        mockQueryBuilder(null),
      );

      const dto: CreateScheduledTransactionOverrideDto = {
        originalDate: "2025-02-15",
        overrideDate: "2025-02-15",
        amount: -100,
        isSplit: true,
        splits: [
          { amount: -100, memo: "Part 1" },
          { amount: 0, memo: "Zero part" },
        ],
      };

      await service.createOverride(scheduledTransactionId, dto);
      expect(overridesRepository.save).toHaveBeenCalled();
    });

    it("should map splits with null categoryId and memo", async () => {
      overridesRepository.createQueryBuilder.mockReturnValue(
        mockQueryBuilder(null),
      );

      const dto: CreateScheduledTransactionOverrideDto = {
        originalDate: "2025-02-15",
        overrideDate: "2025-02-15",
        amount: -100,
        isSplit: true,
        splits: [{ amount: -60 }, { amount: -40 }],
      };

      await service.createOverride(scheduledTransactionId, dto);

      expect(overridesRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          splits: [
            {
              // Server-generated stable id (issue #1167 F4).
              id: expect.any(String),
              splitKind: undefined,
              categoryId: null,
              transferAccountId: null,
              investment: undefined,
              amount: -60,
              memo: null,
            },
            {
              id: expect.any(String),
              splitKind: undefined,
              categoryId: null,
              transferAccountId: null,
              investment: undefined,
              amount: -40,
              memo: null,
            },
          ],
        }),
      );
    });
  });

  describe("a transfer line's received amount (INV-SCHEDSPLITFX-002)", () => {
    /** The schedule sits in a CAD account; `usd-1` is USD and `cad-2` is CAD. */
    const answerAccounts = () =>
      manager.query.mockImplementation(async (sql: string, params: any[]) => {
        if (sql.includes("st.account_id")) return [{ currency_code: "CAD" }];
        const currencyOf: Record<string, string> = {
          "usd-1": "USD",
          "cad-2": "CAD",
        };
        // The other locking reads of the write answer as they did before.
        if (!sql.includes("FROM accounts a")) return undefined;
        return (params[0] as string[])
          .filter((id) => id in currencyOf)
          .map((id) => ({ id, currency_code: currencyOf[id] }));
      });

    const splitDto = (
      line: Record<string, unknown>,
    ): CreateScheduledTransactionOverrideDto => ({
      originalDate: "2025-02-15",
      overrideDate: "2025-02-15",
      amount: -100,
      isSplit: true,
      splits: [
        { transferAccountId: "usd-1", amount: -40, ...line },
        { categoryId: "cat-1", amount: -60 },
      ],
    });

    it("stores the figure beside the pair derived from the two accounts", async () => {
      answerAccounts();
      overridesRepository.createQueryBuilder.mockReturnValue(
        mockQueryBuilder(null),
      );

      await service.createOverride(
        scheduledTransactionId,
        splitDto({ transferTargetAmount: 28.75 }),
      );

      const stored = overridesRepository.create.mock.calls[0][0].splits;
      expect(stored[0]).toMatchObject({
        transferAccountId: "usd-1",
        amount: -40,
        transferTargetAmount: 28.75,
        transferTargetFromCurrency: "CAD",
        transferTargetToCurrency: "USD",
      });
      expect(stored[1]).not.toHaveProperty("transferTargetAmount");
    });

    it("refuses a same-currency figure that differs, writing nothing", async () => {
      answerAccounts();
      overridesRepository.createQueryBuilder.mockReturnValue(
        mockQueryBuilder(null),
      );

      await expect(
        service.createOverride(
          scheduledTransactionId,
          splitDto({ transferAccountId: "cad-2", transferTargetAmount: 39 }),
        ),
      ).rejects.toThrow(BadRequestException);
      expect(overridesRepository.save).not.toHaveBeenCalled();
    });

    it("gives the lines an update sends their pair, before the save", async () => {
      answerAccounts();
      overridesRepository.findOne.mockResolvedValue(
        makeOverride({ isSplit: true, amount: -100 }),
      );

      await service.updateOverride(scheduledTransactionId, overrideId, {
        isSplit: true,
        amount: -100,
        splits: splitDto({ transferTargetAmount: 28.75 }).splits,
      });

      expect(overridesRepository.save.mock.calls[0][0].splits[0]).toMatchObject(
        {
          transferTargetAmount: 28.75,
          transferTargetFromCurrency: "CAD",
          transferTargetToCurrency: "USD",
        },
      );
    });

    it("leaves stored lines and their pair alone when an update sends none", async () => {
      answerAccounts();
      const storedLines = [
        {
          id: "os-1",
          categoryId: null,
          transferAccountId: "usd-1",
          amount: -40,
          transferTargetAmount: 28.75,
          // Stated while the schedule's account was a EUR one.
          transferTargetFromCurrency: "EUR",
          transferTargetToCurrency: "USD",
        },
      ];
      overridesRepository.findOne.mockResolvedValue(
        makeOverride({ isSplit: true, amount: -100, splits: storedLines }),
      );

      await service.updateOverride(scheduledTransactionId, overrideId, {
        description: "moved",
      });

      // Re-deriving the pair here would bless a figure for a pair nobody
      // stated it against.
      expect(overridesRepository.save.mock.calls[0][0].splits).toEqual(
        storedLines,
      );
    });
  });

  describe("findOverrides", () => {
    it("should return all overrides for a scheduled transaction", async () => {
      const overrides = [
        makeOverride({ id: "o1", originalDate: "2025-01-15" }),
        makeOverride({ id: "o2", originalDate: "2025-02-15" }),
      ];
      overridesRepository.find.mockResolvedValue(overrides);

      const result = await service.findOverrides(scheduledTransactionId);

      expect(result).toHaveLength(2);
      expect(overridesRepository.find).toHaveBeenCalledWith({
        where: { scheduledTransactionId },
        relations: ["category"],
        order: { overrideDate: "ASC" },
      });
    });

    it("should return empty array when no overrides exist", async () => {
      overridesRepository.find.mockResolvedValue([]);

      const result = await service.findOverrides(scheduledTransactionId);

      expect(result).toEqual([]);
    });
  });

  describe("findOverride", () => {
    it("should return the override when found", async () => {
      const override = makeOverride();
      overridesRepository.findOne.mockResolvedValue(override);

      const result = await service.findOverride(
        scheduledTransactionId,
        overrideId,
      );

      expect(result).toEqual(override);
      expect(overridesRepository.findOne).toHaveBeenCalledWith({
        where: { id: overrideId, scheduledTransactionId },
        relations: ["category"],
      });
    });

    it("should throw NotFoundException when override is not found", async () => {
      overridesRepository.findOne.mockResolvedValue(null);

      await expect(
        service.findOverride(scheduledTransactionId, "non-existent"),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe("findOverrideByDate", () => {
    it("should find an override matching the given date", async () => {
      const override = makeOverride({ originalDate: "2025-01-15" });
      overridesRepository.find.mockResolvedValue([override]);

      const result = await service.findOverrideByDate(
        scheduledTransactionId,
        "2025-01-15",
      );

      expect(result).toEqual(override);
    });

    it("should return null when no override matches the date", async () => {
      overridesRepository.find.mockResolvedValue([
        makeOverride({ originalDate: "2025-02-15" }),
      ]);

      const result = await service.findOverrideByDate(
        scheduledTransactionId,
        "2025-01-15",
      );

      expect(result).toBeNull();
    });

    it("should normalize date by stripping time component", async () => {
      const override = makeOverride({ originalDate: "2025-01-15" });
      overridesRepository.find.mockResolvedValue([override]);

      const result = await service.findOverrideByDate(
        scheduledTransactionId,
        "2025-01-15T12:00:00Z",
      );

      expect(result).toEqual(override);
    });

    it("should return null when no overrides exist at all", async () => {
      overridesRepository.find.mockResolvedValue([]);

      const result = await service.findOverrideByDate(
        scheduledTransactionId,
        "2025-01-15",
      );

      expect(result).toBeNull();
    });
  });

  describe("updateOverride", () => {
    it("does not recreate an override consumed before the edit locks it", async () => {
      overridesRepository.findOne.mockImplementation(async (options) =>
        options.lock ? null : makeOverride(),
      );
      await expect(
        service.updateOverride(scheduledTransactionId, overrideId, {
          amount: -200,
        }),
      ).rejects.toThrow(NotFoundException);
      expect(overridesRepository.save).not.toHaveBeenCalled();
      expect(schedulesRepository.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ lock: { mode: "pessimistic_read" } }),
      );
    });

    it("should update override amount", async () => {
      const existing = makeOverride();
      overridesRepository.findOne.mockResolvedValue(existing);

      const dto: UpdateScheduledTransactionOverrideDto = {
        amount: -200,
      };

      await service.updateOverride(scheduledTransactionId, overrideId, dto);

      expect(overridesRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ amount: -200 }),
      );
    });

    it("should update override description", async () => {
      const existing = makeOverride();
      overridesRepository.findOne.mockResolvedValue(existing);

      const dto: UpdateScheduledTransactionOverrideDto = {
        description: "New description",
      };

      await service.updateOverride(scheduledTransactionId, overrideId, dto);

      expect(overridesRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ description: "New description" }),
      );
    });

    it("should update override categoryId to null", async () => {
      const existing = makeOverride({ categoryId: "cat-1" });
      overridesRepository.findOne.mockResolvedValue(existing);

      const dto: UpdateScheduledTransactionOverrideDto = {
        categoryId: null,
      };

      await service.updateOverride(scheduledTransactionId, overrideId, dto);

      expect(overridesRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ categoryId: null }),
      );
    });

    it("should update override with splits", async () => {
      const existing = makeOverride({ amount: -100 });
      overridesRepository.findOne.mockResolvedValue(existing);

      const dto: UpdateScheduledTransactionOverrideDto = {
        isSplit: true,
        splits: [
          { amount: -60, categoryId: "cat-a" },
          { amount: -40, categoryId: "cat-b" },
        ],
      };

      await service.updateOverride(scheduledTransactionId, overrideId, dto);

      expect(overridesRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          isSplit: true,
          splits: expect.arrayContaining([
            expect.objectContaining({ amount: -60, categoryId: "cat-a" }),
            expect.objectContaining({ amount: -40, categoryId: "cat-b" }),
          ]),
        }),
      );
    });

    it("should validate splits against existing amount when update amount not provided", async () => {
      const existing = makeOverride({ amount: -100 });
      overridesRepository.findOne.mockResolvedValue(existing);

      const dto: UpdateScheduledTransactionOverrideDto = {
        isSplit: true,
        splits: [
          { amount: -60, memo: "Part 1" },
          { amount: -30, memo: "Part 2" }, // sum = -90, not -100
        ],
      };

      await expect(
        service.updateOverride(scheduledTransactionId, overrideId, dto),
      ).rejects.toThrow(BadRequestException);
    });

    it("should throw BadRequestException when splits with amount null", async () => {
      const existing = makeOverride({ amount: null });
      overridesRepository.findOne.mockResolvedValue(existing);

      const dto: UpdateScheduledTransactionOverrideDto = {
        isSplit: true,
        splits: [
          { amount: -60, memo: "Part 1" },
          { amount: -40, memo: "Part 2" },
        ],
      };

      await expect(
        service.updateOverride(scheduledTransactionId, overrideId, dto),
      ).rejects.toThrow(BadRequestException);
    });

    it("should throw NotFoundException when override does not exist", async () => {
      overridesRepository.findOne.mockResolvedValue(null);

      const dto: UpdateScheduledTransactionOverrideDto = {
        amount: -200,
      };

      await expect(
        service.updateOverride(scheduledTransactionId, "non-existent", dto),
      ).rejects.toThrow(NotFoundException);
    });

    it("should not change fields when not provided in dto", async () => {
      const existing = makeOverride({
        amount: -100,
        description: "Original",
        categoryId: "cat-1",
      });
      overridesRepository.findOne.mockResolvedValue(existing);

      const dto: UpdateScheduledTransactionOverrideDto = {};

      await service.updateOverride(scheduledTransactionId, overrideId, dto);

      expect(overridesRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: -100,
          description: "Original",
          categoryId: "cat-1",
        }),
      );
    });
  });

  describe("removeOverride", () => {
    it("should remove the override when found", async () => {
      const existing = makeOverride();
      overridesRepository.findOne.mockResolvedValue(existing);

      await service.removeOverride(scheduledTransactionId, overrideId);

      expect(overridesRepository.remove).toHaveBeenCalledWith(existing);
    });

    it("should throw NotFoundException when override does not exist", async () => {
      overridesRepository.findOne.mockResolvedValue(null);

      await expect(
        service.removeOverride(scheduledTransactionId, "non-existent"),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe("removeAllOverrides", () => {
    it("should delete all overrides for a scheduled transaction", async () => {
      overridesRepository.delete.mockResolvedValue({ affected: 3 });

      const count = await service.removeAllOverrides(scheduledTransactionId);

      expect(count).toBe(3);
      expect(overridesRepository.delete).toHaveBeenCalledWith({
        scheduledTransactionId,
      });
    });

    it("should return 0 when no overrides exist", async () => {
      overridesRepository.delete.mockResolvedValue({ affected: 0 });

      const count = await service.removeAllOverrides(scheduledTransactionId);

      expect(count).toBe(0);
    });

    it("should return 0 when affected is undefined", async () => {
      overridesRepository.delete.mockResolvedValue({});

      const count = await service.removeAllOverrides(scheduledTransactionId);

      expect(count).toBe(0);
    });
  });

  describe("hasOverrides", () => {
    it("should return hasOverrides: true with count when overrides exist", async () => {
      overridesRepository.count.mockResolvedValue(5);

      const result = await service.hasOverrides(scheduledTransactionId);

      expect(result).toEqual({ hasOverrides: true, count: 5 });
      expect(overridesRepository.count).toHaveBeenCalledWith({
        where: { scheduledTransactionId },
      });
    });

    it("should return hasOverrides: false with count 0 when no overrides", async () => {
      overridesRepository.count.mockResolvedValue(0);

      const result = await service.hasOverrides(scheduledTransactionId);

      expect(result).toEqual({ hasOverrides: false, count: 0 });
    });
  });
  describe("transfer lines' accounts (INV-ACCOUNTDELETE-001)", () => {
    const transferSplits = [
      { amount: -60, transferAccountId: "ACC-B" },
      { amount: -40, transferAccountId: "acc-b" },
    ];
    const lockCalls = () =>
      manager.query.mock.calls.filter(
        ([sql]: [string]) =>
          typeof sql === "string" && sql.includes("FOR SHARE OF a"),
      );

    it("share-locks each account a create's lines transfer into, once, before saving", async () => {
      manager.query.mockResolvedValue([{ id: "acc-b" }]);

      await service.createOverride(scheduledTransactionId, {
        originalDate: "2025-02-15",
        overrideDate: "2025-02-15",
        amount: -100,
        isSplit: true,
        splits: transferSplits,
      });

      expect(lockCalls()).toHaveLength(1);
      expect(lockCalls()[0][1]).toEqual([["acc-b"], scheduledTransactionId]);
      expect(manager.query.mock.invocationCallOrder[0]).toBeLessThan(
        overridesRepository.save.mock.invocationCallOrder[0],
      );
    });

    it("refuses a create whose line names an account the schedule's owner does not have", async () => {
      manager.query.mockResolvedValue([]);

      await expect(
        service.createOverride(scheduledTransactionId, {
          originalDate: "2025-02-15",
          overrideDate: "2025-02-15",
          amount: -100,
          isSplit: true,
          splits: transferSplits,
        }),
      ).rejects.toThrow(NotFoundException);
      expect(overridesRepository.save).not.toHaveBeenCalled();
    });

    it("refuses an update whose line names a missing account", async () => {
      overridesRepository.findOne.mockResolvedValue(
        makeOverride({ amount: -100 }),
      );
      manager.query.mockResolvedValue([]);

      await expect(
        service.updateOverride(scheduledTransactionId, overrideId, {
          isSplit: true,
          splits: transferSplits,
        }),
      ).rejects.toThrow(NotFoundException);
      expect(overridesRepository.save).not.toHaveBeenCalled();
    });

    it("proves the stored lines an update switches back on", async () => {
      overridesRepository.findOne.mockResolvedValue(
        makeOverride({
          amount: -100,
          isSplit: false,
          splits: [
            { categoryId: null, transferAccountId: "acc-b", amount: -60 },
            { categoryId: "cat-a", amount: -40 },
          ],
        }),
      );
      manager.query.mockResolvedValue([]);

      await expect(
        service.updateOverride(scheduledTransactionId, overrideId, {
          isSplit: true,
        }),
      ).rejects.toThrow(NotFoundException);
      expect(lockCalls()[0][1]).toEqual([["acc-b"], scheduledTransactionId]);
      expect(overridesRepository.save).not.toHaveBeenCalled();
    });

    it("leaves a non-split override's stored lines alone on an unrelated update", async () => {
      overridesRepository.findOne.mockResolvedValue(
        makeOverride({
          isSplit: false,
          splits: [
            { categoryId: null, transferAccountId: "acc-gone", amount: -100 },
          ],
        }),
      );

      await service.updateOverride(scheduledTransactionId, overrideId, {
        description: "Moved",
      });

      expect(lockCalls()).toHaveLength(0);
      expect(overridesRepository.save).toHaveBeenCalled();
    });

    it("asks nothing when no line transfers", async () => {
      await service.createOverride(scheduledTransactionId, {
        originalDate: "2025-02-15",
        overrideDate: "2025-02-15",
        amount: -100,
        isSplit: true,
        splits: [
          { amount: -60, categoryId: "cat-a" },
          { amount: -40, categoryId: "cat-b" },
        ],
      });

      expect(lockCalls()).toHaveLength(0);
    });
  });
});
