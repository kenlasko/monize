import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import { JointRegisterService } from "./joint-register.service";
import { Transaction } from "./entities/transaction.entity";
import { AccountDelegate } from "../delegation/entities/account-delegate.entity";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import { Account } from "../accounts/entities/account.entity";
import {
  getRequestContext,
  requestContextStorage,
} from "../common/request-context";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

describe("JointRegisterService", () => {
  let service: JointRegisterService;
  let jointAccounts: Record<string, jest.Mock>;
  let transactionsService: Record<string, jest.Mock>;
  let txRepo: Record<string, jest.Mock>;
  let delegatesRepo: Record<string, jest.Mock>;

  const GRANTEE = "11111111-1111-4111-8111-111111111111";
  const OWNER = "22222222-2222-4222-8222-222222222222";
  const ACCOUNT_ID = "33333333-3333-4333-8333-333333333333";
  const TX_ID = "44444444-4444-4444-8444-444444444444";

  const access = {
    account: { id: ACCOUNT_ID, userId: OWNER, accountType: "CHEQUING" },
    ownerUserId: OWNER,
    via: "delegation" as const,
  };

  const plainRow = {
    id: TX_ID,
    accountId: ACCOUNT_ID,
    userId: OWNER,
    isTransfer: false,
    isSplit: false,
    parentTransactionId: null,
  } as unknown as Transaction;

  let crossOwnerAccess: {
    assertAccessStillHeld: jest.Mock;
    isAccountOwnedBy: jest.Mock;
  };
  let accountsRepo: Record<string, jest.Mock>;

  beforeEach(() => {
    txRepo = { findOne: jest.fn(), exists: jest.fn() };
    delegatesRepo = { findOne: jest.fn() };
    accountsRepo = { find: jest.fn().mockResolvedValue([]) };
    const scoped = createScopedDbMocks([
      [Transaction, txRepo as never],
      [AccountDelegate, delegatesRepo as never],
      [Account, accountsRepo as never],
    ]);
    jointAccounts = {
      jointAccessFor: jest.fn().mockResolvedValue(access),
      jointGrantsFor: jest.fn().mockResolvedValue(new Map()),
      jointReferenceData: jest.fn(),
    };
    transactionsService = {
      createWithOutcome: jest
        .fn()
        .mockResolvedValue({ transaction: { id: TX_ID }, created: true }),
      update: jest.fn().mockResolvedValue({ id: TX_ID }),
      remove: jest.fn().mockResolvedValue(undefined),
      markCleared: jest.fn().mockResolvedValue({ id: TX_ID }),
      create: jest.fn().mockResolvedValue({ id: "own-tx" }),
      previewCreate: jest.fn(),
      previewUpdate: jest.fn(),
      previewDelete: jest.fn(),
      removeAny: jest.fn().mockResolvedValue(["own-a", "own-b"]),
    };
    crossOwnerAccess = {
      assertAccessStillHeld: jest.fn().mockResolvedValue(undefined),
      isAccountOwnedBy: jest.fn().mockResolvedValue(false),
    };
    service = new JointRegisterService(
      scoped.dataSource as never,
      jointAccounts as never,
      transactionsService as never,
      crossOwnerAccess as never,
    );
  });

  describe("create", () => {
    const dto = {
      accountId: ACCOUNT_ID,
      amount: -25,
      transactionDate: "2026-08-01",
      payeeId: "p1",
    };

    it("authorizes create then runs the owner-scoped operation", async () => {
      await service.create(GRANTEE, dto as never);

      expect(jointAccounts.jointAccessFor).toHaveBeenCalledWith(
        GRANTEE,
        ACCOUNT_ID,
        "create",
      );
      // The reused operation runs AS THE OWNER -- the row, its balance
      // update and net-worth recalc all land on the owner's ledger.
      expect(transactionsService.createWithOutcome).toHaveBeenCalledWith(
        OWNER,
        dto,
        {
          createPayeeIfMissing: false,
          // Set from the joint grant, never from the request: the owner's
          // structural rules must not run on a grantee's row.
          actorIsNotOwner: true,
          // The grant re-asserted inside the write's transaction (A26-M04).
          beforeWrite: expect.any(Function),
        },
      );
    });

    it("refuses a link to a shared expense before anything is decided or written", async () => {
      await expect(
        service.create(GRANTEE, { ...dto, sharedEntryId: TX_ID } as never),
      ).rejects.toThrow(/Shared expense links are personal/);
      expect(jointAccounts.jointAccessFor).not.toHaveBeenCalled();
      expect(transactionsService.createWithOutcome).not.toHaveBeenCalled();
    });

    it("re-asserts the joint create grant inside the write's transaction (A26-M04)", async () => {
      await service.create(GRANTEE, dto as never);
      const [, , options] = transactionsService.createWithOutcome.mock.calls[0];
      const m = { query: jest.fn() };
      await options.beforeWrite(m);
      expect(crossOwnerAccess.assertAccessStillHeld).toHaveBeenCalledWith(
        m,
        GRANTEE,
        ACCOUNT_ID,
        "create",
        { joint: true },
      );
    });

    it("returns the created row, and passes on whether it already existed", async () => {
      await expect(service.create(GRANTEE, dto as never)).resolves.toEqual({
        id: TX_ID,
      });
      transactionsService.createWithOutcome.mockResolvedValueOnce({
        transaction: { id: TX_ID },
        created: false,
      });
      await expect(
        service.createWithOutcome(GRANTEE, {
          ...dto,
          externalId: "bank-1",
        } as never),
      ).resolves.toEqual({ transaction: { id: TX_ID }, created: false });
    });

    it("refuses before writing when the grant is missing", async () => {
      jointAccounts.jointAccessFor.mockRejectedValue(new NotFoundException());
      await expect(
        service.create(GRANTEE, dto as never),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(transactionsService.createWithOutcome).not.toHaveBeenCalled();
    });

    it("rejects grantee tagIds with no write (tags are per-user)", async () => {
      await expect(
        service.create(GRANTEE, { ...dto, tagIds: ["t1"] } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(jointAccounts.jointAccessFor).not.toHaveBeenCalled();
      expect(transactionsService.createWithOutcome).not.toHaveBeenCalled();
    });

    it("rejects splits with no write", async () => {
      await expect(
        service.create(GRANTEE, {
          ...dto,
          splits: [{ amount: -25 }],
        } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(transactionsService.createWithOutcome).not.toHaveBeenCalled();
    });

    describe("free-text payee policy", () => {
      const freeText = {
        accountId: ACCOUNT_ID,
        amount: -10,
        transactionDate: "2026-08-01",
        payeeName: "Corner Store",
      } as never;

      it("auto-creates on the owner's ledger when the delegation allows it", async () => {
        delegatesRepo.findOne.mockResolvedValue({
          id: "d1",
          payeesCanCreate: true,
        });
        await service.create(GRANTEE, freeText);
        expect(transactionsService.createWithOutcome).toHaveBeenCalledWith(
          OWNER,
          freeText,
          {
            createPayeeIfMissing: true,
            actorIsNotOwner: true,
            beforeWrite: expect.any(Function),
          },
        );
      });

      it("403s free text without the capability -- never stores unlinked text on owner rows", async () => {
        delegatesRepo.findOne.mockResolvedValue({
          id: "d1",
          payeesCanCreate: false,
        });
        await expect(service.create(GRANTEE, freeText)).rejects.toBeInstanceOf(
          ForbiddenException,
        );
        expect(transactionsService.createWithOutcome).not.toHaveBeenCalled();
      });
    });
  });

  describe("update", () => {
    const dto = { amount: -30 } as never;

    beforeEach(() => {
      txRepo.findOne.mockResolvedValue(plainRow);
    });

    it("authorizes edit on the row's account then updates as the owner", async () => {
      await service.update(GRANTEE, TX_ID, dto);
      expect(jointAccounts.jointAccessFor).toHaveBeenCalledWith(
        GRANTEE,
        ACCOUNT_ID,
        "edit",
      );
      expect(transactionsService.update).toHaveBeenCalledWith(
        OWNER,
        TX_ID,
        dto,
        { createPayeeIfMissing: false, beforeWrite: expect.any(Function) },
      );
    });

    it("refuses inside the write when the owner moved the row out of the joint account (A26-M04)", async () => {
      txRepo.findOne.mockResolvedValue(plainRow);
      await service.update(GRANTEE, TX_ID, { description: "x" } as never);
      const [, , , options] = transactionsService.update.mock.calls[0];
      const m = {
        query: jest.fn().mockResolvedValue([{ account_id: "elsewhere" }]),
      };
      await expect(options.beforeWrite(m)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(crossOwnerAccess.assertAccessStillHeld).not.toHaveBeenCalled();
    });

    it("404s an unknown row without consulting grants", async () => {
      txRepo.findOne.mockResolvedValue(null);
      await expect(service.update(GRANTEE, TX_ID, dto)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(jointAccounts.jointAccessFor).not.toHaveBeenCalled();
    });

    it("rejects account moves before authorization or write", async () => {
      await expect(
        service.update(GRANTEE, TX_ID, {
          accountId: "55555555-5555-4555-8555-555555555555",
        } as never),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(transactionsService.update).not.toHaveBeenCalled();
    });

    it("locks transfer rows to the transfer editor", async () => {
      txRepo.findOne.mockResolvedValue({ ...plainRow, isTransfer: true });
      await expect(service.update(GRANTEE, TX_ID, dto)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(transactionsService.update).not.toHaveBeenCalled();
    });

    it("locks split rows to the owner", async () => {
      txRepo.findOne.mockResolvedValue({ ...plainRow, isSplit: true });
      await expect(service.update(GRANTEE, TX_ID, dto)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(transactionsService.update).not.toHaveBeenCalled();
    });

    it("propagates a 403 for a read-only grant with no write", async () => {
      jointAccounts.jointAccessFor.mockRejectedValue(new ForbiddenException());
      await expect(service.update(GRANTEE, TX_ID, dto)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(transactionsService.update).not.toHaveBeenCalled();
    });
  });

  describe("remove", () => {
    beforeEach(() => {
      txRepo.findOne.mockResolvedValue(plainRow);
    });

    it("authorizes delete then removes as the owner", async () => {
      await service.remove(GRANTEE, TX_ID);
      expect(jointAccounts.jointAccessFor).toHaveBeenCalledWith(
        GRANTEE,
        ACCOUNT_ID,
        "delete",
      );
      expect(transactionsService.remove).toHaveBeenCalledWith(OWNER, TX_ID, {
        beforeWrite: expect.any(Function),
      });
      const [, , options] = transactionsService.remove.mock.calls[0];
      const m = {
        query: jest.fn().mockResolvedValue([{ account_id: ACCOUNT_ID }]),
      };
      await options.beforeWrite(m);
      expect(crossOwnerAccess.assertAccessStillHeld).toHaveBeenCalledWith(
        m,
        GRANTEE,
        ACCOUNT_ID,
        "delete",
        { joint: true },
      );
    });

    it("locks transfer rows", async () => {
      txRepo.findOne.mockResolvedValue({ ...plainRow, isTransfer: true });
      await expect(service.remove(GRANTEE, TX_ID)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(transactionsService.remove).not.toHaveBeenCalled();
    });
  });

  describe("markCleared", () => {
    it("treats the cleared toggle as an edit on the owner's row", async () => {
      txRepo.findOne.mockResolvedValue(plainRow);
      await service.markCleared(GRANTEE, TX_ID, true);
      expect(jointAccounts.jointAccessFor).toHaveBeenCalledWith(
        GRANTEE,
        ACCOUNT_ID,
        "edit",
      );
      expect(transactionsService.markCleared).toHaveBeenCalledWith(
        OWNER,
        TX_ID,
        true,
        { beforeWrite: expect.any(Function) },
      );
    });
  });

  describe("openJointAccounts (issue #2953)", () => {
    const grant = {
      delegationId: "d1",
      ownerUserId: OWNER,
      ownerLabel: "Alex Owner",
      permissions: { canCreate: true, canEdit: true, canDelete: true },
    };
    const household = {
      id: ACCOUNT_ID,
      name: "Household Cash",
      currencyCode: "CAD",
    };

    beforeEach(() => {
      jointAccounts.jointGrantsFor.mockResolvedValue(
        new Map([[ACCOUNT_ID, grant]]),
      );
      accountsRepo.find.mockResolvedValue([household]);
    });

    it("lists the open joint accounts in a stable order, each with its owner", async () => {
      await expect(service.openJointAccounts(GRANTEE)).resolves.toEqual([
        {
          id: ACCOUNT_ID,
          name: "Household Cash",
          currencyCode: "CAD",
          ownerUserId: OWNER,
          ownerLabel: "Alex Owner",
        },
      ]);
      expect(jointAccounts.jointGrantsFor).toHaveBeenCalledWith(GRANTEE);
      expect(accountsRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ isClosed: false }),
          order: { name: "ASC", id: "ASC" },
        }),
      );
    });

    it("lists nothing without a joint grant", async () => {
      jointAccounts.jointGrantsFor.mockResolvedValue(new Map());
      await expect(service.openJointAccounts(GRANTEE)).resolves.toEqual([]);
      expect(accountsRepo.find).not.toHaveBeenCalled();
    });

    it("lists nothing while a delegate acts for the user", async () => {
      await expect(
        requestContextStorage.run(
          { userId: GRANTEE, realUserId: "delegate-9" },
          () => service.openJointAccounts(GRANTEE),
        ),
      ).resolves.toEqual([]);
      expect(jointAccounts.jointGrantsFor).not.toHaveBeenCalled();
    });
  });

  describe("assertMayCreate", () => {
    it("checks the joint create grant, refusing as jointAccessFor does", async () => {
      await service.assertMayCreate(GRANTEE, ACCOUNT_ID);
      expect(jointAccounts.jointAccessFor).toHaveBeenCalledWith(
        GRANTEE,
        ACCOUNT_ID,
        "create",
      );
      jointAccounts.jointAccessFor.mockRejectedValue(new ForbiddenException());
      await expect(
        service.assertMayCreate(GRANTEE, ACCOUNT_ID),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe("ownerCategoryNames", () => {
    it("reads the owner's categories through the joint reference data", async () => {
      jointAccounts.jointReferenceData.mockResolvedValue({
        categories: [{ name: "Food" }, { name: "Fuel" }],
        payees: [],
      });
      await expect(
        service.ownerCategoryNames(GRANTEE, ACCOUNT_ID),
      ).resolves.toEqual(["Food", "Fuel"]);
      expect(jointAccounts.jointReferenceData).toHaveBeenCalledWith(
        GRANTEE,
        ACCOUNT_ID,
      );
    });
  });

  describe("previewCreate (issue #2953)", () => {
    const input = {
      accountId: ACCOUNT_ID,
      amount: -25,
      transactionDate: "2026-08-01",
      payeeName: "Grocer",
      categoryId: "owner-cat",
    };
    const preview = {
      accountId: ACCOUNT_ID,
      payeeId: "owner-payee",
      payeeName: "Grocer",
      payeeWillBeCreated: false,
    };

    it("authorizes create, then previews as the owner under the system context", async () => {
      let context: ReturnType<typeof getRequestContext>;
      transactionsService.previewCreate.mockImplementation(async () => {
        context = getRequestContext();
        return preview;
      });

      await expect(service.previewCreate(GRANTEE, input)).resolves.toBe(
        preview,
      );

      expect(jointAccounts.jointAccessFor).toHaveBeenCalledWith(
        GRANTEE,
        ACCOUNT_ID,
        "create",
      );
      // The commit creates an unmatched payee on the owner's ledger, so the
      // preview does too.
      expect(transactionsService.previewCreate).toHaveBeenCalledWith(OWNER, {
        ...input,
        createPayeeIfMissing: true,
        // The commit writes with `actorIsNotOwner`, which skips the owner's
        // structural rules; the preview must skip them too.
        actorIsNotOwner: true,
      });
      expect(context!.system).toBe(true);
    });

    it("refuses before previewing when the grant is missing", async () => {
      jointAccounts.jointAccessFor.mockRejectedValue(new NotFoundException());
      await expect(
        service.previewCreate(GRANTEE, input),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(transactionsService.previewCreate).not.toHaveBeenCalled();
    });

    it("refuses split lines before authorizing", async () => {
      await expect(
        service.previewCreate(GRANTEE, { ...input, hasSplits: true }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(jointAccounts.jointAccessFor).not.toHaveBeenCalled();
    });

    it("refuses a new payee the grant does not let the user create, as the commit would", async () => {
      transactionsService.previewCreate.mockResolvedValue({
        ...preview,
        payeeId: null,
        payeeWillBeCreated: true,
      });
      delegatesRepo.findOne.mockResolvedValue({
        id: "d1",
        payeesCanCreate: false,
      });

      await expect(
        service.previewCreate(GRANTEE, input),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it("previews a new payee the grant lets the user create", async () => {
      const created = { ...preview, payeeId: null, payeeWillBeCreated: true };
      transactionsService.previewCreate.mockResolvedValue(created);
      delegatesRepo.findOne.mockResolvedValue({
        id: "d1",
        payeesCanCreate: true,
      });

      await expect(service.previewCreate(GRANTEE, input)).resolves.toBe(
        created,
      );
    });
  });

  describe("createInAccount (issue #2953)", () => {
    const dto = {
      accountId: ACCOUNT_ID,
      amount: -25,
      transactionDate: "2026-08-01",
      payeeId: "p1",
    };

    it("writes the caller's own account as the caller", async () => {
      crossOwnerAccess.isAccountOwnedBy.mockResolvedValue(true);

      await expect(
        service.createInAccount(GRANTEE, dto as never, {
          createPayeeIfMissing: true,
        }),
      ).resolves.toEqual({ id: "own-tx" });

      expect(crossOwnerAccess.isAccountOwnedBy).toHaveBeenCalledWith(
        ACCOUNT_ID,
        GRANTEE,
      );
      expect(transactionsService.create).toHaveBeenCalledWith(GRANTEE, dto, {
        createPayeeIfMissing: true,
      });
      expect(jointAccounts.jointAccessFor).not.toHaveBeenCalled();
    });

    it("writes an account the caller does not own through the joint path", async () => {
      await expect(
        service.createInAccount(GRANTEE, dto as never),
      ).resolves.toEqual({ id: TX_ID });

      expect(jointAccounts.jointAccessFor).toHaveBeenCalledWith(
        GRANTEE,
        ACCOUNT_ID,
        "create",
      );
      expect(transactionsService.createWithOutcome).toHaveBeenCalledWith(
        OWNER,
        dto,
        expect.objectContaining({ actorIsNotOwner: true }),
      );
      expect(transactionsService.create).not.toHaveBeenCalled();
    });

    it("never takes the joint path while a delegate acts for the user", async () => {
      await requestContextStorage.run(
        { userId: OWNER, realUserId: GRANTEE },
        () => service.createInAccount(OWNER, dto as never),
      );

      expect(crossOwnerAccess.isAccountOwnedBy).not.toHaveBeenCalled();
      expect(transactionsService.create).toHaveBeenCalledWith(
        OWNER,
        dto,
        undefined,
      );
      expect(transactionsService.createWithOutcome).not.toHaveBeenCalled();
    });
  });

  describe("update and delete through the assistant and MCP (issue #2953)", () => {
    const revision = "2026-08-01 10:00:00.123456+00";

    beforeEach(() => {
      txRepo.findOne.mockResolvedValue(plainRow);
    });

    it("holds the card's revision in the owner-identity write", async () => {
      await service.update(GRANTEE, TX_ID, { amount: -30 } as never, {
        expectedRevision: revision,
      });
      expect(transactionsService.update).toHaveBeenCalledWith(
        OWNER,
        TX_ID,
        { amount: -30 },
        {
          createPayeeIfMissing: false,
          expectedRevision: revision,
          beforeWrite: expect.any(Function),
        },
      );
    });

    it("takes the joint path for a row the caller does not own, never while acting", async () => {
      txRepo.exists.mockResolvedValue(false);
      await expect(service.takesJointPath(GRANTEE, TX_ID)).resolves.toBe(true);
      txRepo.exists.mockResolvedValue(true);
      await expect(service.takesJointPath(GRANTEE, TX_ID)).resolves.toBe(false);
      txRepo.exists.mockResolvedValue(false);
      await expect(
        requestContextStorage.run({ userId: OWNER, realUserId: GRANTEE }, () =>
          service.takesJointPath(OWNER, TX_ID),
        ),
      ).resolves.toBe(false);
    });

    it("jointRowAccess refuses a missing row, a transfer and a missing grant", async () => {
      await expect(
        service.jointRowAccess(GRANTEE, TX_ID, "edit"),
      ).resolves.toEqual({ accountId: ACCOUNT_ID, ownerUserId: OWNER });

      txRepo.findOne.mockResolvedValueOnce(null);
      await expect(
        service.jointRowAccess(GRANTEE, TX_ID, "edit"),
      ).rejects.toBeInstanceOf(NotFoundException);

      txRepo.findOne.mockResolvedValueOnce({ ...plainRow, isTransfer: true });
      await expect(
        service.jointRowAccess(GRANTEE, TX_ID, "edit"),
      ).rejects.toBeInstanceOf(BadRequestException);

      jointAccounts.jointAccessFor.mockRejectedValueOnce(
        new ForbiddenException(),
      );
      await expect(
        service.jointRowAccess(GRANTEE, TX_ID, "delete"),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it("says nothing about a row in an account not shared with the caller: the row's 404, before its shape", async () => {
      txRepo.findOne.mockResolvedValue({ ...plainRow, isTransfer: true });
      jointAccounts.jointAccessFor.mockRejectedValue(
        new NotFoundException("Account with ID x not found"),
      );

      for (const attempt of [
        () => service.jointRowAccess(GRANTEE, TX_ID, "edit"),
        () => service.update(GRANTEE, TX_ID, { amount: -1 } as never),
        () => service.remove(GRANTEE, TX_ID),
        () => service.markCleared(GRANTEE, TX_ID, true),
      ]) {
        await expect(attempt()).rejects.toThrow(
          `Transaction with ID ${TX_ID} not found`,
        );
      }
      expect(transactionsService.update).not.toHaveBeenCalled();
      expect(transactionsService.remove).not.toHaveBeenCalled();
    });

    it("keeps the row's own free-text payee sent back unchanged, creating nothing", async () => {
      txRepo.findOne.mockResolvedValue({
        ...plainRow,
        payeeId: null,
        payeeName: "Corner shop",
      });

      await service.update(GRANTEE, TX_ID, {
        amount: -9,
        payeeName: "Corner shop",
      } as never);

      // Neither the grant lookup that would refuse it nor a create.
      expect(delegatesRepo.findOne).not.toHaveBeenCalled();
      expect(transactionsService.update).toHaveBeenCalledWith(
        OWNER,
        TX_ID,
        { amount: -9, payeeName: "Corner shop" },
        expect.objectContaining({ createPayeeIfMissing: false }),
      );
    });

    it("previews an edit as the owner under the system context, after the edit grant", async () => {
      let context: ReturnType<typeof getRequestContext>;
      const preview = { transactionId: TX_ID, payeeWillBeCreated: false };
      transactionsService.previewUpdate.mockImplementation(async () => {
        context = getRequestContext();
        return preview;
      });

      await expect(
        service.previewUpdate(GRANTEE, TX_ID, { amount: -30 }),
      ).resolves.toBe(preview);

      expect(jointAccounts.jointAccessFor).toHaveBeenCalledWith(
        GRANTEE,
        ACCOUNT_ID,
        "edit",
      );
      expect(transactionsService.previewUpdate).toHaveBeenCalledWith(
        OWNER,
        TX_ID,
        { amount: -30, createPayeeIfMissing: true },
      );
      expect(context!.system).toBe(true);
    });

    it("refuses tags and split lines on an edit before authorizing", async () => {
      await expect(
        service.previewUpdate(GRANTEE, TX_ID, { tagNames: ["mine"] }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.previewUpdate(GRANTEE, TX_ID, {
          splitTags: [{ splitId: "s1", addNames: ["mine"] }],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.previewUpdate(GRANTEE, TX_ID, { splitsAccompany: true }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(jointAccounts.jointAccessFor).not.toHaveBeenCalled();
      expect(transactionsService.previewUpdate).not.toHaveBeenCalled();
    });

    it("refuses an edit that would create a payee the grant does not allow", async () => {
      transactionsService.previewUpdate.mockResolvedValue({
        transactionId: TX_ID,
        payeeName: "New Shop",
        payeeWillBeCreated: true,
      });
      delegatesRepo.findOne.mockResolvedValue({
        id: "d1",
        payeesCanCreate: false,
      });

      await expect(
        service.previewUpdate(GRANTEE, TX_ID, { payeeName: "New Shop" }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it("previews a delete as the owner after the delete grant", async () => {
      const preview = { transactionId: TX_ID };
      transactionsService.previewDelete.mockResolvedValue(preview);

      await expect(service.previewDelete(GRANTEE, TX_ID)).resolves.toBe(
        preview,
      );
      expect(jointAccounts.jointAccessFor).toHaveBeenCalledWith(
        GRANTEE,
        ACCOUNT_ID,
        "delete",
      );
      expect(transactionsService.previewDelete).toHaveBeenCalledWith(
        OWNER,
        TX_ID,
      );
    });

    it("updateInAccount passes every option on for the caller's own row", async () => {
      txRepo.exists.mockResolvedValue(true);
      const options = {
        createPayeeIfMissing: true,
        expectedRevision: revision,
        addTagNames: ["mine"],
      };

      await service.updateInAccount(GRANTEE, TX_ID, { amount: -1 }, options);

      expect(transactionsService.update).toHaveBeenCalledWith(
        GRANTEE,
        TX_ID,
        { amount: -1 },
        options,
      );
      expect(jointAccounts.jointAccessFor).not.toHaveBeenCalled();
    });

    it("updateInAccount edits a joint row through the register, holding the revision", async () => {
      txRepo.exists.mockResolvedValue(false);

      await service.updateInAccount(
        GRANTEE,
        TX_ID,
        { amount: -1 },
        { createPayeeIfMissing: true, expectedRevision: revision },
      );

      expect(jointAccounts.jointAccessFor).toHaveBeenCalledWith(
        GRANTEE,
        ACCOUNT_ID,
        "edit",
      );
      expect(transactionsService.update).toHaveBeenCalledWith(
        OWNER,
        TX_ID,
        { amount: -1 },
        expect.objectContaining({ expectedRevision: revision }),
      );
    });

    it("updateInAccount refuses a tag change or a caller's hook on a joint row", async () => {
      txRepo.exists.mockResolvedValue(false);

      await expect(
        service.updateInAccount(GRANTEE, TX_ID, {}, { addTagNames: ["x"] }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.updateInAccount(GRANTEE, TX_ID, {}, { beforeWrite: jest.fn() }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(transactionsService.update).not.toHaveBeenCalled();
    });

    it("removeInAccount removes the caller's own row with its pair, and a joint row through the register", async () => {
      txRepo.exists.mockResolvedValueOnce(true);
      await expect(
        service.removeInAccount(GRANTEE, TX_ID, { reportRemoved: true }),
      ).resolves.toEqual(["own-a", "own-b"]);
      expect(transactionsService.removeAny).toHaveBeenCalledWith(
        GRANTEE,
        TX_ID,
        undefined,
        { reportRemoved: true },
      );

      txRepo.exists.mockResolvedValueOnce(false);
      await expect(
        service.removeInAccount(GRANTEE, TX_ID, { reportRemoved: true }),
      ).resolves.toEqual([TX_ID]);
      expect(transactionsService.remove).toHaveBeenCalledWith(OWNER, TX_ID, {
        beforeWrite: expect.any(Function),
      });
    });
  });

  describe("ownsRow", () => {
    it("is a plain owner-scoped existence probe", async () => {
      txRepo.exists.mockResolvedValue(true);
      await expect(service.ownsRow(GRANTEE, TX_ID)).resolves.toBe(true);
      expect(txRepo.exists).toHaveBeenCalledWith({
        where: { id: TX_ID, userId: GRANTEE },
      });
    });
  });
});
