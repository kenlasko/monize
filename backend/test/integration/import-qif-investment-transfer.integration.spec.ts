import { DataSource } from "typeorm";
import { withUserContext } from "@/common/db/with-context";
import { ExchangeRateService } from "@/currencies/exchange-rate.service";
import { ImportResultDto } from "@/import/dto/import.dto";
import { ImportModule } from "@/import/import.module";
import { ImportService } from "@/import/import.service";
import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";
import { holdLock, waitForLockWaiters } from "../helpers/race";

/**
 * A cash transfer between two investment accounts in different currencies
 * (issue #3302). Each account's XOut or XIn row states its own amount, so the
 * transfer is recorded once, at those two amounts, whether one file carries
 * both accounts or each comes in its own, in any order. The market rate is
 * only an estimate for a side no file has stated yet, and a row that could
 * belong to several recorded transfers is refused rather than guessed.
 */
describe("QIF investment transfers across currencies (integration)", () => {
  jest.setTimeout(180000);

  type Code = "CAD" | "USD";
  interface Leg {
    id: string;
    code: Code;
    amount: number;
    estimated: boolean;
    rate: number;
    status: string;
    is_transfer: boolean;
    linked_id: string | null;
    description: string | null;
  }

  let harness: EnforcedIntegrationHarness;
  let db: DataSource;
  let importer: ImportService;
  let userId: string;
  const cash = {} as Record<Code, string>;
  const brokerage = {} as Record<Code, string>;

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([ImportModule]);
    db = harness.owner;
    importer = harness.module.get(ImportService);
    // Stay inside the database: a missing rate must read as missing, not send
    // the import out to a provider.
    const rates = harness.module.get(ExchangeRateService);
    const stored = rates.getRateForDate.bind(rates);
    jest
      .spyOn(rates, "getRateForDate")
      .mockImplementation((from, to, date) =>
        stored(from, to, date, { fetchMissing: false }),
      );
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "action_history",
      "holdings",
      "investment_transactions",
      "transaction_splits",
      "transactions",
      "monthly_account_balances",
      "securities",
      "accounts",
      "payees",
      "exchange_rates",
      "user_preferences",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2), ('CAD', 'Canadian Dollar', '$', 2)
       ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;
    for (const code of ["CAD", "USD"] as const) {
      const insert = async (subType: string, name: string): Promise<string> =>
        (
          await db.query(
            `INSERT INTO accounts (user_id, account_type, account_sub_type,
                                   name, currency_code)
             VALUES ($1, 'INVESTMENT', $2, $3, $4) RETURNING id`,
            [userId, subType, `Example ${code} - ${name}`, code],
          )
        )[0].id;
      cash[code] = await insert("INVESTMENT_CASH", "Cash");
      brokerage[code] = await insert("INVESTMENT_BROKERAGE", "Brokerage");
      await db.query(
        `UPDATE accounts
            SET linked_account_id = CASE id WHEN $1::uuid THEN $2::uuid ELSE $1::uuid END
          WHERE id IN ($1::uuid, $2::uuid)`,
        [cash[code], brokerage[code]],
      );
    }
  });

  /** 0.75 USD per CAD. */
  const storeRate = () =>
    db.query(
      `INSERT INTO exchange_rates (from_currency, to_currency, rate_date, rate, source)
       VALUES ('CAD', 'USD', '2024-02-12'::DATE, 0.75, 'test')`,
    );

  const OTHER: Record<Code, Code> = { CAD: "USD", USD: "CAD" };
  // CAD is always the paying account and USD the receiving one. `mark` is the
  // file's cleared field: `*` cleared, `X` reconciled.
  const rows = (code: Code, amounts: number[], mark = "") =>
    amounts
      .map(
        (amount) =>
          `D2/12'24\nN${code === "CAD" ? "XOut" : "XIn"}\nMfrom the ${code} file\nC${mark}\n` +
          `T${amount}.00\nL[Example ${OTHER[code]}]\n$${amount}.00\n^\n`,
      )
      .join("");

  /** One file holding an account block for each entry, in order. */
  const importBoth = (...blocks: [Code, number[]][]) =>
    importBlocksOf(
      blocks.map(([code, amounts]) => [code, rows(code, amounts)]),
    );
  const importBlocksOf = (blocks: [Code, string][]) =>
    withUserContext(userId, () =>
      importer.importQifMultiAccountFile(userId, {
        content: blocks
          .map(
            ([code, content]) =>
              `!Account\nNExample ${code}\nTInvst\n^\n!Type:Invst\n${content}`,
          )
          .join(""),
        currencyCode: "CAD",
        dateFormat: "MM/DD/YYYY",
      } as never),
    );

  /** One account's own file. */
  const importOne = (code: Code, amounts: number[], mark = "") =>
    importRows(code, rows(code, amounts, mark));
  const importRows = (code: Code, content: string) =>
    withUserContext(userId, () =>
      importer.importQifFile(userId, {
        content: `!Type:Invst\n${content}`,
        accountId: brokerage[code],
        categoryMappings: [],
        accountMappings: [
          {
            originalName: `Example ${OTHER[code]}`,
            accountId: cash[OTHER[code]],
          },
        ],
        dateFormat: "MM/DD/YYYY",
      } as never),
    );

  const legs = (): Promise<Leg[]> =>
    db.query(
      `SELECT id, currency_code AS code, amount::float8 AS amount,
              amount_is_provisional AS estimated,
              exchange_rate::float8 AS rate, status, is_transfer,
              linked_transaction_id AS linked_id, description
         FROM transactions ORDER BY currency_code, abs(amount), id`,
    );
  /** Each transfer once, as "CAD amount -> USD amount", `~` an estimate. */
  const transfers = async (): Promise<string[]> => {
    const all = await legs();
    const byId = new Map(all.map((leg) => [leg.id, leg]));
    const shown = (leg?: Leg) => `${leg?.estimated ? "~" : ""}${leg?.amount}`;
    for (const leg of all) {
      expect(leg.is_transfer).toBe(true);
      expect(byId.get(leg.linked_id ?? "")?.linked_id).toBe(leg.id);
    }
    return all
      .filter((leg) => leg.code === "CAD")
      .map((leg) => `${shown(leg)} -> ${shown(byId.get(leg.linked_id ?? ""))}`);
  };
  const balances = async (): Promise<Record<string, number>> => {
    const found: { code: Code; balance: number }[] = await db.query(
      `SELECT currency_code AS code, current_balance::float8 AS balance
         FROM accounts WHERE account_sub_type = 'INVESTMENT_CASH'`,
    );
    return Object.fromEntries(found.map((a) => [a.code, a.balance]));
  };
  /** The person accepts every estimate as it stands. */
  const confirmEstimates = () =>
    db.query(
      `UPDATE transactions SET amount_is_provisional = false
        WHERE amount_is_provisional`,
    );
  const lockReconciled = () =>
    db.query(
      `INSERT INTO user_preferences (user_id, lock_reconciled_transactions)
       VALUES ($1, true)
       ON CONFLICT (user_id) DO UPDATE SET lock_reconciled_transactions = true`,
      [userId],
    );
  /** Nothing moves when `again` imports rows the ledger already holds. */
  const expectNoChange = async (again: () => Promise<ImportResultDto>) => {
    const before = await legs();
    const held = await balances();
    const result = await again();
    expect(result.imported).toBe(0);
    expect(await legs()).toEqual(before);
    expect(await balances()).toEqual(held);
  };

  describe("one file with both accounts", () => {
    const orders: [string, Code, Code][] = [
      ["paying account first", "CAD", "USD"],
      ["receiving account first", "USD", "CAD"],
    ];
    const amounts = { CAD: [100], USD: [73] };

    it.each(orders)(
      "records the transfer once at both stated amounts, without a rate, %s",
      async (_label, first, second) => {
        const file = () =>
          importBoth([first, amounts[first]], [second, amounts[second]]);
        const result = await file();

        expect(result.errors).toBe(0);
        expect(result.imported).toBe(1);
        expect(result.skipped).toBe(1);
        expect(await transfers()).toEqual(["-100 -> 73"]);
        expect(await balances()).toEqual({ CAD: -100, USD: 73 });
        // Each leg is its own account's row: its memo, and the settlement
        // rate the two amounts imply on the receiving one.
        const [cad, usd] = await legs();
        expect([cad.rate, usd.rate]).toEqual([1, 0.73]);
        expect(cad.description).toBe("from the CAD file");
        expect(usd.description).toBe("from the USD file");

        await expectNoChange(file);
      },
    );

    it("keeps two identical transfers apart from one", async () => {
      const file = () => importBoth(["CAD", [100, 100]], ["USD", [73, 73]]);
      await file();

      expect(await transfers()).toEqual(["-100 -> 73", "-100 -> 73"]);
      expect(await balances()).toEqual({ CAD: -200, USD: 146 });
      await expectNoChange(file);
    });

    it("tells different transfers of one day apart by the day's rate", async () => {
      await storeRate();
      const file = () => importBoth(["CAD", [100, 200]], ["USD", [146, 73]]);
      const result = await file();

      expect(result.errors).toBe(0);
      expect(await transfers()).toEqual(["-100 -> 73", "-200 -> 146"]);
      expect(await balances()).toEqual({ CAD: -300, USD: 219 });
      await expectNoChange(file);
    });

    it("estimates only the transfer the other account does not state", async () => {
      await storeRate();
      await importBoth(["CAD", [100, 400]], ["USD", [73]]);

      expect(await transfers()).toEqual(["-100 -> 73", "-400 -> ~300"]);
      expect(await balances()).toEqual({ CAD: -500, USD: 373 });
    });

    it("refuses, and names, the rows it cannot tell apart, counting nothing twice", async () => {
      await storeRate();
      const file = () => importBoth(["CAD", [100, 102]], ["USD", [73, 74]]);
      const result = await file();

      expect(result.imported).toBe(2);
      expect(result.errors).toBe(2);
      expect(result.errorMessages.join("\n")).toContain(
        'The transfer of 73.00 USD from "Example CAD - Cash" to "Example USD - Cash" on 2024-02-12 was not imported',
      );
      expect(await transfers()).toEqual(["-100 -> ~75", "-102 -> ~76.5"]);
      expect(await balances()).toEqual({ CAD: -202, USD: 151.5 });
      await expectNoChange(file);

      // The person states the amounts; the file then has nothing left to add.
      await db.query(
        `UPDATE transactions
            SET amount = CASE amount WHEN 75 THEN 73 ELSE 74 END,
                amount_is_provisional = false
          WHERE amount_is_provisional`,
      );
      const again = await file();
      expect([again.imported, again.errors]).toEqual([0, 0]);
      expect(await transfers()).toEqual(["-100 -> 73", "-102 -> 74"]);
    });

    it("writes nothing for different transfers of one day when no rate can tell them apart", async () => {
      const result = await importBoth(["CAD", [100, 200]], ["USD", [73, 146]]);

      expect([result.imported, result.errors]).toEqual([0, 4]);
      expect(await legs()).toEqual([]);
      expect(await balances()).toEqual({ CAD: 0, USD: 0 });
    });

    it("does not overwrite, or repeat, a transfer the person has confirmed", async () => {
      await storeRate();
      await importOne("CAD", [100]);
      await confirmEstimates();

      const result = await importBoth(["CAD", [100]], ["USD", [73]]);

      expect([result.imported, result.errors]).toEqual([0, 1]);
      expect(await transfers()).toEqual(["-100 -> 75"]);
      expect(await balances()).toEqual({ CAD: -100, USD: 75 });
    });
  });

  describe("when Quicken writes both sides as XOut, the receiving one negative", () => {
    // USD pays 100 and CAD receives 135: `XOut T100` and `XOut T-135`.
    const xout = (code: Code, amount: number) =>
      `D2/12'24\nNXOut\nT${amount}.00\nL[Example ${OTHER[code]}]\n$${amount}.00\n^\n`;
    const importBlocks = (...blocks: [Code, number][]) =>
      importBlocksOf(
        blocks.map(([code, amount]) => [code, xout(code, amount)]),
      );
    const orders: [string, [Code, number], [Code, number]][] = [
      ["receiving account first", ["CAD", -135], ["USD", 100]],
      ["paying account first", ["USD", 100], ["CAD", -135]],
    ];

    it.each(orders)(
      "records one transfer from one file, without a rate, %s",
      async (_label, first, second) => {
        const file = () => importBlocks(first, second);
        const result = await file();

        expect([result.imported, result.errors]).toEqual([1, 0]);
        expect(await transfers()).toEqual(["135 -> -100"]);
        expect(await balances()).toEqual({ CAD: 135, USD: -100 });
        await expectNoChange(file);
      },
    );

    it.each(orders)(
      "records one transfer from two files, %s",
      async (_label, first, second) => {
        await storeRate();
        const importFirst = () => importRows(first[0], xout(...first));
        const importSecond = () => importRows(second[0], xout(...second));
        await importFirst();
        await importSecond();

        expect(await transfers()).toEqual(["135 -> -100"]);
        expect(await balances()).toEqual({ CAD: 135, USD: -100 });
        await expectNoChange(importFirst);
        await expectNoChange(importSecond);
      },
    );

    it("records one transfer between accounts in one currency", async () => {
      await db.query(
        `UPDATE accounts SET currency_code = 'CAD' WHERE currency_code = 'USD'`,
      );
      const file = () => importBlocks(["CAD", -100], ["USD", 100]);
      const result = await file();

      expect([result.imported, result.skipped]).toEqual([1, 1]);
      const held: { balance: number }[] = await db.query(
        `SELECT current_balance::float8 AS balance FROM accounts
          WHERE account_sub_type = 'INVESTMENT_CASH' ORDER BY name`,
      );
      expect(held.map((account) => account.balance)).toEqual([100, -100]);
      await expectNoChange(file);
    });
  });

  describe("two equal payments received as slightly different amounts", () => {
    it("pairs them from one file: either pairing is the same ledger", async () => {
      await storeRate();
      const file = () => importBoth(["CAD", [100, 100]], ["USD", [73, 74]]);
      const result = await file();

      expect(result.errors).toBe(0);
      expect(await transfers()).toHaveLength(2);
      expect(await balances()).toEqual({ CAD: -200, USD: 147 });
      await expectNoChange(file);
    });

    it("confirms both estimates from the other account's own file", async () => {
      await storeRate();
      await importOne("CAD", [100, 100]);
      const result = await importOne("USD", [73, 74]);

      expect([result.imported, result.errors]).toEqual([2, 0]);
      expect(await balances()).toEqual({ CAD: -200, USD: 147 });
      expect((await legs()).some((leg) => leg.estimated)).toBe(false);
      await expectNoChange(() => importOne("USD", [74, 73]));
    });
  });

  describe("while another session changes the transfer", () => {
    /** The CAD account's own bank file, stating the estimated leg. */
    const importBank = () =>
      withUserContext(userId, () =>
        importer.importQifFile(userId, {
          content: "!Type:Bank\nD02/12/2024\nT-100.00\nL[Example USD]\n^\n",
          accountId: cash.CAD,
          categoryMappings: [],
          accountMappings: [
            { originalName: "Example USD", accountId: cash.USD },
          ],
          dateFormat: "MM/DD/YYYY",
        } as never),
      );
    /** Import the bank file while another session holds, then commits, `sql`. */
    const importDuring = async (sql: string) => {
      const session = await holdLock(db, sql, [userId]);
      let settled = false;
      const running = importBank().finally(() => {
        settled = true;
      });
      try {
        // The setup's import is still recomputing balances in the background,
        // and those recomputes wait on each other's locks too.
        await waitForLockWaiters(db, 1, {
          stop: () => settled,
          blockedBy: session,
        });
      } finally {
        await session.release();
      }
      return running;
    };

    beforeEach(async () => {
      await storeRate();
      await importOne("USD", [73]);
      expect(await transfers()).toEqual(["~-97.3333 -> 73"]);
    });

    it("does not overwrite an amount the person confirmed meanwhile", async () => {
      const result = await importDuring(
        `UPDATE transactions SET amount_is_provisional = false
          WHERE user_id = $1 AND amount_is_provisional`,
      );

      expect([result.imported, result.errors]).toEqual([0, 1]);
      expect(result.errorMessages[0]).toContain("changed by another request");
      expect(await transfers()).toEqual(["-97.3333 -> 73"]);
      expect(await balances()).toEqual({ CAD: -97.3333, USD: 73 });
    });

    it("takes the settlement rate from the other leg as it now stands", async () => {
      const result = await importDuring(
        `UPDATE transactions SET amount = 80
          WHERE user_id = $1 AND currency_code = 'USD'`,
      );

      expect(result.errors).toBe(0);
      const [cad, usd] = await legs();
      expect([cad.amount, cad.rate]).toEqual([-100, 1]);
      expect([usd.amount, usd.rate]).toEqual([80, 0.8]);
    });
  });

  describe("each account in its own file", () => {
    it("estimates the other side, and its own file replaces the estimate in place", async () => {
      await storeRate();
      await importOne("CAD", [100]);

      expect(await transfers()).toEqual(["-100 -> ~75"]);
      expect(await balances()).toEqual({ CAD: -100, USD: 75 });
      await expectNoChange(() => importOne("CAD", [100]));
      const estimate = (await legs())[1];

      const result = await importOne("USD", [73]);

      expect(result.imported).toBe(1);
      expect(await transfers()).toEqual(["-100 -> 73"]);
      expect(await balances()).toEqual({ CAD: -100, USD: 73 });
      const confirmed = (await legs())[1];
      expect(confirmed.id).toBe(estimate.id);
      expect(confirmed.rate).toBe(0.73);
      expect(confirmed.description).toBe("from the USD file");
      await expectNoChange(() => importOne("CAD", [100]));
      await expectNoChange(() => importOne("USD", [73]));
    });

    it("does the same with the receiving account's file first", async () => {
      await storeRate();
      await importOne("USD", [73]);
      expect(await transfers()).toEqual(["~-97.3333 -> 73"]);

      await importOne("CAD", [100]);

      expect(await transfers()).toEqual(["-100 -> 73"]);
      expect(await balances()).toEqual({ CAD: -100, USD: 73 });
      const [cad, usd] = await legs();
      expect([cad.rate, usd.rate]).toEqual([1, 0.73]);
    });

    it("confirms each estimate with the one amount that fits it, whatever the row order", async () => {
      await storeRate();
      await importOne("CAD", [100, 200]);
      await importOne("USD", [146, 73]);

      expect(await transfers()).toEqual(["-100 -> 73", "-200 -> 146"]);
    });

    it("confirms estimates that turn out exact, however close they are to each other", async () => {
      await storeRate();
      await importOne("CAD", [100, 104]);
      const result = await importOne("USD", [78, 75]);

      expect([result.imported, result.errors]).toEqual([2, 0]);
      expect(await transfers()).toEqual(["-100 -> 75", "-104 -> 78"]);
      await expectNoChange(() => importOne("USD", [78, 75]));
    });

    it.each([
      ["paying", "CAD", 100, "USD", 73, "-100 -> 75"],
      ["receiving", "USD", 73, "CAD", 100, "-97.3333 -> 73"],
    ] as const)(
      "refuses the other account's row once the person has confirmed the estimate, %s account first",
      async (_label, first, stated, second, other, recorded) => {
        await storeRate();
        await importOne(first, [stated]);
        await confirmEstimates();
        const held = await balances();

        const result = await importOne(second, [other]);

        expect([result.imported, result.errors]).toEqual([0, 1]);
        expect(await transfers()).toEqual([recorded]);
        expect(await balances()).toEqual(held);
      },
    );

    it("still imports a second transfer of nearly the same size from a later file", async () => {
      await storeRate();
      await importOne("CAD", [100]);
      const result = await importOne("CAD", [104]);

      expect([result.imported, result.errors]).toEqual([1, 0]);
      expect(await transfers()).toEqual(["-100 -> ~75", "-104 -> ~78"]);
    });

    it("confirms the transfer that is live, not one the person voided", async () => {
      await storeRate();
      await importOne("CAD", [100, 100]);
      const [voided] = await legs();
      await db.query(
        `UPDATE transactions SET status = 'VOID' WHERE id IN ($1, $2)`,
        [voided.id, voided.linked_id],
      );
      await db.query(
        `UPDATE accounts a SET current_balance =
           (SELECT COALESCE(SUM(t.amount), 0) FROM transactions t
             WHERE t.account_id = a.id AND t.status <> 'VOID')`,
      );
      // Oldest first is the order a match is taken in, so make the voided
      // transfer the oldest.
      await db.query(
        `UPDATE transactions SET created_at = created_at - interval '1 day'
          WHERE status = 'VOID'`,
      );

      await importOne("USD", [73]);

      expect(await balances()).toEqual({ CAD: -100, USD: 73 });
      const usd = (await legs()).filter((leg) => leg.code === "USD");
      expect(usd.map((leg) => [leg.status, leg.amount, leg.estimated])).toEqual(
        [
          ["UNRECONCILED", 73, false],
          ["VOID", 75, true],
        ],
      );
    });

    it("does not spend the estimate on a row the file lists as void", async () => {
      await storeRate();
      await importOne("CAD", [100]);
      const file = () =>
        importRows(
          "USD",
          rows("USD", [73]).replace("\nC\n", "\nPVOID Broker\n") +
            rows("USD", [73]),
        );
      const result = await file();

      expect(result.errors).toBe(0);
      expect(await balances()).toEqual({ CAD: -100, USD: 73 });
      const live = (await legs()).filter((leg) => leg.status !== "VOID");
      expect(live.map((leg) => [leg.amount, leg.estimated])).toEqual([
        [-100, false],
        [73, false],
      ]);
      await expectNoChange(file);
    });

    it("gives each leg the cleared state of its own account's file", async () => {
      await storeRate();
      const states = async () => (await legs()).map((leg) => leg.status);
      await importOne("CAD", [100], "X");
      expect(await states()).toEqual(["RECONCILED", "UNRECONCILED"]);

      await importOne("USD", [73], "*");
      expect(await states()).toEqual(["RECONCILED", "CLEARED"]);
    });

    describe("while reconciled transactions are locked", () => {
      beforeEach(async () => {
        await storeRate();
        await lockReconciled();
      });

      it("confirms an estimate nobody reconciled, though the files mark their own rows reconciled", async () => {
        await importOne("CAD", [100], "X");
        const result = await importOne("USD", [73], "X");

        expect(result.errors).toBe(0);
        expect(await transfers()).toEqual(["-100 -> 73"]);
      });

      it("does not change an estimate the person has reconciled", async () => {
        await importOne("CAD", [100]);
        await db.query(
          `UPDATE transactions SET status = 'RECONCILED' WHERE amount_is_provisional`,
        );

        const result = await importOne("USD", [73]);

        expect([result.imported, result.errors]).toEqual([0, 1]);
        expect(result.errorMessages[0]).toContain("reconciled and locked");
        expect(await transfers()).toEqual(["-100 -> ~75"]);
        expect(await balances()).toEqual({ CAD: -100, USD: 75 });
      });

      it("does not change the rate a reconciled leg holds", async () => {
        await importOne("USD", [73], "X");
        const before = await legs();

        const result = await importOne("CAD", [100]);

        expect([result.imported, result.errors]).toEqual([0, 1]);
        expect(result.errorMessages[0]).toContain("reconciled and locked");
        expect(await legs()).toEqual(before);
      });
    });

    describe("when the paying account is a bank account", () => {
      /** The CAD cash account's own bank file, naming the USD account. */
      const importBank = (mark = "") =>
        withUserContext(userId, () =>
          importer.importQifFile(userId, {
            content: `!Type:Bank\nD02/12/2024\nT-100.00\nC${mark}\nMbank\nL[Example USD]\n^\n`,
            accountId: cash.CAD,
            categoryMappings: [],
            accountMappings: [
              { originalName: "Example USD", accountId: cash.USD },
            ],
            dateFormat: "MM/DD/YYYY",
          } as never),
        );
      const importInvestment = (mark = "") => importOne("USD", [73], mark);

      it.each([
        ["the bank file first", importBank, importInvestment],
        ["the investment file first", importInvestment, importBank],
      ])(
        "records the transfer once, each leg with its own file's cleared state, %s",
        async (_label, first, second) => {
          await storeRate();
          await first("X");
          const estimated = (await legs()).find((leg) => leg.estimated);
          expect(estimated?.status).toBe("UNRECONCILED");

          await second("*");

          expect(await transfers()).toEqual(["-100 -> 73"]);
          expect(await balances()).toEqual({ CAD: -100, USD: 73 });
          const states = (await legs()).map((leg) => leg.status);
          expect(states).toEqual(
            first === importBank
              ? ["RECONCILED", "CLEARED"]
              : ["CLEARED", "RECONCILED"],
          );
        },
      );

      it("confirms a bank file's estimate while reconciled transactions are locked", async () => {
        await storeRate();
        await lockReconciled();
        await importBank("X");
        const result = await importInvestment("X");

        expect(result.errors).toBe(0);
        expect(await transfers()).toEqual(["-100 -> 73"]);
      });

      it("does not let a bank file change an estimate the person has reconciled under the lock", async () => {
        await storeRate();
        await lockReconciled();
        await importInvestment();
        await db.query(
          `UPDATE transactions SET status = 'RECONCILED' WHERE amount_is_provisional`,
        );
        const before = await legs();

        const result = await importBank();

        expect([result.imported, result.errors]).toEqual([0, 1]);
        expect(result.errorMessages[0]).toContain("reconciled and locked");
        expect(await legs()).toEqual(before);
      });
    });

    it("refuses the row when nothing states the other side and there is no rate, so a second import does not repeat its cash", async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const result = await importOne("CAD", [100]);
        expect([result.imported, result.errors]).toEqual([0, 1]);
        expect(result.errorMessages[0]).toContain("CAD -> USD on 2024-02-12");
        expect(await legs()).toEqual([]);
      }

      await storeRate();
      await importOne("CAD", [100]);
      expect(await transfers()).toEqual(["-100 -> ~75"]);
      expect(await balances()).toEqual({ CAD: -100, USD: 75 });
    });
  });

  // #3501: the suffix is stored in the language that wrote it, and a pair that
  // is not recognised is created a second time with the file's rows in it.
  it("books to the open pair whose suffix is in another language, and creates none", async () => {
    await storeRate();
    await db.query(
      `UPDATE accounts SET name = replace(replace(name, 'Cash', 'Dinheiro'), 'Brokerage', 'Corretagem')`,
    );
    // Neither a closed pair nor a half left without its partner is the account.
    await db.query(
      `INSERT INTO accounts (user_id, account_type, account_sub_type, name,
                             currency_code, is_closed, linked_account_id)
       VALUES ($1, 'INVESTMENT', 'INVESTMENT_CASH', 'Example CAD - Cash', 'CAD', true, $2),
              ($1, 'INVESTMENT', 'INVESTMENT_CASH', 'Example USD - Bargeld', 'USD', false, NULL)`,
      [userId, brokerage.CAD],
    );

    const result = await importBoth(["CAD", [100]], ["USD", [75]]);

    expect([result.errors, result.accountsCreated]).toEqual([0, 0]);
    const booked: { id: string }[] = await db.query(
      `SELECT DISTINCT account_id AS id FROM transactions`,
    );
    expect(booked.map((row) => row.id).sort()).toEqual(
      [cash.CAD, cash.USD].sort(),
    );
  });

  it("leaves transfers in one currency as they were: one pair, the second row a duplicate", async () => {
    await db.query(
      `UPDATE accounts SET currency_code = 'CAD' WHERE currency_code = 'USD'`,
    );
    const file = () => importBoth(["CAD", [100]], ["USD", [100]]);
    const result = await file();

    expect([result.imported, result.skipped]).toEqual([1, 1]);
    const all = await legs();
    expect(all.map((leg) => leg.amount).sort()).toEqual([-100, 100]);
    expect(all.some((leg) => leg.estimated)).toBe(false);
    await expectNoChange(file);
  });
});
