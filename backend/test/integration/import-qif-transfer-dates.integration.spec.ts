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
import { createTestAccount } from "../helpers/test-factories";

/**
 * A multi-account QIF file whose two accounts date one transfer differently
 * (issue #3336): each keeps its institution's own posting date. The transfer is
 * recorded once, each leg at the date its own account states, whichever block
 * comes first.
 */
describe("QIF transfers dated differently by their two accounts (integration)", () => {
  jest.setTimeout(180000);

  let harness: EnforcedIntegrationHarness;
  let db: DataSource;
  let importer: ImportService;
  let userId: string;

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([ImportModule]);
    db = harness.owner;
    importer = harness.module.get(ImportService);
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
      "categories",
      "payees",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;
  });

  type Name = "Checking" | "Visa" | "Savings" | "Broker";
  const TYPES: Record<Name, string> = {
    Checking: "Bank",
    Visa: "CCard",
    Savings: "Bank",
    Broker: "Invst",
  };
  const record = (...lines: string[]) => [...lines, "^", ""].join("\n");
  const transfer = (day: number, amount: number, other: Name, payee = "") =>
    record(`D1/${day}'24`, `T${amount}.00`, `P${payee}`, `L[${other}]`);
  const block = (name: Name, ...records: string[]) =>
    record("!Account", `N${name}`, `T${TYPES[name]}`) +
    `!Type:${TYPES[name]}\n${records.join("")}`;

  const importFile = (...blocks: string[]) =>
    withUserContext(userId, () =>
      importer.importQifMultiAccountFile(userId, {
        content: blocks.join(""),
        currencyCode: "USD",
        dateFormat: "MM/DD/YYYY",
      } as never),
    );
  const importInto = async (name: Name, other: Name, records: string) => {
    const idOf = async (account: Name): Promise<string> =>
      (await db.query(`SELECT id FROM accounts WHERE name = $1`, [account]))[0]
        .id;
    const dto = {
      content: `!Type:${TYPES[name]}\n${records}`,
      accountId: await idOf(name),
      categoryMappings: [],
      accountMappings: [{ originalName: other, accountId: await idOf(other) }],
      dateFormat: "MM/DD/YYYY",
    };
    return withUserContext(userId, () =>
      importer.importQifFile(userId, dto as never),
    );
  };

  interface Row {
    id: string;
    account: string;
    day: string;
    amount: number;
    is_transfer: boolean;
    is_split: boolean;
    linked_id: string | null;
  }
  const rows = (): Promise<Row[]> =>
    db.query(
      `SELECT t.id, a.name AS account,
              TO_CHAR(t.transaction_date, 'FMDD') AS day,
              t.amount::float8 AS amount, t.is_transfer, t.is_split,
              t.linked_transaction_id AS linked_id
         FROM transactions t JOIN accounts a ON a.id = t.account_id
        ORDER BY t.transaction_date, a.name, t.amount, t.id`,
    );
  /** Every row as "account day amount". */
  const ledger = async () =>
    (await rows()).map((r) => `${r.account} ${r.day} ${r.amount}`);
  /** Each plain transfer once: "from day -> to day amount", linked both ways. */
  const transfers = async () => {
    const all = await rows();
    const byId = new Map(all.map((r) => [r.id, r]));
    return all
      .filter((r) => r.is_transfer && r.amount < 0)
      .map((from) => {
        const to = byId.get(from.linked_id ?? "");
        expect(to?.linked_id).toBe(from.id);
        expect(to?.amount).toBe(-from.amount);
        return `${from.account} ${from.day} -> ${to?.account} ${to?.day} ${to?.amount}`;
      });
  };
  const balances = async (): Promise<Record<string, number>> => {
    const found: { name: string; balance: number; ledger: number }[] =
      await db.query(
        `SELECT a.name, a.current_balance::float8 AS balance,
                (a.opening_balance + COALESCE(SUM(t.amount), 0))::float8 AS ledger
           FROM accounts a LEFT JOIN transactions t ON t.account_id = a.id
          GROUP BY a.id ORDER BY a.name`,
      );
    for (const account of found) expect(account.balance).toBe(account.ledger);
    return Object.fromEntries(found.map((a) => [a.name, a.balance]));
  };

  /** The blocks in both orders: nothing may depend on which is read first. */
  const eitherOrder: [string, (blocks: string[]) => string[]][] = [
    ["paying account first", (blocks) => blocks],
    ["receiving account first", (blocks) => [...blocks].reverse()],
  ];

  describe.each(eitherOrder)("%s", (_label, ordered) => {
    it("records the payment once, each leg at its own account's date", async () => {
      const file = ordered([
        block(
          "Checking",
          record("D1/1'24", "T1,000.00", "POpening Balance", "L[Checking]"),
          transfer(10, -100, "Visa", "Card Payment"),
        ),
        block("Visa", transfer(12, 100, "Checking", "Payment Received")),
      ]);
      const result = await importFile(...file);

      expect(result.errorMessages).toEqual([]);
      expect(result.imported).toBe(1);
      expect(result.skippedRows.map((r) => r.reason)).toEqual([
        "duplicateTransfer",
      ]);
      expect(await transfers()).toEqual(["Checking 10 -> Visa 12 100"]);
      expect(await rows()).toHaveLength(2);
      expect(await balances()).toEqual({ Checking: 900, Visa: 100 });
    });

    it("keeps repeats of one amount apart, late or not", async () => {
      // Weekly payments that post four days late: the 5th is nearer the 8th
      // than the 1st. The one on the 29th has no other side in the file.
      const result = await importFile(
        ...ordered([
          block(
            "Checking",
            ...[1, 8, 15, 29].map((day) => transfer(day, -50, "Visa")),
          ),
          block(
            "Visa",
            ...[5, 12, 19].map((day) => transfer(day, 50, "Checking")),
          ),
        ]),
      );

      expect(result.errors).toBe(0);
      expect(await transfers()).toEqual([
        "Checking 1 -> Visa 5 50",
        "Checking 8 -> Visa 12 50",
        "Checking 15 -> Visa 19 50",
        "Checking 29 -> Visa 29 50",
      ]);
      expect(await balances()).toEqual({ Checking: -200, Visa: 200 });
    });

    it("keeps payments both accounts date alike, whatever is a week away", async () => {
      // The 1st and the 22nd have no other side in the file. This file was
      // imported right by the exact dates alone.
      await importFile(
        ...ordered([
          block(
            "Checking",
            ...[8, 15, 22].map((day) => transfer(day, -50, "Visa")),
          ),
          block(
            "Visa",
            ...[1, 8, 15].map((day) => transfer(day, 50, "Checking")),
          ),
        ]),
      );

      expect(await transfers()).toEqual([
        "Checking 1 -> Visa 1 50",
        "Checking 8 -> Visa 8 50",
        "Checking 15 -> Visa 15 50",
        "Checking 22 -> Visa 22 50",
      ]);
      expect(await balances()).toEqual({ Checking: -200, Visa: 200 });
    });

    it("counts equal payments of one day once each when one has no other side", async () => {
      await importFile(
        ...ordered([
          block(
            "Checking",
            transfer(10, -50, "Visa"),
            transfer(10, -50, "Visa"),
          ),
          block("Visa", transfer(12, 50, "Checking")),
        ]),
      );

      expect((await transfers()).sort()).toEqual([
        "Checking 10 -> Visa 10 50",
        "Checking 10 -> Visa 12 50",
      ]);
      expect(await balances()).toEqual({ Checking: -100, Visa: 100 });
    });

    it("records a split's transfer line once", async () => {
      await importFile(
        ...ordered([
          block(
            "Checking",
            record(
              "D1/10'24",
              "T-100.00",
              "LFood",
              "SFood",
              "$-40.00",
              "S[Visa]",
              "$-60.00",
            ),
          ),
          block("Visa", transfer(12, 60, "Checking")),
        ]),
      );

      expect(await ledger()).toEqual(["Checking 10 -100", "Visa 12 60"]);
      const [parent, leg] = await rows();
      expect(parent.is_split).toBe(true);
      const lines = await db.query(
        `SELECT transaction_id, linked_transaction_id
           FROM transaction_splits WHERE linked_transaction_id IS NOT NULL`,
      );
      expect(lines).toEqual([
        { transaction_id: parent.id, linked_transaction_id: leg.id },
      ]);
      expect(await balances()).toEqual({ Checking: -100, Visa: 60 });
    });

    it("records two lines of a split once when the other account shows their total", async () => {
      await importFile(
        ...ordered([
          block(
            "Checking",
            record(
              "D1/10'24",
              "T-100.00",
              "LFood",
              "SFood",
              "$-10.00",
              "S[Visa]",
              "$-50.00",
              "S[Visa]",
              "$-40.00",
            ),
          ),
          block("Visa", transfer(12, 90, "Checking")),
        ]),
      );

      expect(await ledger()).toEqual([
        "Checking 10 -100",
        "Visa 12 40",
        "Visa 12 50",
      ]);
      expect(await balances()).toEqual({ Checking: -100, Visa: 90 });
    });

    const mergedSplit = (day: number) =>
      record(
        `D1/${day}'24`,
        "T-100.00",
        "LFood",
        "SFood",
        "$-10.00",
        "S[Visa]",
        "$-50.00",
        "S[Visa]",
        "$-40.00",
      );

    it.each([
      ["on another day", 15],
      ["on the same day", 10],
    ])(
      "matches a split's total before a row that only one line equals, %s",
      async (_when, day) => {
        // The +50 has no other side in the file.
        await importFile(
          ...ordered([
            block("Checking", mergedSplit(10)),
            block(
              "Visa",
              transfer(10, 90, "Checking"),
              transfer(day, 50, "Checking"),
            ),
          ]),
        );

        expect((await ledger()).sort()).toEqual(
          [
            "Checking 10 -100",
            `Checking ${day} -50`,
            "Visa 10 40",
            "Visa 10 50",
            `Visa ${day} 50`,
          ].sort(),
        );
        expect(await balances()).toEqual({ Checking: -150, Visa: 140 });
      },
    );

    it.each([
      ["sent on another day", 12],
      ["sent the same day", 10],
    ])(
      "keeps a transfer that arrives with a split of the same total, %s",
      async (_when, sent) => {
        await importFile(
          ...ordered([
            block("Checking", mergedSplit(10), transfer(sent, -90, "Visa")),
            block(
              "Visa",
              transfer(12, 90, "Checking"),
              transfer(12, 90, "Checking"),
            ),
          ]),
        );

        expect(await ledger()).toEqual([
          "Checking 10 -100",
          `Checking ${sent} -90`,
          "Visa 12 40",
          "Visa 12 50",
          "Visa 12 90",
        ]);
        expect(await balances()).toEqual({ Checking: -190, Visa: 180 });
      },
    );

    it("keeps a transfer that equals a split whose lines have rows of their own", async () => {
      await importFile(
        ...ordered([
          block("Checking", mergedSplit(10), transfer(10, -90, "Visa")),
          block(
            "Visa",
            ...[50, 40, 90].map((amount) => transfer(12, amount, "Checking")),
          ),
        ]),
      );

      expect(await ledger()).toEqual([
        "Checking 10 -100",
        "Checking 10 -90",
        "Visa 12 40",
        "Visa 12 50",
        "Visa 12 90",
      ]);
      expect(await balances()).toEqual({ Checking: -190, Visa: 180 });
    });

    it("finds the total of one split in each account it paid", async () => {
      await importFile(
        ...ordered([
          block(
            "Checking",
            record(
              "D1/10'24",
              "T-150.00",
              "LFood",
              "SFood",
              "$-10.00",
              ...[
                ["Visa", 50],
                ["Visa", 40],
                ["Savings", 30],
                ["Savings", 20],
              ].flatMap(([name, amount]) => [`S[${name}]`, `$-${amount}.00`]),
            ),
          ),
          block("Visa", transfer(12, 90, "Checking")),
          block("Savings", transfer(11, 50, "Checking")),
        ]),
      );

      expect(await ledger()).toEqual([
        "Checking 10 -150",
        "Savings 11 20",
        "Savings 11 30",
        "Visa 12 40",
        "Visa 12 50",
      ]);
      expect(await balances()).toEqual({
        Checking: -150,
        Savings: 50,
        Visa: 90,
      });
    });

    it.each([
      ["one line of a split", 50],
      ["the total of a split", 90],
    ])(
      "keeps a transfer that equals %s with no other side",
      async (_what, amount) => {
        await importFile(
          ...ordered([
            block("Checking", transfer(10, -amount, "Visa"), mergedSplit(10)),
            block("Visa", transfer(10, 7, "Checking")),
          ]),
        );

        expect((await ledger()).sort()).toEqual(
          [
            "Checking 10 -100",
            `Checking 10 -${amount}`,
            "Checking 10 -7",
            "Visa 10 40",
            "Visa 10 50",
            `Visa 10 ${amount}`,
            "Visa 10 7",
          ].sort(),
        );
        expect(await balances()).toEqual({
          Checking: -107 - amount,
          Visa: 97 + amount,
        });
      },
    );

    it("still finds a split's total in an account of another currency by its date", async () => {
      await db.query(
        `INSERT INTO currencies (code, name, symbol, decimal_places)
         VALUES ('PAB', 'Panamanian Balboa', 'B/.', 2) ON CONFLICT DO NOTHING`,
      );
      await db.query(`DELETE FROM exchange_rates`);
      await db.query(
        `INSERT INTO exchange_rates (from_currency, to_currency, rate, rate_date)
         VALUES ('USD', 'PAB', 1, '2024-01-10')`,
      );
      await createTestAccount(db, userId, {
        name: "Visa",
        currencyCode: "PAB",
        openingBalance: 0,
        currentBalance: 0,
      });
      await importFile(
        ...ordered([
          block("Checking", mergedSplit(10)),
          block("Visa", transfer(10, 90, "Checking")),
        ]),
      );

      expect(await balances()).toEqual({ Checking: -100, Visa: 90 });
    });

    it("gives two splits that arrive on one day a leg each", async () => {
      const oneLine = (day: number) =>
        record(
          `D1/${day}'24`,
          "T-60.00",
          "LFood",
          "SFood",
          "$-10.00",
          "S[Visa]",
          "$-50.00",
        );
      await importFile(
        ...ordered([
          block("Checking", oneLine(9), oneLine(10), mergedSplit(11)),
          block(
            "Visa",
            ...[50, 50, 90].map((amount) => transfer(12, amount, "Checking")),
          ),
        ]),
      );

      expect(await ledger()).toEqual([
        "Checking 9 -60",
        "Checking 10 -60",
        "Checking 11 -100",
        "Visa 12 40",
        "Visa 12 50",
        "Visa 12 50",
        "Visa 12 50",
      ]);
      expect(await balances()).toEqual({ Checking: -220, Visa: 190 });
    });

    it("keeps a transfer that arrives with a split's line of the same amount", async () => {
      await importFile(
        ...ordered([
          block(
            "Checking",
            transfer(10, -50, "Visa", "Card Payment"),
            record(
              "D1/12'24",
              "T-60.00",
              "LFood",
              "SFood",
              "$-10.00",
              "S[Visa]",
              "$-50.00",
            ),
          ),
          block(
            "Visa",
            transfer(12, 50, "Checking"),
            transfer(12, 50, "Checking"),
          ),
        ]),
      );

      expect(await ledger()).toEqual([
        "Checking 10 -50",
        "Checking 12 -60",
        "Visa 12 50",
        "Visa 12 50",
      ]);
      expect(await balances()).toEqual({ Checking: -110, Visa: 100 });
    });

    describe("splits in both accounts", () => {
      const splitOf = (day: number, ...lines: [string, number][]) =>
        record(
          `D1/${day}'24`,
          `T${lines.reduce((sum, [, amount]) => sum + amount, 0)}.00`,
          `L${lines[0][0]}`,
          ...lines.flatMap(([target, amount]) => [
            `S${target}`,
            `$${amount}.00`,
          ]),
        );

      it("records a split's total once although the other account's split has the same lines", async () => {
        await importFile(
          ...ordered([
            block(
              "Checking",
              transfer(5, -90, "Visa"),
              splitOf(6, ["[Visa]", -50], ["[Visa]", -40], ["Food", -10]),
            ),
            block(
              "Visa",
              splitOf(5, ["[Checking]", 50], ["[Checking]", 40], ["Fees", 10]),
            ),
          ]),
        );

        expect(await ledger()).toEqual([
          "Checking 5 -50",
          "Checking 5 -40",
          "Visa 5 100",
          "Checking 6 -100",
          "Visa 6 40",
          "Visa 6 50",
        ]);
        expect(await balances()).toEqual({ Checking: -190, Visa: 190 });
      });

      it("gives each account's split line the other account's row", async () => {
        await importFile(
          ...ordered([
            block(
              "Checking",
              splitOf(10, ["[Visa]", -50], ["Food", -10]),
              transfer(15, -50, "Visa"),
            ),
            block(
              "Visa",
              splitOf(11, ["[Checking]", 50], ["Fees", 10]),
              transfer(14, 50, "Checking"),
            ),
          ]),
        );

        expect(await ledger()).toEqual([
          "Checking 10 -60",
          "Visa 11 60",
          "Visa 14 50",
          "Checking 15 -50",
        ]);
        expect(await balances()).toEqual({ Checking: -110, Visa: 110 });
      });

      it("does so when all four are of one day", async () => {
        await importFile(
          ...ordered([
            block(
              "Checking",
              splitOf(10, ["[Visa]", -50], ["Food", -10]),
              transfer(10, -50, "Visa"),
            ),
            block(
              "Visa",
              splitOf(10, ["[Checking]", 50], ["Fees", 10]),
              transfer(10, 50, "Checking"),
            ),
          ]),
        );

        expect(await ledger()).toEqual([
          "Checking 10 -60",
          "Checking 10 -50",
          "Visa 10 50",
          "Visa 10 60",
        ]);
        expect(await balances()).toEqual({ Checking: -110, Visa: 110 });
      });
    });

    it("records an investment account's cash transfer once", async () => {
      await importFile(
        ...ordered([
          block("Checking", transfer(10, -500, "Broker")),
          block(
            "Broker",
            record("D1/12'24", "NXIn", "T500.00", "L[Checking]", "$500.00"),
          ),
        ]),
      );

      expect(await transfers()).toEqual([
        "Checking 10 -> Broker - Cash 12 500",
      ]);
      expect(await balances()).toEqual({
        "Broker - Brokerage": 0,
        "Broker - Cash": 500,
        Checking: -500,
      });
    });

    it("recognises the transfer when either account is imported again", async () => {
      const paid = transfer(10, -100, "Visa", "Card Payment");
      const received = transfer(12, 100, "Checking", "Payment Received");
      const file = ordered([block("Checking", paid), block("Visa", received)]);
      await importFile(...file);
      const before = await rows();

      for (const again of [
        () => importFile(...file),
        () => importInto("Checking", "Visa", paid),
        () => importInto("Visa", "Checking", received),
      ]) {
        expect((await again()).imported).toBe(0);
        expect(await rows()).toEqual(before);
        expect(await balances()).toEqual({ Checking: -100, Visa: 100 });
      }
    });
  });

  it("does not join two transfers more than a week apart", async () => {
    await importFile(
      block("Checking", transfer(10, -100, "Visa")),
      block("Visa", transfer(18, 100, "Checking")),
    );

    expect(await transfers()).toEqual([
      "Checking 10 -> Visa 10 100",
      "Checking 18 -> Visa 18 100",
    ]);
  });
});
