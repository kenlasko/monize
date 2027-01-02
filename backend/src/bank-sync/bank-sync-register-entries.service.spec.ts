import { ConflictException, NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";
import { Account, AccountType } from "../accounts/entities/account.entity";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import { Transaction } from "../transactions/entities/transaction.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import {
  BankSyncRegisterEntriesService,
  REGISTER_ENTRY_PAGE,
} from "./bank-sync-register-entries.service";
import {
  ACCOUNT_ID,
  bankAccountRow,
  BANK_ACCOUNT_ID,
  USER_ID,
} from "./bank-sync-testing";
import { BankSyncAccount } from "./entities/bank-sync-account.entity";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

/** The list's SQL is proved against PostgreSQL in bank-sync-find-match.integration.spec.ts. */
describe("BankSyncRegisterEntriesService", () => {
  const linkRepo = { findOne: jest.fn() };
  const accountRepo = { findOne: jest.fn() };
  const qb = {
    select: jest.fn(),
    where: jest.fn(),
    andWhere: jest.fn(),
    orderBy: jest.fn(),
    addOrderBy: jest.fn(),
    setParameters: jest.fn(),
    offset: jest.fn(),
    limit: jest.fn(),
    getRawMany: jest.fn(),
  };
  const transactionRepo = { createQueryBuilder: jest.fn() };
  const { manager, dataSource } = createScopedDbMocks([
    [BankSyncAccount, linkRepo],
    [Account, accountRepo],
    [Transaction, transactionRepo],
    [UserPreference, { findOne: jest.fn().mockResolvedValue(null) }],
  ]);
  const service = new BankSyncRegisterEntriesService(
    dataSource as unknown as DataSource,
  );

  const entry = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    transaction_date: "2026-09-08",
    amount: "-20.00000000",
    payee_name: "Corner shop",
    category_name: "Groceries",
    description: null,
    reference_number: null,
    status: "UNRECONCILED",
    is_transfer: false,
    is_split: false,
    transfer_account_name: null,
    transfer_account_id: null,
    external_id: null,
    updated_at_epoch: "1788000000",
    ...over,
  });
  const BANK_ROW = { date: "2026-09-10", amount: -23 };
  const list = (query: object = {}) =>
    service.list(USER_ID, BANK_ACCOUNT_ID, { ...BANK_ROW, ...query });
  const conditions = () => qb.andWhere.mock.calls.map(([sql]) => String(sql));

  beforeEach(() => {
    jest.clearAllMocks();
    for (const [name, step] of Object.entries(qb)) {
      if (name !== "getRawMany") step.mockReturnValue(qb);
    }
    transactionRepo.createQueryBuilder.mockReturnValue(qb);
    qb.getRawMany.mockResolvedValue([{ id: "tx-2" }, { id: "tx-1" }]);
    manager.query.mockResolvedValue([entry("tx-1"), entry("tx-2")]);
    linkRepo.findOne.mockResolvedValue(bankAccountRow());
    accountRepo.findOne.mockResolvedValue({
      id: ACCOUNT_ID,
      currencyCode: "PLN",
      accountType: AccountType.CHEQUING,
    });
  });

  it("keeps the order of the page and says what each entry allows and would move", async () => {
    const view = await list();
    expect(view).toMatchObject({
      currencyCode: "PLN",
      nextOffset: null,
      window: { dateFrom: "2026-08-27", dateTo: "2026-09-24" },
    });
    expect(view.items.map(({ id }) => id)).toEqual(["tx-2", "tx-1"]);
    expect(view.items[0]).toMatchObject({
      amount: "-20.0000",
      payeeName: "Corner shop",
      actions: ["merge", "keep"],
      mergeMovesDate: true,
      mergeBalanceEffect: "0.0000",
      version: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
  });

  it("offers only keep for a reconciled entry, and no date move for a transfer leg or a split", async () => {
    qb.getRawMany.mockResolvedValue([{ id: "a" }, { id: "b" }, { id: "c" }]);
    manager.query.mockResolvedValue([
      entry("a", { status: "RECONCILED" }),
      entry("b", { is_transfer: true }),
      entry("c", { is_split: true }),
    ]);
    const { items } = await list();
    expect(items[0]).toMatchObject({
      actions: ["keep"],
      mergeBalanceEffect: null,
    });
    expect(items.slice(1).map((item) => item.mergeMovesDate)).toEqual([
      false,
      false,
    ]);
  });

  it("reads one entry more than a page holds to know whether there is another", async () => {
    const ids = Array.from({ length: REGISTER_ENTRY_PAGE + 1 }, (_, i) => ({
      id: `tx-${i}`,
    }));
    qb.getRawMany.mockResolvedValue(ids);
    manager.query.mockResolvedValue(ids.map(({ id }) => entry(id)));
    const view = await list({ offset: 20 });
    expect(qb.offset).toHaveBeenCalledWith(20);
    expect(qb.limit).toHaveBeenCalledWith(REGISTER_ENTRY_PAGE + 1);
    expect(view.items).toHaveLength(REGISTER_ENTRY_PAGE);
    expect(view.nextOffset).toBe(40);
  });

  it("reads every date for a search, and the window for a blank one", async () => {
    await expect(list({ search: "shop" })).resolves.toMatchObject({
      window: null,
    });
    expect(conditions().some((sql) => sql.includes("BETWEEN"))).toBe(false);
    qb.andWhere.mockClear();
    await expect(list({ search: "  " })).resolves.toMatchObject({
      window: { dateFrom: "2026-08-27" },
    });
    expect(conditions().some((sql) => sql.includes("BETWEEN"))).toBe(true);
  });

  it("writes and locks nothing", async () => {
    await list({ search: "shop", excludeTransactionIds: ["tx-9"] });
    for (const [sql] of manager.query.mock.calls) {
      expect(String(sql)).not.toMatch(/INSERT|UPDATE|DELETE/);
    }
    expect(linkRepo.findOne).toHaveBeenCalledWith({
      where: { id: BANK_ACCOUNT_ID, userId: USER_ID },
    });
  });

  it("refuses a bank account that is not the user's, and one that is not linked", async () => {
    linkRepo.findOne.mockResolvedValue(null);
    await expect(list()).rejects.toBeInstanceOf(NotFoundException);
    linkRepo.findOne.mockResolvedValue(bankAccountRow({ accountId: null }));
    await expect(list()).rejects.toBeInstanceOf(ConflictException);
  });
});
