import { BadRequestException, ConflictException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { Account } from "../accounts/entities/account.entity";
import {
  lockAccountsForBalanceWrite,
  lockTransactionRow,
} from "../common/db/locks";
import { TransactionTag } from "../tags/entities/transaction-tag.entity";
import { convertRowToTransfer } from "./convert-to-transfer";
import { Transaction, TransactionStatus } from "./entities/transaction.entity";

jest.mock("../common/db/locks", () => ({
  lockTransactionRow: jest.fn(),
  lockAccountsForBalanceWrite: jest.fn(),
}));

const USER = "user-1";
const ROW = "row-1";
const COUNTERPART = "counterpart-1";
const CHECKING = "acct-checking";
const LOAN = "acct-loan";

function row(over: Partial<Transaction> = {}): Transaction {
  return {
    id: ROW,
    userId: USER,
    accountId: CHECKING,
    transactionDate: "2020-01-15",
    amount: -640.15,
    currencyCode: "PLN",
    description: "Instalment",
    referenceNumber: "REF-1",
    status: TransactionStatus.CLEARED,
    isTransfer: false,
    isSplit: false,
    linkedTransactionId: null,
    payeeId: "payee-1",
    payeeName: "Loan repayment",
    categoryId: "cat-1",
    ...over,
  } as Transaction;
}

function harness(
  rowOver: Partial<Transaction> = {},
  tags: string[] = [],
  target: Partial<Account> | null = { id: LOAN, currencyCode: "PLN" },
  currencies: { code: string; decimalPlaces: number }[] = [
    { code: "PLN", decimalPlaces: 2 },
    { code: "BTC", decimalPlaces: 8 },
  ],
) {
  const insertExecute = jest.fn().mockResolvedValue({});
  const values = jest.fn().mockReturnValue({
    orIgnore: () => ({ execute: insertExecute }),
  });
  const into = jest.fn().mockReturnValue({ values });
  const m = {
    findOne: jest.fn(async (entity: unknown) => {
      if (entity === Transaction) return row(rowOver);
      if (entity === Account) return target;
      return null;
    }),
    find: jest.fn(async (entity: unknown) =>
      entity === TransactionTag
        ? tags.map((tagId) => ({ transactionId: ROW, tagId }))
        : [],
    ),
    create: jest.fn((_entity: unknown, data: object) => ({ ...data })),
    save: jest.fn(async (data: object) => ({ ...data, id: COUNTERPART })),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    createQueryBuilder: jest.fn().mockReturnValue({
      insert: () => ({ into }),
    }),
    // The writer's `FOR KEY SHARE` read of `decimal_places`
    // (`loadCurrencyPlaces`).
    getRepository: jest.fn(() => ({
      query: jest.fn(async () =>
        currencies.map((row) => ({
          code: row.code,
          decimal_places: row.decimalPlaces,
        })),
      ),
      // The legs' category, fitted as a transfer's (`fitCategory`).
      findOne: jest.fn(async (opts: { where: { id: string } }) => ({
        id: opts.where.id,
        name: opts.where.id,
        categoryType: "expense",
      })),
    })),
  };
  const accounts = {
    updateBalance: jest.fn().mockResolvedValue(undefined),
    recalculateCurrentBalance: jest.fn().mockResolvedValue(undefined),
  };
  return { m, em: m as unknown as EntityManager, accounts, values };
}

const convert = (
  h: ReturnType<typeof harness>,
  clearCategory = true,
): ReturnType<typeof convertRowToTransfer> =>
  convertRowToTransfer(h.em, h.accounts as never, USER, ROW, LOAN, {
    clearCategory,
  });

describe("convertRowToTransfer", () => {
  beforeEach(() => {
    jest.resetAllMocks();
    (lockTransactionRow as jest.Mock).mockResolvedValue({ id: ROW });
  });

  it("creates the receiving leg the way writeTransferLegs does", async () => {
    const h = harness();
    const result = await convert(h);

    expect(h.m.create).toHaveBeenCalledWith(Transaction, {
      userId: USER,
      accountId: LOAN,
      transactionDate: "2020-01-15",
      amount: 640.15,
      currencyCode: "PLN",
      exchangeRate: 1,
      description: "Instalment",
      referenceNumber: "REF-1",
      status: TransactionStatus.CLEARED,
      isTransfer: true,
      payeeId: "payee-1",
      payeeName: "Loan repayment",
      categoryId: null,
    });
    expect(result).toEqual({
      counterpartId: COUNTERPART,
      affectedAccountIds: [LOAN],
    });
  });

  it("links both legs and marks the row, clearing the category when asked", async () => {
    const h = harness();
    await convert(h, true);
    expect(h.m.update).toHaveBeenCalledWith(
      Transaction,
      { id: COUNTERPART, userId: USER },
      { linkedTransactionId: ROW },
    );
    expect(h.m.update).toHaveBeenCalledWith(
      Transaction,
      { id: ROW, userId: USER },
      { linkedTransactionId: COUNTERPART, isTransfer: true, categoryId: null },
    );
  });

  it("keeps the category on both legs when clearCategory is false (INV-CATEGORY-002)", async () => {
    const h = harness({ categoryId: "cat-1" });
    await convert(h, false);
    expect(h.m.update).toHaveBeenCalledWith(
      Transaction,
      { id: ROW, userId: USER },
      {
        linkedTransactionId: COUNTERPART,
        isTransfer: true,
        categoryId: "cat-1",
      },
    );
    expect(h.m.create).toHaveBeenCalledWith(
      Transaction,
      expect.objectContaining({ categoryId: "cat-1", isTransfer: true }),
    );
  });

  it("gives both legs the category the rule names, of any type", async () => {
    const h = harness({ categoryId: "cat-1" });
    await convertRowToTransfer(
      h.m as unknown as EntityManager,
      h.accounts,
      USER,
      ROW,
      LOAN,
      { clearCategory: true, categoryId: "cat-transfer" },
    );
    expect(h.m.update).toHaveBeenCalledWith(
      Transaction,
      { id: ROW, userId: USER },
      expect.objectContaining({ categoryId: "cat-transfer" }),
    );
    expect(h.m.create).toHaveBeenCalledWith(
      Transaction,
      expect.objectContaining({ categoryId: "cat-transfer" }),
    );
  });

  it("mirrors the row's tags onto the counterpart", async () => {
    const h = harness({}, ["t1", "t2"]);
    await convert(h);
    expect(h.values).toHaveBeenCalledWith([
      { transactionId: COUNTERPART, tagId: "t1" },
      { transactionId: COUNTERPART, tagId: "t2" },
    ]);
  });

  it("writes no tag rows for an untagged row", async () => {
    const h = harness();
    await convert(h);
    expect(h.m.createQueryBuilder).not.toHaveBeenCalled();
  });

  it("moves only the target's balance, by the counterpart's amount (expense)", async () => {
    const h = harness();
    await convert(h);
    expect(h.accounts.updateBalance).toHaveBeenCalledTimes(1);
    expect(h.accounts.updateBalance).toHaveBeenCalledWith(LOAN, 640.15);
    expect(h.accounts.recalculateCurrentBalance).not.toHaveBeenCalled();
  });

  it("moves the target by the negative of an income", async () => {
    const h = harness({ amount: 250 });
    await convert(h);
    expect(h.accounts.updateBalance).toHaveBeenCalledWith(LOAN, -250);
  });

  it("recalculates the target for a future-dated row, with no delta", async () => {
    const h = harness({ transactionDate: "2999-01-01" });
    await convert(h);
    expect(h.accounts.recalculateCurrentBalance).toHaveBeenCalledWith(
      USER,
      LOAN,
    );
    expect(h.accounts.updateBalance).not.toHaveBeenCalled();
  });

  it.each([
    ["gone", null, {}, undefined],
    ["a transfer leg", { id: ROW }, { isTransfer: true }, undefined],
    ["linked", { id: ROW }, { linkedTransactionId: "x" }, undefined],
    ["a split", { id: ROW }, { isSplit: true }, undefined],
    ["void", { id: ROW }, { status: TransactionStatus.VOID }, undefined],
    ["its own account", { id: ROW }, { accountId: LOAN }, undefined],
    ["a missing target", { id: ROW }, {}, null],
    ["another currency", { id: ROW }, {}, { id: LOAN, currencyCode: "EUR" }],
    [
      "bound for a closed target",
      { id: ROW },
      {},
      { id: LOAN, currencyCode: "PLN", isClosed: true },
    ],
    [
      "future-dated and bound for a closed target",
      { id: ROW },
      { transactionDate: "2999-01-01" },
      { id: LOAN, currencyCode: "PLN", isClosed: true },
    ],
  ])(
    "refuses before writing when the row is %s",
    async (_name, locked, rowOver, target) => {
      const h = harness(rowOver as Partial<Transaction>, [], target);
      (lockTransactionRow as jest.Mock).mockResolvedValue(locked);
      if (locked === null) {
        // lock found nothing
      }
      await expect(convert(h)).rejects.toBeInstanceOf(ConflictException);
      expect(h.m.save).not.toHaveBeenCalled();
      expect(h.m.update).not.toHaveBeenCalled();
      expect(h.accounts.updateBalance).not.toHaveBeenCalled();
      expect(h.accounts.recalculateCurrentBalance).not.toHaveBeenCalled();
    },
  );

  it("reads the target under its balance-write lock, after the row's lock", async () => {
    const h = harness();
    const order: string[] = [];
    (lockTransactionRow as jest.Mock).mockImplementation(async () => {
      order.push("row");
      return { id: ROW };
    });
    (lockAccountsForBalanceWrite as jest.Mock).mockImplementation(async () => {
      order.push("target");
    });
    h.m.findOne.mockImplementation(async (entity: unknown) => {
      if (entity === Account) {
        order.push("read target");
        return { id: LOAN, currencyCode: "PLN" };
      }
      return row();
    });
    await convert(h);
    expect(lockAccountsForBalanceWrite).toHaveBeenCalledWith(
      h.em,
      [LOAN],
      USER,
    );
    expect(order).toEqual(["row", "target", "read target"]);
  });

  it("writes nothing when the row's amount is no longer the planned one", async () => {
    // The plan (and a run's fingerprint) said 640.15; the locked row now says 650.
    const h = harness({ amount: -650 });
    await expect(
      convertRowToTransfer(h.em, h.accounts as never, USER, ROW, LOAN, {
        clearCategory: true,
        expectedCounterpartAmount: 640.15,
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        errorCode: "CONVERT_TO_TRANSFER_REFUSED",
      }),
    });
    expect(h.m.save).not.toHaveBeenCalled();
    expect(h.accounts.updateBalance).not.toHaveBeenCalled();
  });

  it("converts when the planned amount is still the row's", async () => {
    const h = harness();
    await convertRowToTransfer(h.em, h.accounts as never, USER, ROW, LOAN, {
      clearCategory: true,
      expectedCounterpartAmount: 640.15,
    });
    expect(h.accounts.updateBalance).toHaveBeenCalledWith(LOAN, 640.15);
  });

  it("carries a coin row's satoshis to the counterpart at the coin's places", async () => {
    const coin = { currencyCode: "BTC", amount: -0.000025 };
    const h = harness(coin, [], { id: LOAN, currencyCode: "BTC" });
    await convertRowToTransfer(h.em, h.accounts as never, USER, ROW, LOAN, {
      clearCategory: true,
      expectedCounterpartAmount: 0.000025,
    });
    expect(h.m.create).toHaveBeenCalledWith(
      Transaction,
      expect.objectContaining({ amount: 0.000025, currencyCode: "BTC" }),
    );
    expect(h.accounts.updateBalance).toHaveBeenCalledWith(LOAN, 0.000025);
  });

  it("refuses a planned coin amount that differs in the eighth place", async () => {
    const h = harness({ currencyCode: "BTC", amount: -0.000025 }, [], {
      id: LOAN,
      currencyCode: "BTC",
    });
    await expect(
      convertRowToTransfer(h.em, h.accounts as never, USER, ROW, LOAN, {
        clearCategory: true,
        expectedCounterpartAmount: 0.00002501,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(h.m.save).not.toHaveBeenCalled();
  });

  it("refuses a stored amount with more places than its currency now carries", async () => {
    const h = harness({ amount: -640.15001 });
    await expect(convert(h)).rejects.toBeInstanceOf(BadRequestException);
    expect(h.m.save).not.toHaveBeenCalled();
    expect(h.accounts.updateBalance).not.toHaveBeenCalled();
  });

  it("refuses when the row is gone after the lock", async () => {
    const h = harness();
    h.m.findOne.mockResolvedValueOnce(null as never);
    await expect(convert(h)).rejects.toBeInstanceOf(ConflictException);
  });
});
