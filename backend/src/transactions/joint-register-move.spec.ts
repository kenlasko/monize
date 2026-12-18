import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import { JointRegisterService } from "./joint-register.service";
import { Transaction, TransactionStatus } from "./entities/transaction.entity";
import { AccountDelegate } from "../delegation/entities/account-delegate.entity";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import { getRequestContext } from "../common/request-context";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

/**
 * Moving the caller's OWN row into a joint account (issue #2954): a new row
 * on the owner's ledger plus the original's removal, in one transaction.
 */
describe("JointRegisterService.moveIntoJoint", () => {
  const GRANTEE = "11111111-1111-4111-8111-111111111111";
  const OWNER = "22222222-2222-4222-8222-222222222222";
  const JOINT = "33333333-3333-4333-8333-333333333333";
  const TX_ID = "44444444-4444-4444-8444-444444444444";
  const OWN_ACCOUNT = "55555555-5555-4555-8555-555555555555";
  const NEW_ID = "66666666-6666-4666-8666-666666666666";

  const ownRow = {
    id: TX_ID,
    userId: GRANTEE,
    accountId: OWN_ACCOUNT,
    transactionDate: "2026-11-02",
    amount: -42.5,
    currencyCode: "CAD",
    payeeId: "own-payee",
    payeeName: "Grocer",
    categoryId: "own-category",
    exchangeRate: 1,
    originalAmount: null,
    originalCurrencyCode: null,
    description: "receipt",
    referenceNumber: null,
    status: TransactionStatus.UNRECONCILED,
    isTransfer: false,
    isSplit: false,
    parentTransactionId: null,
  } as unknown as Transaction;

  const moveDto = {
    accountId: JOINT,
    transactionDate: "2026-11-02",
    amount: -42.5,
    currencyCode: "CAD",
    payeeId: "owner-payee",
    payeeName: "Grocer",
    categoryId: "owner-category",
    tagIds: [],
  };

  let service: JointRegisterService;
  let manager: Record<string, jest.Mock>;
  let dataSource: { transaction: jest.Mock };
  let txRepo: Record<string, jest.Mock>;
  let delegatesRepo: Record<string, jest.Mock>;
  let jointAccounts: Record<string, jest.Mock>;
  let transactionsService: Record<string, jest.Mock>;
  let crossOwnerAccess: { assertAccessStillHeld: jest.Mock };
  let leftBehind: {
    has_tags: boolean;
    has_attachments: boolean;
    has_warranty: boolean;
    has_posting: boolean;
    has_open_review: boolean;
    has_email_receipt: boolean;
    has_shared_expense: boolean;
    has_delivery: boolean;
  };
  /** Every statement and service call, in the order it ran. */
  let order: string[];

  beforeEach(() => {
    order = [];
    leftBehind = {
      has_tags: false,
      has_attachments: false,
      has_warranty: false,
      has_posting: false,
      has_open_review: false,
      has_email_receipt: false,
      has_shared_expense: false,
      has_delivery: false,
    };
    txRepo = {
      findOne: jest.fn().mockResolvedValue(ownRow),
      exists: jest.fn(),
    };
    delegatesRepo = { findOne: jest.fn() };
    const scoped = createScopedDbMocks([
      [Transaction, txRepo as never],
      [AccountDelegate, delegatesRepo as never],
    ]);
    manager = scoped.manager;
    dataSource = scoped.dataSource;
    manager.query.mockImplementation(async (sql: string) => {
      if (sql.includes("pg_advisory_xact_lock_shared")) {
        order.push("category-lock");
        return [];
      }
      if (sql.includes("FROM accounts") && sql.includes("FOR UPDATE")) {
        order.push("account-locks");
        return [];
      }
      if (sql.includes("FOR UPDATE")) {
        order.push("row-lock");
        return [
          {
            id: TX_ID,
            account_id: OWN_ACCOUNT,
            amount: "-42.5",
            transaction_date: "2026-11-02",
            status: "UNRECONCILED",
            is_split: false,
            linked_transaction_id: null,
            parent_transaction_id: null,
            payee_id: "own-payee",
            payee_name: "Grocer",
          },
        ];
      }
      if (sql.includes("has_tags")) {
        order.push("left-behind-check");
        return [leftBehind];
      }
      if (sql.includes("UPDATE deleted_transactions")) {
        order.push("supersede");
        return [];
      }
      throw new Error(`unexpected query: ${sql}`);
    });
    jointAccounts = {
      jointAccountIdSetFor: jest.fn().mockResolvedValue(new Set([JOINT])),
      jointAccessFor: jest.fn().mockResolvedValue({
        account: {
          id: JOINT,
          userId: OWNER,
          accountType: "CASH",
          currencyCode: "CAD",
        },
        ownerUserId: OWNER,
        via: "delegation",
      }),
    };
    transactionsService = {
      findOne: jest.fn().mockResolvedValue(ownRow),
      remove: jest.fn(async () => {
        order.push("remove");
        return [];
      }),
      createWithOutcome: jest.fn(async () => {
        order.push("create");
        return { transaction: { id: NEW_ID, accountId: JOINT }, created: true };
      }),
      dispatchDeferredRecompute: jest.fn().mockResolvedValue(undefined),
    };
    crossOwnerAccess = {
      assertAccessStillHeld: jest.fn().mockResolvedValue(undefined),
    };
    service = new JointRegisterService(
      dataSource as never,
      jointAccounts as never,
      transactionsService as never,
      crossOwnerAccess as never,
    );
  });

  describe("isMoveIntoJoint", () => {
    it("is true only for an edit naming one of the caller's joint accounts", async () => {
      await expect(
        service.isMoveIntoJoint(GRANTEE, { accountId: JOINT }),
      ).resolves.toBe(true);
      await expect(
        service.isMoveIntoJoint(GRANTEE, { accountId: OWN_ACCOUNT }),
      ).resolves.toBe(false);
    });

    it("does not look up grants for an edit that names no account", async () => {
      await expect(
        service.isMoveIntoJoint(GRANTEE, { amount: -1 }),
      ).resolves.toBe(false);
      expect(jointAccounts.jointAccountIdSetFor).not.toHaveBeenCalled();
    });
  });

  it("removes the original and creates the owner's row in ONE transaction", async () => {
    const result = await service.moveIntoJoint(GRANTEE, TX_ID, moveDto);

    expect(result).toEqual({ id: NEW_ID, accountId: JOINT });
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(order).toEqual([
      "category-lock",
      "row-lock",
      "left-behind-check",
      "account-locks",
      "remove",
      "create",
      "supersede",
    ]);
  });

  it("removes the caller's row as the caller, with no history entry and its recompute deferred", async () => {
    await service.moveIntoJoint(GRANTEE, TX_ID, moveDto);

    expect(transactionsService.remove).toHaveBeenCalledWith(GRANTEE, TX_ID, {
      recordHistory: false,
      deferDerivedRecompute: {
        accountIds: expect.any(Set),
        securityIds: expect.any(Set),
      },
    });
  });

  it("creates the new row AS THE OWNER, from the edit's fields, through the joint create's checks", async () => {
    await service.moveIntoJoint(GRANTEE, TX_ID, moveDto);

    expect(jointAccounts.jointAccessFor).toHaveBeenCalledWith(
      GRANTEE,
      JOINT,
      "create",
    );
    const [userId, body, options] =
      transactionsService.createWithOutcome.mock.calls[0];
    expect(userId).toBe(OWNER);
    expect(body).toMatchObject({
      accountId: JOINT,
      amount: -42.5,
      payeeId: "owner-payee",
      categoryId: "owner-category",
    });
    expect(body).not.toHaveProperty("tagIds");
    expect(body).not.toHaveProperty("externalId");
    expect(options).toEqual({
      createPayeeIfMissing: false,
      actorIsNotOwner: true,
      recordHistory: false,
      // Dispatched after the outer commit, never inside it (INV-CACHE-001).
      deferDerivedRecompute: {
        accountIds: expect.any(Set),
        securityIds: expect.any(Set),
        settledScheduleIds: expect.any(Set),
      },
      beforeWrite: expect.any(Function),
    });

    // The joint create grant is re-asserted inside the write (A26-M04).
    const m = { query: jest.fn() };
    await options.beforeWrite(m);
    expect(crossOwnerAccess.assertAccessStillHeld).toHaveBeenCalledWith(
      m,
      GRANTEE,
      JOINT,
      "create",
      { joint: true },
    );
  });

  it("runs the write under the system context, not the caller's", async () => {
    let system: boolean | undefined;
    dataSource.transaction.mockImplementationOnce(async (fn) => {
      system = getRequestContext()?.system;
      return fn(manager);
    });

    await service.moveIntoJoint(GRANTEE, TX_ID, moveDto);

    expect(system).toBe(true);
  });

  it("marks the original's deleted record superseded by the new row, so a move is not a deletion", async () => {
    await service.moveIntoJoint(GRANTEE, TX_ID, moveDto);

    const call = manager.query.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE deleted_transactions"),
    );
    expect(call?.[1]).toEqual([NEW_ID, TX_ID, GRANTEE]);
  });

  it("locks both accounts in id order, the caller's and the owner's", async () => {
    await service.moveIntoJoint(GRANTEE, TX_ID, moveDto);

    const call = manager.query.mock.calls.find(
      ([sql]) =>
        String(sql).includes("FROM accounts") &&
        String(sql).includes("FOR UPDATE"),
    );
    expect(call?.[1]).toEqual([[JOINT, OWN_ACCOUNT]]);
  });

  it("dispatches what each half moved after the commit, the owner's side under the system context", async () => {
    transactionsService.remove.mockImplementation(
      async (
        _u: string,
        _id: string,
        opts: { deferDerivedRecompute: { accountIds: Set<string> } },
      ) => {
        opts.deferDerivedRecompute.accountIds.add(OWN_ACCOUNT);
        return [];
      },
    );
    transactionsService.createWithOutcome.mockImplementation(
      async (
        _u: string,
        _b: unknown,
        opts: {
          deferDerivedRecompute: {
            accountIds: Set<string>;
            settledScheduleIds: Set<string>;
          };
        },
      ) => {
        opts.deferDerivedRecompute.accountIds.add(JOINT);
        opts.deferDerivedRecompute.settledScheduleIds.add("schedule-1");
        return { transaction: { id: NEW_ID }, created: true };
      },
    );
    const contexts: (boolean | undefined)[] = [];
    transactionsService.dispatchDeferredRecompute.mockImplementation(
      async () => {
        contexts.push(getRequestContext()?.system);
      },
    );

    await service.moveIntoJoint(GRANTEE, TX_ID, moveDto);

    expect(
      transactionsService.dispatchDeferredRecompute,
    ).toHaveBeenNthCalledWith(1, GRANTEE, {
      accountIds: new Set([OWN_ACCOUNT]),
      securityIds: new Set(),
    });
    expect(
      transactionsService.dispatchDeferredRecompute,
    ).toHaveBeenNthCalledWith(2, OWNER, {
      accountIds: new Set([JOINT]),
      securityIds: new Set(),
      settledScheduleIds: new Set(["schedule-1"]),
    });
    expect(contexts).toEqual([undefined, true]);
  });

  it("reports a committed move as moved when a recompute after the commit fails, and still dispatches the other side", async () => {
    transactionsService.dispatchDeferredRecompute
      .mockRejectedValueOnce(new Error("bond reprice failed"))
      .mockResolvedValueOnce(undefined);

    await expect(
      service.moveIntoJoint(GRANTEE, TX_ID, moveDto),
    ).resolves.toEqual({ id: NEW_ID, accountId: JOINT });
    expect(transactionsService.dispatchDeferredRecompute).toHaveBeenCalledTimes(
      2,
    );
  });

  it.each([
    ["tags", { has_tags: true }],
    ["attachments", { has_attachments: true }],
    ["a linked warranty", { has_warranty: true }],
    ["a scheduled payment it made", { has_posting: true }],
    ["an open AI review", { has_open_review: true }],
    ["a linked email receipt", { has_email_receipt: true }],
    ["a shared-expense link", { has_shared_expense: true }],
    ["a tracked delivery", { has_delivery: true }],
  ])(
    "refuses a row with %s before removing or creating anything",
    async (_label, found) => {
      leftBehind = { ...leftBehind, ...found };

      await expect(
        service.moveIntoJoint(GRANTEE, TX_ID, moveDto),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(transactionsService.remove).not.toHaveBeenCalled();
      expect(transactionsService.createWithOutcome).not.toHaveBeenCalled();
      expect(
        transactionsService.dispatchDeferredRecompute,
      ).not.toHaveBeenCalled();
    },
  );

  it("refuses tags in the request before opening the write", async () => {
    await expect(
      service.moveIntoJoint(GRANTEE, TX_ID, { ...moveDto, tagIds: ["t1"] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(transactionsService.remove).not.toHaveBeenCalled();
  });

  it("refuses splits before reading anything", async () => {
    await expect(
      service.moveIntoJoint(GRANTEE, TX_ID, {
        ...moveDto,
        splits: [{ amount: -42.5 }] as never,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(transactionsService.findOne).not.toHaveBeenCalled();
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it.each([
    ["a transfer", { isTransfer: true }],
    ["a split", { isSplit: true }],
    [
      "a split line",
      { parentTransactionId: "77777777-7777-4777-8777-777777777777" },
    ],
  ])("refuses %s before the grant check", async (_label, shape) => {
    transactionsService.findOne.mockResolvedValue({ ...ownRow, ...shape });

    await expect(
      service.moveIntoJoint(GRANTEE, TX_ID, moveDto),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(jointAccounts.jointAccessFor).not.toHaveBeenCalled();
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it("refuses a row turned into a split since it was read, under the lock", async () => {
    txRepo.findOne.mockResolvedValue({ ...ownRow, isSplit: true });

    await expect(
      service.moveIntoJoint(GRANTEE, TX_ID, moveDto),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(transactionsService.remove).not.toHaveBeenCalled();
  });

  it("404s a row that is not the caller's, before any grant is read", async () => {
    transactionsService.findOne.mockRejectedValue(new NotFoundException());

    await expect(
      service.moveIntoJoint(GRANTEE, TX_ID, moveDto),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(jointAccounts.jointAccessFor).not.toHaveBeenCalled();
  });

  it("404s when the row is gone by the time the write locks it", async () => {
    manager.query.mockImplementation(async (sql: string) =>
      sql.includes("FOR UPDATE") ? [] : [],
    );

    await expect(
      service.moveIntoJoint(GRANTEE, TX_ID, moveDto),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(transactionsService.remove).not.toHaveBeenCalled();
  });

  it("propagates a missing create grant with nothing written", async () => {
    jointAccounts.jointAccessFor.mockRejectedValue(new ForbiddenException());

    await expect(
      service.moveIntoJoint(GRANTEE, TX_ID, moveDto),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it("holds a free-text payee to the joint create's rule", async () => {
    delegatesRepo.findOne.mockResolvedValue({
      id: "d1",
      payeesCanCreate: false,
    });

    await expect(
      service.moveIntoJoint(GRANTEE, TX_ID, {
        ...moveDto,
        payeeId: null as never,
        payeeName: "Corner store",
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    // Refused before the write opens: no row lock, no remove, no create.
    expect(order).toEqual([]);
    expect(transactionsService.remove).not.toHaveBeenCalled();
    expect(transactionsService.createWithOutcome).not.toHaveBeenCalled();
  });

  it("auto-creates a free-text payee on the owner's ledger when granted", async () => {
    delegatesRepo.findOne.mockResolvedValue({
      id: "d1",
      payeesCanCreate: true,
    });

    await service.moveIntoJoint(GRANTEE, TX_ID, {
      ...moveDto,
      payeeId: null as never,
      payeeName: "Corner store",
    });

    const [, body, options] =
      transactionsService.createWithOutcome.mock.calls[0];
    expect(body.payeeId).toBeUndefined();
    expect(body.payeeName).toBe("Corner store");
    expect(options.createPayeeIfMissing).toBe(true);
  });

  it("does not report success when the owner-side create refuses (both halves roll back together)", async () => {
    transactionsService.createWithOutcome.mockRejectedValue(
      new NotFoundException("Payee not found"),
    );

    await expect(
      service.moveIntoJoint(GRANTEE, TX_ID, moveDto),
    ).rejects.toBeInstanceOf(NotFoundException);
    // The remove ran inside the same transaction callback that threw, so
    // the real withScopedDb rolls it back; nothing is dispatched.
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(
      transactionsService.dispatchDeferredRecompute,
    ).not.toHaveBeenCalled();
  });
});
