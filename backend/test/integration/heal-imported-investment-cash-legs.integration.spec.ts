import { DataSource } from "typeorm";
import { Client } from "pg";
import * as fs from "fs";
import * as path from "path";

import {
  INTEGRATION_TYPEORM_OPTIONS,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { applyRlsPolicies } from "../helpers/rls-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * `heal_imported_investment_cash_legs` (issue #3318), the repair a restore runs
 * for the restoring user and its migration ran once for everyone. The old
 * format itself is held in depth by
 * migration-heal-imported-investment-cash-leg-shape.integration.spec.ts; the
 * cases here are that the function repairs it the same way, the doubled entry
 * an edit of the old format leaves, each reason an entry is left alone, and the
 * tables and triggers added since that migration.
 */
describe("heal_imported_investment_cash_legs (integration, issue #3318)", () => {
  let dataSource: DataSource;
  let userId: string;
  let cashId: string;
  let brokerageId: string;

  const DATE = "2026-08-14";
  const MIGRATION = path.join(
    __dirname,
    "../../../database/migrations",
    "20261226235838_heal_restored_investment_cash_legs.sql",
  );

  const seedAccounts = async (owner: string) => {
    const make = async (name: string) =>
      (
        await createTestAccount(dataSource, owner, {
          name,
          accountType: "INVESTMENT",
          currencyCode: "CAD",
        })
      ).id;
    const cash = await make("Brokerage - Cash");
    const brokerage = await make("Brokerage");
    await dataSource.query(
      `UPDATE accounts SET
         account_sub_type = CASE id WHEN $1::uuid THEN 'INVESTMENT_CASH'
                                    ELSE 'INVESTMENT_BROKERAGE' END,
         linked_account_id = CASE id WHEN $1::uuid THEN $2::uuid
                                     ELSE $1::uuid END
       WHERE id IN ($1, $2)`,
      [cash, brokerage],
    );
    return { cash, brokerage };
  };

  const insertTransaction = async (
    accountId: string,
    amount: number,
    status: string,
    options: { date?: string; isTransfer?: boolean; owner?: string } = {},
  ): Promise<string> => {
    const [{ id }] = (await dataSource.query(
      `INSERT INTO transactions
         (user_id, account_id, transaction_date, amount, currency_code,
          status, is_transfer)
       VALUES ($1, $2, $3, $4, 'CAD', $5, $6) RETURNING id`,
      [
        options.owner ?? userId,
        accountId,
        options.date ?? DATE,
        amount,
        status,
        options.isTransfer ?? true,
      ],
    )) as { id: string }[];
    return id;
  };

  /** An entry naming `named`, which `other` is linked with both ways. */
  const seedPair = async (
    named: { accountId: string; amount: number; status?: string },
    other: { accountId: string; amount: number; status?: string },
    options: {
      trade?: string;
      date?: string;
      owner?: string;
      brokerage?: string;
    } = {},
  ) => {
    const { trade = "UNRECONCILED", date = DATE, owner = userId } = options;
    const add = (row: typeof named) =>
      insertTransaction(row.accountId, row.amount, row.status ?? trade, {
        date,
        owner,
      });
    const namedId = await add(named);
    const otherId = await add(other);
    await dataSource.query(
      `UPDATE transactions SET linked_transaction_id =
         CASE id WHEN $1::uuid THEN $2::uuid ELSE $1::uuid END
       WHERE id IN ($1, $2)`,
      [namedId, otherId],
    );
    const [{ id: tradeId }] = (await dataSource.query(
      `INSERT INTO investment_transactions
         (user_id, account_id, transaction_id, action, transaction_date,
          total_amount, status)
       VALUES ($1, $2, $3, 'INTEREST', $4, $5, $6) RETURNING id`,
      [
        owner,
        options.brokerage ?? brokerageId,
        namedId,
        date,
        Math.abs(named.amount),
        trade,
      ],
    )) as { id: string }[];
    return { tradeId, namedId, otherId };
  };

  /** As the importer wrote it before #2436. */
  const seedOldFormat = (
    status: { named?: string; other?: string; trade?: string } = {},
  ) =>
    seedPair(
      { accountId: brokerageId, amount: -100, status: status.named },
      { accountId: cashId, amount: 100, status: status.other },
      { trade: status.trade },
    );

  /** After an edit moved the brokerage-side row beside the cash row. */
  const seedDoubled = (
    status: { named?: string; other?: string; trade?: string } = {},
    amounts = { named: 100, other: 100 },
    date = DATE,
  ) =>
    seedPair(
      { accountId: cashId, amount: amounts.named, status: status.named },
      { accountId: cashId, amount: amounts.other, status: status.other },
      { trade: status.trade, date },
    );

  const heal = async (user: string | null = userId) =>
    (await dataSource.query(
      `SELECT investment_id, outcome
         FROM heal_imported_investment_cash_legs($1::uuid)`,
      [user],
    )) as { investment_id: string; outcome: string }[];

  const transactionOf = async (id: string) =>
    (
      (await dataSource.query(
        `SELECT account_id, is_transfer, linked_transaction_id, status,
                category_id, amount::float AS amount
           FROM transactions WHERE id = $1`,
        [id],
      )) as Record<string, unknown>[]
    )[0];

  const cashLegOf = async (tradeId: string) =>
    (
      (await dataSource.query(
        "SELECT transaction_id FROM investment_transactions WHERE id = $1",
        [tradeId],
      )) as { transaction_id: string | null }[]
    )[0].transaction_id;

  const setBalances = (cash: number, brokerage: number) =>
    dataSource.query(
      `UPDATE accounts SET current_balance =
         CASE id WHEN $1::uuid THEN $3::numeric ELSE $4::numeric END
       WHERE id IN ($1, $2)`,
      [cashId, brokerageId, cash, brokerage],
    );

  const balances = async () => {
    const rows = (await dataSource.query(
      "SELECT id, current_balance::float AS balance FROM accounts WHERE id = ANY($1::uuid[])",
      [[cashId, brokerageId]],
    )) as { id: string; balance: number }[];
    const of = (id: string) => rows.find((r) => r.id === id)?.balance;
    return { cash: of(cashId), brokerage: of(brokerageId) };
  };

  beforeAll(async () => {
    dataSource = new DataSource(INTEGRATION_TYPEORM_OPTIONS as never);
    await dataSource.initialize();
    await applyRlsPolicies(dataSource);
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "deleted_transactions",
      "deliveries",
      "monthly_account_balances",
      "transaction_attachments",
      "transaction_tags",
      "tags",
      "investment_transactions",
      "transaction_splits",
      "transactions",
      "payees",
      "categories",
      "accounts",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('CAD', 'Canadian Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(dataSource)).id;
    const pair = await seedAccounts(userId);
    cashId = pair.cash;
    brokerageId = pair.brokerage;
  });

  it("points an entry in the old format at its cash row and removes the brokerage-side one, once", async () => {
    const { tradeId, namedId, otherId } = await seedOldFormat();
    await setBalances(100, -100);

    expect(await heal()).toEqual([
      { investment_id: tradeId, outcome: "repaired" },
    ]);

    expect(await cashLegOf(tradeId)).toBe(otherId);
    expect(await transactionOf(namedId)).toBeUndefined();
    expect(await transactionOf(otherId)).toMatchObject({
      is_transfer: false,
      linked_transaction_id: null,
      status: "UNRECONCILED",
      amount: 100,
    });
    expect(await balances()).toEqual({ cash: 100, brokerage: 0 });
    // The audit lists it as replaced, not as a deletion of the person's.
    expect(
      await dataSource.query(
        "SELECT transaction_id, superseded_by FROM deleted_transactions",
      ),
    ).toEqual([{ transaction_id: namedId, superseded_by: otherId }]);

    expect(await heal()).toEqual([]);
    expect(await balances()).toEqual({ cash: 100, brokerage: 0 });
  });

  it("keeps the row a doubled entry names, removes the original and takes its amount off the cash account", async () => {
    // The edit changed the amount from 90 to 100: the kept row holds it.
    const { tradeId, namedId, otherId } = await seedDoubled(
      {},
      { named: 100, other: 90 },
    );
    await setBalances(190, 0);
    const [{ id: tagId }] = (await dataSource.query(
      "INSERT INTO tags (user_id, name) VALUES ($1, 'Taxable') RETURNING id",
      [userId],
    )) as { id: string }[];
    await dataSource.query(
      "INSERT INTO transaction_tags (transaction_id, tag_id) VALUES ($1, $2)",
      [otherId, tagId],
    );
    await dataSource.query(
      `INSERT INTO monthly_account_balances (user_id, account_id, month, balance)
       VALUES ($1, $2, '2026-08-01', 190), ($1, $3, '2026-08-01', 0)`,
      [userId, cashId, brokerageId],
    );

    expect(await heal()).toEqual([
      { investment_id: tradeId, outcome: "repaired" },
    ]);

    expect(await cashLegOf(tradeId)).toBe(namedId);
    expect(await transactionOf(otherId)).toBeUndefined();
    expect(await transactionOf(namedId)).toMatchObject({
      account_id: cashId,
      is_transfer: false,
      linked_transaction_id: null,
      amount: 100,
    });
    expect(await balances()).toEqual({ cash: 100, brokerage: 0 });
    expect(
      await dataSource.query("SELECT transaction_id FROM transaction_tags"),
    ).toEqual([{ transaction_id: namedId }]);
    expect(
      await dataSource.query("SELECT account_id FROM monthly_account_balances"),
    ).toEqual([{ account_id: brokerageId }]);
    expect(await heal()).toEqual([]);
  });

  it("takes nothing off for a doubled original that is VOID or in the future", async () => {
    await seedDoubled({ other: "VOID" });
    await seedDoubled({}, undefined, "2999-01-01");
    await setBalances(100, 0);

    expect((await heal()).map((r) => r.outcome)).toEqual([
      "repaired",
      "repaired",
    ]);
    expect(await balances()).toEqual({ cash: 100, brokerage: 0 });
  });

  it("voids the active cash row of a VOID trade in the old format", async () => {
    const { otherId } = await seedOldFormat({
      trade: "VOID",
      named: "VOID",
      other: "CLEARED",
    });
    await setBalances(100, 0);

    expect((await heal()).map((r) => r.outcome)).toEqual(["repaired"]);
    expect(await transactionOf(otherId)).toMatchObject({ status: "VOID" });
    expect(await balances()).toEqual({ cash: 0, brokerage: 0 });
  });

  it("drops a Transfer category, which the row may no longer hold, and keeps any other", async () => {
    const category = async (name: string, type: string) =>
      (
        (await dataSource.query(
          `INSERT INTO categories (user_id, name, category_type)
           VALUES ($1, $2, $3) RETURNING id`,
          [userId, name, type],
        )) as { id: string }[]
      )[0].id;
    const between = await category("Between accounts", "transfer");
    const fees = await category("Fees", "expense");
    const first = await seedOldFormat();
    const second = await seedDoubled();
    const setCategory = (id: string, categoryId: string) =>
      dataSource.query(
        "UPDATE transactions SET category_id = $2 WHERE id = $1",
        [id, categoryId],
      );
    await setCategory(first.otherId, between);
    await setCategory(second.namedId, fees);

    expect((await heal()).map((r) => r.outcome)).toEqual([
      "repaired",
      "repaired",
    ]);
    expect(await transactionOf(first.otherId)).toMatchObject({
      category_id: null,
    });
    expect(await transactionOf(second.namedId)).toMatchObject({
      category_id: fees,
    });
  });

  it("carries over what the person set on the original of a doubled entry, and gives the trade its Income category", async () => {
    const { tradeId, namedId, otherId } = await seedDoubled();
    const [{ id: interest }] = (await dataSource.query(
      `INSERT INTO categories (user_id, name, category_type)
       VALUES ($1, 'Interest', 'income') RETURNING id`,
      [userId],
    )) as { id: string }[];
    const [{ id: payee }] = (await dataSource.query(
      "INSERT INTO payees (user_id, name) VALUES ($1, 'Broker Inc') RETURNING id",
      [userId],
    )) as { id: string }[];
    await dataSource.query(
      `UPDATE transactions SET category_id = $2, payee_id = $3,
              reference_number = 'R-1', external_id = 'ext-1'
        WHERE id = $1`,
      [otherId, interest, payee],
    );

    expect((await heal()).map((r) => r.outcome)).toEqual(["repaired"]);

    expect(
      await dataSource.query(
        `SELECT t.id, t.category_id, t.payee_id, t.reference_number,
                t.external_id, it.income_category_id
           FROM investment_transactions it
           JOIN transactions t ON t.id = it.transaction_id
          WHERE it.id = $1`,
        [tradeId],
      ),
    ).toEqual([
      {
        id: namedId,
        category_id: null,
        payee_id: payee,
        reference_number: "R-1",
        external_id: "ext-1",
        income_category_id: interest,
      },
    ]);
  });

  const seedFunded = async (amounts: { named: number; other: number }) => {
    const { id: funding } = await createTestAccount(dataSource, userId, {
      name: "Chequing",
      accountType: "CHEQUING",
      currencyCode: "CAD",
    });
    const seeded = await seedPair(
      { accountId: funding, amount: amounts.named },
      { accountId: cashId, amount: amounts.other },
    );
    await dataSource.query(
      "UPDATE investment_transactions SET funding_account_id = $2 WHERE id = $1",
      [seeded.tradeId, funding],
    );
    return { ...seeded, funding };
  };

  it("repairs a doubled entry whose edit moved the cash to a funding account", async () => {
    const { tradeId, namedId, otherId, funding } = await seedFunded({
      named: -100,
      other: -100,
    });
    await setBalances(-100, 0);

    expect(await heal()).toEqual([
      { investment_id: tradeId, outcome: "repaired" },
    ]);
    expect(await cashLegOf(tradeId)).toBe(namedId);
    expect(await transactionOf(otherId)).toBeUndefined();
    expect(await transactionOf(namedId)).toMatchObject({
      account_id: funding,
      is_transfer: false,
      linked_transaction_id: null,
      amount: -100,
    });
    const [{ balance }] = (await dataSource.query(
      "SELECT current_balance::float AS balance FROM accounts WHERE id = $1",
      [cashId],
    )) as { balance: number }[];
    expect(balance).toBe(0);
  });

  it("repairs a doubled entry whose edit moved the trade to another brokerage", async () => {
    const second = await seedAccounts(userId);
    const { tradeId, namedId, otherId } = await seedPair(
      { accountId: second.cash, amount: 100 },
      { accountId: cashId, amount: 100 },
      { brokerage: second.brokerage },
    );

    expect(await heal()).toEqual([
      { investment_id: tradeId, outcome: "repaired" },
    ]);
    expect(await transactionOf(otherId)).toBeUndefined();
    expect(await transactionOf(namedId)).toMatchObject({
      account_id: second.cash,
      linked_transaction_id: null,
    });
  });

  /** The edit wrote the cash at 1; the original was converted at 1.37. */
  const seedDoubledAtOne = async (securityCurrency: string) => {
    const seeded = await seedDoubled({}, { named: 100, other: 137 });
    await dataSource.query(
      "UPDATE transactions SET exchange_rate = 1.37 WHERE id = $1",
      [seeded.otherId],
    );
    const [{ id: security }] = (await dataSource.query(
      `INSERT INTO securities (user_id, symbol, name, currency_code)
       VALUES ($1, 'ACME', 'Acme', $2) RETURNING id`,
      [userId, securityCurrency],
    )) as { id: string }[];
    await dataSource.query(
      "UPDATE investment_transactions SET security_id = $2 WHERE id = $1",
      [seeded.tradeId, security],
    );
    await setBalances(237, 0);
    return seeded;
  };

  it("repairs a doubled entry at a rate of 1 when its security is in the cash account's currency", async () => {
    const { tradeId, namedId, otherId } = await seedDoubledAtOne("CAD");

    expect(await heal()).toEqual([
      { investment_id: tradeId, outcome: "repaired" },
    ]);
    expect(await cashLegOf(tradeId)).toBe(namedId);
    expect(await transactionOf(otherId)).toBeUndefined();
    expect(await balances()).toEqual({ cash: 100, brokerage: 0 });
  });

  it("leaves a doubled entry at a rate of 1 when its security is in another currency", async () => {
    const { tradeId, otherId } = await seedDoubledAtOne("USD");

    expect(await heal()).toEqual([{ investment_id: tradeId, outcome: "rate" }]);
    expect(await transactionOf(otherId)).toBeDefined();
    expect(await balances()).toEqual({ cash: 237, brokerage: 0 });
  });

  it("leaves a doubled entry whose cash went unconverted into a third currency", async () => {
    const { tradeId, namedId, otherId } = await seedFunded({
      named: -100,
      other: -137,
    });
    await dataSource.query(
      `UPDATE transactions SET
         currency_code = CASE id WHEN $1::uuid THEN 'EUR' ELSE currency_code END,
         exchange_rate = CASE id WHEN $1::uuid THEN 1 ELSE 1.37 END
       WHERE id IN ($1, $2)`,
      [namedId, otherId],
    );

    expect(await heal()).toEqual([{ investment_id: tradeId, outcome: "rate" }]);
    expect(await transactionOf(otherId)).toBeDefined();
  });

  it("leaves a real transfer between the funding and the cash account", async () => {
    const { namedId, otherId } = await seedFunded({ named: -100, other: 100 });

    expect(await heal()).toEqual([]);
    expect(await transactionOf(namedId)).toMatchObject({
      linked_transaction_id: otherId,
    });
  });

  it("does not carry an external id into another account, where it may be taken", async () => {
    const { otherId, namedId } = await seedOldFormat();
    const taken = await insertTransaction(cashId, 5, "UNRECONCILED", {
      isTransfer: false,
    });
    await dataSource.query(
      "UPDATE transactions SET external_id = 'ofx:1001' WHERE id IN ($1, $2)",
      [namedId, taken],
    );

    expect((await heal()).map((r) => r.outcome)).toEqual(["repaired"]);
    expect(
      await dataSource.query(
        "SELECT external_id FROM transactions WHERE id = $1",
        [otherId],
      ),
    ).toEqual([{ external_id: null }]);
  });

  const attach = (id: string) =>
    dataSource.query(
      `INSERT INTO transaction_attachments
         (user_id, transaction_id, filename, content_type, byte_size, sha256,
          storage_key)
       VALUES ($1, $2, 'slip.pdf', 'application/pdf', 1, repeat('0', 64), 'k')`,
      [userId, id],
    );
  const deliver = (id: string) =>
    dataSource.query(
      `INSERT INTO deliveries (user_id, transaction_id, status, status_at)
       VALUES ($1, $2, 'in_transit', now())`,
      [userId, id],
    );

  it.each<
    [
      string,
      string,
      () => Promise<{ tradeId: string; namedId: string; otherId: string }>,
    ]
  >([
    [
      "an attachment on the brokerage-side row",
      "attached",
      async () => {
        const seeded = await seedOldFormat();
        await attach(seeded.namedId);
        return seeded;
      },
    ],
    [
      "an attachment on the original cash row of a doubled entry",
      "attached",
      async () => {
        const seeded = await seedDoubled();
        await attach(seeded.otherId);
        return seeded;
      },
    ],
    [
      "a delivery on the original cash row of a doubled entry",
      "attached",
      async () => {
        const seeded = await seedDoubled();
        await deliver(seeded.otherId);
        return seeded;
      },
    ],
    [
      "a reconciled original cash row in a doubled entry",
      "reconciled",
      () => seedDoubled({ other: "RECONCILED" }),
    ],
    [
      "a doubled entry whose edit wrote the cash at a rate of 1",
      "rate",
      async () => {
        const seeded = await seedDoubled({}, { named: 100, other: 137 });
        await dataSource.query(
          "UPDATE transactions SET exchange_rate = 1.37 WHERE id = $1",
          [seeded.otherId],
        );
        return seeded;
      },
    ],
    [
      "a VOID trade over a reconciled cash row",
      "reconciled",
      () =>
        seedOldFormat({ trade: "VOID", named: "VOID", other: "RECONCILED" }),
    ],
    [
      "an active trade over a VOID cash row",
      "void",
      () => seedOldFormat({ named: "VOID", other: "VOID" }),
    ],
    [
      "a VOID trade over an active row in a doubled entry",
      "void",
      () => seedDoubled({ trade: "VOID", named: "CLEARED", other: "CLEARED" }),
    ],
  ])("leaves %s alone and answers %s", async (_label, outcome, seed) => {
    const { tradeId, namedId, otherId } = await seed();
    await setBalances(200, -7);
    const before = [await transactionOf(namedId), await transactionOf(otherId)];

    expect(await heal()).toEqual([{ investment_id: tradeId, outcome }]);

    expect(await cashLegOf(tradeId)).toBe(namedId);
    expect([
      await transactionOf(namedId),
      await transactionOf(otherId),
    ]).toEqual(before);
    expect(await balances()).toEqual({ cash: 200, brokerage: -7 });
  });

  it("matches neither a native cash row nor a real transfer an entry names", async () => {
    const chequing = (
      await createTestAccount(dataSource, userId, {
        name: "Chequing",
        currencyCode: "CAD",
      })
    ).id;
    const plain = await insertTransaction(cashId, 100, "UNRECONCILED", {
      isTransfer: false,
    });
    await dataSource.query(
      `INSERT INTO investment_transactions
         (user_id, account_id, transaction_id, action, transaction_date,
          total_amount, status)
       VALUES ($1, $2, $3, 'INTEREST', $4, 100, 'UNRECONCILED')`,
      [userId, brokerageId, plain, DATE],
    );
    // Two accounts, neither of them the brokerage: a transfer of the person's.
    await seedPair(
      { accountId: cashId, amount: 50 },
      { accountId: chequing, amount: -50 },
    );
    // The brokerage and an account that is not its linked cash account.
    await seedPair(
      { accountId: brokerageId, amount: 25 },
      { accountId: chequing, amount: -25 },
    );

    expect(await heal()).toEqual([]);
  });

  it("repairs one user's entries for a user, and everyone's in the migration, which names what it leaves", async () => {
    const other = (
      await createTestUserDirect(dataSource, { email: "other@example.com" })
    ).id;
    const theirs = await seedAccounts(other);
    const theirEntry = await seedPair(
      { accountId: theirs.brokerage, amount: -100 },
      { accountId: theirs.cash, amount: 100 },
      { owner: other, brokerage: theirs.brokerage },
    );
    const left = await seedDoubled({ other: "RECONCILED" });

    expect(await heal()).toEqual([
      { investment_id: left.tradeId, outcome: "reconciled" },
    ]);
    expect(await cashLegOf(theirEntry.tradeId)).toBe(theirEntry.namedId);

    const client = new Client({
      host: process.env.DATABASE_HOST || "localhost",
      port: parseInt(process.env.DATABASE_PORT || "5432", 10),
      user: process.env.DATABASE_USER || "monize_user",
      password: process.env.DATABASE_PASSWORD || "monize_password",
      database: process.env.DATABASE_NAME || "monize_test",
    });
    const notices: string[] = [];
    client.on("notice", (n) => notices.push(n.message ?? ""));
    await client.connect();
    try {
      await client.query(fs.readFileSync(MIGRATION, "utf8"));
    } finally {
      await client.end();
    }

    expect(notices).toEqual([
      expect.stringContaining("repaired the cash side of 1 imported"),
      expect.stringContaining(`reconciled ${left.tradeId}`),
    ]);
    expect(await cashLegOf(theirEntry.tradeId)).toBe(theirEntry.otherId);
  });
});
