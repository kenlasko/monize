import { MAX_FILTER_IDS } from "./dto/bulk-update.dto";
import { IncomeExpenseSide } from "../common/income-expense-posting";
import {
  PAGINATION_MAX_LIMIT,
  PAGINATION_MAX_PAGE,
} from "../common/dto/pagination-query.dto";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { Test, TestingModule } from "@nestjs/testing";
import type { Response } from "express";
import { admitPat } from "../auth/pat-access/pat-bearer";
import { TransactionsController } from "./transactions.controller";
import { TransactionsService } from "./transactions.service";
import {
  DELEGATE_OPERATION_KEY,
  DELEGATED_TRANSFER_PARAM_KEY,
} from "../delegation/decorators/delegate-access.decorator";
import { DelegateTransferMaskInterceptor } from "../delegation/interceptors/delegate-transfer-mask.interceptor";
import { DelegationService } from "../delegation/delegation.service";
import { TransactionBulkCreateService } from "./transaction-bulk-create.service";
import { TransactionConversionService } from "./transaction-conversion.service";

describe("TransactionsController", () => {
  let controller: TransactionsController;
  let mockService: Record<string, jest.Mock>;
  let mockJointAccounts: Record<string, jest.Mock>;
  let mockJointRegister: Record<string, jest.Mock>;
  let mockCrossOwnerAccess: Record<string, jest.Mock>;
  let mockDelegationService: Record<string, jest.Mock>;
  let mockBulkCreate: Record<string, jest.Mock>;
  let mockConversion: Record<string, jest.Mock>;
  const mockReq = { user: { id: "user-1" } };
  /** The passthrough response a create handler may set a status on. */
  const mockRes = () =>
    ({ status: jest.fn() }) as never as Response & {
      status: jest.Mock;
    };

  // Valid UUIDs for testing
  const uuid1 = "00000000-0000-0000-0000-000000000001";
  const uuid2 = "00000000-0000-0000-0000-000000000002";
  const uuid3 = "00000000-0000-0000-0000-000000000003";
  /** Position of `jointAccountIds` among `TransactionsService.findAll`'s args. */
  const JOINT_IDS_ARG = 20;

  beforeEach(async () => {
    mockService = {
      createWithOutcome: jest.fn(),
      createTransferWithOutcome: jest.fn(),
      findAll: jest.fn(),
      findRegisterExportRows: jest.fn(),
      findOne: jest.fn(),
      findOneForDisplay: jest.fn(),
      update: jest.fn(),
      remove: jest.fn(),
      markCleared: jest.fn(),
      reconcile: jest.fn(),
      unreconcile: jest.fn(),
      confirmAmount: jest.fn(),
      updateStatus: jest.fn(),
      getReconciliationData: jest.fn(),
      bulkReconcile: jest.fn(),
      getSplits: jest.fn(),
      updateSplits: jest.fn(),
      addSplit: jest.fn(),
      removeSplit: jest.fn(),
      getLinkedTransaction: jest.fn(),
      removeTransfer: jest.fn(),
      removeAny: jest.fn(),
      updateTransfer: jest.fn(),
      getSummary: jest.fn(),
      getGroupedTotals: jest.fn(),
      getMonthlyTotals: jest.fn(),
      getTagKeyBreakdown: jest.fn(),
      getRecurringCharges: jest.fn(),
      bulkUpdate: jest.fn(),
      previewReportBulk: jest.fn(),
      countBulkSelection: jest.fn(),
      getRecent: jest.fn(),
      getFxFeeSummary: jest.fn(),
      getFxFeeTotals: jest.fn(),
      getRegisterFilterOptions: jest.fn().mockResolvedValue({
        payees: [],
        categories: [],
      }),
    };

    mockJointAccounts = {
      jointAccountIdSetFor: jest.fn().mockResolvedValue(new Set()),
      jointAccessFor: jest.fn(),
    };

    mockJointRegister = {
      // Own rows by default, so existing own-context tests take the
      // ordinary owner-scoped paths untouched.
      ownsRow: jest.fn().mockResolvedValue(true),
      // No joint target by default: an own edit stays owner-scoped.
      isMoveIntoJoint: jest.fn().mockResolvedValue(false),
      moveIntoJoint: jest.fn(),
      createWithOutcome: jest.fn(),
      update: jest.fn(),
      remove: jest.fn(),
      markCleared: jest.fn(),
    };

    mockDelegationService = {
      readableAccountIds: jest.fn().mockResolvedValue([]),
    };

    mockBulkCreate = {
      createMany: jest.fn(),
    };

    mockConversion = {
      convertToTransfer: jest.fn(),
      convertToTransaction: jest.fn(),
    };

    mockCrossOwnerAccess = {
      readableAccountIdSetFor: jest.fn().mockResolvedValue(new Set()),
      // Own accounts by default, matching mockJointRegister.ownsRow above.
      isAccountOwnedBy: jest.fn().mockResolvedValue(true),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [TransactionsController],
      providers: [
        {
          provide: TransactionsService,
          useValue: mockService,
        },
        DelegateTransferMaskInterceptor,
        {
          provide: DelegationService,
          useValue: mockDelegationService,
        },
        {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          provide: require("../delegation/cross-owner-access.service")
            .CrossOwnerAccessService,
          useValue: mockCrossOwnerAccess,
        },
        {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          provide: require("../delegation/joint-accounts.service")
            .JointAccountsService,
          useValue: mockJointAccounts,
        },
        {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          provide: require("./joint-register.service").JointRegisterService,
          useValue: mockJointRegister,
        },
        { provide: TransactionBulkCreateService, useValue: mockBulkCreate },
        { provide: TransactionConversionService, useValue: mockConversion },
      ],
    }).compile();

    controller = module.get<TransactionsController>(TransactionsController);
  });

  describe("conversion routes", () => {
    it("convertToTransfer() hands the row id and the transfer body to the conversion service", async () => {
      const dto = { fromAccountId: uuid1, toAccountId: uuid2, amount: 50 };
      const legs = { fromTransaction: { id: uuid3 }, toTransaction: {} };
      mockConversion.convertToTransfer.mockResolvedValue(legs);

      const result = await controller.convertToTransfer(
        mockReq,
        uuid3,
        dto as never,
      );

      expect(mockConversion.convertToTransfer).toHaveBeenCalledWith(
        "user-1",
        uuid3,
        dto,
      );
      expect(result).toBe(legs);
    });

    it("convertToTransaction() hands the row id and the transaction body to the conversion service", async () => {
      const dto = { accountId: uuid1, amount: -50 };
      mockConversion.convertToTransaction.mockResolvedValue({ id: uuid3 });

      const result = await controller.convertToTransaction(
        mockReq,
        uuid3,
        dto as never,
      );

      expect(mockConversion.convertToTransaction).toHaveBeenCalledWith(
        "user-1",
        uuid3,
        dto,
      );
      expect(result).toEqual({ id: uuid3 });
    });

    it("previews and runs the un-split of an investment's cash side on the shared service methods", async () => {
      mockService.previewUnsplitInvestmentCashLeg = jest
        .fn()
        .mockResolvedValue({ transactionId: uuid3, lines: [] });
      mockService.unsplitInvestmentCashLeg = jest
        .fn()
        .mockResolvedValue({ id: uuid3 });

      await expect(
        controller.previewUnsplitCashLeg(mockReq, uuid3),
      ).resolves.toEqual({ transactionId: uuid3, lines: [] });
      expect(mockService.previewUnsplitInvestmentCashLeg).toHaveBeenCalledWith(
        "user-1",
        uuid3,
      );
      const revision = "2026-12-07T14:03:12.749123";
      await expect(
        controller.unsplitCashLeg(mockReq, uuid3, {
          expectedRevision: revision,
        }),
      ).resolves.toEqual({
        id: uuid3,
      });
      // The revision the preview answered reaches the write, which refuses a
      // row changed since (409) before removing anything.
      expect(mockService.unsplitInvestmentCashLeg).toHaveBeenCalledWith(
        "user-1",
        uuid3,
        { expectedRevision: revision },
      );
    });
  });

  describe("create()", () => {
    it("delegates to service.createWithOutcome with userId and dto", async () => {
      const dto = { accountId: uuid1, amount: -50 };
      const expected = { id: "tx-1", accountId: uuid1, amount: -50 };
      mockService.createWithOutcome.mockResolvedValue({
        transaction: expected,
        created: true,
      });

      const result = await controller.create(mockReq, dto as any, mockRes());

      expect(result).toEqual(expected);
      expect(mockService.createWithOutcome).toHaveBeenCalledWith(
        "user-1",
        dto,
        { actorIsNotOwner: false },
      );
    });

    it("leaves the status at 201 for a new row and answers 200 for a repeated externalId", async () => {
      const dto = { accountId: uuid1, amount: -50, externalId: "bank-1" };
      const fresh = mockRes();
      mockService.createWithOutcome.mockResolvedValueOnce({
        transaction: { id: "tx-1" },
        created: true,
      });
      await controller.create(mockReq, dto as any, fresh);
      expect(fresh.status).not.toHaveBeenCalled();

      const repeated = mockRes();
      mockService.createWithOutcome.mockResolvedValueOnce({
        transaction: { id: "tx-1" },
        created: false,
      });
      const result = await controller.create(mockReq, dto as any, repeated);
      expect(result).toEqual({ id: "tx-1" });
      expect(repeated.status).toHaveBeenCalledWith(200);
    });

    it("tells the service the actor is not the owner when a delegate is acting", async () => {
      const dto = { accountId: uuid1, amount: -50 };
      mockService.createWithOutcome.mockResolvedValue({
        transaction: { id: "tx-1" },
        created: true,
      });

      await controller.create(
        {
          user: {
            id: "owner-1",
            realUserId: "delegate-1",
            isActing: true,
            delegationId: "d1",
          },
        },
        dto as any,
        mockRes(),
      );

      expect(mockService.createWithOutcome).toHaveBeenCalledWith(
        "owner-1",
        dto,
        { actorIsNotOwner: true },
      );
      expect(mockCrossOwnerAccess.isAccountOwnedBy).not.toHaveBeenCalled();
    });
  });

  describe("joint register branching (own context)", () => {
    it("routes create for a foreign account through the joint path", async () => {
      mockCrossOwnerAccess.isAccountOwnedBy.mockResolvedValue(false);
      mockJointRegister.createWithOutcome.mockResolvedValue({
        transaction: { id: "tx-9" },
        created: true,
      });
      const dto = { accountId: uuid1, amount: -5 } as never;

      const result = await controller.create(
        { user: { id: "user-1", realUserId: "user-1" } },
        dto,
        mockRes(),
      );

      expect(result).toEqual({ id: "tx-9" });
      expect(mockJointRegister.createWithOutcome).toHaveBeenCalledWith(
        "user-1",
        dto,
      );
      expect(mockService.createWithOutcome).not.toHaveBeenCalled();
    });

    it("routes update/remove/clear for an unowned row through the joint path", async () => {
      mockJointRegister.ownsRow.mockResolvedValue(false);
      const req = { user: { id: "user-1", realUserId: "user-1" } };

      await controller.update(req, "tx-1", { amount: -2 } as never);
      expect(mockJointRegister.update).toHaveBeenCalledWith("user-1", "tx-1", {
        amount: -2,
      });
      expect(mockService.update).not.toHaveBeenCalled();

      await controller.remove(req, "tx-1");
      expect(mockJointRegister.remove).toHaveBeenCalledWith("user-1", "tx-1");
      expect(mockService.removeAny).not.toHaveBeenCalled();

      await controller.markCleared(req, "tx-1", { isCleared: true } as never);
      expect(mockJointRegister.markCleared).toHaveBeenCalledWith(
        "user-1",
        "tx-1",
        true,
      );
      expect(mockService.markCleared).not.toHaveBeenCalled();
    });

    it("routes an own row moved into a joint account through the joint move (issue #2954)", async () => {
      mockJointRegister.isMoveIntoJoint.mockResolvedValue(true);
      mockJointRegister.moveIntoJoint.mockResolvedValue({ id: "tx-new" });
      const req = { user: { id: "user-1", realUserId: "user-1" } };
      const dto = { accountId: uuid1, amount: -2 } as never;

      const result = await controller.update(req, "tx-1", dto);

      expect(result).toEqual({ id: "tx-new" });
      expect(mockJointRegister.isMoveIntoJoint).toHaveBeenCalledWith(
        "user-1",
        dto,
      );
      expect(mockJointRegister.moveIntoJoint).toHaveBeenCalledWith(
        "user-1",
        "tx-1",
        dto,
      );
      expect(mockService.update).not.toHaveBeenCalled();
      expect(mockJointRegister.update).not.toHaveBeenCalled();
    });

    it("keeps an own edit that names no joint account on the owner-scoped update", async () => {
      mockService.update.mockResolvedValue({ id: "tx-1" });
      const req = { user: { id: "user-1", realUserId: "user-1" } };

      await controller.update(req, "tx-1", { amount: -2 } as never);

      expect(mockJointRegister.moveIntoJoint).not.toHaveBeenCalled();
      expect(mockService.update).toHaveBeenCalledWith("user-1", "tx-1", {
        amount: -2,
      });
    });

    it("never consults the joint path while acting", async () => {
      const actingReq = {
        user: { id: "owner-1", realUserId: "deleg-1", isActing: true },
      };
      mockService.update.mockResolvedValue({ id: "tx-1" });

      await controller.update(actingReq, "tx-1", { amount: -2 } as never);

      expect(mockJointRegister.ownsRow).not.toHaveBeenCalled();
      expect(mockJointRegister.isMoveIntoJoint).not.toHaveBeenCalled();
      expect(mockService.update).toHaveBeenCalledWith("owner-1", "tx-1", {
        amount: -2,
      });
    });
  });

  describe("getRecent()", () => {
    it("delegates to service.getRecent with userId and default limit of 5", async () => {
      const expected = [{ id: "tx-1" }];
      mockService.getRecent.mockResolvedValue(expected);

      const result = await controller.getRecent(mockReq, {});

      expect(result).toEqual(expected);
      expect(mockService.getRecent).toHaveBeenCalledWith("user-1", 5, {
        payeeId: undefined,
        payeeName: undefined,
      });
    });

    it("forwards the requested limit when provided", async () => {
      mockService.getRecent.mockResolvedValue([]);

      await controller.getRecent(mockReq, { limit: 10 });

      expect(mockService.getRecent).toHaveBeenCalledWith("user-1", 10, {
        payeeId: undefined,
        payeeName: undefined,
      });
    });

    it("forwards payeeId for payee-scoped quick-fill", async () => {
      mockService.getRecent.mockResolvedValue([]);

      await controller.getRecent(mockReq, { payeeId: uuid1 });

      expect(mockService.getRecent).toHaveBeenCalledWith("user-1", 5, {
        payeeId: uuid1,
        payeeName: undefined,
      });
    });

    it("forwards payeeName when no payeeId is provided", async () => {
      mockService.getRecent.mockResolvedValue([]);

      await controller.getRecent(mockReq, { payeeName: "Free-text Coffee" });

      expect(mockService.getRecent).toHaveBeenCalledWith("user-1", 5, {
        payeeId: undefined,
        payeeName: "Free-text Coffee",
      });
    });

    it("uses authenticated userId, never trusts query params", async () => {
      mockService.getRecent.mockResolvedValue([]);

      await controller.getRecent({ user: { id: "user-1" } } as any, {
        limit: 5,
      });

      expect(mockService.getRecent).toHaveBeenCalledWith("user-1", 5, {
        payeeId: undefined,
        payeeName: undefined,
      });
    });
  });

  describe("findAll()", () => {
    it("delegates to service.findAll with userId and parsed parameters", async () => {
      const expected = { data: [{ id: "tx-1" }], total: 1 };
      mockService.findAll.mockResolvedValue(expected);

      const result = await controller.findAll(mockReq);

      expect(result).toEqual(expected);
      expect(mockService.findAll).toHaveBeenCalledWith(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        false,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "date",
        "DESC",
        undefined,
        undefined,
        undefined,
        [],
        undefined,
        undefined, // reportSide
        undefined, // budgetFloat
        undefined, // excludePayeeIds
        undefined, // sankeyFlow
        {}, // amountDirection
      );
    });

    it("parses accountIds from comma-separated string", async () => {
      mockService.findAll.mockResolvedValue({ data: [], total: 0 });

      await controller.findAll(
        mockReq,
        undefined,
        `${uuid1},${uuid2}`,
        "2024-01-01",
        "2024-12-31",
      );

      expect(mockService.findAll).toHaveBeenCalledWith(
        "user-1",
        [uuid1, uuid2],
        "2024-01-01",
        "2024-12-31",
        undefined,
        undefined,
        undefined,
        undefined,
        false,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "date",
        "DESC",
        undefined,
        undefined,
        undefined,
        [],
        undefined,
        undefined, // reportSide
        undefined, // budgetFloat
        undefined, // excludePayeeIds
        undefined, // sankeyFlow
        {}, // amountDirection
      );
    });

    it("falls back to singular accountId when accountIds not provided", async () => {
      mockService.findAll.mockResolvedValue({ data: [], total: 0 });

      await controller.findAll(mockReq, uuid1);

      expect(mockService.findAll).toHaveBeenCalledWith(
        "user-1",
        [uuid1],
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        false,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "date",
        "DESC",
        undefined,
        undefined,
        undefined,
        [],
        undefined,
        undefined, // reportSide
        undefined, // budgetFloat
        undefined, // excludePayeeIds
        undefined, // sankeyFlow
        {}, // amountDirection
      );
    });

    it("parses page and limit as integers", async () => {
      mockService.findAll.mockResolvedValue({ data: [], total: 0 });

      await controller.findAll(
        mockReq,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "2",
        "25",
      );

      expect(mockService.findAll).toHaveBeenCalledWith(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        2,
        25,
        false,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "date",
        "DESC",
        undefined,
        undefined,
        undefined,
        [],
        undefined,
        undefined, // reportSide
        undefined, // budgetFloat
        undefined, // excludePayeeIds
        undefined, // sankeyFlow
        {}, // amountDirection
      );
    });

    it("parses includeInvestmentBrokerage as boolean", async () => {
      mockService.findAll.mockResolvedValue({ data: [], total: 0 });

      await controller.findAll(
        mockReq,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        true,
      );

      expect(mockService.findAll).toHaveBeenCalledWith(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        true,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "date",
        "DESC",
        undefined,
        undefined,
        undefined,
        [],
        undefined,
        undefined, // reportSide
        undefined, // budgetFloat
        undefined, // excludePayeeIds
        undefined, // sankeyFlow
        {}, // amountDirection
      );
    });

    it("passes search and targetTransactionId", async () => {
      mockService.findAll.mockResolvedValue({ data: [], total: 0 });

      await controller.findAll(
        mockReq,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "grocery",
        uuid3,
      );

      expect(mockService.findAll).toHaveBeenCalledWith(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        false,
        "grocery",
        uuid3,
        undefined,
        undefined,
        undefined,
        undefined,
        "date",
        "DESC",
        undefined,
        undefined,
        undefined,
        [],
        undefined,
        undefined, // reportSide
        undefined, // budgetFloat
        undefined, // excludePayeeIds
        undefined, // sankeyFlow
        {}, // amountDirection
      );
    });

    it("passes hasAttachments through to the service", async () => {
      mockService.findAll.mockResolvedValue({ data: [], total: 0 });

      // hasAttachments is the last positional param; fill the intervening
      // query args with undefined so we don't hand-count positions.
      const args = [mockReq, ...Array(21).fill(undefined), true];
      await (controller.findAll as (...a: unknown[]) => Promise<unknown>)(
        ...args,
      );

      const calls = mockService.findAll.mock.calls as unknown[][];
      const lastCall = calls[calls.length - 1];
      // hasAttachments sits before the trailing jointAccountIds,
      // externalId, reportSide, budgetFloat, excludePayeeIds and sankeyFlow
      // args.
      expect(lastCall[lastCall.length - 8]).toBe(true);
      expect(lastCall[lastCall.length - 7]).toEqual([]);
      expect(lastCall[lastCall.length - 6]).toBeUndefined();
    });

    // externalId follows sortBy and sortDirection.
    const findAllWithExternalId = (externalId: unknown) =>
      (controller.findAll as (...a: unknown[]) => Promise<unknown>)(
        mockReq,
        ...Array(24).fill(undefined),
        externalId,
      );

    it("passes externalId through to the service unchanged", async () => {
      mockService.findAll.mockResolvedValue({ data: [], total: 0 });

      await findAllWithExternalId(" bank-row-1 ");

      const calls = mockService.findAll.mock.calls as unknown[][];
      const lastCall = calls[calls.length - 1];
      expect(lastCall[lastCall.length - 6]).toBe(" bank-row-1 ");
    });

    it("keeps a bar click on the report owner's ledger, including its monthly totals", async () => {
      const side = IncomeExpenseSide.Income;
      const args: Parameters<TransactionsController["findAll"]> = [mockReq];
      args[26] = side;
      await controller.findAll(...args);
      expect(mockJointAccounts.jointAccountIdSetFor).not.toHaveBeenCalled();
      expect(mockService.findAll.mock.calls[0].slice(-5, -3)).toEqual([
        side,
        undefined,
      ]);

      await controller.getMonthlyTotals(
        mockReq,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        side,
      );
      expect(mockJointAccounts.jointAccountIdSetFor).not.toHaveBeenCalled();
      expect(mockService.getMonthlyTotals.mock.calls[0].slice(-6, -3)).toEqual([
        side,
        false,
        undefined,
      ]);
    });

    describe("excludePayeeIds", () => {
      const findAllExcluding = (excludePayeeIds: unknown) => {
        const args = [mockReq, ...Array(28).fill(undefined)];
        args[29] = excludePayeeIds;
        return (controller.findAll as (...a: unknown[]) => Promise<unknown>)(
          ...args,
        );
      };

      it("passes the payees hidden to the service", async () => {
        mockService.findAll.mockResolvedValue({ data: [], total: 0 });

        await findAllExcluding(`${uuid1},${uuid2}`);

        const call = mockService.findAll.mock.calls[0] as unknown[];
        expect(call[call.length - 3]).toEqual([uuid1, uuid2]);
      });

      it("refuses a repeated key with a 400, not a 500", async () => {
        await expect(findAllExcluding([uuid1, uuid2])).rejects.toThrow(
          BadRequestException,
        );
        expect(mockService.findAll).not.toHaveBeenCalled();
      });
    });

    describe("the float filter (issue #2922)", () => {
      const budgetId = "11111111-2222-4333-8444-555555555555";
      const categoryId = "66666666-7777-4888-8999-aaaaaaaaaaaa";
      const findAllWithFloat = (
        floatBudgetId: unknown,
        floatCategoryId?: unknown,
      ) => {
        const args = [mockReq, ...Array(26).fill(undefined)];
        args[27] = floatBudgetId;
        args[28] = floatCategoryId;
        return (controller.findAll as (...a: unknown[]) => Promise<unknown>)(
          ...args,
        );
      };

      describe("for a delegate", () => {
        const delegateReq = {
          user: { id: "owner-1", isActing: true, delegationId: "del-1" },
        };
        const route = {
          list: () => {
            const args: unknown[] = [delegateReq, ...Array(26).fill(undefined)];
            args[27] = budgetId;
            return (
              controller.findAll as (...a: unknown[]) => Promise<unknown>
            )(...args);
          },
          export: () => {
            const args: unknown[] = [delegateReq, ...Array(23).fill(undefined)];
            args[24] = budgetId;
            return (
              controller.exportRegister as (...a: unknown[]) => Promise<unknown>
            )(...args);
          },
          monthlyTotals: () => {
            const args: unknown[] = [delegateReq, ...Array(11).fill(undefined)];
            args[12] = budgetId;
            return (
              controller.getMonthlyTotals as (
                ...a: unknown[]
              ) => Promise<unknown>
            )(...args);
          },
        };

        it.each(Object.keys(route) as Array<keyof typeof route>)(
          "refuses the float filter on the %s route without the Budgets section, before any budget read",
          async (name) => {
            mockDelegationService.hasSection = jest
              .fn()
              .mockResolvedValue(false);
            mockDelegationService.readableAccountIds.mockResolvedValue([
              "acc-1",
            ]);

            await expect(route[name]()).rejects.toThrow(ForbiddenException);
            expect(mockDelegationService.hasSection).toHaveBeenCalledWith(
              "del-1",
              "budgets",
            );
            expect(mockService.findAll).not.toHaveBeenCalled();
            expect(mockService.getMonthlyTotals).not.toHaveBeenCalled();
            expect(mockService.findRegisterExportRows).not.toHaveBeenCalled();
          },
        );

        it("lets a delegate with the Budgets section filter by the float", async () => {
          mockDelegationService.hasSection = jest.fn().mockResolvedValue(true);
          mockDelegationService.readableAccountIds.mockResolvedValue(["acc-1"]);
          mockService.findAll.mockResolvedValue({ data: [], total: 0 });

          await route.list();

          const call = mockService.findAll.mock.calls[0] as unknown[];
          expect(call[1]).toEqual(["acc-1"]);
          expect(call[call.length - 4]).toEqual({ budgetId });
        });
      });

      it("passes the budget and the breakdown row, on the owner's own ledger", async () => {
        mockService.findAll.mockResolvedValue({ data: [], total: 0 });

        await findAllWithFloat(budgetId, categoryId);
        await findAllWithFloat(budgetId, "uncategorized");
        await findAllWithFloat(budgetId);

        expect(mockJointAccounts.jointAccountIdSetFor).not.toHaveBeenCalled();
        expect(
          (mockService.findAll.mock.calls as unknown[][]).map(
            (call) => call[call.length - 4],
          ),
        ).toEqual([
          { budgetId, categoryId },
          { budgetId, categoryId: "uncategorized" },
          { budgetId },
        ]);
      });

      it.each([
        ["a budget id that is no UUID", "budget-1", undefined],
        ["a category that is no UUID", budgetId, "Restaurants"],
        ["a category with no budget", undefined, categoryId],
        ["a repeated budget id", [budgetId, budgetId], undefined],
      ])("refuses %s", async (_label, floatBudgetId, floatCategoryId) => {
        await expect(
          findAllWithFloat(floatBudgetId, floatCategoryId),
        ).rejects.toThrow(BadRequestException);
        expect(mockService.findAll).not.toHaveBeenCalled();
      });

      it("passes the float to the monthly totals", async () => {
        await controller.getMonthlyTotals(
          mockReq,
          ...(Array(11).fill(undefined) as []),
          budgetId,
          categoryId,
        );
        expect(mockJointAccounts.jointAccountIdSetFor).not.toHaveBeenCalled();
        expect(mockService.getMonthlyTotals.mock.calls[0].slice(-4)[0]).toEqual(
          {
            budgetId,
            categoryId,
          },
        );
      });
    });

    describe("the Sankey transfer filter (issue #3251)", () => {
      const scope = [uuid1, uuid2];
      /** Each route, called with the filter as its last two parameters. */
      const routes = {
        list: [29, "findAll"],
        export: [26, "exportRegister"],
        monthlyTotals: [14, "getMonthlyTotals"],
      } as const;
      const call = (
        name: keyof typeof routes,
        flowNode: unknown,
        flowAccountIds: unknown,
        req: unknown = mockReq,
      ) => {
        const [before, method] = routes[name];
        return (
          controller[method] as (...a: unknown[]) => Promise<unknown>
        ).call(
          controller,
          req,
          ...Array(before).fill(undefined),
          flowNode,
          flowAccountIds,
        );
      };
      const names = Object.keys(routes) as Array<keyof typeof routes>;

      beforeEach(() => {
        mockService.findAll.mockResolvedValue({ data: [], total: 0 });
        mockService.findRegisterExportRows.mockResolvedValue([]);
      });

      it.each([
        "class:savings",
        "class:shared_settlements",
        "inflow:borrowed",
        "account:unlinked",
        "account:00000000-0000-0000-0000-000000000001",
      ])(
        "passes %s on every route, on the owner's own ledger",
        async (node) => {
          for (const name of names) await call(name, node, scope.join(","));

          const filter = { node, scopeAccountIds: scope };
          expect(mockService.findAll.mock.calls[0].slice(-2, -1)).toEqual([
            filter,
          ]);
          expect(mockService.findRegisterExportRows).toHaveBeenCalledWith(
            "user-1",
            expect.objectContaining({ sankeyFlow: filter }),
          );
          expect(
            mockService.getMonthlyTotals.mock.calls[0].slice(-2, -1),
          ).toEqual([filter]);
          expect(mockJointAccounts.jointAccountIdSetFor).not.toHaveBeenCalled();
        },
      );

      it("reads the report's accounts from accountIds when they are the same list", async () => {
        const filter = { node: "class:savings", scopeAccountIds: scope };
        await controller.getMonthlyTotals(
          mockReq,
          scope.join(","),
          ...(Array(13).fill(undefined) as []),
          "class:savings",
        );
        expect(
          mockService.getMonthlyTotals.mock.calls[0].slice(-2, -1),
        ).toEqual([filter]);
        await (
          controller.findAll as (...a: unknown[]) => Promise<unknown>
        ).call(
          controller,
          mockReq,
          undefined,
          scope.join(","),
          ...Array(27).fill(undefined),
          "class:savings",
        );
        expect(mockService.findAll.mock.calls[0].slice(-2, -1)).toEqual([
          filter,
        ]);
      });

      it.each([
        ["a node with no accounts", "class:savings", undefined],
        ["accounts with no node", undefined, uuid1],
        ["a node the report does not draw", "class:credit_cards", uuid1],
        ["a node that is not a transfer's", "residual:unspent", uuid1],
        ["an account node that is no UUID", "account:savings", uuid1],
        ["an account that is no UUID", "class:savings", "acc-1"],
        ["an empty account list", "class:savings", ","],
        ["a repeated node", ["class:savings", "class:debt"], uuid1],
        [
          "more accounts than a list may name",
          "class:savings",
          Array(MAX_FILTER_IDS + 1)
            .fill(uuid1)
            .join(","),
        ],
      ])("refuses %s", async (_label, node, accounts) => {
        await expect(call("list", node, accounts)).rejects.toThrow(
          BadRequestException,
        );
        expect(mockService.findAll).not.toHaveBeenCalled();
      });

      it.each(names)("refuses a delegate on the %s route", async (name) => {
        const delegate = {
          user: { id: "owner-1", isActing: true, delegationId: "del-1" },
        };
        await expect(
          call(name, "class:savings", uuid1, delegate),
        ).rejects.toThrow(ForbiddenException);
        expect(mockService.findAll).not.toHaveBeenCalled();
        expect(mockService.getMonthlyTotals).not.toHaveBeenCalled();
        expect(mockService.findRegisterExportRows).not.toHaveBeenCalled();
      });
    });

    it("rejects an empty externalId rather than matching nothing", async () => {
      await expect(findAllWithExternalId("")).rejects.toThrow(
        BadRequestException,
      );
      expect(mockService.findAll).not.toHaveBeenCalled();
    });

    it("rejects a repeated externalId key", async () => {
      await expect(findAllWithExternalId(["a", "b"])).rejects.toThrow(
        BadRequestException,
      );
      expect(mockService.findAll).not.toHaveBeenCalled();
    });

    // ── Validation tests ────────────────────────────────────────

    it("rejects negative page number", async () => {
      await expect(
        controller.findAll(
          mockReq,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "-1",
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it("rejects page=0", async () => {
      await expect(
        controller.findAll(
          mockReq,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "0",
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it("rejects non-numeric page", async () => {
      await expect(
        controller.findAll(
          mockReq,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "abc",
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it("rejects limit=0", async () => {
      await expect(
        controller.findAll(
          mockReq,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "0",
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it("rejects negative limit", async () => {
      await expect(
        controller.findAll(
          mockReq,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "-5",
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it("accepts a page size of the caller's choosing past the old 200 cap (#2993)", async () => {
      mockService.findAll.mockResolvedValue({ data: [], total: 0 });

      await controller.findAll(
        mockReq,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "5000",
      );

      // The eighth service argument is the page size.
      expect(mockService.findAll.mock.calls[0][7]).toBe(5000);
    });

    it("accepts a page size of exactly PAGINATION_MAX_LIMIT", async () => {
      mockService.findAll.mockResolvedValue({ data: [], total: 0 });
      const args: unknown[] = [mockReq, ...Array(28).fill(undefined)];
      args[10] = String(PAGINATION_MAX_LIMIT);

      await (controller.findAll as (...a: unknown[]) => Promise<unknown>)(
        ...args,
      );

      expect(mockService.findAll.mock.calls[0][7]).toBe(PAGINATION_MAX_LIMIT);
    });

    it("refuses a page size past PAGINATION_MAX_LIMIT before reading anything", async () => {
      const args: unknown[] = [mockReq, ...Array(28).fill(undefined)];
      args[10] = String(PAGINATION_MAX_LIMIT + 1);

      await expect(
        (controller.findAll as (...a: unknown[]) => Promise<unknown>)(...args),
      ).rejects.toThrow(BadRequestException);
      expect(mockService.findAll).not.toHaveBeenCalled();
    });

    it("refuses a page past PAGINATION_MAX_PAGE before reading anything", async () => {
      const args: unknown[] = [mockReq, ...Array(28).fill(undefined)];
      args[9] = String(PAGINATION_MAX_PAGE + 1);

      await expect(
        (controller.findAll as (...a: unknown[]) => Promise<unknown>)(...args),
      ).rejects.toThrow(BadRequestException);
      expect(mockService.findAll).not.toHaveBeenCalled();
    });

    it("reports the requested page and page size on a delegate's empty listing", async () => {
      const delegateReq = {
        user: { id: "owner-1", isActing: true, delegationId: "del-1" },
      };
      const args: unknown[] = [delegateReq, ...Array(28).fill(undefined)];
      args[9] = "2";
      args[10] = "5000";

      const result = await (
        controller.findAll as (...a: unknown[]) => Promise<unknown>
      )(...args);

      expect(result).toEqual({
        data: [],
        pagination: {
          page: 2,
          limit: 5000,
          total: 0,
          totalPages: 0,
          hasMore: false,
        },
      });
      expect(mockService.findAll).not.toHaveBeenCalled();
    });

    it("rejects invalid startDate format", async () => {
      await expect(
        controller.findAll(mockReq, undefined, undefined, "notadate"),
      ).rejects.toThrow(BadRequestException);
    });

    it("rejects invalid endDate format", async () => {
      await expect(
        controller.findAll(
          mockReq,
          undefined,
          undefined,
          undefined,
          "2024/01/01",
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it("rejects invalid UUID in accountIds", async () => {
      await expect(
        controller.findAll(mockReq, undefined, "not-a-uuid"),
      ).rejects.toThrow(BadRequestException);
    });

    it("rejects invalid UUID in singular accountId", async () => {
      await expect(controller.findAll(mockReq, "not-a-uuid")).rejects.toThrow(
        BadRequestException,
      );
    });

    it("parses statuses from comma-separated string", async () => {
      mockService.findAll.mockResolvedValue({ data: [], total: 0 });

      await controller.findAll(
        mockReq,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "UNRECONCILED,CLEARED",
      );

      expect(mockService.findAll).toHaveBeenCalledWith(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        false,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        ["UNRECONCILED", "CLEARED"],
        "date",
        "DESC",
        undefined,
        undefined,
        undefined,
        [],
        undefined,
        undefined, // reportSide
        undefined, // budgetFloat
        undefined, // excludePayeeIds
        undefined, // sankeyFlow
        {}, // amountDirection
      );
    });

    it("substitutes the owner's scope for a single joint account register", async () => {
      mockService.findAll.mockResolvedValue({ data: [], total: 0 });
      mockJointAccounts.jointAccountIdSetFor.mockResolvedValue(
        new Set([uuid1]),
      );
      mockJointAccounts.jointAccessFor.mockResolvedValue({
        ownerUserId: "owner-9",
        via: "delegation",
      });

      await controller.findAll(mockReq, uuid1);

      expect(mockJointAccounts.jointAccessFor).toHaveBeenCalledWith(
        "user-1",
        uuid1,
        "read",
      );
      const call = mockService.findAll.mock.calls[0];
      expect(call[0]).toBe("owner-9"); // the owner's register, byte-identical
      expect(call[1]).toEqual([uuid1]);
      expect(call[JOINT_IDS_ARG]).toEqual([]); // no widened predicate
    });

    it("widens the register scope with authorized joint ids for mixed lists", async () => {
      mockService.findAll.mockResolvedValue({ data: [], total: 0 });
      mockJointAccounts.jointAccountIdSetFor.mockResolvedValue(
        new Set([uuid2]),
      );

      // Unfiltered list: every joint id participates.
      await controller.findAll(mockReq);
      let call = mockService.findAll.mock.calls[0];
      expect(call[0]).toBe("user-1");
      expect(call[JOINT_IDS_ARG]).toEqual([uuid2]);

      // Mixed explicit filter: only requested ids that are joint pass.
      await controller.findAll(mockReq, undefined, `${uuid1},${uuid2}`);
      call = mockService.findAll.mock.calls[1];
      expect(call[1]).toEqual([uuid1, uuid2]);
      expect(call[JOINT_IDS_ARG]).toEqual([uuid2]);
      expect(mockJointAccounts.jointAccessFor).not.toHaveBeenCalled();
    });

    it("rejects an unknown reconciliation status", async () => {
      await expect(
        controller.findAll(
          mockReq,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "BOGUS",
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it("rejects invalid targetTransactionId", async () => {
      await expect(
        controller.findAll(
          mockReq,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "not-a-uuid",
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe("exportRegister()", () => {
    const row = (id: string, extra: Record<string, unknown> = {}) => ({
      id,
      transactionDate: "2026-01-15",
      amount: "-10.0000",
      currencyCode: "CAD",
      status: "UNRECONCILED",
      description: null,
      payeeName: null,
      isSplit: false,
      isTransfer: false,
      account: { id: uuid1, name: "Chequing", currentBalance: 1234 },
      payee: null,
      category: null,
      tags: [],
      linkedTransaction: null,
      splits: [],
      ...extra,
    });

    it("reads the whole register once instead of walking its pages (issue #2198)", async () => {
      mockService.findRegisterExportRows.mockResolvedValueOnce([
        row("tx-1"),
        row("tx-2"),
        row("tx-3"),
      ]);

      const result = await controller.exportRegister(mockReq, uuid1);

      expect(result.data.map((r) => r.id)).toEqual(["tx-1", "tx-2", "tx-3"]);
      expect(mockService.findRegisterExportRows).toHaveBeenCalledTimes(1);
      // The paged register (with its count, running-balance seed and
      // reporting rates per page) is never asked.
      expect(mockService.findAll).not.toHaveBeenCalled();
      expect(mockService.findRegisterExportRows.mock.calls[0][1]).toEqual(
        expect.objectContaining({ accountIds: [uuid1] }),
      );
    });

    it("answers with only the fields the file is built from", async () => {
      mockService.findRegisterExportRows.mockResolvedValueOnce([row("tx-1")]);

      const result = await controller.exportRegister(mockReq);

      expect(result.data[0].account).toEqual({ name: "Chequing" });
    });

    it("passes the register's filters and order to the read", async () => {
      mockService.findRegisterExportRows.mockResolvedValueOnce([]);

      await controller.exportRegister(
        mockReq,
        undefined,
        `${uuid1},${uuid2}`,
        "2026-01-01",
        "2026-01-31",
        undefined,
        uuid3,
        undefined,
        undefined,
        true,
        "coffee",
        "-50",
        "50",
        undefined,
        "cleared,void",
        undefined,
        undefined,
        undefined,
        "USD",
        true,
        "amount",
        "asc",
      );

      const [userId, listing] =
        mockService.findRegisterExportRows.mock.calls[0];
      expect(userId).toBe("user-1");
      expect(listing).toEqual(
        expect.objectContaining({
          accountIds: [uuid1, uuid2],
          startDate: "2026-01-01",
          endDate: "2026-01-31",
          categoryIds: [uuid3],
          includeInvestmentBrokerage: true,
          search: "coffee",
          amountFrom: -50,
          amountTo: 50,
          statuses: ["CLEARED", "VOID"],
          sortBy: "amount",
          sortDirection: "ASC",
          originalCurrencyCodes: ["USD"],
          hasAttachments: true,
        }),
      );
    });

    it("refuses an invalid filter before reading anything", async () => {
      await expect(
        controller.exportRegister(mockReq, undefined, undefined, "not-a-date"),
      ).rejects.toThrow(BadRequestException);
      expect(mockService.findRegisterExportRows).not.toHaveBeenCalled();
    });

    it("exports nothing for a delegate who can read none of the accounts", async () => {
      mockDelegationService.readableAccountIds.mockResolvedValue([]);
      const actingReq = {
        user: { id: "owner-1", isActing: true, delegationId: "del-1" },
      };

      const result = await controller.exportRegister(actingReq);

      expect(result).toEqual({ data: [] });
      expect(mockService.findRegisterExportRows).not.toHaveBeenCalled();
    });

    it("masks a counterpart the delegate cannot read before dropping the fields the mask keys on", async () => {
      mockDelegationService.readableAccountIds.mockResolvedValue([uuid1]);
      mockCrossOwnerAccess.readableAccountIdSetFor.mockResolvedValue(
        new Set([uuid1]),
      );
      mockService.findRegisterExportRows.mockResolvedValueOnce([
        row("tx-1", {
          userId: "owner-1",
          isTransfer: true,
          payeeName: "Transfer to Secret Savings",
          linkedTransaction: {
            userId: "owner-1",
            accountId: uuid2,
            account: { id: uuid2, name: "Secret Savings" },
          },
        }),
      ]);
      const actingReq = {
        user: {
          id: "owner-1",
          realUserId: "deleg-1",
          isActing: true,
          delegationId: "del-1",
        },
      };

      const result = await controller.exportRegister(actingReq);

      expect(mockCrossOwnerAccess.readableAccountIdSetFor).toHaveBeenCalledWith(
        "deleg-1",
      );
      expect(result.data[0].linkedTransaction).toEqual({
        account: { name: "Hidden account" },
      });
      expect(result.data[0].payeeName).toBe("Transfer to Hidden account");
    });
  });

  describe("getFilterOptions()", () => {
    it("passes the requested accounts through in own context", async () => {
      await controller.getFilterOptions(mockReq, `${uuid1},${uuid2}`);

      expect(mockService.getRegisterFilterOptions).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({ accountIds: [uuid1, uuid2] }),
      );
    });

    it("widens by the authorized joint accounts when nothing is requested", async () => {
      mockJointAccounts.jointAccountIdSetFor.mockResolvedValue(
        new Set([uuid3]),
      );

      await controller.getFilterOptions(mockReq);

      expect(mockService.getRegisterFilterOptions).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({ jointAccountIds: [uuid3] }),
      );
    });

    it("narrows an acting delegate to the accounts they may read", async () => {
      mockDelegationService.readableAccountIds.mockResolvedValue([uuid2]);
      const actingReq = {
        user: { id: "owner-1", isActing: true, delegationId: "del-1" },
      };

      await controller.getFilterOptions(actingReq, `${uuid1},${uuid2}`);

      expect(mockService.getRegisterFilterOptions).toHaveBeenCalledWith(
        "owner-1",
        { accountIds: [uuid2] },
      );
    });

    it("offers a delegate with no readable accounts nothing, and asks nothing", async () => {
      // Not an unfiltered query: that would answer with the owner's whole
      // ledger, which is the one thing the delegation does not grant.
      mockDelegationService.readableAccountIds.mockResolvedValue([]);
      const actingReq = {
        user: { id: "owner-1", isActing: true, delegationId: "del-1" },
      };

      const result = await controller.getFilterOptions(actingReq);

      expect(result).toEqual({
        payees: [],
        categories: [],
        originalCurrencyCodes: [],
      });
      expect(mockService.getRegisterFilterOptions).not.toHaveBeenCalled();
    });
  });

  describe("findOne()", () => {
    it("answers with the row as the register shows it, counts included", async () => {
      const expected = {
        id: "tx-1",
        amount: -50,
        linkedInvestmentTransactionId: null,
        attachmentCount: 1,
        warrantyCount: 2,
      };
      mockService.findOneForDisplay.mockResolvedValue(expected);

      const result = await controller.findOne(mockReq, "tx-1");

      expect(result).toEqual(expected);
      expect(mockService.findOneForDisplay).toHaveBeenCalledWith(
        "user-1",
        "tx-1",
        [],
      );
      expect(mockService.findOne).not.toHaveBeenCalled();
    });
  });

  describe("update()", () => {
    it("delegates to service.update with userId, id, and dto", async () => {
      const dto = { amount: -75 };
      const expected = { id: "tx-1", amount: -75 };
      mockService.update.mockResolvedValue(expected);

      const result = await controller.update(mockReq, "tx-1", dto as any);

      expect(result).toEqual(expected);
      expect(mockService.update).toHaveBeenCalledWith("user-1", "tx-1", dto);
    });
  });

  describe("remove() delegate gate", () => {
    it("requires the delete grant on both legs of a transfer, like DELETE :id/transfer", () => {
      expect(
        Reflect.getMetadata(
          DELEGATED_TRANSFER_PARAM_KEY,
          TransactionsController.prototype.remove,
        ),
      ).toBe("id");
      expect(
        Reflect.getMetadata(
          DELEGATE_OPERATION_KEY,
          TransactionsController.prototype.remove,
        ),
      ).toBe("delete");
    });
  });

  describe("remove()", () => {
    it("delegates to service.removeAny so a transfer leg deletes both legs", async () => {
      mockService.removeAny.mockResolvedValue(["tx-1", "tx-2"]);

      const result = await controller.remove(mockReq, "tx-1");

      // The removed ids are for in-process callers; the response stays empty.
      expect(result).toBeUndefined();
      expect(mockService.removeAny).toHaveBeenCalledWith("user-1", "tx-1", {
        effectiveUserId: "user-1",
        realUserId: "user-1",
      });
      expect(mockService.remove).not.toHaveBeenCalled();
    });
  });

  describe("markCleared()", () => {
    it("delegates to service.markCleared with userId, id, and isCleared", async () => {
      const expected = { id: "tx-1", isCleared: true };
      mockService.markCleared.mockResolvedValue(expected);

      const result = await controller.markCleared(mockReq, "tx-1", {
        isCleared: true,
      });

      expect(result).toEqual(expected);
      expect(mockService.markCleared).toHaveBeenCalledWith(
        "user-1",
        "tx-1",
        true,
      );
    });
  });

  describe("reconcile()", () => {
    it("delegates to service.reconcile with userId and id", async () => {
      const expected = { id: "tx-1", status: "reconciled" };
      mockService.reconcile.mockResolvedValue(expected);

      const result = await controller.reconcile(mockReq, "tx-1");

      expect(result).toEqual(expected);
      expect(mockService.reconcile).toHaveBeenCalledWith("user-1", "tx-1");
    });
  });

  describe("confirmAmount()", () => {
    it("delegates to service.confirmAmount with the JWT's user and the id", async () => {
      const expected = { id: "tx-1", amountIsProvisional: false };
      mockService.confirmAmount.mockResolvedValue(expected);

      const result = await controller.confirmAmount(mockReq, "tx-1");

      expect(result).toEqual(expected);
      expect(mockService.confirmAmount).toHaveBeenCalledWith("user-1", "tx-1");
    });
  });

  describe("unreconcile()", () => {
    it("delegates to service.unreconcile with userId and id", async () => {
      const expected = { id: "tx-1", status: "cleared" };
      mockService.unreconcile.mockResolvedValue(expected);

      const result = await controller.unreconcile(mockReq, "tx-1");

      expect(result).toEqual(expected);
      expect(mockService.unreconcile).toHaveBeenCalledWith("user-1", "tx-1");
    });
  });

  describe("updateStatus()", () => {
    it("delegates to service.updateStatus with userId, id, and status", async () => {
      const expected = { id: "tx-1", status: "cleared" };
      mockService.updateStatus.mockResolvedValue(expected);

      const result = await controller.updateStatus(mockReq, "tx-1", {
        status: "cleared" as any,
      });

      expect(result).toEqual(expected);
      expect(mockService.updateStatus).toHaveBeenCalledWith(
        "user-1",
        "tx-1",
        "cleared",
      );
    });
  });

  describe("getReconciliationData()", () => {
    it("delegates to service.getReconciliationData with parsed statementBalance", async () => {
      const expected = {
        transactions: [],
        clearedBalance: 1000,
        difference: 0,
      };
      mockService.getReconciliationData.mockResolvedValue(expected);

      const result = await controller.getReconciliationData(
        mockReq,
        uuid1,
        "2024-01-31",
        "1000.50",
      );

      expect(result).toEqual(expected);
      expect(mockService.getReconciliationData).toHaveBeenCalledWith(
        "user-1",
        uuid1,
        "2024-01-31",
        1000.5,
      );
    });
  });

  describe("bulkReconcile()", () => {
    it("delegates to service.bulkReconcile with userId, accountId, transactionIds, reconciledDate and statementBalance", async () => {
      const body = {
        transactionIds: ["tx-1", "tx-2"],
        reconciledDate: "2024-01-31",
        statementBalance: -1234.56,
      };
      const expected = { reconciled: 2 };
      mockService.bulkReconcile.mockResolvedValue(expected);

      const result = await controller.bulkReconcile(mockReq, uuid1, body);

      expect(result).toEqual(expected);
      expect(mockService.bulkReconcile).toHaveBeenCalledWith(
        "user-1",
        uuid1,
        ["tx-1", "tx-2"],
        "2024-01-31",
        -1234.56,
      );
    });
  });

  describe("getSplits()", () => {
    it("delegates to service.getSplits with userId and id", async () => {
      const expected = [{ id: "split-1", amount: -25 }];
      mockService.getSplits.mockResolvedValue(expected);

      const result = await controller.getSplits(mockReq, "tx-1");

      expect(result).toEqual(expected);
      expect(mockService.getSplits).toHaveBeenCalledWith("user-1", "tx-1");
    });
  });

  describe("updateSplits()", () => {
    it("delegates to service.updateSplits with userId, id, and splits array", async () => {
      const splits = [
        { categoryId: "cat-1", amount: -25 },
        { categoryId: "cat-2", amount: -25 },
      ];
      const expected = [{ id: "split-1" }, { id: "split-2" }];
      mockService.updateSplits.mockResolvedValue(expected);

      const result = await controller.updateSplits(mockReq, "tx-1", {
        splits,
      } as any);

      expect(result).toEqual(expected);
      expect(mockService.updateSplits).toHaveBeenCalledWith(
        "user-1",
        "tx-1",
        splits,
      );
    });
  });

  describe("addSplit()", () => {
    it("delegates to service.addSplit with userId, id, and splitDto", async () => {
      const splitDto = { categoryId: "cat-1", amount: -25 };
      const expected = { id: "split-1", categoryId: "cat-1", amount: -25 };
      mockService.addSplit.mockResolvedValue(expected);

      const result = await controller.addSplit(
        mockReq,
        "tx-1",
        splitDto as any,
      );

      expect(result).toEqual(expected);
      expect(mockService.addSplit).toHaveBeenCalledWith(
        "user-1",
        "tx-1",
        splitDto,
      );
    });
  });

  describe("removeSplit()", () => {
    it("delegates to service.removeSplit with userId, id, and splitId", async () => {
      mockService.removeSplit.mockResolvedValue(undefined);

      const result = await controller.removeSplit(mockReq, "tx-1", "split-1");

      expect(result).toBeUndefined();
      expect(mockService.removeSplit).toHaveBeenCalledWith(
        "user-1",
        "tx-1",
        "split-1",
      );
    });
  });

  describe("a link to a shared entry with a personal access token (SE-015)", () => {
    const row = { accountId: uuid1, sharedEntryId: uuid2 } as never;
    const byToken = () => {
      const req = { user: { id: "user-1" } };
      admitPat(req, {} as never);
      return req;
    };

    it("is refused on both create routes, before anything is written", async () => {
      await expect(
        controller.create(byToken(), row, mockRes()),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(() =>
        controller.bulkCreate(byToken(), {
          items: [{ transfer: {} }, { transaction: row }],
        } as never),
      ).toThrow(ForbiddenException);
      expect(mockService.createWithOutcome).not.toHaveBeenCalled();
      expect(mockBulkCreate.createMany).not.toHaveBeenCalled();
    });

    it("leaves a token's plain create and a session's link alone", () => {
      controller.bulkCreate(byToken(), {
        items: [{ transaction: { accountId: uuid1 } }],
      } as never);
      controller.bulkCreate(mockReq, {
        items: [{ transaction: row }],
      } as never);
      expect(mockBulkCreate.createMany).toHaveBeenCalledTimes(2);
    });
  });

  describe("bulkCreate()", () => {
    it("hands the items to the bulk service as the authenticated actor", async () => {
      const dto = {
        items: [{ transaction: { accountId: uuid1, amount: -5 } }],
      };
      const expected = {
        created: 1,
        existing: 0,
        failed: 0,
        results: [
          { index: 0, kind: "transaction", status: "created", id: "tx-1" },
        ],
      };
      mockBulkCreate.createMany.mockResolvedValue(expected);

      const result = await controller.bulkCreate(
        { user: { id: "user-1", realUserId: "user-1" } },
        dto as never,
      );

      expect(result).toBe(expected);
      expect(mockBulkCreate.createMany).toHaveBeenCalledWith(
        { effectiveUserId: "user-1", realUserId: "user-1" },
        dto,
      );
    });
  });

  describe("report bulk previews", () => {
    const dto = {
      mode: "filter" as const,
      reportCategoryScope: { reportSide: "income" as never },
    };
    const preview = { count: 1, partial: [], digest: "d".repeat(64) };

    it.each([
      ["update", "previewBulkUpdate"],
      ["delete", "previewBulkDelete"],
    ] as const)(
      "previews a report-scoped %s for the authenticated user",
      async (action, handler) => {
        mockService.previewReportBulk.mockResolvedValue(preview);
        await expect(controller[handler](mockReq, dto)).resolves.toBe(preview);
        expect(mockService.previewReportBulk).toHaveBeenCalledWith(
          "user-1",
          action,
          dto,
        );
      },
    );
  });

  describe("countBulkSelection()", () => {
    it("counts the selection the bulk command will act on, for the authenticated user", async () => {
      const dto = {
        mode: "filter" as const,
        filters: { accountIds: [uuid1] },
      };
      mockService.countBulkSelection.mockResolvedValue(7);
      await expect(
        controller.countBulkSelection(mockReq, dto),
      ).resolves.toEqual({ count: 7 });
      expect(mockService.countBulkSelection).toHaveBeenCalledWith(
        "user-1",
        dto,
      );
    });
  });

  describe("createTransfer()", () => {
    const dto = {
      fromAccountId: uuid1,
      toAccountId: uuid2,
      amount: 500,
    };
    const transfer = {
      fromTransaction: { id: "tx-1" },
      toTransaction: { id: "tx-2" },
    };

    it("delegates to service.createTransferWithOutcome with userId and dto", async () => {
      mockService.createTransferWithOutcome.mockResolvedValue({
        transfer,
        created: true,
      });
      const res = mockRes();

      const result = await controller.createTransfer(mockReq, dto as any, res);

      expect(result).toEqual(transfer);
      expect(res.status).not.toHaveBeenCalled();
      expect(mockService.createTransferWithOutcome).toHaveBeenCalledWith(
        "user-1",
        dto,
        { effectiveUserId: "user-1", realUserId: "user-1" },
      );
    });

    it("answers 200 when the externalId named an existing transfer", async () => {
      mockService.createTransferWithOutcome.mockResolvedValue({
        transfer,
        created: false,
      });
      const res = mockRes();

      const result = await controller.createTransfer(mockReq, dto as any, res);

      expect(result).toEqual(transfer);
      expect(res.status).toHaveBeenCalledWith(200);
    });
  });

  describe("getLinkedTransaction()", () => {
    it("delegates to service.getLinkedTransaction with userId and id", async () => {
      const expected = { id: "tx-2", linkedTransactionId: "tx-1" };
      mockService.getLinkedTransaction.mockResolvedValue(expected);

      const result = await controller.getLinkedTransaction(mockReq, "tx-1");

      expect(result).toEqual(expected);
      expect(mockService.getLinkedTransaction).toHaveBeenCalledWith(
        "user-1",
        "tx-1",
        { effectiveUserId: "user-1", realUserId: "user-1" },
      );
    });
  });

  describe("removeTransfer()", () => {
    it("delegates to service.removeTransfer with userId and id", async () => {
      mockService.removeTransfer.mockResolvedValue(undefined);

      const result = await controller.removeTransfer(mockReq, "tx-1");

      expect(result).toBeUndefined();
      expect(mockService.removeTransfer).toHaveBeenCalledWith(
        "user-1",
        "tx-1",
        {
          effectiveUserId: "user-1",
          realUserId: "user-1",
        },
      );
    });
  });

  describe("updateTransfer()", () => {
    it("delegates to service.updateTransfer with userId, id, and dto", async () => {
      const dto = { amount: 600 };
      const expected = { id: "tx-1", amount: 600 };
      mockService.updateTransfer.mockResolvedValue(expected);

      const result = await controller.updateTransfer(
        mockReq,
        "tx-1",
        dto as any,
      );

      expect(result).toEqual(expected);
      expect(mockService.updateTransfer).toHaveBeenCalledWith(
        "user-1",
        "tx-1",
        dto,
        { effectiveUserId: "user-1", realUserId: "user-1" },
      );
    });
  });

  describe("getSummary()", () => {
    it("delegates to service.getSummary with userId and parsed parameters", async () => {
      const expected = { totalIncome: 5000, totalExpenses: 3000 };
      mockService.getSummary.mockResolvedValue(expected);

      const result = await controller.getSummary(mockReq);

      expect(result).toEqual(expected);
      expect(mockService.getSummary).toHaveBeenCalledWith(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        [],
        false,
        undefined, // excludePayeeIds
        {}, // registerFilters
      );
    });

    it("parses comma-separated accountIds for summary", async () => {
      mockService.getSummary.mockResolvedValue({});

      await controller.getSummary(
        mockReq,
        undefined,
        `${uuid1},${uuid2}`,
        "2024-01-01",
        "2024-12-31",
      );

      expect(mockService.getSummary).toHaveBeenCalledWith(
        "user-1",
        [uuid1, uuid2],
        "2024-01-01",
        "2024-12-31",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        [],
        false,
        undefined, // excludePayeeIds
        {}, // registerFilters
      );
    });

    it("parses comma-separated tagIds for summary", async () => {
      mockService.getSummary.mockResolvedValue({});

      await controller.getSummary(
        mockReq,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        `${uuid1},${uuid2}`,
      );

      expect(mockService.getSummary).toHaveBeenCalledWith(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        [uuid1, uuid2],
        [],
        false,
        undefined, // excludePayeeIds
        {}, // registerFilters
      );
    });

    it("rejects invalid date in summary startDate", async () => {
      await expect(
        controller.getSummary(mockReq, undefined, undefined, "notadate"),
      ).rejects.toThrow(BadRequestException);
    });

    it("rejects invalid UUID in summary accountIds", async () => {
      await expect(
        controller.getSummary(mockReq, undefined, "bad-uuid"),
      ).rejects.toThrow(BadRequestException);
    });

    it("parses amountFrom and amountTo as floats for summary", async () => {
      mockService.getSummary.mockResolvedValue({});

      await controller.getSummary(
        mockReq,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "10.50",
        "99.99",
      );

      expect(mockService.getSummary).toHaveBeenCalledWith(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        10.5,
        99.99,
        undefined,
        [],
        false,
        undefined, // excludePayeeIds
        {}, // registerFilters
      );
    });

    it("rejects non-numeric amountFrom in summary", async () => {
      await expect(
        controller.getSummary(
          mockReq,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "abc",
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it("rejects non-numeric amountTo in summary", async () => {
      await expect(
        controller.getSummary(
          mockReq,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "xyz",
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe("getGroupedTotals()", () => {
    it("delegates to service.getGroupedTotals with parsed parameters", async () => {
      const expected = [
        {
          id: uuid1,
          name: "Groceries",
          currencyCode: "CAD",
          total: -10,
          count: 1,
        },
      ];
      mockService.getGroupedTotals.mockResolvedValue(expected);

      const result = await controller.getGroupedTotals(
        mockReq,
        "category",
        `${uuid1},${uuid2}`,
        "2024-01-01",
        "2024-12-31",
        undefined,
        uuid3,
        undefined,
        "coffee",
        "-500",
        "0",
        "25",
      );

      expect(result).toEqual(expected);
      expect(mockService.getGroupedTotals).toHaveBeenCalledWith("user-1", {
        groupBy: "category",
        accountIds: [uuid1, uuid2],
        startDate: "2024-01-01",
        endDate: "2024-12-31",
        categoryIds: undefined,
        payeeIds: [uuid3],
        tagIds: undefined,
        search: "coffee",
        amountFrom: -500,
        amountTo: 0,
        limit: 25,
        includeUnreconciledBeforeStart: false,
        jointAccountIds: [],
      });
    });

    it("passes includeUnreconciledBeforeStart through as a boolean", async () => {
      mockService.getGroupedTotals.mockResolvedValue([]);

      await controller.getGroupedTotals(
        mockReq,
        "category",
        undefined,
        "2024-06-10",
        "2024-07-09",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "true",
      );

      expect(mockService.getGroupedTotals).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({ includeUnreconciledBeforeStart: true }),
      );
    });

    it("rejects a missing or invalid groupBy", async () => {
      await expect(controller.getGroupedTotals(mockReq)).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        controller.getGroupedTotals(mockReq, "month"),
      ).rejects.toThrow(BadRequestException);
    });

    it("rejects an invalid date and a non-positive limit", async () => {
      await expect(
        controller.getGroupedTotals(mockReq, "payee", undefined, "notadate"),
      ).rejects.toThrow(BadRequestException);
      await expect(
        controller.getGroupedTotals(
          mockReq,
          "payee",
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "0",
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // A joint account's detail page draws its cash flow, top categories and top
  // payees from these three endpoints. Before they resolved the joint scope
  // they ran under the grantee's own user id, which owns none of the rows, so
  // the panels rendered empty beside a populated balance chart.
  describe("joint accounts in analytics endpoints", () => {
    beforeEach(() => {
      mockService.getSummary.mockResolvedValue({});
      mockService.getGroupedTotals.mockResolvedValue([]);
      mockService.getMonthlyTotals.mockResolvedValue([]);
      mockJointAccounts.jointAccountIdSetFor.mockResolvedValue(
        new Set([uuid1]),
      );
      mockJointAccounts.jointAccessFor.mockResolvedValue({
        ownerUserId: "owner-9",
        via: "delegation",
      });
    });

    it("runs the summary as the owner for a single joint account", async () => {
      await controller.getSummary(mockReq, uuid1);

      expect(mockJointAccounts.jointAccessFor).toHaveBeenCalledWith(
        "user-1",
        uuid1,
        "read",
      );
      const call = mockService.getSummary.mock.calls[0];
      expect(call[0]).toBe("owner-9");
      expect(call[1]).toEqual([uuid1]);
      expect(call[10]).toEqual([]);
    });

    it("runs grouped totals as the owner for a single joint account", async () => {
      await controller.getGroupedTotals(mockReq, "category", uuid1);

      expect(mockService.getGroupedTotals).toHaveBeenCalledWith(
        "owner-9",
        expect.objectContaining({
          accountIds: [uuid1],
          jointAccountIds: [],
        }),
      );
    });

    it("runs monthly totals as the owner for a single joint account", async () => {
      await controller.getMonthlyTotals(mockReq, uuid1);

      const call = mockService.getMonthlyTotals.mock.calls[0];
      expect(call[0]).toBe("owner-9");
      expect(call[1]).toEqual([uuid1]);
      expect(call[10]).toEqual([]);
    });

    it("widens an unfiltered query by the authorized joint ids instead", async () => {
      await controller.getMonthlyTotals(mockReq);

      const call = mockService.getMonthlyTotals.mock.calls[0];
      expect(call[0]).toBe("user-1");
      expect(call[10]).toEqual([uuid1]);
      expect(mockJointAccounts.jointAccessFor).not.toHaveBeenCalled();
    });

    it("intersects a mixed account filter with the authorized joint ids", async () => {
      await controller.getGroupedTotals(mockReq, "payee", `${uuid1},${uuid2}`);

      expect(mockService.getGroupedTotals).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({
          accountIds: [uuid1, uuid2],
          jointAccountIds: [uuid1],
        }),
      );
      expect(mockJointAccounts.jointAccessFor).not.toHaveBeenCalled();
    });

    it("never widens for an account that was not jointly granted", async () => {
      await controller.getSummary(mockReq, uuid2);

      const call = mockService.getSummary.mock.calls[0];
      expect(call[0]).toBe("user-1");
      expect(call[10]).toEqual([]);
      expect(mockJointAccounts.jointAccessFor).not.toHaveBeenCalled();
    });

    it("keeps the acting delegate's readable set out of the joint path", async () => {
      mockDelegationService.readableAccountIds.mockResolvedValue([uuid2]);

      await controller.getMonthlyTotals({
        user: {
          id: "owner-1",
          realUserId: "user-1",
          isActing: true,
          delegationId: "del-1",
        },
      } as never);

      const call = mockService.getMonthlyTotals.mock.calls[0];
      expect(call[0]).toBe("owner-1");
      expect(call[1]).toEqual([uuid2]);
      expect(call[10]).toEqual([]);
      expect(mockJointAccounts.jointAccountIdSetFor).not.toHaveBeenCalled();
    });
  });

  // The register's "all payees except" filter reaches every analytics read
  // the page draws beside the list, so its totals match the rows shown.
  describe("excludePayeeIds on the analytics endpoints", () => {
    const callWith = (
      fn: (...a: unknown[]) => unknown,
      index: number,
      leading: unknown[],
      value: unknown,
    ) => {
      const args: unknown[] = [mockReq, ...leading];
      while (args.length < index) args.push(undefined);
      args[index] = value;
      return fn.apply(controller, args);
    };
    const summary = (v: unknown) =>
      callWith(controller.getSummary as never, 14, [], v);
    const grouped = (v: unknown) =>
      callWith(controller.getGroupedTotals as never, 13, ["payee"], v);
    const tagKey = (v: unknown) =>
      callWith(controller.getTagKeyBreakdown as never, 12, ["country"], v);

    beforeEach(() => {
      mockService.getSummary.mockResolvedValue({});
      mockService.getGroupedTotals.mockResolvedValue([]);
      mockService.getTagKeyBreakdown.mockResolvedValue([]);
    });

    it("passes the hidden payees to the summary", async () => {
      await summary(`${uuid1},${uuid2}`);
      const call = mockService.getSummary.mock.calls[0] as unknown[];
      expect(call[call.length - 2]).toEqual([uuid1, uuid2]);
    });

    it("passes the hidden payees to grouped totals", async () => {
      await grouped(uuid1);
      expect(mockService.getGroupedTotals).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({ excludePayeeIds: [uuid1] }),
      );
    });

    it("passes the hidden payees to the tag-key breakdown", async () => {
      await tagKey(uuid2);
      expect(mockService.getTagKeyBreakdown).toHaveBeenCalledWith(
        "user-1",
        "country",
        expect.objectContaining({ excludePayeeIds: [uuid2] }),
      );
    });

    it("refuses a repeated key on each endpoint with a 400", async () => {
      await expect(summary([uuid1, uuid2])).rejects.toThrow(
        BadRequestException,
      );
      await expect(grouped([uuid1, uuid2])).rejects.toThrow(
        BadRequestException,
      );
      expect(() => tagKey([uuid1, uuid2])).toThrow(BadRequestException);
    });
  });

  describe("getTagKeyBreakdown()", () => {
    it("delegates to service.getTagKeyBreakdown with the key and parsed filters", async () => {
      const expected = [
        { id: "usa", name: "usa", currencyCode: "CAD", total: 200, count: 2 },
      ];
      mockService.getTagKeyBreakdown.mockResolvedValue(expected);

      const result = await controller.getTagKeyBreakdown(
        mockReq,
        "country",
        `${uuid1},${uuid2}`,
        "2024-01-01",
        "2024-12-31",
        undefined,
        uuid3,
        undefined,
        "coffee",
        "-500",
        "0",
        "25",
      );

      expect(result).toBe(expected);
      expect(mockService.getTagKeyBreakdown).toHaveBeenCalledWith(
        "user-1",
        "country",
        {
          accountIds: [uuid1, uuid2],
          startDate: "2024-01-01",
          endDate: "2024-12-31",
          categoryIds: undefined,
          payeeIds: [uuid3],
          tagIds: undefined,
          search: "coffee",
          amountFrom: -500,
          amountTo: 0,
          limit: 25,
        },
      );
    });

    it("rejects a missing key", () => {
      expect(() => controller.getTagKeyBreakdown(mockReq, "  ")).toThrow(
        BadRequestException,
      );
      expect(() => controller.getTagKeyBreakdown(mockReq)).toThrow(
        BadRequestException,
      );
    });
  });

  describe("getRecurringCharges()", () => {
    it("delegates to service.getRecurringCharges with parsed payeeIds", async () => {
      const expected = [{ payeeName: "Netflix", frequency: "monthly" }];
      mockService.getRecurringCharges.mockResolvedValue(expected);

      const result = await controller.getRecurringCharges(
        mockReq,
        `${uuid1},${uuid2}`,
        "2024-01-01",
        "2024-12-31",
      );

      expect(result).toEqual(expected);
      expect(mockService.getRecurringCharges).toHaveBeenCalledWith(
        "user-1",
        "2024-01-01",
        "2024-12-31",
        { payeeIds: [uuid1, uuid2], accountId: undefined },
      );
    });

    // The request that replaces one whose size grew with the account's payee
    // count: one id, in constant space, whatever the account holds.
    it("accepts an accountId instead of a payee list", async () => {
      mockService.getRecurringCharges.mockResolvedValue([]);

      await controller.getRecurringCharges(
        mockReq,
        undefined,
        "2024-01-01",
        "2024-12-31",
        uuid1,
      );

      expect(mockService.getRecurringCharges).toHaveBeenCalledWith(
        "user-1",
        "2024-01-01",
        "2024-12-31",
        { payeeIds: undefined, accountId: uuid1 },
      );
    });

    it("requires one of accountId or payeeIds", async () => {
      // Neither filter would detect across the whole ledger, which is not the
      // question any caller is asking.
      await expect(
        controller.getRecurringCharges(
          mockReq,
          undefined,
          "2024-01-01",
          "2024-12-31",
        ),
      ).rejects.toThrow(BadRequestException);
      expect(mockService.getRecurringCharges).not.toHaveBeenCalled();
    });

    it("rejects missing dates", async () => {
      await expect(
        controller.getRecurringCharges(mockReq, uuid1, undefined, "2024-12-31"),
      ).rejects.toThrow(BadRequestException);
      await expect(
        controller.getRecurringCharges(mockReq, uuid1, "2024-01-01"),
      ).rejects.toThrow(BadRequestException);
    });

    it("rejects an invalid payee UUID", async () => {
      await expect(
        controller.getRecurringCharges(
          mockReq,
          "not-a-uuid",
          "2024-01-01",
          "2024-12-31",
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it("rejects an invalid accountId", async () => {
      await expect(
        controller.getRecurringCharges(
          mockReq,
          undefined,
          "2024-01-01",
          "2024-12-31",
          "not-a-uuid",
        ),
      ).rejects.toThrow(BadRequestException);
      expect(mockService.getRecurringCharges).not.toHaveBeenCalled();
    });

    it("runs a joint account's detection as the owner", async () => {
      // A joint account reads natively in own context, but its rows belong to
      // the owner -- querying as the caller would quietly return nothing,
      // which is indistinguishable from an account with no subscriptions.
      mockJointAccounts.jointAccountIdSetFor.mockResolvedValue(
        new Set([uuid1]),
      );
      mockJointAccounts.jointAccessFor.mockResolvedValue({
        ownerUserId: "owner-9",
      });
      mockService.getRecurringCharges.mockResolvedValue([]);

      await controller.getRecurringCharges(
        mockReq,
        undefined,
        "2024-01-01",
        "2024-12-31",
        uuid1,
      );

      expect(mockJointAccounts.jointAccessFor).toHaveBeenCalledWith(
        "user-1",
        uuid1,
        "read",
      );
      expect(mockService.getRecurringCharges).toHaveBeenCalledWith(
        "owner-9",
        "2024-01-01",
        "2024-12-31",
        { payeeIds: undefined, accountId: uuid1 },
      );
    });

    it("refuses an account the caller has no joint read grant on", async () => {
      mockJointAccounts.jointAccountIdSetFor.mockResolvedValue(
        new Set([uuid1]),
      );
      mockJointAccounts.jointAccessFor.mockRejectedValue(
        new ForbiddenException(),
      );

      await expect(
        controller.getRecurringCharges(
          mockReq,
          undefined,
          "2024-01-01",
          "2024-12-31",
          uuid1,
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(mockService.getRecurringCharges).not.toHaveBeenCalled();
    });
  });

  describe("findAll() sorting", () => {
    /**
     * The controller takes 25 positional parameters and the two sort ones are
     * last, so the call is built rather than spelled out. Nest fills them from
     * `@Query`, which is why a test may hand an array: Express does exactly
     * that for a repeated key.
     */
    const callWithSort = (sortBy?: unknown, sortDirection?: unknown) =>
      (
        controller.findAll as unknown as (
          ...args: unknown[]
        ) => Promise<unknown>
      )(mockReq, ...new Array(22).fill(undefined), sortBy, sortDirection);

    /** The `sortBy` and `sortDirection` the service was called with. */
    const sortReceived = () => {
      const calls = mockService.findAll.mock.calls;
      const call = calls[calls.length - 1];
      return { sortBy: call[15], sortDirection: call[16] };
    };

    beforeEach(() => {
      mockService.findAll.mockResolvedValue({ data: [], total: 0 });
    });

    it("passes the register's own order when the caller asks for none", async () => {
      await callWithSort(undefined, undefined);
      expect(sortReceived()).toEqual({ sortBy: "date", sortDirection: "DESC" });
    });

    it("passes a joined-column sort through to the service", async () => {
      await callWithSort("category", "asc");
      expect(sortReceived()).toEqual({
        sortBy: "category",
        sortDirection: "ASC",
      });
    });

    it("rejects a column the register does not sort by", async () => {
      // Tags is the one to guard: it is a column on screen, and ordering by it
      // would duplicate rows on the paginated-join path.
      await expect(callWithSort("tags", undefined)).rejects.toThrow(
        BadRequestException,
      );
      expect(mockService.findAll).not.toHaveBeenCalled();
    });

    it("rejects a direction that is not asc or desc", async () => {
      await expect(callWithSort("date", "newest")).rejects.toThrow(
        BadRequestException,
      );
      expect(mockService.findAll).not.toHaveBeenCalled();
    });

    it("rejects a repeated query key instead of coercing it", async () => {
      await expect(callWithSort(["date", "amount"], undefined)).rejects.toThrow(
        BadRequestException,
      );
      expect(mockService.findAll).not.toHaveBeenCalled();
    });
  });

  describe("findAll() amount filters", () => {
    it("parses amountFrom and amountTo as floats", async () => {
      mockService.findAll.mockResolvedValue({ data: [], total: 0 });

      await controller.findAll(
        mockReq,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "-100.50",
        "500.25",
      );

      expect(mockService.findAll).toHaveBeenCalledWith(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        false,
        undefined,
        undefined,
        -100.5,
        500.25,
        undefined,
        undefined,
        "date",
        "DESC",
        undefined,
        undefined,
        undefined,
        [],
        undefined,
        undefined, // reportSide
        undefined, // budgetFloat
        undefined, // excludePayeeIds
        undefined, // sankeyFlow
        {}, // amountDirection
      );
    });

    it("passes undefined when amountFrom and amountTo are not provided", async () => {
      mockService.findAll.mockResolvedValue({ data: [], total: 0 });

      await controller.findAll(mockReq);

      const call = mockService.findAll.mock.calls[0];
      expect(call[11]).toBeUndefined(); // amountFrom
      expect(call[12]).toBeUndefined(); // amountTo
    });

    it("rejects non-numeric amountFrom", async () => {
      await expect(
        controller.findAll(
          mockReq,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "not-a-number",
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it("rejects non-numeric amountTo", async () => {
      await expect(
        controller.findAll(
          mockReq,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "not-a-number",
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it("allows only amountFrom without amountTo", async () => {
      mockService.findAll.mockResolvedValue({ data: [], total: 0 });

      await controller.findAll(
        mockReq,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "50",
      );

      const call = mockService.findAll.mock.calls[0];
      expect(call[11]).toBe(50); // amountFrom
      expect(call[12]).toBeUndefined(); // amountTo
    });

    it("allows only amountTo without amountFrom", async () => {
      mockService.findAll.mockResolvedValue({ data: [], total: 0 });

      await controller.findAll(
        mockReq,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "200",
      );

      const call = mockService.findAll.mock.calls[0];
      expect(call[11]).toBeUndefined(); // amountFrom
      expect(call[12]).toBe(200); // amountTo
    });
  });

  describe("findAll() tag key filter", () => {
    const callWithTagKey = (
      tagKey?: string,
      tagKeyOp?: string,
      tagKeyValue?: string,
    ) =>
      controller.findAll(
        mockReq,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        tagKey,
        tagKeyOp,
        tagKeyValue,
      );

    it("builds a hasValue filter and passes it to the service (arg 17)", async () => {
      mockService.findAll.mockResolvedValue({ data: [], total: 0 });
      await callWithTagKey("country", "hasValue");
      expect(mockService.findAll.mock.calls[0][17]).toEqual({
        key: "country",
        op: "hasValue",
        value: undefined,
      });
    });

    it("builds a contains filter with the value", async () => {
      mockService.findAll.mockResolvedValue({ data: [], total: 0 });
      await callWithTagKey("country", "contains", "usa");
      expect(mockService.findAll.mock.calls[0][17]).toEqual({
        key: "country",
        op: "contains",
        value: "usa",
      });
    });

    it("defaults the op to hasValue when omitted", async () => {
      mockService.findAll.mockResolvedValue({ data: [], total: 0 });
      await callWithTagKey("country");
      expect(mockService.findAll.mock.calls[0][17]).toEqual({
        key: "country",
        op: "hasValue",
        value: undefined,
      });
    });

    it("passes undefined when no tagKey is given", async () => {
      mockService.findAll.mockResolvedValue({ data: [], total: 0 });
      await controller.findAll(mockReq);
      expect(mockService.findAll.mock.calls[0][17]).toBeUndefined();
    });

    it("rejects an invalid op", async () => {
      await expect(callWithTagKey("country", "bogus")).rejects.toThrow();
    });

    it("passes no condition for a contains / notContains with no term yet", async () => {
      mockService.findAll.mockResolvedValue({ data: [], total: 0 });
      await callWithTagKey("country", "contains");
      await callWithTagKey("country", "notContains", "   ");
      expect(mockService.findAll.mock.calls[0][17]).toBeUndefined();
      expect(mockService.findAll.mock.calls[1][17]).toBeUndefined();
    });
  });

  describe("getMonthlyTotals() amount filters", () => {
    it("parses amountFrom and amountTo as floats for monthly totals", async () => {
      mockService.getMonthlyTotals = jest.fn().mockResolvedValue([]);

      await controller.getMonthlyTotals(
        mockReq,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "-50",
        "1000",
      );

      expect(mockService.getMonthlyTotals).toHaveBeenCalledWith(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        -50,
        1000,
        undefined,
        [],
        undefined, // reportSide
        false,
        undefined, // budgetFloat
        undefined, // excludePayeeIds
        undefined, // sankeyFlow
        {}, // registerFilters
      );
    });

    it("rejects non-numeric amountFrom in monthly totals", async () => {
      await expect(
        controller.getMonthlyTotals(
          mockReq,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "abc",
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it("rejects non-numeric amountTo in monthly totals", async () => {
      await expect(
        controller.getMonthlyTotals(
          mockReq,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "xyz",
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe("getFxFeeSummary()", () => {
    it("delegates to service.getFxFeeSummary with userId and accountId", async () => {
      const expected = [
        { month: "2026-01", currencyCode: "EUR", feeTotal: 12.5, count: 3 },
      ];
      mockService.getFxFeeSummary.mockResolvedValue(expected);

      const result = await controller.getFxFeeSummary(mockReq, uuid1);

      expect(result).toEqual(expected);
      expect(mockService.getFxFeeSummary).toHaveBeenCalledWith("user-1", uuid1);
    });

    it("returns empty for a delegate without READ access to the account", async () => {
      const delegateReq = {
        user: { id: "user-1", isActing: true, delegationId: "delegation-1" },
      };

      const result = await controller.getFxFeeSummary(delegateReq, uuid1);

      expect(result).toEqual([]);
      expect(mockService.getFxFeeSummary).not.toHaveBeenCalled();
    });
  });

  describe("getFxFeeTotals()", () => {
    it("delegates to the service with the selection", async () => {
      mockService.getFxFeeTotals.mockResolvedValue({ total: 7.51 });

      const result = await controller.getFxFeeTotals(mockReq, {
        accountIds: [uuid1, uuid2],
        currencyCodes: ["EUR"],
      });

      expect(result).toEqual({ total: 7.51 });
      expect(mockService.getFxFeeTotals).toHaveBeenCalledWith(
        "user-1",
        [uuid1, uuid2],
        ["EUR"],
      );
    });

    it("totals only the accounts a delegate can READ", async () => {
      mockDelegationService.readableAccountIds.mockResolvedValue([uuid2]);
      const delegateReq = {
        user: { id: "user-1", isActing: true, delegationId: "delegation-1" },
      };

      await controller.getFxFeeTotals(delegateReq, {
        accountIds: [uuid1, uuid2],
      });

      expect(mockService.getFxFeeTotals).toHaveBeenCalledWith(
        "user-1",
        [uuid2],
        undefined,
      );
    });
  });

  describe("search on the totals endpoints", () => {
    // Each endpoint the Transactions page reads beside the register takes the
    // same `search`, so each refuses a non-string and cuts at the parser's
    // cap, as `findAll` does; otherwise the totals could read a longer string
    // than the rows they sit beside.
    const long = "x".repeat(250);
    const endpoints: Array<
      [string, (search: unknown) => unknown, () => unknown]
    > = [
      [
        "getSummary",
        (search) =>
          controller.getSummary(
            mockReq,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            search as string,
          ),
        () => mockService.getSummary.mock.calls[0][6],
      ],
      [
        "getGroupedTotals",
        (search) =>
          controller.getGroupedTotals(
            mockReq,
            "payee",
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            search as string,
          ),
        () => mockService.getGroupedTotals.mock.calls[0][1].search,
      ],
      [
        "getTagKeyBreakdown",
        (search) =>
          controller.getTagKeyBreakdown(
            mockReq,
            "country",
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            search as string,
          ),
        () => mockService.getTagKeyBreakdown.mock.calls[0][2].search,
      ],
      [
        "getMonthlyTotals",
        (search) =>
          controller.getMonthlyTotals(
            mockReq,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            search as string,
          ),
        () => mockService.getMonthlyTotals.mock.calls[0][6],
      ],
    ];

    beforeEach(() => {
      mockService.getSummary.mockResolvedValue({});
      mockService.getGroupedTotals.mockResolvedValue([]);
      mockService.getTagKeyBreakdown.mockResolvedValue([]);
      mockService.getMonthlyTotals.mockResolvedValue([]);
    });

    it.each(endpoints)(
      "%s cuts the search at 200 characters",
      async (_name, call, searchSent) => {
        await call(long);
        expect(searchSent()).toBe("x".repeat(200));
      },
    );

    it.each(endpoints)(
      "%s refuses a repeated search key",
      async (_name, call) => {
        await expect(
          Promise.resolve().then(() => call(["a", "b"])),
        ).rejects.toThrow(BadRequestException);
      },
    );
  });
});
