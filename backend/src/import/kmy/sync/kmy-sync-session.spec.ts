import { InvestmentAction } from "../../../securities/entities/investment-transaction.entity";
import type { MnyParsedFile } from "../../mny/mny-parser.service";
import type { MappedInvestmentTransaction } from "../../mny/model/mny-import-model";
import { syntheticKmyFile } from "../__fixtures__/kmy-raw-builders";
import { SyncRoute, fakeSyncManager } from "../__fixtures__/kmy-sync-manager";
import { mapKmyFile } from "../map/kmy-map-file";
import { KmySyncNeedsStartFreshError } from "../model/kmy-errors";
import {
  finishKmySync,
  mergeKmyAccounts,
  mergeKmyCategories,
  mergeKmyPayees,
  mergeKmySecurities,
  mergeKmyTags,
  newRowAccountIds,
  prepareKmySync,
} from "./kmy-sync-session";

const FILE = "0a1b2c3d-4e5f-4071-8293-a4b5c6d7e8f9";
const SYNCED = new Date("2026-11-30T12:00:00Z");

function parsedFile(fileId: string | null = FILE): MnyParsedFile {
  const raw = syntheticKmyFile();
  return mapKmyFile(
    { ...raw, fileInfo: { ...raw.fileInfo, fileId } },
    {
      userDefaultCurrency: "USD",
      phoneRegion: null,
      coinDecimals: new Map(),
      asOf: "2026-06-01",
    },
  );
}

const SYNC_FILE: SyncRoute = {
  match: "FROM kmy_sync_files",
  rows: [{ id: "sf-1", kmm_file_id: FILE, last_synced_at: SYNCED }],
};

/** Every key of the file stored, with the file's own hashes and one row each. */
function storedKeys(parsed: MnyParsedFile, except: string[] = []): SyncRoute {
  return {
    match: "FROM kmy_sync_transactions k",
    rows: [...(parsed.kmySync?.sourceHashes ?? [])]
      .filter(([key]) => !except.includes(key))
      .map(([key, hash]) => ({
        id: `k-${key}`,
        kmy_transaction_id: key,
        hash_version: 1,
        source_hash: hash,
        monize_fingerprint: "fp",
        row_count: 1,
        source_deleted_at: null,
        rows_present: 1,
      })),
  };
}

const ENTITIES: SyncRoute = {
  match: "COALESCE(account_id, category_id",
  rows: [
    { kind: "account", kmy_id: "A000001", target_id: "acc-checking" },
    { kind: "account", kmy_id: "A000005", target_id: "acc-cash" },
    { kind: "account", kmy_id: "A000004", target_id: "acc-brokerage" },
    { kind: "category", kmy_id: "A000007", target_id: "cat-7" },
    { kind: "payee", kmy_id: "P000001", target_id: "pay-1" },
    { kind: "tag", kmy_id: "G000001", target_id: "tag-1" },
    { kind: "security", kmy_id: "E000001", target_id: "sec-1" },
    { kind: "schedule", kmy_id: "SCH000001", target_id: "st-1" },
  ],
};

const PAYEE_NAMES: SyncRoute = {
  match: "SELECT id, name FROM payees",
  rows: [{ id: "pay-1", name: "The Corner Market" }],
};

const CURRENCIES: SyncRoute = {
  match: "SELECT id, name, currency_code",
  rows: [
    { id: "acc-checking", name: "Checking", currency_code: "USD" },
    { id: "acc-cash", name: "Brokerage Account - Cash", currency_code: "USD" },
    {
      id: "acc-brokerage",
      name: "Brokerage Account - Brokerage",
      currency_code: "USD",
    },
  ],
};

describe("prepareKmySync", () => {
  it("writes the whole file on a first import, classing every written group new", async () => {
    const parsed = parsedFile();
    const fake = fakeSyncManager([{ match: "FROM kmy_sync_files", rows: [] }]);
    const session = await prepareKmySync(fake.manager, "user-1", parsed);

    expect(session.resolution.mode).toBe("firstImport");
    expect(session.view.transactions.transactions).toHaveLength(
      parsed.transactions.transactions.length,
    );
    expect(session.view.accounts.accounts).toHaveLength(
      parsed.accounts.accounts.length,
    );
    // Two opening balances are folded and write no row: never new (row 12).
    expect(session.classification.counts.new).toBe(9);
    expect(session.storedKeys.size).toBe(0);
  });

  it("refuses a gated commit before any write, and lets the preview read it", async () => {
    const parsed = parsedFile();
    const marker = fakeSyncManager([
      {
        match: "FROM kmy_sync_files",
        rows: [{ id: "sf-0", kmm_file_id: null, last_synced_at: SYNCED }],
      },
    ]);
    await expect(
      prepareKmySync(marker.manager, "user-1", parsed),
    ).rejects.toBeInstanceOf(KmySyncNeedsStartFreshError);
    expect(marker.callsWith("INSERT")).toHaveLength(0);

    const preview = await prepareKmySync(marker.manager, "user-1", parsed, {
      lock: false,
    });
    expect(preview.resolution.needsStartFresh).toBe(true);
  });

  it("takes mapped entities and settled groups out of what the writers write", async () => {
    const parsed = parsedFile();
    const fake = fakeSyncManager([
      SYNC_FILE,
      ENTITIES,
      storedKeys(parsed),
      PAYEE_NAMES,
      CURRENCIES,
    ]);
    const session = await prepareKmySync(fake.manager, "user-1", parsed);

    expect(session.resolution.mode).toBe("sync");
    expect(session.classification.counts).toMatchObject({
      new: 0,
      unchanged: 11,
    });
    expect(session.view.transactions.transactions).toHaveLength(0);
    expect(session.view.investments.transactions).toHaveLength(0);
    expect(session.view.accounts.accounts.map((a) => a.name)).toEqual([
      "EUR Savings",
      "Old Savings",
    ]);
    expect(session.view.payees.payees.map((p) => p.name)).toEqual([
      "City Power",
    ]);
    expect(session.view.categories.categories).toHaveLength(4);
    expect(session.view.tags.tags).toHaveLength(0);
    expect(session.view.securities.securities).toHaveLength(0);
    expect(session.view.bills.bills).toHaveLength(0);
    // A mapped payee is written under its Monize name.
    expect(session.payeeNameByHandle.get(1)).toBe("The Corner Market");
    expect(PAYEE_NAMES.match).toBeTruthy();
    expect(fake.callsWith("FROM payees")[0].params).toEqual([
      ["pay-1"],
      "user-1",
    ]);
  });

  it("refuses rows into a mapped account whose currency changed since the parse", async () => {
    const parsed = parsedFile();
    const fake = fakeSyncManager([
      SYNC_FILE,
      ENTITIES,
      storedKeys(parsed, ["T000000000000000006"]),
      {
        match: "SELECT id, name, currency_code",
        rows: [{ id: "acc-checking", name: "Checking", currency_code: "CAD" }],
      },
    ]);
    await expect(
      prepareKmySync(fake.manager, "user-1", parsed),
    ).rejects.toThrow(/uses CAD/);
  });

  it("locks only the mapped accounts new rows land in, with the differing groups' (6.2)", async () => {
    const parsed = parsedFile();
    const fake = fakeSyncManager([
      SYNC_FILE,
      ENTITIES,
      storedKeys(parsed, ["T000000000000000006"]),
      CURRENCIES,
    ]);
    const session = await prepareKmySync(fake.manager, "user-1", parsed);
    expect(session.classification.counts.new).toBe(1);
    const lock = fake.calls.find(
      (call) =>
        call.sql.includes("FROM accounts") && call.sql.includes("FOR UPDATE"),
    );
    expect(lock?.params).toEqual([["acc-checking"], "user-1"]);
  });

  it("writes a share transfer whose other half is already synced unpaired (5.6)", async () => {
    const base = parsedFile();
    const row = base.investments.transactions[0];
    const pair: MappedInvestmentTransaction[] = [
      {
        ...row,
        id: "inv-out",
        sourceId: "T000000000000000010",
        action: InvestmentAction.TRANSFER_OUT,
        linkedInvestmentId: "inv-in",
      },
      {
        ...row,
        id: "inv-in",
        sourceId: "T000000000000000011",
        action: InvestmentAction.TRANSFER_IN,
        linkedInvestmentId: "inv-out",
      },
    ];
    const parsed: MnyParsedFile = {
      ...base,
      investments: { ...base.investments, transactions: pair },
    };
    const fake = fakeSyncManager([
      SYNC_FILE,
      ENTITIES,
      storedKeys(parsed, ["T000000000000000011"]),
      CURRENCIES,
    ]);
    const session = await prepareKmySync(fake.manager, "user-1", parsed);
    expect(session.view.investments.transactions).toEqual([
      expect.objectContaining({
        id: "inv-in",
        action: InvestmentAction.ADD_SHARES,
        linkedInvestmentId: null,
      }),
    ]);
    expect(session.warnings).toEqual([
      expect.objectContaining({ code: "kmySyncTransferPartnerSynced" }),
    ]);
  });

  it("warns when new rows land on a mapped security held in another currency, and keeps it mapped", async () => {
    const parsed = parsedFile();
    const trade = parsed.investments.transactions[0];
    const security = parsed.securities.securities[0];
    const fake = fakeSyncManager([
      SYNC_FILE,
      ENTITIES,
      storedKeys(parsed, [trade.sourceId as string]),
      {
        match: "symbol, currency_code FROM securities",
        rows: [{ id: "sec-1", symbol: "HELD", currency_code: "CAD" }],
      },
      CURRENCIES,
    ]);
    const session = await prepareKmySync(fake.manager, "user-1", parsed);

    expect(session.view.investments.transactions).toHaveLength(1);
    expect(session.warnings).toEqual([
      {
        code: "kmySyncSecurityCurrencyDiffers",
        subject: `HELD (Monize: CAD, KMyMoney: ${security.currencyCode})`,
      },
    ]);
    expect(session.securitySymbolByHandle.get(security.handle)).toBe("HELD");
    expect(session.view.securities.securities).toHaveLength(0);
  });

  it("turns a TRANSFER_OUT into REMOVE_SHARES and leaves another action as it is", async () => {
    const base = parsedFile();
    const row = base.investments.transactions[0];
    const parsed: MnyParsedFile = {
      ...base,
      investments: {
        ...base.investments,
        transactions: [
          {
            ...row,
            id: "a",
            action: InvestmentAction.TRANSFER_OUT,
            linkedInvestmentId: "gone",
          },
          {
            ...row,
            id: "b",
            action: InvestmentAction.BUY,
            linkedInvestmentId: "gone",
          },
        ],
      },
    };
    const session = await prepareKmySync(
      fakeSyncManager([{ match: "FROM kmy_sync_files", rows: [] }]).manager,
      "user-1",
      parsed,
    );
    expect(session.view.investments.transactions.map((r) => r.action)).toEqual([
      InvestmentAction.REMOVE_SHARES,
      InvestmentAction.BUY,
    ]);
  });
});

describe("newRowAccountIds", () => {
  it("names the mapped accounts of rows whose key is not stored", () => {
    const parsed = parsedFile();
    const mapped = {
      accountIdByKey: new Map([
        ["acct-6", "acc-checking"],
        ["acct-9", "acc-cash"],
        ["acct-8", "acc-brokerage"],
      ]),
      categoryIdByFullName: new Map(),
      payeeIdByName: new Map(),
      tagIdByHandle: new Map(),
      securityIdByHandle: new Map(),
      billIdByHandle: new Map(),
    };
    const none = new Map();
    expect(newRowAccountIds(parsed, none, mapped).sort()).toEqual([
      "acc-brokerage",
      "acc-cash",
      "acc-checking",
    ]);
    const all = new Map(
      [...(parsed.kmySync?.sourceHashes.keys() ?? [])].map((key) => [
        key,
        {} as never,
      ]),
    );
    expect(newRowAccountIds(parsed, all, mapped)).toEqual([]);
  });
});

describe("the merges (6.4)", () => {
  it("pass a writer's result through without a session, and add the mapped ids with one", async () => {
    const written = {
      idByKey: new Map([["acct-7", "acc-eur"]]),
      created: 1,
      reused: 0,
      reusedIds: new Set<string>(),
    };
    expect(mergeKmyAccounts(null, written)).toBe(written);
    const parsed = parsedFile();
    const session = await prepareKmySync(
      fakeSyncManager([
        SYNC_FILE,
        ENTITIES,
        storedKeys(parsed),
        PAYEE_NAMES,
        CURRENCIES,
      ]).manager,
      "user-1",
      parsed,
    );
    const accounts = mergeKmyAccounts(session, written);
    expect(accounts.idByKey.get("acct-6")).toBe("acc-checking");
    expect(accounts.reusedIds.has("acc-checking")).toBe(true);
    expect(accounts.reused).toBe(3);
    expect(
      mergeKmyCategories(session, {
        idByFullName: new Map(),
        created: 0,
      }).idByFullName.get("11"),
    ).toBe("cat-7");
    expect(
      mergeKmyPayees(session, { idByName: new Map(), created: 0 }).idByName.get(
        "Corner Market",
      ),
    ).toBe("pay-1");
    expect(
      mergeKmyTags(session, {
        idByHandle: new Map(),
        created: 0,
      }).idByHandle.get(1),
    ).toBe("tag-1");
    expect(
      mergeKmySecurities(session, {
        idByHandle: new Map(),
        created: 0,
        reused: 0,
      }).idByHandle.get(1),
    ).toBe("sec-1");
    const plain = { idByFullName: new Map(), created: 0 };
    expect(mergeKmyCategories(null, plain)).toBe(plain);
    expect(
      mergeKmyPayees(null, { idByName: new Map(), created: 0 }).created,
    ).toBe(0);
    expect(
      mergeKmyTags(null, { idByHandle: new Map(), created: 2 }).created,
    ).toBe(2);
    expect(
      mergeKmySecurities(null, { idByHandle: new Map(), created: 0, reused: 1 })
        .reused,
    ).toBe(1);
  });
});

describe("finishKmySync", () => {
  const written = (parsed: MnyParsedFile) => ({
    accountIdByKey: new Map(
      parsed.accounts.accounts.map((a) => [a.key, `id-${a.key}`]),
    ),
    categoryIdByFullName: new Map(
      parsed.categories.categories.map((c) => [c.fullName, `id-${c.fullName}`]),
    ),
    payeeIdByName: new Map(
      parsed.payees.payees.map((p) => [p.name, `id-${p.name}`]),
    ),
    tagIdByHandle: new Map(
      parsed.tags.tags.map((t) => [t.handle, `tag-${t.handle}`]),
    ),
    securityIdByHandle: new Map(
      parsed.securities.securities.map((s) => [s.handle, `sec-${s.handle}`]),
    ),
    billIdByHandle: new Map(
      parsed.bills.bills.map((b) => [b.handle, `st-${b.handle}`]),
    ),
    writtenTransactionIds: new Set(
      parsed.transactions.transactions.map((t) => t.id),
    ),
  });

  it("leaves the keyless marker after an import without keys", async () => {
    const parsed = parsedFile(null);
    const fake = fakeSyncManager([{ match: "FROM kmy_sync_files", rows: [] }]);
    const session = await prepareKmySync(fake.manager, "user-1", parsed);
    expect(session.resolution.mode).toBe("withoutKeys");
    await finishKmySync(fake.manager, "user-1", session, written(parsed));
    expect(fake.callsWith("NULL, CURRENT_TIMESTAMP")).toHaveLength(1);
    expect(fake.callsWith("INSERT INTO kmy_sync_transactions")).toHaveLength(0);
  });

  it("records the mappings and a key per written group on a first import, folded openings with no rows", async () => {
    const parsed = parsedFile();
    const fake = fakeSyncManager([
      { match: "FROM kmy_sync_files", rows: [] },
      { match: "INSERT INTO kmy_sync_files", rows: [{ id: "sf-1" }] },
      {
        match: "SELECT id, transaction_id FROM investment_transactions",
        rows: (params: readonly unknown[]) =>
          (params[0] as string[]).map((id) => ({
            id,
            transaction_id: `cash-${id}`,
          })),
      },
      {
        match: "INSERT INTO kmy_sync_transactions",
        rows: (params: readonly unknown[]) => {
          const ids: { id: string; kmy_transaction_id: string }[] = [];
          for (let i = 2; i < params.length; i += 5) {
            ids.push({
              id: `k-${String(params[i])}`,
              kmy_transaction_id: String(params[i]),
            });
          }
          return ids;
        },
      },
    ]);
    const session = await prepareKmySync(fake.manager, "user-1", parsed);
    const finished = await finishKmySync(
      fake.manager,
      "user-1",
      session,
      written(parsed),
    );

    expect(finished.classification.counts.new).toBe(9);
    const keys = fake.callsWith("INSERT INTO kmy_sync_transactions")[0].params;
    // 9 groups and 2 folded openings, five values each after user and file.
    expect((keys.length - 2) / 5).toBe(11);
    const rowCounts = keys.filter((_, i) => i >= 2 && (i - 2) % 5 === 4);
    expect(rowCounts.filter((count) => count === 0)).toHaveLength(2);
    // A trade's cash row joins its group.
    expect(
      fake.callsWith("INSERT INTO kmy_sync_transaction_rows")[0].params,
    ).toContain("cash-" + parsed.investments.transactions[0].id);
    expect(fake.callsWith("account_id)")).toHaveLength(1);
    expect(fake.callsWith("UPDATE accounts")).toHaveLength(0);
  });

  it("refreshes updated and conflicting keys, marks deletions and credits new rows in mapped accounts", async () => {
    const parsed = parsedFile();
    const changed = "T000000000000000003";
    const gone = "T999";
    const keys = storedKeys(parsed, ["T000000000000000006"]);
    const keyRows = (keys.rows as Record<string, unknown>[]).map((row) =>
      row.kmy_transaction_id === changed ? { ...row, source_hash: "old" } : row,
    );
    keyRows.push({
      id: "k-gone",
      kmy_transaction_id: gone,
      hash_version: 1,
      source_hash: "h",
      monize_fingerprint: "fp",
      row_count: 1,
      source_deleted_at: null,
      rows_present: 1,
    });
    const fake = fakeSyncManager([
      SYNC_FILE,
      ENTITIES,
      { match: "FROM kmy_sync_transactions k", rows: keyRows },
      CURRENCIES,
      PAYEE_NAMES,
      {
        match: "FROM kmy_sync_transaction_rows",
        rows: [
          {
            sync_transaction_id: `k-${changed}`,
            transaction_id: "t-3",
            investment_transaction_id: null,
          },
        ],
      },
      { match: "INSERT INTO kmy_sync_files", rows: [{ id: "sf-1" }] },
      {
        match: "INSERT INTO kmy_sync_transactions",
        rows: [{ id: "k-new", kmy_transaction_id: "T000000000000000006" }],
      },
      {
        match: "AS delta",
        rows: [
          {
            account_id: "acc-checking",
            currency_code: "USD",
            delta: "-75.00000000",
          },
        ],
      },
    ]);
    const session = await prepareKmySync(fake.manager, "user-1", parsed);
    // The changed group's stored fingerprint "fp" differs from the empty
    // group's read here, so it is a Monize change: acknowledged (5.4).
    expect(session.classification.counts).toMatchObject({
      new: 1,
      conflicts: 1,
      deletedInKmy: 1,
    });
    const finished = await finishKmySync(
      fake.manager,
      "user-1",
      session,
      written(parsed),
    );

    expect(fake.callsWith("SET hash_version = $2")[0].params[0]).toBe(
      `k-${changed}`,
    );
    expect(fake.callsWith("source_deleted_at IS NULL")[0].params).toEqual([
      ["k-gone"],
    ]);
    expect(fake.callsWith("UPDATE accounts")[0].params).toEqual([
      -75,
      "acc-checking",
    ]);
    expect([...finished.affectedAccountIds]).toEqual(["acc-checking"]);
  });
});
