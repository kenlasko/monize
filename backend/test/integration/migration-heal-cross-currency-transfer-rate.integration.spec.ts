import { DataSource } from "typeorm";
import * as fs from "fs";
import * as path from "path";

import { roundFxRate } from "@/common/fx-entry.util";
import {
  INTEGRATION_TYPEORM_OPTIONS,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { applyRlsPolicies } from "../helpers/rls-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * The issue #2708 heal over the rows the Money importer left at exchange_rate 1
 * on both legs of a cross-currency transfer, and on the counterpart of a split's
 * transfer line. The expected rate is roundFxRate(received / sent), the code
 * createTransfer and the importer's withTransferRates use. The migration is
 * read from disk and run against a real database.
 */
describe("migration 20261206175624 heals a cross-currency transfer's rate", () => {
  let dataSource: DataSource;
  let userId: string;
  let usdId: string;
  let gbpId: string;
  let usd2Id: string;

  const MIGRATION = path.join(
    __dirname,
    "../../../database/migrations/20261206175624_heal_cross_currency_transfer_rate.sql",
  );

  const applyMigration = () =>
    dataSource.query(fs.readFileSync(MIGRATION, "utf8"));

  const seed = async (row: {
    accountId: string;
    currency: string;
    amount: number;
    rate?: number;
    isTransfer?: boolean;
    provisional?: boolean;
  }): Promise<string> => {
    const [{ id }] = (await dataSource.query(
      `INSERT INTO transactions
         (user_id, account_id, transaction_date, amount, currency_code,
          exchange_rate, is_transfer, amount_is_provisional)
       VALUES ($1, $2, '2026-08-14', $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        userId,
        row.accountId,
        row.amount,
        row.currency,
        row.rate ?? 1,
        row.isTransfer ?? true,
        row.provisional ?? false,
      ],
    )) as { id: string }[];
    return id;
  };

  const link = (a: string, b: string) =>
    dataSource.query(
      `UPDATE transactions SET linked_transaction_id = CASE id
         WHEN $1::uuid THEN $2::uuid ELSE $1::uuid END
       WHERE id IN ($1, $2)`,
      [a, b],
    );

  /** A pair as the importer wrote it: sending leg first, receiving second. */
  const pair = async (opts: {
    from: string;
    to: string;
    sent: number;
    received: number;
    fromCurrency: string;
    toCurrency: string;
    rates?: [number, number];
    provisional?: boolean;
  }) => {
    const out = await seed({
      accountId: opts.from,
      currency: opts.fromCurrency,
      amount: opts.sent,
      rate: opts.rates?.[0],
    });
    const into = await seed({
      accountId: opts.to,
      currency: opts.toCurrency,
      amount: opts.received,
      rate: opts.rates?.[1],
      provisional: opts.provisional,
    });
    await link(out, into);
    return { out, into };
  };

  const rateOf = async (id: string) => {
    const [row] = (await dataSource.query(
      `SELECT exchange_rate, amount FROM transactions WHERE id = $1`,
      [id],
    )) as { exchange_rate: string; amount: string }[];
    return { rate: Number(row.exchange_rate), amount: Number(row.amount) };
  };

  beforeAll(async () => {
    if (!fs.existsSync(MIGRATION)) {
      throw new Error(`Migration not found at ${MIGRATION}`);
    }
    dataSource = new DataSource(INTEGRATION_TYPEORM_OPTIONS as never);
    await dataSource.initialize();
    await applyRlsPolicies(dataSource);
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.destroy();
    }
  });

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "transaction_splits",
      "transactions",
      "accounts",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places) VALUES
         ('GBP', 'Pound', 'L', 2),
         ('USD', 'US Dollar', '$', 2)
       ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(dataSource)).id;
    usdId = (
      await createTestAccount(dataSource, userId, {
        name: "US",
        currencyCode: "USD",
      })
    ).id;
    usd2Id = (
      await createTestAccount(dataSource, userId, {
        name: "US 2",
        currencyCode: "USD",
      })
    ).id;
    gbpId = (
      await createTestAccount(dataSource, userId, {
        name: "UK",
        currencyCode: "GBP",
      })
    ).id;
  });

  it("gives the receiving leg its rate and leaves the sending leg at 1", async () => {
    const { out, into } = await pair({
      from: usdId,
      to: gbpId,
      sent: -120,
      received: 94.08,
      fromCurrency: "USD",
      toCurrency: "GBP",
    });

    await applyMigration();

    expect(await rateOf(into)).toEqual({
      rate: roundFxRate(94.08 / 120),
      amount: 94.08,
    });
    expect((await rateOf(into)).rate).toBe(0.784);
    expect(await rateOf(out)).toEqual({ rate: 1, amount: -120 });
  });

  it("leaves a same-currency pair at 1", async () => {
    const { out, into } = await pair({
      from: usdId,
      to: usd2Id,
      sent: -120,
      received: 120,
      fromCurrency: "USD",
      toCurrency: "USD",
    });

    await applyMigration();

    expect((await rateOf(out)).rate).toBe(1);
    expect((await rateOf(into)).rate).toBe(1);
  });

  it("leaves a pair that already holds a real rate", async () => {
    const { out, into } = await pair({
      from: usdId,
      to: gbpId,
      sent: -120,
      received: 94.08,
      fromCurrency: "USD",
      toCurrency: "GBP",
      rates: [1, 0.79],
    });

    await applyMigration();

    expect((await rateOf(out)).rate).toBe(1);
    expect((await rateOf(into)).rate).toBe(0.79);
  });

  it("leaves a pair with a provisional leg", async () => {
    const { into } = await pair({
      from: usdId,
      to: gbpId,
      sent: -120,
      received: 94.08,
      fromCurrency: "USD",
      toCurrency: "GBP",
      provisional: true,
    });

    await applyMigration();

    expect((await rateOf(into)).rate).toBe(1);
  });

  it("leaves a pair with a zero side or a derived rate of 1", async () => {
    const zero = await pair({
      from: usdId,
      to: gbpId,
      sent: -120,
      received: 0,
      fromCurrency: "USD",
      toCurrency: "GBP",
    });
    const par = await pair({
      from: usdId,
      to: gbpId,
      sent: -100,
      received: 100,
      fromCurrency: "USD",
      toCurrency: "GBP",
    });

    await applyMigration();

    expect((await rateOf(zero.into)).rate).toBe(1);
    expect((await rateOf(par.into)).rate).toBe(1);
  });

  it("gives a split transfer line's counterpart the line's rate", async () => {
    const parent = await seed({
      accountId: usdId,
      currency: "USD",
      amount: -100,
      isTransfer: false,
    });
    const counterpart = await seed({
      accountId: gbpId,
      currency: "GBP",
      amount: 78.4,
    });
    await dataSource.query(
      `UPDATE transactions SET linked_transaction_id = $1 WHERE id = $2`,
      [parent, counterpart],
    );
    await dataSource.query(
      `INSERT INTO transaction_splits
         (transaction_id, kind, transfer_account_id, linked_transaction_id, amount)
       VALUES ($1, 'transfer', $2, $3, -100)`,
      [parent, gbpId, counterpart],
    );

    await applyMigration();

    expect(await rateOf(counterpart)).toEqual({ rate: 0.784, amount: 78.4 });
    expect((await rateOf(parent)).rate).toBe(1);
  });

  it("gives an incoming split line's counterpart the line's rate too", async () => {
    const parent = await seed({
      accountId: usdId,
      currency: "USD",
      amount: 100,
      isTransfer: false,
    });
    const counterpart = await seed({
      accountId: gbpId,
      currency: "GBP",
      amount: -78.4,
    });
    await dataSource.query(
      `UPDATE transactions SET linked_transaction_id = $1 WHERE id = $2`,
      [parent, counterpart],
    );
    await dataSource.query(
      `INSERT INTO transaction_splits
         (transaction_id, kind, transfer_account_id, linked_transaction_id, amount)
       VALUES ($1, 'transfer', $2, $3, 100)`,
      [parent, gbpId, counterpart],
    );

    await applyMigration();

    expect(await rateOf(counterpart)).toEqual({ rate: 0.784, amount: -78.4 });
  });

  it("changes nothing on a second pass", async () => {
    const { into } = await pair({
      from: usdId,
      to: gbpId,
      sent: -120,
      received: 94.08,
      fromCurrency: "USD",
      toCurrency: "GBP",
    });

    await applyMigration();
    const read = async () =>
      (
        (await dataSource.query(
          `SELECT updated_at FROM transactions WHERE id = $1`,
          [into],
        )) as { updated_at: Date }[]
      )[0].updated_at;
    const first = await read();
    await applyMigration();

    expect((await rateOf(into)).rate).toBe(0.784);
    // Not touched at all: the trigger would have restamped updated_at.
    expect(await read()).toEqual(first);
  });
});
