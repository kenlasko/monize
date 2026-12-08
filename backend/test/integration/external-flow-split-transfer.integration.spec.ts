import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AccountType } from "@/accounts/entities/account.entity";
import { withScopedDb } from "@/common/db/scoped-db";
import { withUserContext } from "@/common/db/with-context";
import { addDaysYMD, todayYMD } from "@/common/date-utils";
import { loadExternalFlowSubtotals } from "@/securities/external-flow.util";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * INV-REPORT-006 in a portfolio's external flow: a split transfer line is a
 * transfer leg, so the flow reads it as it reads the equivalent whole
 * transfer row. The boundary is the investment cash account; Chequing and
 * Savings are outside it, Brokerage is inside.
 *
 * Before, a split parent counted at its whole amount: a split moving 40 into
 * Brokerage (inside) beside 60 of fees counted all 100 as an outflow, where
 * the equivalent whole transfer counts nothing.
 */
describe("a split transfer line in the external flow (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let userId: string;
  let cashId: string;
  let brokerageId: string;
  let chequingId: string;

  const day = addDaysYMD(todayYMD(), -3);
  const window = {
    afterDate: addDaysYMD(todayYMD(), -30),
    throughDate: todayYMD(),
  };

  beforeAll(async () => {
    module = await createIntegrationModule([]);
    dataSource = module.get(DataSource);
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "investment_transactions",
      "transaction_splits",
      "transactions",
      "accounts",
      "users",
    ]);
    userId = (await createTestUserDirect(dataSource)).id;
    const make = async (name: string, accountType: AccountType) =>
      (await createTestAccount(dataSource, userId, { name, accountType })).id;
    cashId = await make("Brokerage cash", AccountType.INVESTMENT);
    brokerageId = await make("Brokerage", AccountType.INVESTMENT);
    chequingId = await make("Chequing", AccountType.CHEQUING);
  });

  const insertRow = async (
    accountId: string,
    amount: number,
    flags: { isTransfer?: boolean; isSplit?: boolean } = {},
  ): Promise<string> => {
    const [row] = await dataSource.query(
      `INSERT INTO transactions
         (user_id, account_id, transaction_date, amount, currency_code,
          exchange_rate, is_transfer, is_split, status)
       VALUES ($1, $2, $3, $4, 'CAD', 1, $5, $6, 'UNRECONCILED')
       RETURNING id`,
      [
        userId,
        accountId,
        day,
        amount,
        flags.isTransfer ?? false,
        flags.isSplit ?? false,
      ],
    );
    return row.id as string;
  };

  const link = (id: string, linkedId: string) =>
    dataSource.query(
      `UPDATE transactions SET linked_transaction_id = $2 WHERE id = $1`,
      [id, linkedId],
    );

  /** A whole transfer of `amount` from one account to another. */
  const wholeTransfer = async (from: string, to: string, amount: number) => {
    const out = await insertRow(from, -amount, { isTransfer: true });
    const into = await insertRow(to, amount, { isTransfer: true });
    await link(out, into);
    await link(into, out);
  };

  /**
   * A split on `from` of `-(amount + other)`: a transfer line of `-amount` to
   * `to` (its counterpart a whole row there) and, when `other` is set, a
   * category line of `-other`.
   */
  const splitTransfer = async (
    from: string,
    to: string,
    amount: number,
    other = 0,
  ) => {
    const parent = await insertRow(from, -(amount + other), { isSplit: true });
    const counterpart = await insertRow(to, amount, { isTransfer: true });
    await link(counterpart, parent);
    await dataSource.query(
      `INSERT INTO transaction_splits
         (transaction_id, amount, kind, transfer_account_id, linked_transaction_id)
       VALUES ($1, $2, 'transfer', $3, $4)`,
      [parent, -amount, to, counterpart],
    );
    if (other !== 0) {
      await dataSource.query(
        `INSERT INTO transaction_splits (transaction_id, amount, kind)
         VALUES ($1, $2, 'category')`,
        [parent, -other],
      );
    }
  };

  const flow = async (): Promise<number> => {
    const rows = await withUserContext(userId, () =>
      loadExternalFlowSubtotals(
        (sql, params) => withScopedDb(dataSource, (m) => m.query(sql, params)),
        { userId, ...window, accountIds: [cashId, brokerageId] },
      ),
    );
    return rows.reduce((sum, row) => sum + row.amount, 0);
  };

  it("reads an outflow to an outside account the same whole or as a line", async () => {
    await wholeTransfer(cashId, chequingId, 40);
    const whole = await flow();
    await cleanTables(dataSource, ["transaction_splits", "transactions"]);
    await splitTransfer(cashId, chequingId, 40);

    expect(whole).toBe(-40);
    expect(await flow()).toBe(whole);
  });

  it("reads an inflow from an outside account the same whole or as a line", async () => {
    await wholeTransfer(chequingId, cashId, 40);
    const whole = await flow();
    await cleanTables(dataSource, ["transaction_splits", "transactions"]);
    await splitTransfer(chequingId, cashId, 40);

    expect(whole).toBe(40);
    expect(await flow()).toBe(whole);
  });

  it("leaves a line to an account inside the boundary out, as a whole transfer", async () => {
    await wholeTransfer(cashId, brokerageId, 40);
    const whole = await flow();
    await cleanTables(dataSource, ["transaction_splits", "transactions"]);
    await splitTransfer(cashId, brokerageId, 40);

    expect(whole).toBe(0);
    expect(await flow()).toBe(0);
  });

  it("counts a mixed split's category line once and adds no parent beside it", async () => {
    // -100 = 40 to Brokerage (inside, internal) + 60 of fees (a flow, as a
    // whole fee row would be). Before: -100.
    await splitTransfer(cashId, brokerageId, 40, 60);

    expect(await flow()).toBe(-60);
  });

  it("counts a mixed split's outside transfer line and category line each once", async () => {
    await splitTransfer(cashId, chequingId, 40, 60);

    expect(await flow()).toBe(-100);
  });
});
