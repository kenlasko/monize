import { Test, TestingModule } from "@nestjs/testing";
import { ScheduledTransactionsController } from "./scheduled-transactions.controller";
import { ScheduledTransactionsService } from "./scheduled-transactions.service";
import { DelegationService } from "../delegation/delegation.service";
import { JointAccountsService } from "../delegation/joint-accounts.service";
import { ScheduledWhatIfService } from "./scheduled-what-if.service";
import {
  ALLOW_DELEGATE_KEY,
  DELEGATED_SCHEDULED_PARAM_KEY,
  DELEGATED_SCHEDULED_READS_EVERY_ACCOUNT_KEY,
} from "../delegation/decorators/delegate-access.decorator";

// The occurrence the client was looking at (A26-S08-01) and the pin the
// controller hands the service for it.
const OVERRIDE_ID = "11111111-2222-4333-8444-555555555555";
const PIN_BODY = {
  expectedOccurrenceDate: "2026-09-01",
  expectedOverrideId: OVERRIDE_ID,
};
const PIN = { occurrenceDate: "2026-09-01", overrideId: OVERRIDE_ID };

describe("ScheduledTransactionsController", () => {
  let controller: ScheduledTransactionsController;
  let mockService: Record<string, jest.Mock>;
  let delegationMock: Record<string, jest.Mock>;
  let jointMock: Record<string, jest.Mock>;
  let whatIfMock: { apply: jest.Mock };
  const mockReq = { user: { id: "user-1" } };

  beforeEach(async () => {
    mockService = {
      create: jest.fn(),
      findAll: jest.fn(),
      findDue: jest.fn(),
      findUpcoming: jest.fn(),
      findEffectiveOccurrences: jest.fn(),
      findOne: jest.fn(),
      findOneForClient: jest.fn(),
      update: jest.fn(),
      remove: jest.fn(),
      post: jest.fn(),
      skip: jest.fn(),
      getLoanProjectionAnchor: jest.fn(),
      previewAmountEstimate: jest.fn(),
      projectLoanOccurrences: jest.fn(),
      findOverrides: jest.fn(),
      hasOverrides: jest.fn(),
      findOverrideByDate: jest.fn(),
      createOverride: jest.fn(),
      findOverride: jest.fn(),
      updateOverride: jest.fn(),
      removeOverride: jest.fn(),
      removeAllOverrides: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ScheduledTransactionsController],
      providers: [
        {
          provide: ScheduledTransactionsService,
          useValue: mockService,
        },
        {
          provide: ScheduledWhatIfService,
          useValue: (whatIfMock = { apply: jest.fn() }),
        },
        {
          // The anchor route falls back to joint access, as GET
          // /accounts/:id/balance does, so a jointly shared loan is not
          // reported as "has no scheduled payment".
          provide: JointAccountsService,
          useValue: (jointMock = {
            jointAccountIdSetFor: jest
              .fn()
              .mockResolvedValue(new Set<string>()),
            jointAccessFor: jest.fn(),
          }),
        },
        {
          provide: DelegationService,
          useValue: (delegationMock = {
            readableAccountIds: jest.fn().mockResolvedValue([]),
            accountIdsForScheduled: jest.fn().mockResolvedValue([]),
          }),
        },
      ],
    }).compile();

    controller = module.get<ScheduledTransactionsController>(
      ScheduledTransactionsController,
    );
  });

  describe("applyWhatIf()", () => {
    it("applies the plan as the signed-in person", async () => {
      const dto = { seen: [] } as never;
      whatIfMock.apply.mockResolvedValue({ changed: [], created: [] });
      await controller.applyWhatIf(mockReq, dto);
      expect(whatIfMock.apply).toHaveBeenCalledWith("user-1", dto);
    });

    // The delegate guard refuses a route without this mark, so its absence is
    // what keeps a plan the owner's to apply (bills-what-if.md section 8).
    it("is not open to a delegate", () => {
      expect(
        Reflect.getMetadata(
          ALLOW_DELEGATE_KEY,
          ScheduledTransactionsController.prototype.applyWhatIf,
        ),
      ).toBeUndefined();
    });
  });

  describe("create()", () => {
    it("delegates to service.create with userId and dto", async () => {
      const dto = { payeeId: "p1", amount: 100 };
      const expected = { id: "st-1", payeeId: "p1" };
      mockService.create.mockResolvedValue(expected);

      const result = await controller.create(mockReq, dto as any);

      expect(result).toEqual(expected);
      // The owner's own write: not a delegate's (INV-RULE-001).
      expect(mockService.create).toHaveBeenCalledWith("user-1", dto, {
        actorIsDelegate: false,
      });
    });
  });

  describe("create() by a delegate (issue #2096)", () => {
    it("saves no estimate a delegate asked for", async () => {
      const actingReq = {
        user: { id: "owner-1", isActing: true, delegationId: "g1" },
      };
      mockService.create.mockResolvedValue({ id: "st-1" });

      await controller.create(actingReq, {
        name: "Gas",
        amountIsEstimated: true,
      } as any);

      expect(mockService.create).toHaveBeenCalledWith(
        "owner-1",
        { name: "Gas" },
        // Recorded as a delegate's write, so its automatic posting skips the
        // owner's structural rules (INV-RULE-001).
        { actorIsDelegate: true },
      );
    });
  });

  describe("findAll()", () => {
    it("delegates to service.findAll with userId", async () => {
      const expected = [{ id: "st-1" }];
      mockService.findAll.mockResolvedValue(expected);

      const result = await controller.findAll(mockReq);

      expect(result).toEqual(expected);
      expect(mockService.findAll).toHaveBeenCalledWith("user-1");
    });

    it("filters to readable accounts for an acting delegate", async () => {
      const actingReq = {
        user: { id: "owner-1", isActing: true, delegationId: "g1" },
      };
      mockService.findAll.mockResolvedValue([
        { id: "st-1", accountId: "a1" },
        { id: "st-2", accountId: "a2" },
      ]);
      delegationMock.readableAccountIds.mockResolvedValue(["a2"]);

      const result = await controller.findAll(actingReq);

      expect(result).toEqual([{ id: "st-2", accountId: "a2" }]);
      expect(delegationMock.readableAccountIds).toHaveBeenCalledWith("g1");
    });

    it("withholds when and how often the owner paid from a delegate (issue #2096)", async () => {
      const actingReq = {
        user: { id: "owner-1", isActing: true, delegationId: "g1" },
      };
      const amountEstimate = {
        status: "estimated",
        months: { "2026-12": { amount: -120, basis: "recent" } },
        paymentCount: 7,
        levelPaymentCount: 5,
        levelRule: "year",
        latestPaymentDate: "2026-10-15",
      };
      mockService.findAll.mockResolvedValue([
        { id: "st-1", accountId: "a1", amountEstimate },
      ]);
      delegationMock.readableAccountIds.mockResolvedValue(["a1"]);

      const [row] = (await controller.findAll(actingReq)) as any[];

      expect(row.amountEstimate).toEqual({
        ...amountEstimate,
        paymentCount: null,
        levelPaymentCount: null,
        latestPaymentDate: null,
      });
      // The owner's own read is untouched.
      mockService.findAll.mockResolvedValue([
        { id: "st-1", accountId: "a1", amountEstimate },
      ]);
      const [own] = (await controller.findAll(mockReq)) as any[];
      expect(own.amountEstimate.paymentCount).toBe(7);
    });

    it("keeps a transfer where the delegate holds the recipient side", async () => {
      const actingReq = {
        user: { id: "owner-1", isActing: true, delegationId: "g1" },
      };
      mockService.findAll.mockResolvedValue([
        // source unreadable, recipient readable -> visible (masked)
        {
          id: "st-1",
          accountId: "a1",
          isTransfer: true,
          transferAccountId: "a2",
        },
        // neither side readable -> hidden
        {
          id: "st-2",
          accountId: "a3",
          isTransfer: true,
          transferAccountId: "a4",
        },
        // non-transfer on an unreadable account -> hidden
        { id: "st-3", accountId: "a1", isTransfer: false },
      ]);
      delegationMock.readableAccountIds.mockResolvedValue(["a2"]);

      const result = await controller.findAll(actingReq);

      expect(result).toEqual([
        {
          id: "st-1",
          accountId: "a1",
          isTransfer: true,
          transferAccountId: "a2",
        },
      ]);
    });
  });

  describe("a split paying an account the delegate can read (issue #2365)", () => {
    const actingReq = {
      user: { id: "owner-1", isActing: true, delegationId: "g1" },
    };
    const payCheque = {
      id: "st-1",
      accountId: "hidden",
      account: { id: "hidden", name: "Owner Chequing", currentBalance: 98765 },
      name: "Pay",
      amount: 4000,
      currencyCode: "USD",
      isSplit: true,
      isTransfer: false,
      transferAccountId: null,
      splits: [
        { categoryId: "salary", transferAccountId: null, amount: 5000 },
        { transferAccountId: "shared", amount: -600 },
        { transferAccountId: "other", amount: -400 },
      ],
    };

    it.each(["findAll", "findDue", "findUpcoming"] as const)(
      "%s shows its own line and nothing else of the split",
      async (method) => {
        mockService[method].mockResolvedValue([payCheque]);
        delegationMock.readableAccountIds.mockResolvedValue(["shared"]);

        const result = await controller[method](actingReq, 30);

        expect(result).toHaveLength(1);
        expect(result[0]).toMatchObject({
          id: "st-1",
          amount: -600,
          account: { id: "hidden", name: "Hidden account" },
          splits: [{ transferAccountId: "shared", amount: -600 }],
        });
        expect(JSON.stringify(result)).not.toMatch(
          /Owner Chequing|98765|salary|5000|4000|other/,
        );
      },
    );

    it("stays hidden when no line pays a readable account", async () => {
      mockService.findAll.mockResolvedValue([payCheque]);
      delegationMock.readableAccountIds.mockResolvedValue(["elsewhere"]);

      expect(await controller.findAll(actingReq)).toEqual([]);
    });
  });

  describe("findDue()", () => {
    it("delegates to service.findDue with userId", async () => {
      const expected = [{ id: "st-1", isDue: true }];
      mockService.findDue.mockResolvedValue(expected);

      const result = await controller.findDue(mockReq);

      expect(result).toEqual(expected);
      expect(mockService.findDue).toHaveBeenCalledWith("user-1");
    });
  });

  describe("findUpcoming()", () => {
    it("delegates to service.findUpcoming with userId and default days", async () => {
      const expected = [{ id: "st-1" }];
      mockService.findUpcoming.mockResolvedValue(expected);

      const result = await controller.findUpcoming(mockReq, 30);

      expect(result).toEqual(expected);
      expect(mockService.findUpcoming).toHaveBeenCalledWith("user-1", 30);
    });

    it("parses days query parameter", async () => {
      mockService.findUpcoming.mockResolvedValue([]);

      await controller.findUpcoming(mockReq, 7);

      expect(mockService.findUpcoming).toHaveBeenCalledWith("user-1", 7);
    });
  });

  describe("findOccurrences()", () => {
    it("passes the window through and defaults the per-schedule cap", async () => {
      const expected = [
        {
          scheduledTransactionId: "st-1",
          originalDate: "2026-09-01",
          dueDate: "2026-09-05",
          amount: -1650,
          amountComplete: true,
          currencyCode: "USD",
          overrideId: "ovr-1",
          moved: true,
          accountId: "acc-1",
          transferAccountId: null,
          isTransfer: false,
        },
      ];
      mockService.findEffectiveOccurrences.mockResolvedValue(expected);

      const result = await controller.findOccurrences(mockReq, {
        through: "2026-11-30",
      });

      expect(result).toEqual(expected);
      expect(mockService.findEffectiveOccurrences).toHaveBeenCalledWith(
        "user-1",
        { through: "2026-11-30", maxPerSchedule: undefined },
      );
    });

    it("forwards an explicit per-schedule cap", async () => {
      mockService.findEffectiveOccurrences.mockResolvedValue([]);

      await controller.findOccurrences(mockReq, {
        through: "2026-11-30",
        maxPerSchedule: 3,
      });

      expect(mockService.findEffectiveOccurrences).toHaveBeenCalledWith(
        "user-1",
        { through: "2026-11-30", maxPerSchedule: 3 },
      );
    });

    /**
     * The service narrows occurrences itself: it holds each one's transfer
     * lines, which the payload does not carry (issue #2365).
     */
    it("hands the service the accounts the delegate can read", async () => {
      mockService.findEffectiveOccurrences.mockResolvedValue([]);
      delegationMock.readableAccountIds.mockResolvedValue(["readable"]);

      await controller.findOccurrences(
        { user: { id: "user-1", isActing: true, delegationId: "del-1" } },
        { through: "2026-11-30" },
      );

      expect(mockService.findEffectiveOccurrences).toHaveBeenCalledWith(
        "user-1",
        {
          through: "2026-11-30",
          maxPerSchedule: undefined,
          delegateReadable: new Set(["readable"]),
        },
      );
    });
  });

  describe("findOne()", () => {
    it("delegates to service.findOneForClient with userId and id", async () => {
      const expected = {
        id: "st-1",
        payeeId: "p1",
        anyOccurrenceAutoPosts: false,
      };
      mockService.findOneForClient.mockResolvedValue(expected);

      const result = await controller.findOne(mockReq, "st-1");

      expect(result).toEqual(expected);
      expect(mockService.findOneForClient).toHaveBeenCalledWith(
        "user-1",
        "st-1",
      );
    });
  });

  describe("update()", () => {
    it("delegates to service.update with userId, id, and dto", async () => {
      const dto = { amount: 200 };
      const expected = { id: "st-1", amount: 200 };
      mockService.update.mockResolvedValue(expected);

      const result = await controller.update(mockReq, "st-1", dto as any);

      expect(result).toEqual(expected);
      expect(mockService.update).toHaveBeenCalledWith("user-1", "st-1", dto, {
        actorIsDelegate: false,
      });
    });

    it("drops a delegate's estimate toggle and says the editor is a delegate (issue #2096)", async () => {
      const actingReq = {
        user: { id: "owner-1", isActing: true, delegationId: "g1" },
      };
      mockService.update.mockResolvedValue({ id: "st-1" });

      await controller.update(actingReq, "st-1", {
        name: "Gas",
        amountIsEstimated: true,
      } as any);

      expect(mockService.update).toHaveBeenCalledWith(
        "owner-1",
        "st-1",
        { name: "Gas" },
        { actorIsDelegate: true },
      );
    });
  });

  describe("remove()", () => {
    it("delegates to service.remove with userId and id", async () => {
      mockService.remove.mockResolvedValue(undefined);

      const result = await controller.remove(mockReq, "st-1");

      expect(result).toBeUndefined();
      expect(mockService.remove).toHaveBeenCalledWith("user-1", "st-1");
    });
  });

  describe("post()", () => {
    it("delegates to service.post with userId, id, and dto", async () => {
      const dto = { date: "2024-01-15", ...PIN_BODY };
      const expected = { id: "tx-1", amount: 100 };
      mockService.post.mockResolvedValue(expected);

      const result = await controller.post(mockReq, "st-1", dto as any);

      expect(result).toEqual(expected);
      expect(mockService.post).toHaveBeenCalledWith("user-1", "st-1", dto, {
        actorIsNotOwner: false,
        occurrencePin: PIN,
      });
    });

    it("forwards a null override id when the client saw none", async () => {
      const dto = { expectedOccurrenceDate: "2026-09-01" };
      mockService.post.mockResolvedValue({ id: "st-1" });

      await controller.post(mockReq, "st-1", dto as any);

      expect(mockService.post).toHaveBeenCalledWith("user-1", "st-1", dto, {
        actorIsNotOwner: false,
        occurrencePin: { occurrenceDate: "2026-09-01", overrideId: null },
      });
    });

    it("tells the service the poster is not the owner when a delegate is acting", async () => {
      const dto = { date: "2024-01-15", ...PIN_BODY };
      mockService.post.mockResolvedValue({ id: "tx-1" });

      await controller.post(
        {
          user: {
            id: "owner-1",
            realUserId: "delegate-1",
            isActing: true,
            delegationId: "d1",
          },
        },
        "st-1",
        dto as any,
      );

      expect(mockService.post).toHaveBeenCalledWith("owner-1", "st-1", dto, {
        actorIsNotOwner: true,
        occurrencePin: PIN,
      });
    });
  });

  describe("previewAmountEstimate()", () => {
    it("delegates to the service with the caller's id and the matched basis", async () => {
      const expected = { status: "no-history", months: {} };
      mockService.previewAmountEstimate.mockResolvedValue(expected);

      const result = await controller.previewAmountEstimate(mockReq, "acc-1", {
        payeeId: "payee-1",
        categoryId: "cat-1",
      });

      expect(result).toBe(expected);
      expect(mockService.previewAmountEstimate).toHaveBeenCalledWith(
        mockReq.user.id,
        {
          accountId: "acc-1",
          payeeId: "payee-1",
          categoryId: "cat-1",
          transferAccountId: null,
          originalCurrencyCode: null,
        },
      );
    });

    it("passes a foreign bill's entry currency through (issue #2458)", async () => {
      mockService.previewAmountEstimate.mockResolvedValue({});

      await controller.previewAmountEstimate(mockReq, "acc-1", {
        payeeId: "payee-1",
        categoryId: "cat-1",
        originalCurrencyCode: "USD",
      });

      expect(mockService.previewAmountEstimate).toHaveBeenCalledWith(
        mockReq.user.id,
        expect.objectContaining({ originalCurrencyCode: "USD" }),
      );
    });

    it("passes a transfer's destination and frequency through (issue #2164)", async () => {
      mockService.previewAmountEstimate.mockResolvedValue({});

      await controller.previewAmountEstimate(mockReq, "acc-1", {
        transferAccountId: "acc-card",
        frequency: "MONTHLY" as never,
        nextDueDate: "2026-11-26",
      });

      expect(mockService.previewAmountEstimate).toHaveBeenCalledWith(
        mockReq.user.id,
        {
          accountId: "acc-1",
          payeeId: null,
          categoryId: null,
          transferAccountId: "acc-card",
          frequency: "MONTHLY",
          nextDueDate: "2026-11-26",
          originalCurrencyCode: null,
        },
      );
    });
  });

  describe("getLoanProjectionAnchor()", () => {
    it("delegates to service.getLoanProjectionAnchor with userId and accountId", async () => {
      const expected = { nextDueDate: "2026-08-01", debt: 198500 };
      mockService.getLoanProjectionAnchor.mockResolvedValue(expected);

      const result = await controller.getLoanProjectionAnchor(
        mockReq,
        "acc-loan",
      );

      expect(result).toEqual(expected);
      expect(mockService.getLoanProjectionAnchor).toHaveBeenCalledWith(
        "user-1",
        "acc-loan",
      );
    });
  });

  describe("projectLoanOccurrences()", () => {
    it("delegates with the caller's id, the schedule and the count asked for", async () => {
      const expected = {
        scheduledTransactionId: "st-1",
        loanAccountId: "acc-loan",
        status: "priced",
        currencyCode: "CAD",
        occurrences: [],
      };
      mockService.projectLoanOccurrences.mockResolvedValue(expected);

      const result = await controller.projectLoanOccurrences(mockReq, "st-1", {
        count: 3,
      });

      expect(result).toEqual(expected);
      expect(mockService.projectLoanOccurrences).toHaveBeenCalledWith(
        "user-1",
        "st-1",
        3,
      );
    });

    it("asks for twelve occurrences when the query names no count", async () => {
      mockService.projectLoanOccurrences.mockResolvedValue({});
      await controller.projectLoanOccurrences(mockReq, "st-1", {});
      expect(mockService.projectLoanOccurrences).toHaveBeenCalledWith(
        "user-1",
        "st-1",
        12,
      );
    });

    it("needs a delegate's READ on the loan, not only on the paying account: it answers the loan's debt and rate", () => {
      const handler =
        ScheduledTransactionsController.prototype.projectLoanOccurrences;
      expect(Reflect.getMetadata(DELEGATED_SCHEDULED_PARAM_KEY, handler)).toBe(
        "id",
      );
      expect(
        Reflect.getMetadata(
          DELEGATED_SCHEDULED_READS_EVERY_ACCOUNT_KEY,
          handler,
        ),
      ).toBe(true);
    });
  });

  describe("getLoanProjectionAnchor() joint fallback", () => {
    it("re-reads with the owner's scope for a jointly shared loan", async () => {
      // The report's account list is a union of owned and jointly shared
      // accounts. Under the caller's own scope a shared loan resolves to
      // nothing, and {null, null} means "no scheduled payment" -- which the
      // report reads as licence to project from today. Authorize, then read as
      // the owner, exactly as GET /accounts/:id/balance does.
      mockService.getLoanProjectionAnchor
        .mockResolvedValueOnce({ nextDueDate: null, debt: null })
        .mockResolvedValueOnce({ nextDueDate: "2026-08-01", debt: 198500 });
      jointMock.jointAccountIdSetFor.mockResolvedValue(new Set(["acc-loan"]));
      jointMock.jointAccessFor.mockResolvedValue({ ownerUserId: "owner-9" });

      const result = await controller.getLoanProjectionAnchor(
        mockReq,
        "acc-loan",
      );

      expect(result).toEqual({ nextDueDate: "2026-08-01", debt: 198500 });
      expect(mockService.getLoanProjectionAnchor).toHaveBeenLastCalledWith(
        "owner-9",
        "acc-loan",
      );
    });

    it("does not reach for the owner's scope on an account nobody shared", async () => {
      mockService.getLoanProjectionAnchor.mockResolvedValue({
        nextDueDate: null,
        debt: null,
      });
      jointMock.jointAccountIdSetFor.mockResolvedValue(new Set<string>());

      const result = await controller.getLoanProjectionAnchor(
        mockReq,
        "acc-loan",
      );

      expect(result).toEqual({ nextDueDate: null, debt: null });
      expect(jointMock.jointAccessFor).not.toHaveBeenCalled();
    });

    it("leaves an owned loan's answer alone", async () => {
      mockService.getLoanProjectionAnchor.mockResolvedValue({
        nextDueDate: "2026-08-01",
        debt: 198500,
      });

      await controller.getLoanProjectionAnchor(mockReq, "acc-loan");

      expect(jointMock.jointAccountIdSetFor).not.toHaveBeenCalled();
      expect(mockService.getLoanProjectionAnchor).toHaveBeenCalledTimes(1);
    });
  });

  describe("skip()", () => {
    it("delegates to service.skip with userId, id and the occurrence pin", async () => {
      const expected = { id: "st-1", nextDueDate: "2024-02-15" };
      mockService.skip.mockResolvedValue(expected);

      const result = await controller.skip(mockReq, "st-1", PIN_BODY);

      expect(result).toEqual(expected);
      expect(mockService.skip).toHaveBeenCalledWith("user-1", "st-1", PIN);
    });

    it("forwards a null override id when the client saw none", async () => {
      mockService.skip.mockResolvedValue({ id: "st-1" });

      await controller.skip(mockReq, "st-1", {
        expectedOccurrenceDate: "2026-09-01",
      });

      expect(mockService.skip).toHaveBeenCalledWith("user-1", "st-1", {
        occurrenceDate: "2026-09-01",
        overrideId: null,
      });
    });
  });

  describe("findOverrides()", () => {
    it("delegates to service.findOverrides with userId and id", async () => {
      const expected = [{ id: "ov-1", date: "2024-03-01" }];
      mockService.findOverrides.mockResolvedValue(expected);

      const result = await controller.findOverrides(mockReq, "st-1");

      expect(result).toEqual(expected);
      expect(mockService.findOverrides).toHaveBeenCalledWith("user-1", "st-1");
    });
  });

  describe("hasOverrides()", () => {
    it("delegates to service.hasOverrides with userId and id", async () => {
      mockService.hasOverrides.mockResolvedValue(true);

      const result = await controller.hasOverrides(mockReq, "st-1");

      expect(result).toBe(true);
      expect(mockService.hasOverrides).toHaveBeenCalledWith("user-1", "st-1");
    });
  });

  describe("findOverrideByDate()", () => {
    it("delegates to service.findOverrideByDate with userId, id, and date", async () => {
      const expected = { id: "ov-1", date: "2024-03-01", amount: 150 };
      mockService.findOverrideByDate.mockResolvedValue(expected);

      const result = await controller.findOverrideByDate(
        mockReq,
        "st-1",
        "2024-03-01",
      );

      expect(result).toEqual(expected);
      expect(mockService.findOverrideByDate).toHaveBeenCalledWith(
        "user-1",
        "st-1",
        "2024-03-01",
      );
    });

    it("rejects an invalid date format with 400 BadRequestException", () => {
      expect(() =>
        controller.findOverrideByDate(mockReq, "st-1", "03/01/2024"),
      ).toThrow(/YYYY-MM-DD/);
    });

    it("rejects an empty date string", () => {
      expect(() => controller.findOverrideByDate(mockReq, "st-1", "")).toThrow(
        /YYYY-MM-DD/,
      );
    });
  });

  describe("createOverride()", () => {
    it("delegates to service.createOverride with userId, id, and dto", async () => {
      const dto = { date: "2024-03-01", amount: 150 };
      const expected = { id: "ov-1", ...dto };
      mockService.createOverride.mockResolvedValue(expected);

      const result = await controller.createOverride(
        mockReq,
        "st-1",
        dto as any,
      );

      expect(result).toEqual(expected);
      expect(mockService.createOverride).toHaveBeenCalledWith(
        "user-1",
        "st-1",
        dto,
        { actorIsDelegate: false },
      );
    });

    it("marks an override an acting delegate writes (INV-RULE-001)", async () => {
      mockService.createOverride.mockResolvedValue({ id: "ov-1" });
      await controller.createOverride(
        { user: { id: "owner-1", isActing: true, delegationId: "g1" } },
        "st-1",
        { amount: 1 } as any,
      );
      expect(mockService.createOverride).toHaveBeenCalledWith(
        "owner-1",
        "st-1",
        { amount: 1 },
        { actorIsDelegate: true },
      );
    });
  });

  describe("findOverride()", () => {
    it("delegates to service.findOverride with userId, id, and overrideId", async () => {
      const expected = { id: "ov-1", date: "2024-03-01" };
      mockService.findOverride.mockResolvedValue(expected);

      const result = await controller.findOverride(mockReq, "st-1", "ov-1");

      expect(result).toEqual(expected);
      expect(mockService.findOverride).toHaveBeenCalledWith(
        "user-1",
        "st-1",
        "ov-1",
      );
    });
  });

  describe("updateOverride()", () => {
    it("delegates to service.updateOverride with userId, id, overrideId, and dto", async () => {
      const dto = { amount: 200 };
      const expected = { id: "ov-1", amount: 200 };
      mockService.updateOverride.mockResolvedValue(expected);

      const result = await controller.updateOverride(
        mockReq,
        "st-1",
        "ov-1",
        dto as any,
      );

      expect(result).toEqual(expected);
      expect(mockService.updateOverride).toHaveBeenCalledWith(
        "user-1",
        "st-1",
        "ov-1",
        dto,
        { actorIsDelegate: false },
      );
    });

    it("tells the service an acting delegate edits the occurrence, from the verified identity", async () => {
      mockService.updateOverride.mockResolvedValue({ id: "ov-1" });
      await controller.updateOverride(
        { user: { id: "owner-1", isActing: true, delegationId: "g1" } },
        "st-1",
        "ov-1",
        { amount: 1 } as any,
      );
      expect(mockService.updateOverride).toHaveBeenCalledWith(
        "owner-1",
        "st-1",
        "ov-1",
        { amount: 1 },
        { actorIsDelegate: true },
      );
    });
  });

  describe("removeOverride()", () => {
    it("delegates to service.removeOverride with userId, id, and overrideId", async () => {
      mockService.removeOverride.mockResolvedValue(undefined);

      const result = await controller.removeOverride(mockReq, "st-1", "ov-1");

      expect(result).toBeUndefined();
      expect(mockService.removeOverride).toHaveBeenCalledWith(
        "user-1",
        "st-1",
        "ov-1",
      );
    });
  });

  describe("removeAllOverrides()", () => {
    it("delegates to service.removeAllOverrides with userId and id", async () => {
      mockService.removeAllOverrides.mockResolvedValue(undefined);

      const result = await controller.removeAllOverrides(mockReq, "st-1");

      expect(result).toBeUndefined();
      expect(mockService.removeAllOverrides).toHaveBeenCalledWith(
        "user-1",
        "st-1",
      );
    });
  });
});
