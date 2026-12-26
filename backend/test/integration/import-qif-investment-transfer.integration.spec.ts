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
  // CAD is always the paying account and USD the receiving one.
  const rows = (code: Code, amounts: number[]) =>
    amounts
      .map(
        (amount) =>
          `D2/12'24\nN${code === "CAD" ? "XOut" : "XIn"}\nMfrom the ${code} file\n` +
          `T${amount}.00\nL[Example ${OTHER[code]}]\n$${amount}.00\n^\n`,
      )
      .join("");

  /** One file holding an account block for each entry, in order. */
  const importBoth = (...blocks: [Code, number[]][]) =>
    withUserContext(userId, () =>
      importer.importQifMultiAccountFile(userId, {
        content: blocks
          .map(
            ([code, amounts]) =>
              `!Account\nNExample ${code}\nTInvst\n^\n!Type:Invst\n${rows(code, amounts)}`,
          )
          .join(""),
        currencyCode: "CAD",
        dateFormat: "MM/DD/YYYY",
      } as never),
    );

  /** One account's own file. */
  const importOne = (code: Code, amounts: number[]) =>
    withUserContext(userId, () =>
      importer.importQifFile(userId, {
        content: `!Type:Invst\n${rows(code, amounts)}`,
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
              exchange_rate::float8 AS rate, is_transfer,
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
      await db.query(
        `UPDATE transactions SET amount_is_provisional = false
          WHERE amount_is_provisional`,
      );

      const result = await importBoth(["CAD", [100]], ["USD", [73]]);

      expect([result.imported, result.errors]).toEqual([0, 1]);
      expect(await transfers()).toEqual(["-100 -> 75"]);
      expect(await balances()).toEqual({ CAD: -100, USD: 75 });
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

    it("lets the paying account's bank file confirm what an investment file estimated", async () => {
      await storeRate();
      await importOne("USD", [73]);

      await withUserContext(userId, () =>
        importer.importQifFile(userId, {
          content:
            "!Type:Bank\nD02/12/2024\nT-100.00\nMbank\nL[Example USD]\n^\n",
          accountId: cash.CAD,
          categoryMappings: [],
          accountMappings: [
            { originalName: "Example USD", accountId: cash.USD },
          ],
          dateFormat: "MM/DD/YYYY",
        } as never),
      );

      expect(await transfers()).toEqual(["-100 -> 73"]);
      expect(await balances()).toEqual({ CAD: -100, USD: 73 });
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
