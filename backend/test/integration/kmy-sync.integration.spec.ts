import { DataSource } from "typeorm";
import {
  kmyAccount,
  kmyFile,
  kmyPayee,
  kmySplit,
  kmyTransaction,
  kmyTxId,
  toKmyBytes,
} from "@/import/kmy/__fixtures__/kmy-xml-builders";
import { readKmyFixture } from "@/import/kmy/__fixtures__/kmy-fixtures";
import { KmyParserService } from "@/import/kmy/kmy-parser.service";
import { withUserContext } from "@/common/db/with-context";
import { useKmyImportHarness } from "../helpers/kmy-import-harness";

/**
 * The KMyMoney sync against a real database (docs/specs/kmymoney-sync.md
 * section 11): a second upload of the same file adds what is new, updates what
 * KMyMoney changed and Monize did not, reports the rest, deletes nothing, and
 * writes nothing twice. The figures are the spec's worked example (5.5), not
 * the importer's output.
 */
describe("kmy sync (integration)", () => {
  const h = useKmyImportHarness();
  let dataSource: DataSource;
  let userId: string;

  beforeAll(() => {
    ({ dataSource, userId } = h);
  });

  const FILE_ID = "{0A1B2C3D-4E5F-4071-8293-A4B5C6D7E8F9}";

  const leg = (
    id: string,
    account: string,
    value: string,
    extra: Record<string, string | number> = {},
  ) => kmySplit({ id, account, value, shares: value, ...extra });

  interface Row {
    n: number;
    date: string;
    amount: string;
    category: string;
    payee?: string;
    reconcileflag?: number;
  }

  /** Chequing and three expense or income categories; `rows` as T...<n>. */
  const book = (
    rows: readonly Row[],
    options: { fileId?: string | null; transfers?: string[] } = {},
  ) =>
    kmyFile({
      kvp:
        options.fileId === null ? {} : { "kmm-id": options.fileId ?? FILE_ID },
      accounts: [
        kmyAccount({ id: "A000001", name: "Chequing", type: 1 }),
        kmyAccount({ id: "A000002", name: "Savings", type: 1 }),
        kmyAccount({
          id: "A000010",
          name: "Groceries",
          type: 13,
          parentaccount: "AStd::Expense",
        }),
        kmyAccount({
          id: "A000011",
          name: "Hydro",
          type: 13,
          parentaccount: "AStd::Expense",
        }),
        kmyAccount({
          id: "A000012",
          name: "Gas",
          type: 13,
          parentaccount: "AStd::Expense",
        }),
        kmyAccount({
          id: "A000020",
          name: "Salary",
          type: 12,
          parentaccount: "AStd::Income",
        }),
      ],
      payees: [kmyPayee({ id: "P000001", name: "Corner Market" })],
      transactions: [
        ...rows.map((row) =>
          kmyTransaction(
            [
              leg("S0001", "A000001", row.amount, {
                payee: row.payee ?? "",
                reconcileflag: row.reconcileflag ?? 0,
              }),
              leg("S0002", row.category, negate(row.amount)),
            ],
            { id: kmyTxId(row.n), postdate: row.date },
          ),
        ),
        ...(options.transfers ?? []),
      ],
    });

  const negate = (value: string): string =>
    value.startsWith("-") ? value.slice(1) : `-${value}`;

  /** Distinct bytes per upload: a first import's bytes are refused again (6.6). */
  let upload = 0;
  const bytes = (xml: string) => {
    upload += 1;
    return toKmyBytes(`${xml}${"\n".repeat(upload)}`, "gzip");
  };

  const FIRST: Row[] = [
    { n: 1, date: "2026-11-02", amount: "-4500/100", category: "A000010" },
    { n: 2, date: "2026-11-05", amount: "-12000/100", category: "A000011" },
    { n: 3, date: "2026-11-10", amount: "200000/100", category: "A000020" },
  ];
  const SECOND: Row[] = [
    FIRST[0],
    { ...FIRST[1], amount: "-12540/100" },
    { n: 4, date: "2026-11-15", amount: "-6000/100", category: "A000012" },
  ];

  const count = async (sql: string, params: unknown[] = [userId]) =>
    Number((await dataSource.query(sql, params))[0].n);

  const rowsOf = async (account: string) =>
    (await dataSource.query(
      `SELECT t.amount::text AS amount, t.description, t.status,
              TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS date
         FROM transactions t JOIN accounts a ON a.id = t.account_id
        WHERE a.user_id = $1 AND a.name = $2
        ORDER BY t.transaction_date, t.amount`,
      [userId, account],
    )) as {
      amount: string;
      description: string | null;
      status: string;
      date: string;
    }[];

  it("records a key per written group on a first import, and a second upload of the same file writes nothing", async () => {
    const first = await h.runKmy(bytes(book(FIRST)));
    expect(first.status).toBe("completed");
    expect(first.result).toMatchObject({
      transactionsCreated: 3,
      kmySync: {
        mode: "firstImport",
        counts: { new: 3, updated: 0, unchanged: 0, conflicts: 0 },
      },
    });
    expect(
      await count(
        "SELECT count(*) AS n FROM kmy_sync_transactions WHERE user_id = $1",
      ),
    ).toBe(3);
    expect(
      await count(
        "SELECT count(*) AS n FROM kmy_sync_entities WHERE user_id = $1 AND kind = 'account'",
      ),
    ).toBe(2);
    const balance = await h.balanceOf("Chequing");
    expect(balance).toBeCloseTo(1835, 4);

    const second = await h.runKmy(bytes(book(FIRST)));
    expect(second.status).toBe("completed");
    expect(second.result).toMatchObject({
      accountsCreated: 0,
      categoriesCreated: 0,
      payeesCreated: 0,
      transactionsCreated: 0,
      kmySync: {
        mode: "sync",
        counts: {
          new: 0,
          updated: 0,
          unchanged: 3,
          conflicts: 0,
          deletedInKmy: 0,
        },
        conflicts: [],
        deletedInKmy: [],
      },
    });
    expect(await h.balanceOf("Chequing")).toBeCloseTo(balance, 4);
    expect(
      await count("SELECT count(*) AS n FROM transactions WHERE user_id = $1"),
    ).toBe(3);

    // A sync records no content hash; the first import did (6.6).
    const hashes: { content_sha256: string | null }[] = await dataSource.query(
      `SELECT content_sha256 FROM import_jobs WHERE user_id = $1 ORDER BY created_at`,
      [userId],
    );
    expect(hashes[0].content_sha256).not.toBeNull();
    expect(hashes[1].content_sha256).toBeNull();
  });

  it("applies the worked example of spec 5.5: one new, one updated, one deleted in KMyMoney, one unchanged", async () => {
    await h.runKmy(bytes(book(FIRST)));
    // A Monize edit KMyMoney did not touch: kept silently (row 3).
    await dataSource.query(
      `UPDATE transactions SET description = 'edited in Monize'
        WHERE user_id = $1 AND amount = -45`,
      [userId],
    );

    const sync = await h.runKmy(bytes(book(SECOND)));
    expect(sync.status).toBe("completed");
    expect(sync.result).toMatchObject({
      kmySync: {
        mode: "sync",
        counts: {
          new: 1,
          updated: 1,
          unchanged: 1,
          conflicts: 0,
          deletedInKmy: 1,
        },
        deletedInKmy: [
          {
            reason: "deletedInKmy",
            date: "2026-11-10",
            accountName: "Chequing",
            amount: 2000,
            kmyDate: null,
          },
        ],
      },
    });
    expect(await h.balanceOf("Chequing")).toBeCloseTo(1769.6, 4);
    expect(
      (await rowsOf("Chequing")).map((row) => [
        row.date,
        Number(row.amount),
        row.description,
      ]),
    ).toEqual([
      ["2026-11-02", -45, "edited in Monize"],
      ["2026-11-05", -125.4, null],
      ["2026-11-10", 2000, null],
      ["2026-11-15", -60, null],
    ]);
    const verification = (
      sync.result as unknown as {
        verification: { accountName: string; delta: number }[];
      }
    ).verification;
    expect(
      verification.find((row) => row.accountName === "Chequing")?.delta,
    ).toBeCloseTo(2000, 4);

    // A third upload writes nothing and reports nothing new (row 11).
    const third = await h.runKmy(bytes(book(SECOND)));
    expect(third.result).toMatchObject({
      kmySync: {
        counts: {
          new: 0,
          updated: 0,
          unchanged: 3,
          conflicts: 0,
          deletedInKmy: 0,
        },
      },
    });
    expect(await h.balanceOf("Chequing")).toBeCloseTo(1769.6, 4);
  });

  it("keeps Monize's version of a row both sides changed, reports it once and acknowledges it", async () => {
    await h.runKmy(bytes(book(FIRST)));
    await dataSource.query(
      `UPDATE transactions SET amount = -121 WHERE user_id = $1 AND amount = -120`,
      [userId],
    );

    const sync = await h.runKmy(bytes(book(SECOND)));
    expect(sync.result).toMatchObject({
      kmySync: {
        counts: { new: 1, updated: 0, conflicts: 1, deletedInKmy: 1 },
        conflicts: [
          {
            reason: "changedInMonize",
            date: "2026-11-05",
            amount: -121,
            kmyDate: "2026-11-05",
            kmyAmount: -125.4,
          },
        ],
      },
    });
    // 1835.00 - 1.00 - 60.00 (the plan's ground truth).
    expect(await h.balanceOf("Chequing")).toBeCloseTo(1774, 4);

    const third = await h.runKmy(bytes(book(SECOND)));
    expect(third.result).toMatchObject({
      kmySync: {
        counts: { new: 0, updated: 0, conflicts: 0, deletedInKmy: 0 },
      },
    });
    expect(await h.balanceOf("Chequing")).toBeCloseTo(1774, 4);
  });

  it("reports a reconciled row and a row deleted in Monize as conflicts, and a Monize status change as a Monize edit", async () => {
    // KMyMoney marked T2 reconciled, so the import wrote it RECONCILED.
    const reconciled: Row[] = [
      FIRST[0],
      { ...FIRST[1], reconcileflag: 2 },
      FIRST[2],
    ];
    await h.runKmy(bytes(book(reconciled)));
    await dataSource.query(
      `DELETE FROM transactions WHERE user_id = $1 AND amount = -45`,
      [userId],
    );
    await dataSource.query(
      `UPDATE transactions SET status = 'CLEARED' WHERE user_id = $1 AND amount = 2000`,
      [userId],
    );
    const edited: Row[] = [
      { ...FIRST[0], amount: "-4600/100" },
      { ...reconciled[1], amount: "-12540/100" },
      { ...FIRST[2], amount: "210000/100" },
    ];
    const sync = await h.runKmy(bytes(book(edited)));
    const reasons = (
      sync.result as unknown as { kmySync: { conflicts: { reason: string }[] } }
    ).kmySync.conflicts
      .map((row) => row.reason)
      .sort();
    expect(reasons).toEqual([
      "changedInMonize",
      "deletedInMonize",
      "reconciledInMonize",
    ]);
    expect(sync.result).toMatchObject({
      kmySync: { counts: { conflicts: 3, updated: 0, new: 0 } },
    });
    // Nothing was rewritten and nothing came back.
    expect((await rowsOf("Chequing")).map((row) => Number(row.amount))).toEqual(
      [-120, 2000],
    );
  });

  it("moves a balance by a row's change in contribution: into the past, into the future, and reconciled", async () => {
    const future: Row[] = [
      FIRST[0],
      { n: 5, date: "2099-01-01", amount: "-1000/100", category: "A000011" },
    ];
    await h.runKmy(bytes(book(future)));
    expect(await h.balanceOf("Chequing")).toBeCloseTo(-45, 4);

    // Into the past: the whole amount joins the balance.
    const moved: Row[] = [FIRST[0], { ...future[1], date: "2026-11-20" }];
    await h.runKmy(bytes(book(moved)));
    expect(await h.balanceOf("Chequing")).toBeCloseTo(-55, 4);

    // And back into the future: what it contributed comes out again.
    await h.runKmy(bytes(book(future)));
    expect(await h.balanceOf("Chequing")).toBeCloseTo(-45, 4);

    // Made VOID in KMyMoney is not a status KMyMoney has; a reconcile flag is.
    // A row KMyMoney marks reconciled is RECONCILED in Monize and then never
    // rewritten (row 6).
    const reconciled: Row[] = [
      FIRST[0],
      { ...moved[1], amount: "-1100/100", reconcileflag: 2 },
    ];
    const sync = await h.runKmy(bytes(book(reconciled)));
    expect(sync.result).toMatchObject({ kmySync: { counts: { updated: 1 } } });
    expect(await h.balanceOf("Chequing")).toBeCloseTo(-56, 4);
    const fourth = await h.runKmy(
      bytes(
        book([
          FIRST[0],
          { ...reconciled[1], amount: "-1200/100", reconcileflag: 2 },
        ]),
      ),
    );
    expect(fourth.result).toMatchObject({
      kmySync: { counts: { conflicts: 1 } },
    });
  });

  it("reads a payee rename as no Monize edit, and a payee merge as one (4.5)", async () => {
    const withPayee: Row[] = FIRST.map((row) =>
      row.n === 2 ? { ...row, payee: "P000001" } : row,
    );
    await h.runKmy(bytes(book(withPayee)));
    // A rename rewrites payee_name on every row the payee holds, as
    // PayeesService does: not part of the fingerprint.
    await dataSource.query(
      `UPDATE payees SET name = 'Corner Market Ltd' WHERE user_id = $1`,
      [userId],
    );
    await dataSource.query(
      `UPDATE transactions SET payee_name = 'Corner Market Ltd'
        WHERE user_id = $1 AND payee_id IS NOT NULL`,
      [userId],
    );
    const renamed = withPayee.map((row) =>
      row.n === 2 ? { ...row, amount: "-12100/100" } : row,
    );
    const afterRename = await h.runKmy(bytes(book(renamed)));
    expect(afterRename.result).toMatchObject({
      kmySync: { counts: { updated: 1, conflicts: 0 } },
    });

    // A merge points the row at another payee: a Monize edit.
    const [{ id: other }]: { id: string }[] = await dataSource.query(
      `INSERT INTO payees (user_id, name) VALUES ($1, 'Utilities') RETURNING id`,
      [userId],
    );
    await dataSource.query(
      `UPDATE transactions SET payee_id = $2 WHERE user_id = $1 AND payee_id IS NOT NULL`,
      [userId, other],
    );
    const merged = renamed.map((row) =>
      row.n === 2 ? { ...row, amount: "-12200/100" } : row,
    );
    const afterMerge = await h.runKmy(bytes(book(merged)));
    expect(afterMerge.result).toMatchObject({
      kmySync: {
        counts: { updated: 0, conflicts: 1 },
        conflicts: [{ reason: "changedInMonize" }],
      },
    });
  });

  it("updates a transfer split, its far row in the other account, and both balances", async () => {
    const splitTransfer = (amount: number) =>
      kmyTransaction(
        [
          leg("S0001", "A000001", `-${(amount + 50) * 100}/100`),
          leg("S0002", "A000010", "5000/100"),
          leg("S0003", "A000002", `${amount * 100}/100`),
        ],
        { id: kmyTxId(9), postdate: "2026-11-03" },
      );
    await h.runKmy(bytes(book([], { transfers: [splitTransfer(100)] })));
    expect(await h.balanceOf("Chequing")).toBeCloseTo(-150, 4);
    expect(await h.balanceOf("Savings")).toBeCloseTo(100, 4);

    const sync = await h.runKmy(
      bytes(book([], { transfers: [splitTransfer(130)] })),
    );
    expect(sync.result).toMatchObject({ kmySync: { counts: { updated: 1 } } });
    expect(await h.balanceOf("Chequing")).toBeCloseTo(-180, 4);
    expect(await h.balanceOf("Savings")).toBeCloseTo(130, 4);
    const splits: { amount: string }[] = await dataSource.query(
      `SELECT s.amount::text AS amount FROM transaction_splits s
         JOIN transactions t ON t.id = s.transaction_id
        WHERE t.user_id = $1 ORDER BY s.amount`,
      [userId],
    );
    expect(splits.map((row) => Number(row.amount))).toEqual([-130, -50]);
  });

  it("writes a mapped account's new rows in the Monize account's currency, whatever the wizard sends (6.4)", async () => {
    // First import: Chequing (ordinal 6) imported as EUR.
    await h.runKmy(bytes(book(FIRST)), {
      accounts: [{ handle: 6, include: true, currencyOverride: "EUR" }],
    });
    // The sync sends no override, and even excludes the account.
    const sync = await h.runKmy(bytes(book(SECOND)), {
      accounts: [{ handle: 6, include: false, currencyOverride: null }],
    });
    expect(sync.status).toBe("completed");
    expect(sync.result).toMatchObject({
      accountsCreated: 0,
      kmySync: { counts: { new: 1, updated: 1 } },
    });
    const currencies: { currency_code: string }[] = await dataSource.query(
      `SELECT DISTINCT currency_code FROM transactions WHERE user_id = $1`,
      [userId],
    );
    expect(currencies).toEqual([{ currency_code: "EUR" }]);
  });

  it("does not write a folded opening balance again when a later upload no longer folds it", async () => {
    const equity = kmyAccount(
      {
        id: "A000099",
        name: "Opening Balances",
        type: 16,
        parentaccount: "AStd::Equity",
      },
      { kvp: { OpeningBalanceAccount: "Yes" } },
    );
    const opening = kmyTransaction(
      [
        leg("S0001", "A000001", "100000/100"),
        leg("S0002", "A000099", "-100000/100"),
      ],
      { id: kmyTxId(50), postdate: "2026-10-01" },
    );
    const withOpening = (rows: Row[]) =>
      book(rows, { transfers: [opening] }).replace(
        "</ACCOUNTS>",
        `${equity}</ACCOUNTS>`,
      );

    const first = await h.runKmy(bytes(withOpening(FIRST)));
    expect(first.status).toBe("completed");
    expect(first.result).toMatchObject({ kmySync: { counts: { new: 3 } } });
    expect(await h.balanceOf("Chequing")).toBeCloseTo(2835, 4);

    // A transaction dated before the opening balance: it is no longer folded.
    const earlier: Row[] = [
      { n: 60, date: "2026-09-15", amount: "-500/100", category: "A000010" },
      ...FIRST,
    ];
    const sync = await h.runKmy(bytes(withOpening(earlier)));
    expect(sync.status).toBe("completed");
    expect(sync.result).toMatchObject({
      kmySync: { counts: { new: 1, updated: 0, conflicts: 0 } },
    });
    // 2835 - 5: the opening 1000 is not written a second time.
    expect(await h.balanceOf("Chequing")).toBeCloseTo(2830, 4);
  });

  it("gates a first import into a profile with unkeyed KMyMoney data, and writes with import alongside", async () => {
    // An import without keys leaves the keyless marker (4.3).
    const keyless = await h.runKmy(bytes(book(FIRST, { fileId: null })));
    expect(keyless.result).toMatchObject({ kmySync: { mode: "withoutKeys" } });
    expect(
      await count(
        "SELECT count(*) AS n FROM kmy_sync_files WHERE user_id = $1 AND kmm_file_id IS NULL",
      ),
    ).toBe(1);
    const before = await count(
      "SELECT count(*) AS n FROM transactions WHERE user_id = $1",
    );

    const refused = await h.runKmy(bytes(book(SECOND)));
    expect(refused.status).toBe("failed");
    expect(refused.errorKey).toBe("kmySyncNeedsStartFresh");
    expect(refused.dataCommitted).toBe(false);
    expect(
      await count("SELECT count(*) AS n FROM transactions WHERE user_id = $1"),
    ).toBe(before);

    const alongside = await h.runKmy(bytes(book(SECOND)), {
      importAlongside: true,
    });
    expect(alongside.status).toBe("completed");
    expect(alongside.result).toMatchObject({
      kmySync: { mode: "firstImport", counts: { new: 3 } },
    });
  });

  it("keeps a provider's close on a date a sync's file also prices", async () => {
    const synthetic = readKmyFixture("syntheticKmy");
    const first = await h.runKmy(synthetic);
    expect(first.status).toBe("completed");
    const [price]: { id: string; close_price: string }[] =
      await dataSource.query(
        `SELECT p.id, p.close_price::text AS close_price FROM security_prices p
         JOIN securities s ON s.id = p.security_id
        WHERE s.user_id = $1 ORDER BY p.price_date LIMIT 1`,
        [userId],
      );
    await dataSource.query(
      `UPDATE security_prices SET close_price = 999 WHERE id = $1`,
      [price.id],
    );

    const xml = readKmyFixture("syntheticXml");
    const sync = await h.runKmy(xml);
    expect(sync.status).toBe("completed");
    expect(sync.result).toMatchObject({
      kmySync: { mode: "sync", counts: { new: 0, updated: 0, conflicts: 0 } },
      transactionsCreated: 0,
      investmentTransactionsCreated: 0,
    });
    const [kept]: { close_price: string }[] = await dataSource.query(
      `SELECT close_price::text AS close_price FROM security_prices WHERE id = $1`,
      [price.id],
    );
    expect(Number(kept.close_price)).toBe(999);
  });

  it("does not wait on a lock another connection holds on an unchanged group's row", async () => {
    await h.runKmy(bytes(book(FIRST)));
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    try {
      await runner.startTransaction();
      await runner.query(
        `SELECT id FROM transactions WHERE user_id = $1 AND amount = -45 FOR UPDATE`,
        [userId],
      );
      const sync = await h.runKmy(bytes(book(SECOND)));
      expect(sync.status).toBe("completed");
      expect(sync.result).toMatchObject({
        kmySync: { counts: { updated: 1, new: 1 } },
      });
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  });

  describe("the preview (spec 7)", () => {
    const preview = async (xml: string, options = {}) => {
      const parser = h.module.get(KmyParserService);
      return withUserContext(userId, async () => {
        const parsed = await parser.parse({
          userId,
          buffer: toKmyBytes(xml, "gzip"),
          filename: "book.kmy",
          options,
        });
        return { parsed, sync: await parser.previewSync(userId, parsed) };
      });
    };

    it("counts what the commit then does, when nothing changes in between", async () => {
      expect((await preview(book(FIRST))).sync).toMatchObject({
        mode: "firstImport",
        needsStartFresh: false,
        counts: { new: 3 },
      });
      await h.runKmy(bytes(book(FIRST)));

      const { sync } = await preview(book(SECOND));
      expect(sync).toMatchObject({
        mode: "sync",
        counts: {
          new: 1,
          updated: 1,
          unchanged: 1,
          conflicts: 0,
          deletedInKmy: 1,
        },
      });
      expect(sync.lastSyncedAt).not.toBeNull();
      const job = await h.runKmy(bytes(book(SECOND)));
      expect(
        (job.result as unknown as { kmySync: { counts: unknown } }).kmySync
          .counts,
      ).toEqual(sync.counts);
    });

    it("turns an update the preview showed into a conflict when Monize changes the row before the commit (5.1)", async () => {
      await h.runKmy(bytes(book(FIRST)));
      expect((await preview(book(SECOND))).sync.counts).toMatchObject({
        updated: 1,
        conflicts: 0,
      });

      // Edited in Monize after the preview and before the start.
      await dataSource.query(
        `UPDATE transactions SET description = 'paid early' WHERE user_id = $1 AND amount = -120`,
        [userId],
      );
      const job = await h.runKmy(bytes(book(SECOND)));
      expect(job.result).toMatchObject({
        kmySync: {
          counts: { updated: 0, conflicts: 1 },
          conflicts: [{ reason: "changedInMonize" }],
        },
      });
      expect(
        (await rowsOf("Chequing")).find((row) => row.date === "2026-11-05"),
      ).toMatchObject({ amount: "-120.00000000", description: "paid early" });
    });

    it("names another synced file, a file without identity and the gate", async () => {
      await h.runKmy(bytes(book(FIRST)));
      const other = await preview(
        book(FIRST, { fileId: "{11111111-2222-4333-8444-555555555555}" }),
      );
      expect(other.sync).toMatchObject({
        mode: "firstImport",
        needsStartFresh: false,
      });
      expect(other.sync.otherFileSyncedAt).not.toBeNull();

      await h.runKmy(bytes(book(FIRST, { fileId: null })), {
        importAlongside: true,
      });
      expect((await preview(book(FIRST, { fileId: null }))).sync).toMatchObject(
        {
          mode: "withoutKeys",
          needsStartFresh: true,
        },
      );
    });

    it("includes a mapped account the wizard excluded (spec 6.4)", async () => {
      const exclude = {
        accounts: [{ handle: 6, include: false, currencyOverride: null }],
      };
      // Not mapped yet: the exclusion applies.
      expect(
        (await preview(book(FIRST), exclude)).parsed.accounts.accounts.map(
          (account) => account.name,
        ),
      ).not.toContain("Chequing");
      await h.runKmy(bytes(book(FIRST)));
      const excluded = await preview(book(SECOND), exclude);
      // Chequing is account ordinal 6 (after the five standard roots).
      expect(
        excluded.parsed.accounts.accounts.map((account) => account.name),
      ).toContain("Chequing");
      expect(excluded.sync.counts).toMatchObject({ new: 1, updated: 1 });
    });
  });
});
