import { Test, TestingModule } from "@nestjs/testing";
import {
  BadRequestException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from "@nestjs/common";
import {
  TransactionToolPrepService,
  isUnsplitRequest,
  unsplitLegAccount,
  unsplitTransferClause,
  unsplitReconciledLegsNote,
} from "./transaction-tool-prep.service";
import { AccountsService } from "../accounts/accounts.service";
import { TransactionsService } from "./transactions.service";
import { TransactionTransferService } from "./transaction-transfer.service";
import { TransactionAnalyticsService } from "./transaction-analytics.service";
import { TransactionSplitService } from "./transaction-split.service";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import { JointRegisterService } from "./joint-register.service";

describe("TransactionToolPrepService", () => {
  let service: TransactionToolPrepService;
  let accounts: Record<string, jest.Mock>;
  let transactions: Record<string, jest.Mock>;
  let transfer: Record<string, jest.Mock>;
  let analytics: Record<string, jest.Mock>;
  let splitService: Record<string, jest.Mock>;
  let exchangeRates: Record<string, jest.Mock>;
  let jointRegister: Record<string, jest.Mock>;

  const userId = "user-1";

  const createPreview = {
    accountId: "a1",
    accountName: "Checking",
    amount: -10,
    transactionDate: "2026-01-15",
    payeeId: null,
    payeeName: "Store",
    payeeMatched: false,
    payeeWillBeCreated: true,
    categoryId: "c1",
    categoryName: "Dining",
    description: null,
    currencyCode: "USD",
  };

  beforeEach(async () => {
    accounts = {
      resolveByName: jest.fn(async (_u: string, name: string) =>
        name.toLowerCase() === "checking"
          ? { id: "a1", name: "Checking", currencyCode: "USD" }
          : name.toLowerCase() === "savings"
            ? { id: "a2", name: "Savings", currencyCode: "USD" }
            : undefined,
      ),
    };
    transactions = {
      previewCreate: jest.fn().mockResolvedValue(createPreview),
      previewUpdate: jest.fn().mockResolvedValue({
        transactionId: "t1",
        accountId: "a1",
        accountName: "Checking",
        amount: -30,
        transactionDate: "2026-02-01",
        payeeId: "p1",
        payeeName: "Store",
        payeeMatched: true,
        payeeWillBeCreated: false,
        categoryId: "c1",
        categoryName: "Dining",
        description: null,
        currencyCode: "USD",
        revision: "R1",
      }),
      previewTransferTagChange: jest.fn().mockResolvedValue({
        tagNames: [],
        newTagNames: [],
        removeTagIds: [],
        removeTagNames: [],
      }),
      previewDelete: jest.fn().mockResolvedValue({
        transactionId: "t1",
        accountName: "Checking",
        amount: -30,
        transactionDate: "2026-02-01",
        payeeName: "Store",
        categoryName: "Dining",
        description: null,
        currencyCode: "USD",
      }),
      findOne: jest.fn().mockResolvedValue({
        id: "t1",
        isTransfer: false,
        linkedTransactionId: null,
      }),
    };
    transfer = {
      isTransfer: jest.fn(
        (t: { isTransfer?: boolean }) => t.isTransfer === true,
      ),
      previewCreateTransfer: jest.fn().mockResolvedValue({
        fromAccountId: "a1",
        fromAccountName: "Checking",
        fromCurrencyCode: "USD",
        toAccountId: "a2",
        toAccountName: "Savings",
        toCurrencyCode: "USD",
        amount: 100,
        toAmount: 100,
        exchangeRate: 1,
        transactionDate: "2026-01-15",
        description: null,
      }),
      previewUpdateTransfer: jest.fn().mockResolvedValue({
        transactionId: "t1",
        fromAccountId: "a1",
        fromAccountName: "Checking",
        fromCurrencyCode: "USD",
        toAccountId: "a2",
        toAccountName: "Savings",
        toCurrencyCode: "USD",
        amount: 100,
        toAmount: 100,
        exchangeRate: 1,
        transactionDate: "2026-01-15",
        description: null,
      }),
    };
    analytics = {
      resolveLlmCategoryIds: jest
        .fn()
        .mockResolvedValue({ categoryIds: ["c1"], unresolved: [] }),
      // The holder-aware lookup the tool prep calls (`resolveLlmCategoryIdFor`):
      // this double's first match, as `resolveLlmCategoryIds` answers it.
      resolveLlmCategoryIdFor: jest.fn(async function (
        this: { resolveLlmCategoryIds: jest.Mock },
        userId: string,
        name: string,
      ) {
        const resolved = await this.resolveLlmCategoryIds(userId, [name]);
        return resolved?.categoryIds?.[0] ?? null;
      }),
    };
    splitService = {
      validateSplitsInCurrency: jest.fn().mockResolvedValue(undefined),
    };
    exchangeRates = {
      getRateForDate: jest.fn().mockResolvedValue(1.0987),
      getLatestRate: jest.fn().mockResolvedValue(null),
    };

    // No account is shared with the user unless a test says so.
    jointRegister = {
      openJointAccounts: jest.fn().mockResolvedValue([]),
      assertMayCreate: jest.fn().mockResolvedValue(undefined),
      // Every row is the user's own unless a test says so.
      takesJointPath: jest.fn().mockResolvedValue(false),
      jointRowAccess: jest.fn(),
      previewUpdate: jest.fn(),
      previewDelete: jest.fn(),
      previewCreate: jest.fn(),
      ownerCategoryNames: jest.fn().mockResolvedValue([]),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TransactionToolPrepService,
        { provide: JointRegisterService, useValue: jointRegister },
        { provide: AccountsService, useValue: accounts },
        { provide: TransactionsService, useValue: transactions },
        { provide: TransactionTransferService, useValue: transfer },
        { provide: TransactionAnalyticsService, useValue: analytics },
        { provide: TransactionSplitService, useValue: splitService },
        { provide: ExchangeRateService, useValue: exchangeRates },
      ],
    }).compile();

    service = module.get(TransactionToolPrepService);
  });

  describe("prepareCreate", () => {
    it("resolves names and builds previews, skipping unknown accounts", async () => {
      const result = await service.prepareCreate(userId, [
        { accountName: "Checking", amount: -10, date: "2026-01-15" },
        { accountName: "Ghost", amount: -5, date: "2026-01-15" },
      ]);
      expect(result.okPreviews).toHaveLength(1);
      expect(result.okIndex).toEqual([0]);
      expect(result.skipped).toHaveLength(1);
      expect(result.skipped[0].reason).toContain("Unknown account");
      expect(result.previewRows).toHaveLength(2);
    });

    it("skips a row with an unknown category", async () => {
      analytics.resolveLlmCategoryIds.mockResolvedValueOnce({
        categoryIds: [],
        unresolved: ["Nope"],
      });
      const result = await service.prepareCreate(userId, [
        {
          accountName: "Checking",
          amount: -10,
          date: "2026-01-15",
          categoryName: "Nope",
        },
      ]);
      expect(result.okPreviews).toHaveLength(0);
      expect(result.skipped[0].reason).toContain("Unknown category");
    });

    it("skips the row whose category is a Transfer category with the reason, and keeps the others (INV-CATEGORY-001)", async () => {
      // The resolver refuses a Transfer category on an ordinary row.
      analytics.resolveLlmCategoryIdFor.mockImplementation(
        async (_userId: string, name: string) => {
          if (name === "Savings moves") {
            throw new BadRequestException(
              "Savings moves is a Transfer category; it can go only on a transfer",
            );
          }
          return "c1";
        },
      );
      const result = await service.prepareCreate(userId, [
        {
          accountName: "Checking",
          amount: -10,
          date: "2026-01-15",
          categoryName: "Savings moves",
        },
        {
          accountName: "Checking",
          amount: -20,
          date: "2026-01-15",
          categoryName: "Dining",
        },
      ]);
      expect(result.okIndex).toEqual([1]);
      expect(result.skipped).toHaveLength(1);
      expect(result.skipped[0].reason).toContain("is a Transfer category");
      expect(analytics.resolveLlmCategoryIdFor).toHaveBeenCalledWith(
        userId,
        "Savings moves",
        "category",
      );
    });

    it("resolves a split row's lines and carries them beside its preview", async () => {
      transactions.previewCreate.mockImplementationOnce(
        async (_u: string, input: { amount: number }) => ({
          ...createPreview,
          amount: input.amount,
        }),
      );
      const result = await service.prepareCreate(userId, [
        {
          accountName: "Checking",
          amount: -100,
          date: "2026-01-15",
          categoryName: "Ignored",
          splits: [
            { categoryName: "Dining", amount: -60 },
            { categoryName: "Dining", amount: -40, memo: "tip" },
          ],
        },
        { accountName: "Checking", amount: -10, date: "2026-01-15" },
      ]);
      expect(result.okSplits).toEqual([
        [
          { categoryId: "c1", categoryName: "Dining", amount: -60, memo: null },
          {
            categoryId: "c1",
            categoryName: "Dining",
            amount: -40,
            memo: "tip",
          },
        ],
        undefined,
      ]);
      // A split parent carries no single category.
      expect(transactions.previewCreate).toHaveBeenNthCalledWith(
        1,
        userId,
        expect.objectContaining({ categoryId: undefined, hasSplits: true }),
      );
      expect(result.previewRows[0]).toMatchObject({
        categoryName: null,
        splits: [
          expect.objectContaining({ categoryName: "Dining", amount: -60 }),
          expect.objectContaining({ categoryName: "Dining", amount: -40 }),
        ],
      });
      expect(result.previewRows[1].splits).toBeUndefined();
    });

    it("skips a split row whose lines do not sum, and keeps the others", async () => {
      splitService.validateSplitsInCurrency.mockRejectedValueOnce(
        new BadRequestException("Splits must sum to the amount"),
      );
      const result = await service.prepareCreate(userId, [
        {
          accountName: "Checking",
          amount: -100,
          date: "2026-01-15",
          splits: [{ categoryName: "Dining", amount: -10 }],
        },
        { accountName: "Checking", amount: -10, date: "2026-01-15" },
      ]);
      expect(result.okIndex).toEqual([1]);
      expect(result.okSplits).toEqual([undefined]);
      expect(result.skipped).toEqual([
        { index: 0, reason: expect.stringContaining("sum") },
      ]);
    });

    it("skips a row when previewCreate throws (best-effort catch)", async () => {
      transactions.previewCreate.mockRejectedValueOnce(
        new BadRequestException("Amount out of range"),
      );
      const result = await service.prepareCreate(userId, [
        { accountName: "Checking", amount: -10, date: "2026-01-15" },
      ]);
      expect(result.okPreviews).toHaveLength(0);
      expect(result.skipped).toHaveLength(1);
      expect(result.skipped[0].reason).toContain("Amount out of range");
      expect(result.previewRows[0].status).toBe("error");
    });
  });

  describe("a create in an account shared with the user as joint (issue #2953)", () => {
    const OWNER = "owner-1";
    const joint = {
      id: "j1",
      name: "Household Cash",
      currencyCode: "USD",
      ownerUserId: OWNER,
      ownerLabel: "Alex Owner",
    };
    const jointPreview = {
      ...createPreview,
      accountId: "j1",
      accountName: "Household Cash",
      payeeId: "owner-payee",
      payeeName: "Grocer",
      payeeMatched: true,
      payeeWillBeCreated: false,
      categoryId: "owner-cat",
      categoryName: "Food",
    };

    beforeEach(() => {
      jointRegister.openJointAccounts.mockResolvedValue([joint]);
      jointRegister.previewCreate.mockResolvedValue(jointPreview);
      analytics.resolveLlmCategoryIdFor.mockResolvedValue("owner-cat");
    });

    it("resolves the category among the owner's and previews through the joint register", async () => {
      const result = await service.prepareCreateSingle(userId, {
        accountName: "household cash",
        amount: -12.5,
        date: "2026-01-15",
        payeeName: "Grocer",
        categoryName: "Food",
        description: "milk",
      });

      expect(jointRegister.openJointAccounts).toHaveBeenCalledWith(userId);
      expect(analytics.resolveLlmCategoryIdFor).toHaveBeenCalledWith(
        OWNER,
        "Food",
        "category",
      );
      expect(jointRegister.previewCreate).toHaveBeenCalledWith(userId, {
        accountId: "j1",
        amount: -12.5,
        transactionDate: "2026-01-15",
        payeeName: "Grocer",
        categoryId: "owner-cat",
        description: "milk",
        foreignEntry: undefined,
      });
      // Never previewed as the user's own row.
      expect(transactions.previewCreate).not.toHaveBeenCalled();
      expect(jointRegister.assertMayCreate).toHaveBeenCalledWith(userId, "j1");
      expect(result).toEqual({
        // The owner is named for the confirmation.
        preview: { ...jointPreview, jointOwnerName: "Alex Owner" },
        createPayee: true,
        joint,
      });
    });

    it("keeps the user's own account first when the names match", async () => {
      jointRegister.openJointAccounts.mockResolvedValue([
        { ...joint, name: "Checking" },
      ]);

      const result = await service.prepareCreateSingle(userId, {
        accountName: "Checking",
        amount: -1,
        date: "2026-01-15",
      });

      expect(transactions.previewCreate).toHaveBeenCalled();
      expect(jointRegister.previewCreate).not.toHaveBeenCalled();
      // The joint one it shadows is named, so the reply can offer its id.
      expect(result.joint).toBeUndefined();
      expect(result.shadowedJoint).toMatchObject({ id: "j1" });
    });

    it("takes the id list_accounts gave, for a joint account the user's own one shares a name with", async () => {
      jointRegister.openJointAccounts.mockResolvedValue([
        { ...joint, name: "Checking" },
      ]);

      const result = await service.prepareCreateSingle(userId, {
        accountName: "j1",
        amount: -1,
        date: "2026-01-15",
      });

      expect(result.joint).toMatchObject({ id: "j1" });
      expect(jointRegister.previewCreate).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({ accountId: "j1" }),
      );
    });

    it("refuses a name two joint accounts share, with each owner and id, rather than picking one", async () => {
      jointRegister.openJointAccounts.mockResolvedValue([
        joint,
        { ...joint, id: "j2", ownerUserId: "owner-2", ownerLabel: "Sam" },
      ]);

      await expect(
        service.prepareCreateSingle(userId, {
          accountName: "Household Cash",
          amount: -1,
          date: "2026-01-15",
        }),
      ).rejects.toThrow(
        /More than one account shared with the user is named "Household Cash": Alex Owner's \(id j1\), Sam's \(id j2\)/,
      );
      expect(jointRegister.previewCreate).not.toHaveBeenCalled();

      const bulk = await service.prepareCreate(userId, [
        { accountName: "Household Cash", amount: -1, date: "2026-01-15" },
        { accountName: "Checking", amount: -2, date: "2026-01-15" },
      ]);
      expect(bulk.okIndex).toEqual([1]);
      expect(bulk.skipped[0]).toMatchObject({
        index: 0,
        reason: expect.stringContaining("More than one account"),
      });
    });

    it("suggests a joint account's name for a misspelt one", async () => {
      accounts.findAll = jest.fn().mockResolvedValue([]);

      await expect(
        service.prepareCreateSingle(userId, {
          accountName: "Houshold Cash",
          amount: -1,
          date: "2026-01-15",
        }),
      ).rejects.toThrow(/Unknown account: Houshold Cash\..*Household Cash/);
    });

    it("names the owner's categories when the category is not one of them", async () => {
      analytics.resolveLlmCategoryIdFor.mockResolvedValue(null);
      jointRegister.ownerCategoryNames.mockResolvedValue(["Food", "Fuel"]);

      await expect(
        service.prepareCreateSingle(userId, {
          accountName: "Household Cash",
          amount: -1,
          date: "2026-01-15",
          categoryName: "Fod",
        }),
      ).rejects.toThrow(
        /Unknown category: Fod\. "Household Cash" is Alex Owner's account shared with the user, so its transactions take Alex Owner's categories, not the user's\..*Food/,
      );
      expect(jointRegister.ownerCategoryNames).toHaveBeenCalledWith(
        userId,
        "j1",
      );
      expect(jointRegister.previewCreate).not.toHaveBeenCalled();
    });

    it("refuses a row the grant does not allow before resolving anything against the owner's ledger", async () => {
      jointRegister.assertMayCreate.mockRejectedValue(
        new ForbiddenException(
          "This account type is shared read-only; only the owner can change its transactions.",
        ),
      );

      await expect(
        service.prepareCreateSingle(userId, {
          accountName: "Household Cash",
          amount: -1,
          date: "2026-01-15",
          categoryName: "Fod",
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(analytics.resolveLlmCategoryIdFor).not.toHaveBeenCalled();
      expect(jointRegister.ownerCategoryNames).not.toHaveBeenCalled();
      expect(jointRegister.previewCreate).not.toHaveBeenCalled();
    });

    it("refuses split lines before previewing", async () => {
      await expect(
        service.prepareCreateSingle(userId, {
          accountName: "Household Cash",
          amount: -10,
          date: "2026-01-15",
          splits: [{ categoryName: "Food", amount: -10 }],
        }),
      ).rejects.toThrow(BadRequestException);
      expect(jointRegister.previewCreate).not.toHaveBeenCalled();
    });

    it("refuses attachments before previewing", async () => {
      await expect(
        service.prepareCreateSingle(userId, {
          accountName: "Household Cash",
          amount: -10,
          date: "2026-01-15",
          hasAttachments: true,
        }),
      ).rejects.toThrow(/Files cannot be attached/);
      expect(jointRegister.previewCreate).not.toHaveBeenCalled();
    });

    it("refuses a payee kept as free text, which a joint row cannot carry", async () => {
      jointRegister.previewCreate.mockResolvedValue({
        ...jointPreview,
        payeeId: null,
        payeeMatched: false,
        payeeWillBeCreated: true,
      });

      await expect(
        service.prepareCreateSingle(userId, {
          accountName: "Household Cash",
          amount: -10,
          date: "2026-01-15",
          payeeName: "Corner Shop",
          createPayeeIfMissing: false,
        }),
      ).rejects.toThrow(/cannot carry a payee as free text/);
    });

    it("refuses a transfer with a joint account by naming it, not as unknown", async () => {
      await expect(
        service.prepareCreateTransferSingle(userId, {
          fromAccountName: "Checking",
          toAccountName: "Household Cash",
          amount: 20,
          date: "2026-01-15",
        }),
      ).rejects.toThrow(
        /"Household Cash" is Alex Owner's account shared with the user as joint, and the assistant cannot record a transfer/,
      );

      const bulk = await service.prepareCreateTransfer(userId, [
        {
          fromAccountName: "Household Cash",
          toAccountName: "Checking",
          amount: 20,
          date: "2026-01-15",
        },
      ]);
      expect(bulk.skipped[0].reason).toMatch(/shared with the user as joint/);
    });

    it("previews a bulk row in the joint account and skips the one the register refuses", async () => {
      jointRegister.previewCreate
        .mockResolvedValueOnce(jointPreview)
        .mockRejectedValueOnce(
          new BadRequestException(
            "The account owner has not granted you permission to create payees.",
          ),
        );

      const result = await service.prepareCreate(userId, [
        { accountName: "Household Cash", amount: -1, date: "2026-01-15" },
        {
          accountName: "Household Cash",
          amount: -2,
          date: "2026-01-15",
          payeeName: "New Shop",
        },
        { accountName: "Checking", amount: -3, date: "2026-01-15" },
      ]);

      expect(result.okIndex).toEqual([0, 2]);
      expect(result.okPreviews[0]).toEqual({
        ...jointPreview,
        jointOwnerName: "Alex Owner",
      });
      // One read of the joint accounts for the whole batch.
      expect(jointRegister.openJointAccounts).toHaveBeenCalledTimes(1);
      expect(result.okCreatePayee[0]).toBe(true);
      expect(result.okSplits[0]).toBeUndefined();
      expect(result.skipped).toEqual([
        {
          index: 1,
          reason:
            "The account owner has not granted you permission to create payees.",
        },
      ]);
    });
  });

  describe("an edit or delete of a row in an account shared with the user as joint (issue #2953)", () => {
    const TX = "tx-joint";
    const updatePreview = {
      transactionId: TX,
      accountId: "j1",
      accountName: "Household Cash",
      amount: -20,
      transactionDate: "2026-01-15",
      payeeId: "owner-payee",
      payeeName: "Grocer",
      payeeWillBeCreated: false,
      categoryId: "owner-cat",
      categoryName: "Food",
      description: null,
      currencyCode: "USD",
      revision: "rev-1",
    };

    beforeEach(() => {
      jointRegister.takesJointPath.mockResolvedValue(true);
      jointRegister.jointRowAccess.mockResolvedValue({
        accountId: "j1",
        ownerUserId: "owner-1",
      });
      jointRegister.previewUpdate.mockResolvedValue(updatePreview);
      analytics.resolveLlmCategoryIdFor.mockResolvedValue("owner-cat");
    });

    it("previews an edit through the joint register with the owner's category", async () => {
      const result = await service.prepareUpdate(userId, {
        transactionId: TX,
        amount: -20,
        categoryName: "Food",
      });

      expect(jointRegister.jointRowAccess).toHaveBeenCalledWith(
        userId,
        TX,
        "edit",
      );
      expect(analytics.resolveLlmCategoryIdFor).toHaveBeenCalledWith(
        "owner-1",
        "Food",
        "category",
      );
      expect(jointRegister.previewUpdate).toHaveBeenCalledWith(
        userId,
        TX,
        expect.objectContaining({
          amount: -20,
          categoryId: "owner-cat",
          splitsAccompany: false,
        }),
      );
      expect(transactions.findOne).not.toHaveBeenCalled();
      expect(transactions.previewUpdate).not.toHaveBeenCalled();
      expect(result).toEqual({
        kind: "standard",
        preview: updatePreview,
        createPayee: true,
      });
    });

    it("names the owner's categories when the category is not one of them", async () => {
      analytics.resolveLlmCategoryIdFor.mockResolvedValue(null);
      jointRegister.ownerCategoryNames.mockResolvedValue(["Food"]);

      await expect(
        service.prepareUpdate(userId, {
          transactionId: TX,
          categoryName: "Fod",
        }),
      ).rejects.toThrow(/takes the owner's categories, not the user's\..*Food/);
      expect(jointRegister.previewUpdate).not.toHaveBeenCalled();
    });

    it("refuses an empty category name as unknown, as the owned path does, never dropping it", async () => {
      analytics.resolveLlmCategoryIdFor.mockResolvedValue(null);

      await expect(
        service.prepareUpdate(userId, { transactionId: TX, categoryName: "" }),
      ).rejects.toThrow(/Unknown category/);
      expect(jointRegister.previewUpdate).not.toHaveBeenCalled();
    });

    it("refuses attachments and a free-text payee on a joint edit", async () => {
      await expect(
        service.prepareUpdate(userId, {
          transactionId: TX,
          hasAttachments: true,
        }),
      ).rejects.toThrow(/Files cannot be attached/);

      jointRegister.previewUpdate.mockResolvedValue({
        ...updatePreview,
        payeeId: null,
        payeeWillBeCreated: true,
      });
      await expect(
        service.prepareUpdate(userId, {
          transactionId: TX,
          payeeName: "Corner Shop",
          createPayeeIfMissing: false,
        }),
      ).rejects.toThrow(/cannot carry a payee as free text/);
    });

    it("signs a bulk edit of a joint row with its revision", async () => {
      const bulk = await service.prepareUpdateBulk(userId, [
        { transactionId: TX, amount: -20 },
      ]);

      expect(bulk.okRows[0]).toMatchObject({
        transactionId: TX,
        accountId: "j1",
        expectedRevision: "rev-1",
      });
    });

    it("previews a delete through the joint register", async () => {
      const preview = { transactionId: TX, accountName: "Household Cash" };
      jointRegister.previewDelete.mockResolvedValue(preview);

      await expect(service.prepareDelete(userId, TX)).resolves.toBe(preview);
      expect(jointRegister.previewDelete).toHaveBeenCalledWith(userId, TX);
      expect(transactions.findOne).not.toHaveBeenCalled();
    });
  });

  describe("prepareCreateSingle", () => {
    it("throws on unknown account", async () => {
      await expect(
        service.prepareCreateSingle(userId, {
          accountName: "Ghost",
          amount: -1,
          date: "2026-01-15",
        }),
      ).rejects.toThrow(/Unknown account/);
    });

    it("throws on an unknown category", async () => {
      analytics.resolveLlmCategoryIds.mockResolvedValueOnce({
        categoryIds: [],
        unresolved: ["Nope"],
      });
      await expect(
        service.prepareCreateSingle(userId, {
          accountName: "Checking",
          amount: -1,
          date: "2026-01-15",
          categoryName: "Nope",
        }),
      ).rejects.toThrow(/Unknown category/);
    });

    it("resolves a category and threads createPayeeIfMissing=false", async () => {
      const result = await service.prepareCreateSingle(userId, {
        accountName: "Checking",
        amount: -1,
        date: "2026-01-15",
        categoryName: "Dining",
        createPayeeIfMissing: false,
      });
      expect(result.createPayee).toBe(false);
      // An ordinary row's category resolves among Income and Expense first.
      expect(analytics.resolveLlmCategoryIdFor).toHaveBeenCalledWith(
        userId,
        "Dining",
        "category",
      );
      expect(transactions.previewCreate).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({
          categoryId: "c1",
          createPayeeIfMissing: false,
        }),
      );
    });

    it("resolves split categories, validates the sum, and omits a single category", async () => {
      // previewCreate returns the amount it was given; the lines sum to it.
      transactions.previewCreate.mockImplementationOnce(
        async (_u: string, input: { amount: number }) => ({
          ...createPreview,
          amount: input.amount,
        }),
      );
      const result = await service.prepareCreateSingle(userId, {
        accountName: "Checking",
        amount: -100,
        date: "2026-01-15",
        splits: [
          { categoryName: "Dining", amount: -60 },
          { categoryName: "Dining", amount: -40, memo: "tip" },
        ],
      });
      expect(result.splits).toEqual([
        { categoryId: "c1", categoryName: "Dining", amount: -60, memo: null },
        { categoryId: "c1", categoryName: "Dining", amount: -40, memo: "tip" },
      ]);
      // Sum validated against the transaction amount via the domain rule.
      expect(splitService.validateSplitsInCurrency).toHaveBeenCalledWith(
        expect.any(Array),
        -100,
        "USD",
      );
      // A split parent carries no single category.
      expect(transactions.previewCreate).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({ categoryId: undefined, hasSplits: true }),
      );
    });

    it("propagates a validateSplits failure", async () => {
      splitService.validateSplitsInCurrency.mockRejectedValueOnce(
        new Error("bad sum"),
      );
      await expect(
        service.prepareCreateSingle(userId, {
          accountName: "Checking",
          amount: -100,
          date: "2026-01-15",
          splits: [
            { categoryName: "Dining", amount: -60 },
            { categoryName: "Dining", amount: -10 },
          ],
        }),
      ).rejects.toThrow(/bad sum/);
    });
  });

  describe("prepareCreateTransfer", () => {
    it("resolves both accounts and builds a preview", async () => {
      const result = await service.prepareCreateTransfer(userId, [
        {
          fromAccountName: "Checking",
          toAccountName: "Savings",
          amount: 100,
          date: "2026-01-15",
        },
      ]);
      expect(result.okPreviews).toHaveLength(1);
      expect(transfer.previewCreateTransfer).toHaveBeenCalled();
    });

    it("skips when the destination account is unknown", async () => {
      const result = await service.prepareCreateTransfer(userId, [
        {
          fromAccountName: "Checking",
          toAccountName: "Ghost",
          amount: 100,
          date: "2026-01-15",
        },
      ]);
      expect(result.okPreviews).toHaveLength(0);
      expect(result.skipped[0].reason).toContain("Unknown account: Ghost");
    });

    it("passes a custom payeeName and default createPayeeIfMissing through to previewCreateTransfer", async () => {
      await service.prepareCreateTransfer(userId, [
        {
          fromAccountName: "Checking",
          toAccountName: "Savings",
          amount: 100,
          date: "2026-01-15",
          payeeName: "Shared rent",
        },
      ]);
      expect(transfer.previewCreateTransfer).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({
          payeeName: "Shared rent",
          createPayeeIfMissing: true,
        }),
      );
    });

    it("threads createPayeeIfMissing=false to previewCreateTransfer", async () => {
      await service.prepareCreateTransfer(userId, [
        {
          fromAccountName: "Checking",
          toAccountName: "Savings",
          amount: 100,
          date: "2026-01-15",
          payeeName: "Shared rent",
          createPayeeIfMissing: false,
        },
      ]);
      expect(transfer.previewCreateTransfer).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({ createPayeeIfMissing: false }),
      );
    });

    it("resolves a categoryName and threads the categoryId to previewCreateTransfer", async () => {
      analytics.resolveLlmCategoryIds.mockResolvedValueOnce({
        categoryIds: ["cat-1"],
        unresolved: [],
      });
      await service.prepareCreateTransfer(userId, [
        {
          fromAccountName: "Checking",
          toAccountName: "Savings",
          amount: 100,
          date: "2026-01-15",
          categoryName: "Savings Goal",
        },
      ]);
      expect(analytics.resolveLlmCategoryIds).toHaveBeenCalledWith(userId, [
        "Savings Goal",
      ]);
      expect(transfer.previewCreateTransfer).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({ categoryId: "cat-1" }),
      );
    });

    it("skips a row with an unknown categoryName", async () => {
      analytics.resolveLlmCategoryIds.mockResolvedValueOnce({
        categoryIds: [],
        unresolved: ["Nope"],
      });
      const result = await service.prepareCreateTransfer(userId, [
        {
          fromAccountName: "Checking",
          toAccountName: "Savings",
          amount: 100,
          date: "2026-01-15",
          categoryName: "Nope",
        },
      ]);
      expect(result.okPreviews).toHaveLength(0);
      expect(result.skipped[0].reason).toContain("Unknown category: Nope");
      expect(transfer.previewCreateTransfer).not.toHaveBeenCalled();
    });

    it("skips when the source account is unknown", async () => {
      const result = await service.prepareCreateTransfer(userId, [
        {
          fromAccountName: "Ghost",
          toAccountName: "Savings",
          amount: 100,
          date: "2026-01-15",
        },
      ]);
      expect(result.okPreviews).toHaveLength(0);
      expect(result.skipped[0].reason).toContain("Unknown account: Ghost");
      expect(transfer.previewCreateTransfer).not.toHaveBeenCalled();
    });

    it("skips a row when previewCreateTransfer throws (best-effort catch)", async () => {
      transfer.previewCreateTransfer.mockRejectedValueOnce(
        new BadRequestException("Transfer amount must be positive"),
      );
      const result = await service.prepareCreateTransfer(userId, [
        {
          fromAccountName: "Checking",
          toAccountName: "Savings",
          amount: 100,
          date: "2026-01-15",
        },
      ]);
      expect(result.okPreviews).toHaveLength(0);
      expect(result.skipped).toHaveLength(1);
      expect(result.skipped[0].reason).toContain("must be positive");
      expect(result.previewRows[0].status).toBe("error");
    });
  });

  describe("prepareCreateTransferSingle", () => {
    it("resolves both accounts and returns a preview", async () => {
      const preview = await service.prepareCreateTransferSingle(userId, {
        fromAccountName: "Checking",
        toAccountName: "Savings",
        amount: 100,
        date: "2026-01-15",
      });
      expect(preview.fromAccountId).toBe("a1");
      expect(transfer.previewCreateTransfer).toHaveBeenCalled();
    });

    it("resolves a categoryName and threads the categoryId to previewCreateTransfer", async () => {
      analytics.resolveLlmCategoryIds.mockResolvedValueOnce({
        categoryIds: ["cat-1"],
        unresolved: [],
      });
      await service.prepareCreateTransferSingle(userId, {
        fromAccountName: "Checking",
        toAccountName: "Savings",
        amount: 100,
        date: "2026-01-15",
        categoryName: "Savings Goal",
      });
      // A transfer's category resolves with Transfer categories first.
      expect(analytics.resolveLlmCategoryIdFor).toHaveBeenCalledWith(
        userId,
        "Savings Goal",
        "transfer",
      );
      expect(transfer.previewCreateTransfer).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({ categoryId: "cat-1" }),
      );
    });

    it("throws on an unknown categoryName", async () => {
      analytics.resolveLlmCategoryIds.mockResolvedValueOnce({
        categoryIds: [],
        unresolved: ["Nope"],
      });
      await expect(
        service.prepareCreateTransferSingle(userId, {
          fromAccountName: "Checking",
          toAccountName: "Savings",
          amount: 100,
          date: "2026-01-15",
          categoryName: "Nope",
        }),
      ).rejects.toThrow(/Unknown category: Nope/);
    });

    it("throws on an unknown source account", async () => {
      await expect(
        service.prepareCreateTransferSingle(userId, {
          fromAccountName: "Ghost",
          toAccountName: "Savings",
          amount: 100,
          date: "2026-01-15",
        }),
      ).rejects.toThrow(/Unknown account: Ghost/);
    });

    it("throws on an unknown destination account", async () => {
      await expect(
        service.prepareCreateTransferSingle(userId, {
          fromAccountName: "Checking",
          toAccountName: "Ghost",
          amount: 100,
          date: "2026-01-15",
        }),
      ).rejects.toThrow(/Unknown account: Ghost/);
    });
  });

  describe("prepareUpdate", () => {
    it("returns a standard preview and resolves the category", async () => {
      const result = await service.prepareUpdate(userId, {
        transactionId: "t1",
        categoryName: "Dining",
      });
      expect(result.kind).toBe("standard");
      expect(analytics.resolveLlmCategoryIds).toHaveBeenCalledWith(userId, [
        "Dining",
      ]);
      // No splits on the item: previewUpdate must know none accompany the
      // edit, so it can refuse category/amount changes on an existing split.
      expect(transactions.previewUpdate).toHaveBeenCalledWith(
        userId,
        "t1",
        expect.objectContaining({ splitsAccompany: false }),
      );
    });

    it("marks a single category the AI chose on the preview, and never otherwise", async () => {
      const marked = await service.prepareUpdate(userId, {
        transactionId: "t1",
        categoryName: "Dining",
        categorySource: "ai",
      });
      expect(marked.kind === "standard" && marked.preview.categorySource).toBe(
        "ai",
      );
      const plain = await service.prepareUpdate(userId, {
        transactionId: "t1",
        categoryName: "Dining",
      });
      expect(plain.kind === "standard" && plain.preview).not.toHaveProperty(
        "categorySource",
      );
    });

    it("carries the AI mark of a split line to its resolved line, for the card", async () => {
      const result = await service.prepareUpdate(userId, {
        transactionId: "t1",
        splits: [
          { categoryName: "Dining", amount: -20, categorySource: "ai" },
          { categoryName: "Dining", amount: -10 },
        ],
      });
      expect(result.kind === "standard" && result.splits?.[0]).toMatchObject({
        categorySource: "ai",
      });
      expect(
        result.kind === "standard" && result.splits?.[1],
      ).not.toHaveProperty("categorySource");
    });

    it("hands the tag names to the preview, which decides which of them are additions", async () => {
      await service.prepareUpdate(userId, {
        transactionId: "t1",
        description: "x",
        tagNames: ["Allegro"],
      });
      expect(transactions.previewUpdate).toHaveBeenCalledWith(
        userId,
        "t1",
        expect.objectContaining({ tagNames: ["Allegro"] }),
      );
    });

    it("resolves splits against the effective amount and clears the category", async () => {
      const result = await service.prepareUpdate(userId, {
        transactionId: "t1",
        splits: [
          { categoryName: "Dining", amount: -20 },
          { categoryName: "Dining", amount: -10 },
        ],
      });
      expect(result.kind).toBe("standard");
      if (result.kind !== "standard") throw new Error("expected standard");
      expect(result.splits).toHaveLength(2);
      // previewUpdate amount is -30, used as the split sum target.
      expect(splitService.validateSplitsInCurrency).toHaveBeenCalledWith(
        expect.any(Array),
        -30,
        expect.any(String),
      );
      expect(transactions.previewUpdate).toHaveBeenCalledWith(
        userId,
        "t1",
        expect.objectContaining({
          categoryId: undefined,
          // The complete replacement set accompanies the edit, which is what
          // permits category/amount changes on an existing split.
          splitsAccompany: true,
        }),
      );
    });

    describe("a replaced split set keeps its lines' tags", () => {
      // Every resolved line is category c1 (the analytics double), so the
      // existing lines' categories decide the matching here.
      const splitTx = {
        id: "t1",
        isTransfer: false,
        isSplit: true,
        splits: [
          {
            id: "s1",
            categoryId: "c1",
            amount: "-20.0000",
            tags: [{ id: "tag-1", name: "Trip" }],
          },
          { id: "s2", categoryId: "c9", amount: -10, tags: [] },
        ],
      };

      it("carries a line's tags into the signed line and the card", async () => {
        transactions.findOne.mockResolvedValueOnce(splitTx);
        const result = await service.prepareUpdate(userId, {
          transactionId: "t1",
          splits: [
            { categoryName: "Dining", amount: -20 },
            { categoryName: "Dining", amount: -10 },
          ],
        });
        if (result.kind !== "standard") throw new Error("expected standard");
        expect(result.splits?.[0]).toMatchObject({
          tagIds: ["tag-1"],
          tagNames: ["Trip"],
        });
        expect(result.splits?.[1]).not.toHaveProperty("tagIds");
      });

      it("follows a named splitId", async () => {
        transactions.findOne.mockResolvedValueOnce({
          ...splitTx,
          splits: [
            { ...splitTx.splits[0], categoryId: "c7" },
            splitTx.splits[1],
          ],
        });
        const result = await service.prepareUpdate(userId, {
          transactionId: "t1",
          splits: [
            { categoryName: "Dining", amount: -10 },
            { categoryName: "Dining", amount: -20, splitId: "s1" },
          ],
        });
        if (result.kind !== "standard") throw new Error("expected standard");
        expect(result.splits?.[0]).not.toHaveProperty("tagIds");
        expect(result.splits?.[1]).toMatchObject({ tagIds: ["tag-1"] });
      });

      it("refuses a splitId from another transaction", async () => {
        transactions.findOne.mockResolvedValueOnce(splitTx);
        await expect(
          service.prepareUpdate(userId, {
            transactionId: "t1",
            splits: [
              { categoryName: "Dining", amount: -20, splitId: "elsewhere" },
              { categoryName: "Dining", amount: -10 },
            ],
          }),
        ).rejects.toThrow(/not a split line of this transaction/);
      });

      describe("two lines of the same category and amount", () => {
        const gifts = {
          ...splitTx,
          splits: [
            {
              id: "a",
              categoryId: "c1",
              amount: "-25.0000",
              memo: "Gift A",
              tags: [{ id: "tag-1", name: "Tag 1" }],
            },
            {
              id: "b",
              categoryId: "c1",
              amount: "-25.0000",
              memo: "Gift B",
              tags: [{ id: "tag-2", name: "Tag2" }],
            },
          ],
        };

        it.each([
          [
            ["Gift A", "Gift B"],
            ["tag-1", "tag-2"],
          ],
          [
            ["Gift B", "Gift A"],
            ["tag-2", "tag-1"],
          ],
        ])(
          "keeps each line's tags by its memo, resent as %j",
          async (memos, tagIds) => {
            transactions.findOne.mockResolvedValueOnce(gifts);
            const result = await service.prepareUpdate(userId, {
              transactionId: "t1",
              splits: memos.map((memo) => ({
                categoryName: "Gifts",
                amount: -25,
                memo,
              })),
            });
            if (result.kind !== "standard")
              throw new Error("expected standard");
            expect(result.splits?.map((line) => line.tagIds)).toEqual(
              tagIds.map((id) => [id]),
            );
          },
        );

        it("refuses rather than guesses when the memos changed", async () => {
          transactions.findOne.mockResolvedValueOnce(gifts);
          await expect(
            service.prepareUpdate(userId, {
              transactionId: "t1",
              splits: [
                { categoryName: "Gifts", amount: -25, memo: "Gift C" },
                { categoryName: "Gifts", amount: -25, memo: "Gift D" },
              ],
            }),
          ).rejects.toThrow(/splitId of the line it continues/);
        });
      });

      it("carries the tags onto a bulk row's lines too", async () => {
        transactions.findOne.mockResolvedValueOnce(splitTx);
        const result = await service.prepareUpdateBulk(userId, [
          {
            transactionId: "t1",
            splits: [
              { categoryName: "Dining", amount: -20 },
              { categoryName: "Dining", amount: -10 },
            ],
          },
        ]);
        expect(result.okRows[0].splits?.[0]).toEqual({
          categoryId: "c1",
          amount: -20,
          memo: null,
          tagIds: ["tag-1"],
        });
        expect(result.previewRows[0].splits?.[0]).toMatchObject({
          tagNames: ["Trip"],
        });
      });
    });

    it("passes the tags to add and remove to previewUpdate", async () => {
      await service.prepareUpdate(userId, {
        transactionId: "t1",
        tagNames: ["Trip"],
        removeTagNames: ["Old"],
      });
      expect(transactions.previewUpdate).toHaveBeenCalledWith(
        userId,
        "t1",
        expect.objectContaining({
          tagNames: ["Trip"],
          removeTagNames: ["Old"],
        }),
      );
    });

    describe("split line tags (splitTags)", () => {
      const splitTagChanges = [
        {
          splitId: "s1",
          categoryName: "Groceries",
          amount: -20,
          memo: null,
          tagNames: ["Trip"],
          newTagNames: ["Trip"],
          removeTagIds: ["tag-o"],
          removeTagNames: ["Old"],
        },
      ];

      it("passes each line's names to previewUpdate", async () => {
        await service.prepareUpdate(userId, {
          transactionId: "t1",
          splitTags: [
            { splitId: "s1", addTagNames: ["Trip"], removeTagNames: ["Old"] },
          ],
        });
        expect(transactions.previewUpdate).toHaveBeenCalledWith(
          userId,
          "t1",
          expect.objectContaining({
            splitTags: [
              { splitId: "s1", addNames: ["Trip"], removeNames: ["Old"] },
            ],
          }),
        );
      });

      it("refuses splitTags sent with a splits replacement, previewing nothing", async () => {
        await expect(
          service.prepareUpdate(userId, {
            transactionId: "t1",
            splits: [
              { categoryName: "Dining", amount: -20 },
              { categoryName: "Dining", amount: -10 },
            ],
            splitTags: [{ splitId: "s1", addTagNames: ["Trip"] }],
          }),
        ).rejects.toThrow(/cannot be sent with splits/);
        expect(transactions.previewUpdate).not.toHaveBeenCalled();
      });

      it("refuses splitTags on a transfer", async () => {
        transactions.findOne.mockResolvedValueOnce({
          id: "t1",
          isTransfer: true,
          linkedTransactionId: "t2",
        });
        await expect(
          service.prepareUpdate(userId, {
            transactionId: "t1",
            splitTags: [{ splitId: "s1", addTagNames: ["Trip"] }],
          }),
        ).rejects.toThrow(/not split/);
      });

      it("carries the lines' changes onto a bulk row: ids to write, names to show", async () => {
        transactions.findOne.mockResolvedValueOnce({
          id: "t1",
          isTransfer: false,
        });
        transactions.previewUpdate.mockResolvedValueOnce({
          ...(await transactions.previewUpdate()),
          splitTagChanges,
          tagsOnly: true,
        });
        const result = await service.prepareUpdateBulk(userId, [
          {
            transactionId: "t1",
            splitTags: [{ splitId: "s1", addTagNames: ["Trip"] }],
          },
        ]);
        expect(result.okRows[0]).toMatchObject({
          splitTagChanges: [
            { splitId: "s1", tagNames: ["Trip"], removeTagIds: ["tag-o"] },
          ],
          tagsOnly: true,
        });
        expect(result.okRows[0].splitTagChanges?.[0]).not.toHaveProperty(
          "removeTagNames",
        );
        expect(result.previewRows[0].splitTagChanges).toEqual([
          {
            categoryName: "Groceries",
            amount: -20,
            tagNames: ["Trip"],
            newTagNames: ["Trip"],
            removeTagNames: ["Old"],
          },
        ]);
      });
    });

    it("previews a transfer's tag change from the edited leg", async () => {
      transactions.findOne.mockResolvedValueOnce({
        id: "t1",
        isTransfer: true,
        linkedTransactionId: "t2",
      });
      transactions.previewTransferTagChange.mockResolvedValueOnce({
        tagNames: ["Trip"],
        newTagNames: ["Trip"],
        removeTagIds: ["tag-o"],
        removeTagNames: ["Old"],
      });
      const result = await service.prepareUpdate(userId, {
        transactionId: "t1",
        tagNames: ["Trip"],
        removeTagNames: ["Old"],
      });
      expect(transactions.previewTransferTagChange).toHaveBeenCalledWith(
        userId,
        "t1",
        ["Trip"],
        ["Old"],
      );
      expect(result.preview).toMatchObject({
        tagNames: ["Trip"],
        newTagNames: ["Trip"],
        removeTagIds: ["tag-o"],
        removeTagNames: ["Old"],
      });
    });

    it("refuses a tag-only transfer edit that changes nothing, building no card", async () => {
      transactions.findOne.mockResolvedValueOnce({
        id: "t1",
        isTransfer: true,
        linkedTransactionId: "t2",
      });
      // previewTransferTagChange (the double) finds every tag already there,
      // and the transfer's fields are as they were.
      transfer.previewUpdateTransfer.mockResolvedValueOnce({
        transactionId: "t1",
        changesFields: false,
      });
      await expect(
        service.prepareUpdate(userId, {
          transactionId: "t1",
          tagNames: ["Trip"],
        }),
      ).rejects.toThrow(/Nothing to change/);
    });

    it("lets an edit that asked for no tags reach the surface's own transfer refusal", async () => {
      // An attachments-only edit of a transfer: the surface, not this check,
      // says transfers take no attachments.
      transactions.findOne.mockResolvedValueOnce({
        id: "t1",
        isTransfer: true,
        linkedTransactionId: "t2",
      });
      const result = await service.prepareUpdate(userId, {
        transactionId: "t1",
      });
      expect(result.kind).toBe("transfer");
    });

    it("marks a transfer edit that changes only tags as tag-only", async () => {
      transactions.findOne.mockResolvedValueOnce({
        id: "t1",
        isTransfer: true,
        linkedTransactionId: "t2",
      });
      transactions.previewTransferTagChange.mockResolvedValueOnce({
        tagNames: ["Trip"],
        newTagNames: [],
        removeTagIds: [],
        removeTagNames: [],
      });
      // The date is resent as it is: a value difference decides, not presence.
      transfer.previewUpdateTransfer.mockResolvedValueOnce({
        transactionId: "t1",
        changesFields: false,
      });
      const result = await service.prepareUpdate(userId, {
        transactionId: "t1",
        date: "2026-02-01",
        tagNames: ["Trip"],
      });
      expect(result.preview).toMatchObject({ tagsOnly: true });
    });

    it("signs the preview's revision on a bulk row", async () => {
      const result = await service.prepareUpdateBulk(userId, [
        { transactionId: "t1", date: "2026-02-01" },
      ]);
      expect(result.okRows[0]).toMatchObject({ expectedRevision: "R1" });
    });

    it("carries a bulk row's tag change into the signed row and the card", async () => {
      transactions.previewUpdate.mockResolvedValueOnce({
        transactionId: "t1",
        accountId: "a1",
        accountName: "Checking",
        amount: -30,
        transactionDate: "2026-02-01",
        payeeId: null,
        payeeName: null,
        payeeMatched: false,
        payeeWillBeCreated: false,
        categoryId: "c1",
        categoryName: "Dining",
        description: null,
        currencyCode: "USD",
        isReconciled: false,
        tagNames: ["Trip"],
        newTagNames: ["Trip"],
        removeTagIds: ["tag-o"],
        removeTagNames: ["Old"],
        tagsOnly: true,
      });
      const result = await service.prepareUpdateBulk(userId, [
        { transactionId: "t1", tagNames: ["Trip"], removeTagNames: ["Old"] },
      ]);
      expect(result.okRows[0]).toMatchObject({
        tagNames: ["Trip"],
        removeTagIds: ["tag-o"],
        tagsOnly: true,
      });
      expect(result.previewRows[0]).toMatchObject({
        tagNames: ["Trip"],
        newTagNames: ["Trip"],
        removeTagNames: ["Old"],
      });
    });

    it("surfaces previewUpdate's actionable refusal of a category-only edit on an existing split", async () => {
      transactions.previewUpdate.mockRejectedValueOnce(
        new BadRequestException(
          "This is a split transaction: its categories live on its split lines, not on the parent.",
        ),
      );
      await expect(
        service.prepareUpdate(userId, {
          transactionId: "t1",
          categoryName: "Dining",
        }),
      ).rejects.toThrow(/categories live on its split lines/);
    });

    it("rejects splits on a transfer", async () => {
      transactions.findOne.mockResolvedValueOnce({
        id: "t1",
        isTransfer: true,
        linkedTransactionId: "t2",
      });
      await expect(
        service.prepareUpdate(userId, {
          transactionId: "t1",
          splits: [
            { categoryName: "Dining", amount: -20 },
            { categoryName: "Dining", amount: -10 },
          ],
        }),
      ).rejects.toThrow(/transfer cannot be converted/i);
    });

    it("auto-detects a transfer and returns a transfer preview", async () => {
      transactions.findOne.mockResolvedValueOnce({
        id: "t1",
        isTransfer: true,
        linkedTransactionId: "t2",
      });
      const result = await service.prepareUpdate(userId, {
        transactionId: "t1",
        amount: 100,
      });
      expect(result.kind).toBe("transfer");
      expect(transfer.previewUpdateTransfer).toHaveBeenCalled();
      // createPayeeIfMissing defaults to true and is threaded to the preview.
      expect(transfer.previewUpdateTransfer).toHaveBeenCalledWith(
        userId,
        "t1",
        expect.objectContaining({ createPayeeIfMissing: true }),
        expect.anything(),
      );
    });

    it("throws on an unknown category", async () => {
      analytics.resolveLlmCategoryIds.mockResolvedValueOnce({
        categoryIds: [],
        unresolved: ["Nope"],
      });
      await expect(
        service.prepareUpdate(userId, {
          transactionId: "t1",
          categoryName: "Nope",
        }),
      ).rejects.toThrow(/Unknown category/);
    });

    it("resolves a category name and threads its id into a transfer edit", async () => {
      transactions.findOne.mockResolvedValueOnce({
        id: "t1",
        isTransfer: true,
        linkedTransactionId: "t2",
      });
      analytics.resolveLlmCategoryIds.mockResolvedValueOnce({
        categoryIds: ["c1"],
        unresolved: [],
      });
      const result = await service.prepareUpdate(userId, {
        transactionId: "t1",
        categoryName: "Investments: IKE",
      });
      expect(result.kind).toBe("transfer");
      expect(transfer.previewUpdateTransfer).toHaveBeenCalledWith(
        userId,
        "t1",
        expect.objectContaining({ categoryId: "c1" }),
        expect.anything(),
      );
    });

    it("rejects an unknown category on a transfer edit", async () => {
      transactions.findOne.mockResolvedValueOnce({
        id: "t1",
        isTransfer: true,
        linkedTransactionId: "t2",
      });
      analytics.resolveLlmCategoryIds.mockResolvedValueOnce({
        categoryIds: [],
        unresolved: ["Nope"],
      });
      await expect(
        service.prepareUpdate(userId, {
          transactionId: "t1",
          categoryName: "Nope",
        }),
      ).rejects.toThrow(/Unknown category/);
    });

    it("passes categoryId undefined to a transfer edit when none is given", async () => {
      transactions.findOne.mockResolvedValueOnce({
        id: "t1",
        isTransfer: true,
        linkedTransactionId: "t2",
      });
      await service.prepareUpdate(userId, {
        transactionId: "t1",
        amount: 100,
      });
      expect(transfer.previewUpdateTransfer).toHaveBeenCalledWith(
        userId,
        "t1",
        expect.objectContaining({ categoryId: undefined }),
        expect.anything(),
      );
    });
  });

  describe("un-splitting an investment's cash side (an empty splits list)", () => {
    const unsplitPreview = {
      transactionId: "t1",
      accountName: "Brokerage Cash",
      amount: -1000,
      currencyCode: "USD",
      transactionDate: "2026-02-01",
      payeeName: null,
      isReconciled: false,
      revision: "R1",
      lines: [
        {
          splitId: "s1",
          categoryName: "Fees",
          isTransfer: false,
          transferAccountName: null,
          transferLegReconciled: false,
          amount: -10,
          memo: null,
        },
        {
          splitId: "s2",
          categoryName: null,
          isTransfer: true,
          transferAccountName: "Checking",
          transferLegReconciled: false,
          amount: -990,
          memo: "funding",
        },
      ],
    };

    beforeEach(() => {
      transactions.previewUnsplitInvestmentCashLeg = jest
        .fn()
        .mockResolvedValue(unsplitPreview);
    });

    it("reads only an empty array as the request", () => {
      expect(isUnsplitRequest({ splits: [] })).toBe(true);
      expect(isUnsplitRequest({})).toBe(false);
      expect(
        isUnsplitRequest({ splits: [{ categoryName: "Dining", amount: -1 }] }),
      ).toBe(false);
    });

    it("previews through the method the app's dialog and the commit's precondition share", async () => {
      const preview = await service.prepareUnsplit(userId, {
        transactionId: "t1",
        splits: [],
        createPayeeIfMissing: false,
        addTagNames: [],
      });
      expect(transactions.previewUnsplitInvestmentCashLeg).toHaveBeenCalledWith(
        userId,
        "t1",
      );
      expect(preview).toBe(unsplitPreview);
    });

    it.each([
      ["an amount", { amount: -5 }],
      ["a category", { categoryName: "Dining" }],
      ["a tag", { addTagNames: ["Trip"] }],
      ["an attachment", { attachments: ["receipt.pdf"] }],
      ["an account, which the update mapping drops", { accountName: "X" }],
    ])(
      "refuses %s sent beside it, before reading anything",
      async (_label, extra) => {
        await expect(
          service.prepareUnsplit(userId, {
            transactionId: "t1",
            splits: [],
            ...extra,
          }),
        ).rejects.toThrow(BadRequestException);
        expect(
          transactions.previewUnsplitInvestmentCashLeg,
        ).not.toHaveBeenCalled();
      },
    );

    it("refuses it as an ordinary edit, so no surface reads it as a split set with no lines", async () => {
      await expect(
        service.prepareUpdate(userId, { transactionId: "t1", splits: [] }),
      ).rejects.toThrow(/single update of that transaction/);
      expect(transactions.previewUpdate).not.toHaveBeenCalled();
    });

    it("skips it in a batch by its index and prepares the other rows", async () => {
      const result = await service.prepareUpdateEach(userId, [
        { transactionId: "t1", splits: [] },
        { transactionId: "t1", amount: -5 },
      ]);
      expect(result.skipped).toEqual([
        { index: 0, reason: expect.stringMatching(/single update/) },
      ]);
      expect(result.previewRows.map((row) => row.status)).toEqual([
        "error",
        "ok",
      ]);
    });
  });

  describe("prepareUpdateEach", () => {
    it("previews a transfer tag edit as its own card, which the bulk preview skips", async () => {
      const transferTx = {
        id: "t2",
        isTransfer: true,
        linkedTransactionId: "t3",
      };
      transactions.previewTransferTagChange.mockResolvedValue({
        tagNames: ["QA-Test"],
        newTagNames: ["QA-Test"],
        removeTagIds: [],
        removeTagNames: [],
      });
      const items = [{ transactionId: "t2", tagNames: ["QA-Test"] }];

      transactions.findOne.mockResolvedValueOnce(transferTx);
      const bulk = await service.prepareUpdateBulk(userId, items);
      expect(bulk.skipped).toHaveLength(1);

      transactions.findOne.mockResolvedValueOnce(transferTx);
      const each = await service.prepareUpdateEach(userId, items);
      expect(each.skipped).toEqual([]);
      expect(each.previewRows).toEqual([
        expect.objectContaining({
          status: "ok",
          fromAccountName: "Checking",
          toAccountName: "Savings",
          tagNames: ["QA-Test"],
          newTagNames: ["QA-Test"],
        }),
      ]);
    });

    it("shows a standard edit as the bulk preview does", async () => {
      const items = [{ transactionId: "t1", amount: -5 }];
      const bulk = await service.prepareUpdateBulk(userId, items);
      const each = await service.prepareUpdateEach(userId, items);
      expect(each.previewRows).toEqual(bulk.previewRows);
    });

    it("reports a row that cannot be prepared, by index, and previews the rest", async () => {
      transactions.findOne
        .mockRejectedValueOnce(new NotFoundException("Transaction not found"))
        .mockResolvedValueOnce({ id: "t1", isTransfer: false });
      const result = await service.prepareUpdateEach(userId, [
        { transactionId: "gone", amount: -5 },
        { transactionId: "t1", amount: -5 },
      ]);
      expect(result.skipped).toEqual([
        { index: 0, reason: "Transaction not found" },
      ]);
      expect(result.previewRows.map((row) => row.status)).toEqual([
        "error",
        "ok",
      ]);
    });
  });

  describe("prepareUpdateBulk", () => {
    it("maps standard edits to batch rows and skips transfers", async () => {
      transactions.findOne
        .mockResolvedValueOnce({ id: "t1", isTransfer: false })
        .mockResolvedValueOnce({
          id: "t2",
          isTransfer: true,
          linkedTransactionId: "t3",
        });
      const result = await service.prepareUpdateBulk(userId, [
        { transactionId: "t1", amount: -5 },
        { transactionId: "t2", amount: 5 },
      ]);
      expect(result.okRows).toHaveLength(1);
      expect(result.skipped).toHaveLength(1);
    });

    it("carries each row's own split set, clearing the parent category", async () => {
      // The capability this exists for: recategorizing a line inside several
      // split transactions used to need one request per transaction, because
      // batch rows dropped the splits and the tool layer refused them.
      transactions.findOne
        .mockResolvedValueOnce({ id: "t1", isTransfer: false })
        .mockResolvedValueOnce({ id: "t2", isTransfer: false });

      const result = await service.prepareUpdateBulk(userId, [
        {
          transactionId: "t1",
          splits: [
            { categoryName: "Dining", amount: -20 },
            { categoryName: "Dining", amount: -10 },
          ],
        },
        {
          transactionId: "t2",
          splits: [
            { categoryName: "Dining", amount: -25 },
            { categoryName: "Dining", amount: -5 },
          ],
        },
      ]);

      expect(result.okRows).toHaveLength(2);
      for (const row of result.okRows) {
        expect(row.splits).toHaveLength(2);
        // Splits and a parent category are mutually exclusive.
        expect(row.categoryId).toBeNull();
      }
      // Each row is validated against its own amount, not the first row's.
      expect(splitService.validateSplitsInCurrency).toHaveBeenCalledTimes(2);
      expect(result.previewRows[0].splits).toHaveLength(2);
      expect(result.previewRows[0].categoryName).toBeNull();
    });

    it("leaves a parent-field edit without splits alone", async () => {
      transactions.findOne.mockResolvedValueOnce({
        id: "t1",
        isTransfer: false,
      });

      const result = await service.prepareUpdateBulk(userId, [
        { transactionId: "t1", date: "2026-03-03" },
      ]);

      expect(result.okRows[0].splits).toBeUndefined();
      expect(result.previewRows[0].splits).toBeUndefined();
    });

    it("skips a row whose prepare throws a 4xx, surfacing the date when present", async () => {
      transactions.findOne.mockResolvedValueOnce({
        id: "t1",
        isTransfer: false,
      });
      transactions.previewUpdate.mockRejectedValueOnce(
        new BadRequestException("No fields to update"),
      );
      const result = await service.prepareUpdateBulk(userId, [
        { transactionId: "t1", date: "2026-03-03" },
      ]);
      expect(result.okRows).toHaveLength(0);
      expect(result.skipped).toHaveLength(1);
      expect(result.skipped[0].reason).toContain("No fields to update");
      expect(result.previewRows[0]).toMatchObject({
        status: "error",
        transactionDate: "2026-03-03",
      });
    });

    it("skips a row with a generic reason for a 5xx error and no date", async () => {
      transactions.findOne.mockResolvedValueOnce({
        id: "t1",
        isTransfer: false,
      });
      transactions.previewUpdate.mockRejectedValueOnce(
        new InternalServerErrorException("boom"),
      );
      const result = await service.prepareUpdateBulk(userId, [
        { transactionId: "t1", amount: -1 },
      ]);
      expect(result.skipped).toHaveLength(1);
      expect(result.skipped[0].reason).toBe("Could not be prepared.");
      expect(result.previewRows[0].transactionDate).toBeUndefined();
    });

    it("falls back to a generic reason for a non-Error rejection", async () => {
      transactions.findOne.mockResolvedValueOnce({
        id: "t1",
        isTransfer: false,
      });
      transactions.previewUpdate.mockRejectedValueOnce("string failure");
      const result = await service.prepareUpdateBulk(userId, [
        { transactionId: "t1", amount: -1 },
      ]);
      expect(result.skipped[0].reason).toBe("Could not be prepared.");
    });

    it("maps a split parent's parent-field edit to a batch row with a null category and unchanged amount", async () => {
      // A split parent's preview carries categoryId null (categories live on
      // the lines) and the stored amount; the batch row must not invent
      // either. This edit resends no splits, so the row carries none and the
      // existing lines are left exactly as they are.
      transactions.previewUpdate.mockResolvedValueOnce({
        transactionId: "t1",
        accountId: "a1",
        accountName: "Checking",
        amount: -30,
        transactionDate: "2026-02-01",
        payeeId: "p1",
        payeeName: "New Payee",
        payeeMatched: true,
        payeeWillBeCreated: false,
        categoryId: null,
        categoryName: null,
        description: null,
        currencyCode: "USD",
      });
      const result = await service.prepareUpdateBulk(userId, [
        { transactionId: "t1", payeeName: "New Payee" },
      ]);
      expect(result.okRows).toHaveLength(1);
      expect(result.okRows[0].categoryId).toBeNull();
      expect(result.okRows[0].amount).toBe(-30);
      // An edit that did not resend splits must not carry any: a row with an
      // empty or invented set would rewrite the lines it was asked to leave.
      expect(result.okRows[0]).not.toHaveProperty("splits");
    });

    it("skips a category-only split row with the actionable resend-splits reason", async () => {
      transactions.previewUpdate.mockRejectedValueOnce(
        new BadRequestException(
          "This is a split transaction: its categories live on its split lines, not on the parent. Read the transaction's current split lines first, then resend the update with the complete splits array.",
        ),
      );
      const result = await service.prepareUpdateBulk(userId, [
        { transactionId: "t1", categoryName: "Dining" },
      ]);
      expect(result.okRows).toHaveLength(0);
      expect(result.skipped).toHaveLength(1);
      expect(result.skipped[0].reason).toContain(
        "resend the update with the complete splits array",
      );
      expect(result.previewRows[0].status).toBe("error");
    });
  });

  describe("prepareDelete / prepareDeleteBulk", () => {
    it("previews a single delete", async () => {
      const preview = await service.prepareDelete(userId, "t1");
      expect(preview.transactionId).toBe("t1");
    });

    it("builds batch delete rows best-effort", async () => {
      transactions.previewDelete
        .mockResolvedValueOnce({
          transactionId: "t1",
          accountName: "Checking",
          amount: -1,
          transactionDate: "2026-01-15",
          payeeName: null,
          categoryName: null,
          description: null,
          currencyCode: "USD",
        })
        .mockRejectedValueOnce(
          new BadRequestException("Transaction not found"),
        );
      const result = await service.prepareDeleteBulk(userId, ["t1", "t2"]);
      expect(result.okRows).toEqual([{ transactionId: "t1" }]);
      expect(result.skipped).toHaveLength(1);
    });

    it("carries the split a delete row's line is removed from", async () => {
      transactions.previewDelete.mockResolvedValueOnce({
        transactionId: "leg1",
        accountName: "Savings",
        amount: 40,
        transactionDate: "2026-01-16",
        payeeName: null,
        categoryName: null,
        description: null,
        currencyCode: "USD",
        splitLine: { payeeName: "Costco", transactionDate: "2026-01-15" },
      });
      const result = await service.prepareDeleteBulk(userId, ["leg1"]);
      expect(result.previewRows[0]).toMatchObject({
        splitLine: { payeeName: "Costco", transactionDate: "2026-01-15" },
      });
    });
  });

  describe("cross-owner transfer refusal (both AI and MCP surfaces)", () => {
    // The transfer's counterpart leg is not the effective user's row: the
    // owner-scoped findOne of the linked id misses.
    const crossOwnerTransfer = () => {
      transactions.findOne.mockImplementation(
        async (_u: string, id: string) => {
          if (id === "t1") {
            return { id: "t1", isTransfer: true, linkedTransactionId: "t2" };
          }
          throw new NotFoundException("Transaction not found");
        },
      );
    };

    it("prepareUpdate refuses a cross-owner transfer with a clear error", async () => {
      crossOwnerTransfer();
      await expect(
        service.prepareUpdate(userId, { transactionId: "t1", amount: 100 }),
      ).rejects.toThrow(/another user's account/);
      expect(transfer.previewUpdateTransfer).not.toHaveBeenCalled();
    });

    it("prepareDelete refuses a cross-owner transfer with the same error", async () => {
      crossOwnerTransfer();
      await expect(service.prepareDelete(userId, "t1")).rejects.toThrow(
        /another user's account/,
      );
      expect(transactions.previewDelete).not.toHaveBeenCalled();
    });

    it("still previews a same-owner transfer update", async () => {
      transactions.findOne.mockImplementation(async (_u: string, id: string) =>
        id === "t1"
          ? { id: "t1", isTransfer: true, linkedTransactionId: "t2" }
          : { id: "t2", isTransfer: true, linkedTransactionId: "t1" },
      );
      const result = await service.prepareUpdate(userId, {
        transactionId: "t1",
        amount: 100,
      });
      expect(result.kind).toBe("transfer");
    });

    it("still previews a same-owner transfer delete", async () => {
      transactions.findOne.mockImplementation(async (_u: string, id: string) =>
        id === "t1"
          ? { id: "t1", isTransfer: true, linkedTransactionId: "t2" }
          : { id: "t2", isTransfer: true, linkedTransactionId: "t1" },
      );
      const preview = await service.prepareDelete(userId, "t1");
      expect(preview.transactionId).toBe("t1");
    });
  });

  describe("transferToBatchRow", () => {
    it("maps a transfer preview to a batch row descriptor", () => {
      const row = service.transferToBatchRow({
        fromAccountId: "a1",
        fromAccountName: "Checking",
        fromCurrencyCode: "USD",
        toAccountId: "a2",
        toAccountName: "Savings",
        toCurrencyCode: "USD",
        amount: 100,
        toAmount: 100,
        exchangeRate: 1,
        transactionDate: "2026-01-15",
        description: null,
        payeeId: "payee-1",
        payeeName: "Custom label",
        payeeMatched: true,
        payeeWillBeCreated: false,
        categoryId: "cat-1",
        categoryName: "Savings Goal",
      });
      expect(row).toMatchObject({
        fromAccountId: "a1",
        toAccountId: "a2",
        amount: 100,
        toAmount: 100,
        payeeId: "payee-1",
        payeeName: "Custom label",
        createPayee: false,
        categoryId: "cat-1",
      });
    });

    it("carries createPayee from payeeWillBeCreated for an unmatched label", () => {
      const row = service.transferToBatchRow({
        fromAccountId: "a1",
        fromAccountName: "Checking",
        fromCurrencyCode: "USD",
        toAccountId: "a2",
        toAccountName: "Savings",
        toCurrencyCode: "USD",
        amount: 100,
        toAmount: 100,
        exchangeRate: 1,
        transactionDate: "2026-01-15",
        description: null,
        payeeId: null,
        payeeName: "New label",
        payeeMatched: false,
        payeeWillBeCreated: true,
        categoryId: null,
        categoryName: null,
      });
      expect(row.payeeId).toBeNull();
      expect(row.createPayee).toBe(true);
    });
  });

  describe("foreign-currency entries", () => {
    const foreign = {
      originalAmount: -100,
      originalCurrencyCode: "EUR",
      exchangeRate: 1.1,
    };
    const foreignPreview = {
      ...createPreview,
      amount: -110,
      originalAmount: -100,
      originalCurrencyCode: "EUR",
      exchangeRate: 1.1,
      exchangeRateSource: "supplied" as const,
    };

    it("hands the figures and a market-rate lookup to previewCreate", async () => {
      transactions.previewCreate.mockResolvedValueOnce(foreignPreview);
      const result = await service.prepareCreate(userId, [
        { accountName: "Checking", date: "2026-01-15", ...foreign },
      ]);
      const input = transactions.previewCreate.mock.calls[0][1];
      expect(input).toMatchObject({ amount: undefined, foreignEntry: foreign });
      // The lookup is the stored-rate ladder for the pair and the date.
      await expect(
        input.foreignEntry.lookupRate("EUR", "USD", "2026-01-15"),
      ).resolves.toBe(1.0987);
      expect(exchangeRates.getRateForDate).toHaveBeenCalledWith(
        "EUR",
        "USD",
        "2026-01-15",
      );
      // The card's row shows the entry and where its rate came from.
      expect(result.previewRows[0]).toMatchObject({
        status: "ok",
        amount: -110,
        originalAmount: -100,
        originalCurrencyCode: "EUR",
        exchangeRate: 1.1,
        exchangeRateSource: "supplied",
      });
    });

    it("leaves the unvalidated figures off a row that failed", async () => {
      transactions.previewCreate.mockRejectedValueOnce(
        new NotFoundException('Currency "US$" not found'),
      );
      const result = await service.prepareCreate(userId, [
        {
          accountName: "Checking",
          date: "2026-01-15",
          originalAmount: -10,
          originalCurrencyCode: "US$",
        },
      ]);
      expect(result.previewRows[0].status).toBe("error");
      expect(result.previewRows[0]).not.toHaveProperty("originalCurrencyCode");
    });

    it("passes no entry for a row that names none", async () => {
      await service.prepareCreate(userId, [
        { accountName: "Checking", amount: -10, date: "2026-01-15" },
      ]);
      expect(
        transactions.previewCreate.mock.calls[0][1].foreignEntry,
      ).toBeUndefined();
    });

    it("validates a split create's lines against the amount the entry worked out", async () => {
      transactions.previewCreate.mockResolvedValueOnce(foreignPreview);
      await service.prepareCreateSingle(userId, {
        accountName: "Checking",
        date: "2026-01-15",
        ...foreign,
        splits: [
          { categoryName: "Dining", amount: -60 },
          { categoryName: "Dining", amount: -50 },
        ],
      });
      expect(splitService.validateSplitsInCurrency).toHaveBeenCalledWith(
        expect.any(Array),
        -110,
        "USD",
      );
    });

    it("refuses an entry on a transfer, on create and on edit, rather than dropping it", async () => {
      const bulk = await service.prepareCreateTransfer(userId, [
        {
          fromAccountName: "Checking",
          toAccountName: "Savings",
          amount: 100,
          date: "2026-01-15",
          originalAmount: 90,
          originalCurrencyCode: "EUR",
        },
      ]);
      expect(bulk.okPreviews).toHaveLength(0);
      expect(bulk.skipped[0].reason).toContain("originalAmount");
      await expect(
        service.prepareCreateTransferSingle(userId, {
          fromAccountName: "Checking",
          toAccountName: "Savings",
          amount: 100,
          date: "2026-01-15",
          originalCurrencyCode: "EUR",
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      transactions.findOne.mockResolvedValueOnce({
        id: "t1",
        isTransfer: true,
        linkedTransactionId: null,
      });
      await expect(
        service.prepareUpdate(userId, {
          transactionId: "t1",
          originalAmount: 90,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      // A rate on a transfer edit would be dropped: the edit takes none.
      transactions.findOne.mockResolvedValueOnce({
        id: "t1",
        isTransfer: true,
        linkedTransactionId: null,
      });
      await expect(
        service.prepareUpdate(userId, {
          transactionId: "t1",
          exchangeRate: 0.92,
        }),
      ).rejects.toThrow(/exchange rate cannot be changed here/);
      expect(transfer.previewCreateTransfer).not.toHaveBeenCalled();
      expect(transfer.previewUpdateTransfer).not.toHaveBeenCalled();
    });

    it("carries an edit's entry onto a bulk row: the figures signed, the source shown", async () => {
      transactions.previewUpdate.mockResolvedValueOnce({
        transactionId: "t1",
        accountId: "a1",
        accountName: "Checking",
        amount: -132,
        transactionDate: "2026-02-01",
        payeeId: "p1",
        payeeName: "Store",
        payeeMatched: true,
        payeeWillBeCreated: false,
        categoryId: "c1",
        categoryName: "Dining",
        description: null,
        currencyCode: "USD",
        isReconciled: false,
        originalAmount: -120,
        originalCurrencyCode: "EUR",
        exchangeRate: 1.1,
        exchangeRateSource: "derived",
      });
      const result = await service.prepareUpdateBulk(userId, [
        { transactionId: "t1", originalAmount: -120 },
      ]);
      expect(
        transactions.previewUpdate.mock.calls[0][2].foreignEntry,
      ).toMatchObject({ originalAmount: -120 });
      expect(result.okRows[0]).toMatchObject({
        amount: -132,
        originalAmount: -120,
        originalCurrencyCode: "EUR",
        exchangeRate: 1.1,
      });
      expect(result.okRows[0]).not.toHaveProperty("exchangeRateSource");
      expect(result.previewRows[0]).toMatchObject({
        exchangeRateSource: "derived",
      });
    });
  });
});

describe("un-split summary wording", () => {
  const line = (over: Partial<Parameters<typeof unsplitLegAccount>[0]>) => ({
    splitId: "s",
    categoryName: null,
    isTransfer: false,
    transferAccountName: null,
    transferLegReconciled: false,
    amount: -10,
    memo: null,
    ...over,
  });

  it("names no deletion in another account when no line is a transfer", () => {
    expect(
      unsplitTransferClause([line({ categoryName: "Fees" }), line({})]),
    ).toBe("");
  });

  it("names each account whose transaction goes with a transfer line, once", () => {
    expect(
      unsplitTransferClause([
        line({ isTransfer: true, transferAccountName: "Savings" }),
        line({ isTransfer: true, transferAccountName: "Savings" }),
        line({ categoryName: "Fees" }),
      ]),
    ).toBe(", and each transfer line's transaction in Savings with it");
  });

  it("still warns for a transfer line whose account's name could not be read", () => {
    const unreadable = line({ isTransfer: true, transferAccountName: null });
    expect(unsplitLegAccount(unreadable)).toBe("another account");
    expect(unsplitTransferClause([unreadable])).toBe(
      ", and each transfer line's transaction in another account with it",
    );
  });

  it("warns of a reconciled transaction in another account only when one is", () => {
    expect(
      unsplitReconciledLegsNote([
        line({ isTransfer: true, transferAccountName: "Savings" }),
        line({ categoryName: "Fees" }),
      ]),
    ).toBe("");
    expect(
      unsplitReconciledLegsNote([
        line({
          isTransfer: true,
          transferAccountName: "Savings",
          transferLegReconciled: true,
        }),
        line({ isTransfer: true, transferAccountName: "Checking" }),
      ]),
    ).toBe(
      " The transaction in Savings that goes with it is reconciled: deleting it changes a completed reconciliation there.",
    );
  });
});
