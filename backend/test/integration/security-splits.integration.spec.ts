import { ConflictException, NotFoundException } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { withScopedDb } from "@/common/db/scoped-db";
import { withUserContext } from "@/common/db/with-context";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { ActionHistoryService } from "@/action-history/action-history.service";
import { writeSecuritySplits } from "@/import/mny/writers/write-security-splits";
import { InvestmentAction } from "@/securities/entities/investment-transaction.entity";
import { SecuritySplitSource } from "@/securities/entities/security-split.entity";
import { InvestmentTransactionsService } from "@/securities/investment-transactions.service";
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import { SecuritySplitsService } from "@/securities/security-splits.service";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * The split history against a real database
 * (`docs/specs/security-split-history.md`): an entry moves no share (SSH-1),
 * the unique constraint refuses a second one on a date (SSH-3), and importing
 * twice keeps what is stored.
 */
describe("Security split history (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let securities: SecuritiesService;
  let splits: SecuritySplitsService;
  let trades: InvestmentTransactionsService;
  let history: ActionHistoryService;
  let userId: string;
  let securityId: string;

  const asUser = <T>(fn: () => Promise<T>, id = userId): Promise<T> =>
    withUserContext(id, fn);
  const split = (splitDate: string, newShares = 2, oldShares = 1) => ({
    splitDate,
    newShares,
    oldShares,
  });
  const importSplits = (rows: ReturnType<typeof split>[]) =>
    asUser(() =>
      withScopedDb(dataSource, (m) =>
        writeSecuritySplits(
          m,
          userId,
          rows.map((row) => ({ ...row, securityHandle: 7 })),
          new Map([[7, securityId]]),
        ),
      ),
    );

  /** Poll until `ready` answers true, for work another connection finishes. */
  const until = async (ready: () => Promise<boolean>): Promise<void> => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await ready()) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("Timed out waiting");
  };
  /** The undo record is written after the create or delete answers. */
  const recorded = (action: "create" | "delete") =>
    until(async () => {
      const rows = await dataSource.query(
        `SELECT 1 FROM action_history WHERE entity_type = 'security' AND action = $1`,
        [action],
      );
      return rows.length > 0;
    });
  const waitingOnALock = () =>
    until(async () => {
      const rows = await dataSource.query(
        `SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      );
      return rows.length > 0;
    });

  beforeAll(async () => {
    module = await createIntegrationModule([SecuritiesModule]);
    dataSource = module.get(DataSource);
    securities = module.get(SecuritiesService);
    splits = module.get(SecuritySplitsService);
    trades = module.get(InvestmentTransactionsService);
    history = module.get(ActionHistoryService, { strict: false });
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "action_history",
      "security_splits",
      "holdings",
      "investment_transactions",
      "securities",
      "transactions",
      "accounts",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places) VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(dataSource)).id;
    securityId = (
      await asUser(() =>
        securities.create(userId, {
          symbol: "ACME",
          name: "Acme Corp",
          securityType: "STOCK" as any,
          currencyCode: "USD",
        } as any),
      )
    ).id;
  });

  it("lists newest first and keeps the numbers that were announced", async () => {
    await asUser(() =>
      splits.create(userId, securityId, split("2014-06-09", 7, 1)),
    );
    await asUser(() =>
      splits.create(userId, securityId, split("2020-08-31", 1, 3)),
    );

    const stored = await asUser(() => splits.findAll(userId, securityId));

    expect(
      stored.map((s) => [s.splitDate, s.newShares, s.oldShares, s.source]),
    ).toEqual([
      ["2020-08-31", 1, 3, SecuritySplitSource.MANUAL],
      ["2014-06-09", 7, 1, SecuritySplitSource.MANUAL],
    ]);
  });

  it("leaves the holding, its cost and the ledger as they were", async () => {
    const account = await createTestAccount(dataSource, userId, {
      name: "Brokerage",
      openingBalance: 0,
      currentBalance: 0,
    });
    await dataSource.manager.update(Account, account.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
    });
    await asUser(() =>
      trades.create(userId, {
        accountId: account.id,
        action: InvestmentAction.ADD_SHARES,
        transactionDate: "2020-01-02",
        securityId,
        quantity: 100,
        price: 40,
      } as any),
    );
    const state = () =>
      Promise.all([
        dataSource.query(`SELECT quantity, average_cost FROM holdings`),
        dataSource.query(
          `SELECT id, action, quantity, price FROM investment_transactions`,
        ),
      ]);
    const before = await state();
    expect(Number(before[0][0].quantity)).toBe(100);

    const added = await asUser(() =>
      splits.create(userId, securityId, split("2020-08-31", 4, 1)),
    );
    await asUser(() =>
      splits.update(userId, securityId, added.id, { newShares: 10 }),
    );
    expect(await state()).toEqual(before);

    await asUser(() => splits.remove(userId, securityId, added.id));
    expect(await state()).toEqual(before);
    expect(await asUser(() => splits.findAll(userId, securityId))).toEqual([]);
  });

  it("refuses a second entry on a date, added or moved there", async () => {
    await asUser(() =>
      splits.create(userId, securityId, split("2020-08-31", 4, 1)),
    );
    const other = await asUser(() =>
      splits.create(userId, securityId, split("2022-08-25", 3, 1)),
    );

    await expect(
      asUser(() => splits.create(userId, securityId, split("2020-08-31"))),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      asUser(() =>
        splits.update(userId, securityId, other.id, {
          splitDate: "2020-08-31",
        }),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(
      (await asUser(() => splits.findAll(userId, securityId))).map((s) => [
        s.splitDate,
        s.newShares,
      ]),
    ).toEqual([
      ["2022-08-25", 3],
      ["2020-08-31", 4],
    ]);
  });

  it("adds nothing on a second import, and keeps a correction", async () => {
    const file = [split("2026-10-27"), split("2026-10-28")];
    await importSplits(file);
    const [newest] = await asUser(() => splits.findAll(userId, securityId));
    expect(newest.source).toBe(SecuritySplitSource.MICROSOFT_MONEY);
    await asUser(() =>
      splits.update(userId, securityId, newest.id, { newShares: 5 }),
    );

    // A file may also hold two rows for one date.
    await importSplits([...file, split("2026-10-28", 9)]);

    expect(
      (await asUser(() => splits.findAll(userId, securityId))).map((s) => [
        s.splitDate,
        s.newShares,
        s.source,
      ]),
    ).toEqual([
      ["2026-10-28", 5, SecuritySplitSource.MANUAL],
      ["2026-10-27", 2, SecuritySplitSource.MICROSOFT_MONEY],
    ]);
  });

  it("refuses another user, and goes with the security when it is deleted", async () => {
    const stranger = (await createTestUserDirect(dataSource)).id;
    const added = await asUser(() =>
      splits.create(userId, securityId, split("2020-08-31")),
    );

    for (const call of [
      () => splits.findAll(stranger, securityId),
      () => splits.create(stranger, securityId, split("2021-01-01")),
      () => splits.update(stranger, securityId, added.id, { newShares: 9 }),
      () => splits.remove(stranger, securityId, added.id),
    ]) {
      await expect(asUser<unknown>(call, stranger)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    }
    expect(await asUser(() => splits.findAll(userId, securityId))).toHaveLength(
      1,
    );

    await asUser(() => securities.remove(userId, securityId));
    expect(await dataSource.query(`SELECT id FROM security_splits`)).toEqual(
      [],
    );
  });

  it("comes back with the security when its delete is undone", async () => {
    await importSplits([split("2014-06-09", 7)]);
    await asUser(() =>
      splits.create(userId, securityId, split("2020-08-31", 4)),
    );
    const before = (await asUser(() => splits.findAll(userId, securityId))).map(
      ({ id, splitDate, newShares, oldShares, source }) => ({
        id,
        splitDate,
        newShares,
        oldShares,
        source,
      }),
    );

    await asUser(() => securities.remove(userId, securityId));
    await recorded("delete");
    await asUser(() => history.undo(userId));

    expect(await asUser(() => splits.findAll(userId, securityId))).toEqual(
      before.map((entry) => expect.objectContaining(entry)),
    );

    // An edit made since the undo is what the next one brings back.
    await asUser(() =>
      splits.update(userId, securityId, before[0].id, { newShares: 9 }),
    );
    await asUser(() => history.redo(userId));
    expect(await dataSource.query(`SELECT id FROM security_splits`)).toEqual(
      [],
    );
    await asUser(() => history.undo(userId));
    expect(
      (await asUser(() => splits.findAll(userId, securityId))).map((s) => [
        s.splitDate,
        s.newShares,
      ]),
    ).toEqual([
      ["2020-08-31", 9],
      ["2014-06-09", 7],
    ]);
  });

  it("survives the undo and redo of the security's creation", async () => {
    await recorded("create");
    await asUser(() =>
      splits.create(userId, securityId, split("2020-08-31", 4)),
    );

    await asUser(() => history.undo(userId));
    expect(await dataSource.query(`SELECT id FROM securities`)).toEqual([]);
    await asUser(() => history.redo(userId));

    expect(
      (await asUser(() => splits.findAll(userId, securityId))).map((s) => [
        s.splitDate,
        s.newShares,
        s.source,
      ]),
    ).toEqual([["2020-08-31", 4, SecuritySplitSource.MANUAL]]);
  });

  it("does not bring back an entry deleted while an edit waits for it", async () => {
    const { id } = await asUser(() =>
      splits.create(userId, securityId, split("2020-08-31", 4)),
    );
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await runner.query(`DELETE FROM security_splits WHERE id = $1`, [id]);
      const edit = asUser(() =>
        splits.update(userId, securityId, id, { newShares: 9 }),
      );
      const refused = expect(edit).rejects.toBeInstanceOf(NotFoundException);
      await waitingOnALock();
      await runner.commitTransaction();
      await refused;
    } finally {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      await runner.release();
    }
    expect(await dataSource.query(`SELECT id FROM security_splits`)).toEqual(
      [],
    );
  });
});
