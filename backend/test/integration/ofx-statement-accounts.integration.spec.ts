import { DataSource } from "typeorm";

import { withUserContext } from "@/common/db/with-context";
import { ImportModule } from "@/import/import.module";
import { ImportService } from "@/import/import.service";

import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";
import { holdLock, raceTwo, waitForLockWaiters } from "../helpers/race";
import { createTestAccount } from "../helpers/test-factories";

/**
 * Each OFX statement goes to the account confirmed for it, and that choice is
 * remembered in the import's own transaction (INV-IMPORT-009,
 * docs/specs/ofx-statement-accounts.md), against a real PostgreSQL enforcing
 * RLS.
 */
describe("OFX statements and their accounts (integration)", () => {
  jest.setTimeout(180000);

  let harness: EnforcedIntegrationHarness;
  let db: DataSource;
  let importer: ImportService;
  let aliceId: string;
  let bobId: string;
  let cadId: string;
  let usdId: string;

  const statement = (account: string, currency: string, amount: string) =>
    `<STMTTRNRS><STMTRS><CURDEF>${currency}<BANKACCTFROM><BANKID>0001<ACCTID>${account}<ACCTTYPE>CHECKING</BANKACCTFROM>` +
    `<BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260105<TRNAMT>${amount}<FITID>1<NAME>Shop</STMTTRN></BANKTRANLIST></STMTRS></STMTTRNRS>`;
  const ofx = (...statements: string[]) =>
    `OFXHEADER:100\n<OFX><BANKMSGSRSV1>${statements.join("")}</BANKMSGSRSV1></OFX>`;
  const CAD = statement("5550001111", "CAD", "-10.00");
  const USD = statement("5550002222", "USD", "-20.00");

  const importOfx = (
    content: string,
    accountId: string,
    options: Record<string, unknown> = {},
    userId = aliceId,
  ) =>
    withUserContext(userId, () =>
      importer.importOfxFile(userId, {
        content,
        accountId,
        categoryMappings: [],
        accountMappings: [],
        ...options,
      }),
    );
  const parse = (content: string, userId = aliceId) =>
    withUserContext(userId, () => importer.parseOfxFile(userId, content));
  const amounts = async (accountId: string): Promise<number[]> =>
    (
      await db.query(
        "SELECT amount FROM transactions WHERE account_id = $1 ORDER BY amount",
        [accountId],
      )
    ).map((row: { amount: string }) => Number(row.amount));
  const remembered = (): Promise<Array<Record<string, unknown>>> =>
    db.query("SELECT * FROM import_source_accounts ORDER BY created_at");

  beforeAll(async () => {
    // The key the bank account's identity is hashed under comes from it.
    process.env.JWT_SECRET ??= "integration-test-secret";
    harness = await createEnforcedIntegrationModule([ImportModule]);
    db = harness.owner;
    importer = harness.module.get(ImportService);
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "import_source_accounts",
      "action_history",
      "transaction_splits",
      "transactions",
      "monthly_account_balances",
      "accounts",
      "categories",
      "payees",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2), ('CAD', 'Canadian Dollar', '$', 2)
       ON CONFLICT DO NOTHING`,
    );
    aliceId = (await createTestUserDirect(db, { firstName: "Alice" })).id;
    bobId = (await createTestUserDirect(db, { firstName: "Bob" })).id;
    const account = async (currencyCode: string) =>
      (
        await createTestAccount(db, aliceId, {
          name: `Chequing ${currencyCode}`,
          currencyCode,
          openingBalance: 100,
          currentBalance: 100,
        })
      ).id;
    cadId = await account("CAD");
    usdId = await account("USD");
  });

  it("puts each statement's rows in its own account, and offers both next time", async () => {
    const content = ofx(CAD, USD);
    await importOfx(content, cadId, {
      statementIndex: 0,
      rememberAccount: true,
    });
    await importOfx(content, usdId, {
      statementIndex: 1,
      rememberAccount: true,
    });

    expect(await amounts(cadId)).toEqual([-10]);
    expect(await amounts(usdId)).toEqual([-20]);

    const next = await parse(content);
    expect(
      next.statements.map(
        ({ sourceKey }) =>
          next.rememberedSources.find((s) => s.sourceKey === sourceKey)
            ?.accountId,
      ),
    ).toEqual([cadId, usdId]);
  });

  it("writes nothing for a file of several statements that does not say which", async () => {
    await expect(importOfx(ofx(CAD, USD), cadId)).rejects.toThrow(
      /2 statements/,
    );
    expect(await amounts(cadId)).toEqual([]);
  });

  it("writes and remembers nothing for a refused currency, and both once confirmed", async () => {
    await expect(
      importOfx(ofx(USD), cadId, { rememberAccount: true }),
    ).rejects.toThrow(/USD.*CAD/);
    expect(await amounts(cadId)).toEqual([]);
    expect(await remembered()).toEqual([]);

    await importOfx(ofx(USD), cadId, {
      rememberAccount: true,
      confirmCurrencyMismatch: true,
    });
    expect(await amounts(cadId)).toEqual([-20]);
    expect(await remembered()).toHaveLength(1);
  });

  it("refuses a second bank account in one account until it is confirmed, then not again", async () => {
    const other = ofx(statement("5550003333", "CAD", "-30.00"));
    await importOfx(ofx(CAD), cadId, { rememberAccount: true });

    await expect(importOfx(other, cadId)).rejects.toThrow(/\*{4} 1111/);
    expect(await amounts(cadId)).toEqual([-10]);

    await importOfx(other, cadId, {
      confirmSharedAccount: true,
      rememberAccount: true,
    });
    expect((await importOfx(other, cadId)).skipped).toBe(1);
  });

  it("lets one of two bank accounts imported at once into an account through, and asks of the other", async () => {
    const other = ofx(statement("5550003333", "CAD", "-30.00"));
    const outcome = await raceTwo(
      db,
      () => importOfx(ofx(CAD), cadId, { rememberAccount: true }),
      () => importOfx(other, cadId, { rememberAccount: true }),
      // Both start before either can touch the account.
      {
        gate: {
          sql: "SELECT id FROM accounts WHERE id = $1 FOR UPDATE",
          params: [cadId],
        },
      },
    );

    expect(outcome.fulfilled).toBe(1);
    expect(String(outcome.reasons[0])).toMatch(/already go to/);
    expect(await amounts(cadId)).toHaveLength(1);
    expect(await remembered()).toHaveLength(1);
  });

  describe("an account whose currency changes while the import waits for it", () => {
    const importDuringChange = async (content: string) => {
      const change = await holdLock(
        db,
        "UPDATE accounts SET currency_code = 'USD' WHERE id = $1",
        [cadId],
      );
      const importing = importOfx(content, cadId);
      importing.catch(() => undefined);
      await waitForLockWaiters(db, 1, { blockedBy: change });
      await change.release();
      return importing;
    };

    it("refuses the statement that matched the old currency", async () => {
      await expect(importDuringChange(ofx(CAD))).rejects.toThrow(/CAD.*USD/);
      expect(await amounts(cadId)).toEqual([]);
    });

    it("writes the statement that matches the new one in it", async () => {
      await importDuringChange(ofx(USD));
      const rows = await db.query(
        "SELECT currency_code FROM transactions WHERE account_id = $1",
        [cadId],
      );
      expect(rows).toEqual([{ currency_code: "USD" }]);
    });
  });

  it("remembers a statement whose rows were all imported before, and follows a correction", async () => {
    await importOfx(ofx(CAD), cadId);
    expect(await remembered()).toEqual([]);

    const again = await importOfx(ofx(CAD), cadId, { rememberAccount: true });
    expect(again).toMatchObject({ imported: 0, skipped: 1 });
    expect((await remembered()).map((r) => r.account_id)).toEqual([cadId]);

    await importOfx(ofx(CAD), usdId, {
      confirmCurrencyMismatch: true,
      rememberAccount: true,
    });
    expect((await remembered()).map((r) => r.account_id)).toEqual([usdId]);
  });

  it("stores the last four characters and never the account number", async () => {
    await importOfx(ofx(CAD), cadId, { rememberAccount: true });
    const [row] = await remembered();
    expect(row.account_masked).toBe("**** 1111");
    expect(JSON.stringify(row)).not.toContain("5550001111");
  });

  it("keeps one user's remembered accounts from another", async () => {
    await importOfx(ofx(CAD), cadId, { rememberAccount: true });
    const [{ id }] = await remembered();

    expect((await parse(ofx(CAD), bobId)).rememberedSources).toEqual([]);
    await expect(
      withUserContext(bobId, () =>
        importer.forgetSourceAccount(bobId, id as string),
      ),
    ).rejects.toThrow(/not found/);
    expect(await remembered()).toHaveLength(1);
  });

  it("reads a bank account remembered under a replaced secret as unknown, not as another one", async () => {
    await importOfx(ofx(CAD), cadId, { rememberAccount: true });
    // What the row is once JWT_SECRET is another: a hash and a key of the past.
    await db.query(
      "UPDATE import_source_accounts SET key_id = 'old', identity_hash = 'old'",
    );
    expect((await parse(ofx(CAD))).rememberedSources).toEqual([]);
    await importOfx(ofx(CAD), cadId, { rememberAccount: true });
    expect(await remembered()).toHaveLength(1);
    expect((await parse(ofx(CAD))).rememberedSources).toHaveLength(1);
  });

  it("goes with the account it names", async () => {
    // An account no import touched: a net worth recompute an import dispatched
    // could write a balance row for it while it is being deleted.
    await db.query(
      `INSERT INTO import_source_accounts (user_id, key_id, identity_hash, account_masked, account_id)
       VALUES ($1, 'key', 'hash', '**** 1111', $2)`,
      [aliceId, cadId],
    );
    await db.query("DELETE FROM accounts WHERE id = $1", [cadId]);
    expect(await remembered()).toEqual([]);
  });

  it("says a remembered account is closed, and forgets it when asked", async () => {
    await importOfx(ofx(CAD), cadId, { rememberAccount: true });
    await db.query("UPDATE accounts SET is_closed = true WHERE id = $1", [
      cadId,
    ]);
    const { rememberedSources } = await parse(ofx(CAD));
    expect(rememberedSources).toEqual([
      expect.objectContaining({
        status: "closed",
        accountName: "Chequing CAD",
      }),
    ]);

    await withUserContext(aliceId, () =>
      importer.forgetSourceAccount(aliceId, rememberedSources[0].id),
    );
    expect(await remembered()).toEqual([]);
  });
});
