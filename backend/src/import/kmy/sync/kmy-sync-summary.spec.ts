import type { MnyParsedFile } from "../../mny/mny-parser.service";
import type { MappedTransaction } from "../../mny/model/mny-import-model";
import { SyncRoute, fakeSyncManager } from "../__fixtures__/kmy-sync-manager";
import type { KmySyncOutcome, KmySyncStoredKey } from "./kmy-sync-classify";
import type { KmySyncSession } from "./kmy-sync-session";
import { KMY_SYNC_LIST_LIMIT, summarizeKmySync } from "./kmy-sync-summary";

function stored(id: string): KmySyncStoredKey {
  return {
    id,
    kmyTransactionId: id,
    hashVersion: 1,
    sourceHash: "h",
    monizeFingerprint: "f",
    rowCount: 1,
    sourceDeletedAt: null,
    rowsPresent: 1,
  };
}

function mappedRow(over: Partial<MappedTransaction>): MappedTransaction {
  return {
    id: "m",
    handle: 1,
    accountKey: "acct-1",
    transactionDate: "2026-11-05",
    amount: -125.4,
    currencyCode: "CAD",
    exchangeRate: 1,
    status: "UNRECONCILED" as MappedTransaction["status"],
    payeeHandle: 5,
    categoryHandle: null,
    description: null,
    referenceNumber: null,
    isTransfer: false,
    linkedTransactionId: null,
    splits: [],
    collapsedTradeHandle: null,
    tagHandles: [],
    ...over,
  };
}

function txRow(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    account_id: "acc-1",
    transaction_date: "2026-11-05",
    amount: "-121.00000000",
    currency_code: "CAD",
    exchange_rate: "1",
    status: "UNRECONCILED",
    reconciled_date: null,
    payee_id: null,
    payee_name: "Hydro",
    category_id: null,
    description: null,
    reference_number: null,
    is_transfer: false,
    linked_transaction_id: null,
    ...over,
  };
}

function session(
  outcomes: KmySyncOutcome[],
  over: Partial<KmySyncSession> = {},
): KmySyncSession {
  return {
    resolution: {
      mode: "sync",
      syncFileId: "sf-1",
      lastSyncedAt: "2026-11-30T12:00:00.000Z",
      otherFileSyncedAt: null,
      keylessMarker: false,
      needsStartFresh: false,
      gated: false,
    },
    fileId: "f",
    hashVersion: 1,
    view: {} as MnyParsedFile,
    mapped: {
      accountIdByKey: new Map([
        ["acct-1", "acc-1"],
        ["acct-2", "acc-2"],
      ]),
      categoryIdByFullName: new Map(),
      payeeIdByName: new Map(),
      tagIdByHandle: new Map(),
      securityIdByHandle: new Map(),
      billIdByHandle: new Map([[1, "st-1"]]),
    },
    payeeNameByHandle: new Map(),
    securitySymbolByHandle: new Map(),
    mappedGroups: new Map(),
    classification: {
      outcomes,
      counts: {
        new: 0,
        updated: 0,
        unchanged: 0,
        conflicts: 0,
        deletedInKmy: 0,
      },
    },
    plans: [],
    warnings: [],
    storedKeys: new Set(),
    ...over,
  };
}

const PARSED = {
  payees: { nameByHandle: new Map([[5, "Hydro One"]]) },
  accounts: {
    accounts: [
      {
        key: "acct-1",
        name: "Chequing",
        openingBalance: 100,
        currencyCode: "CAD",
      },
      {
        key: "acct-2",
        name: "Savings",
        openingBalance: 50,
        currencyCode: "CAD",
      },
    ],
  },
  bills: { bills: [{ handle: 1, nextDueDate: "2026-12-01" }] },
  moneyPlaces: new Map([["CAD", 4]]),
} as unknown as MnyParsedFile;

const COMMON: SyncRoute[] = [
  {
    match: "opening_balance::text",
    rows: [
      { id: "acc-1", opening_balance: "100.00000000" },
      { id: "acc-2", opening_balance: "40.00000000" },
    ],
  },
  {
    match: "FROM accounts WHERE id = ANY($1) AND user_id",
    rows: [
      { id: "acc-1", name: "Chequing", currency_code: "CAD" },
      { id: "acc-2", name: "Savings", currency_code: "USD" },
    ],
  },
  {
    match: "FROM scheduled_transactions s",
    rows: [{ id: "st-1", name: "Rent", next_due_date: "2026-11-01" }],
  },
];

describe("summarizeKmySync (spec 7)", () => {
  it("shows each conflict with the KMyMoney row on the Monize row's account", async () => {
    const fake = fakeSyncManager([
      ...COMMON,
      {
        match: "FROM kmy_sync_transaction_rows",
        rows: [
          {
            sync_transaction_id: "k-1",
            transaction_id: "t-b",
            investment_transaction_id: null,
          },
          {
            sync_transaction_id: "k-1",
            transaction_id: "t-a",
            investment_transaction_id: null,
          },
        ],
      },
      {
        match: "FROM transactions",
        rows: [
          txRow("t-a", {
            account_id: "acc-2",
            amount: "73.00000000",
            currency_code: "USD",
          }),
          txRow("t-b"),
        ],
      },
    ]);
    const outcomes: KmySyncOutcome[] = [
      {
        kind: "conflict",
        key: "k-1",
        stored: stored("k-1"),
        clearDeleted: false,
        reason: "changedInMonize",
      },
    ];
    const result = await summarizeKmySync(
      fake.manager,
      "user-1",
      PARSED,
      session(outcomes, {
        mappedGroups: new Map([
          [
            "k-1",
            {
              key: "k-1",
              transactions: [
                mappedRow({ id: "m-1", accountKey: "acct-1", amount: -100 }),
                mappedRow({ id: "m-2", accountKey: "acct-2", amount: 75 }),
              ],
              investments: [],
            },
          ],
        ]),
      }),
    );

    // t-a is the lowest id: its account is Savings, so KMyMoney's is m-2.
    expect(result.conflicts).toEqual([
      {
        reason: "changedInMonize",
        date: "2026-11-05",
        accountName: "Savings",
        amount: 73,
        currencyCode: "USD",
        payeeName: "Hydro",
        kmyDate: "2026-11-05",
        kmyAmount: 75,
        kmyPayeeName: "Hydro One",
      },
    ]);
    expect(result.mappedAccountKeys).toEqual(["acct-1", "acct-2"]);
    expect(result.openingBalanceDiffers).toEqual([
      {
        accountName: "Savings",
        kmyAmount: 50,
        monizeAmount: 40,
        currencyCode: "CAD",
      },
    ]);
    expect(result.schedulesBehind).toEqual([
      {
        name: "Rent",
        kmyNextDueDate: "2026-12-01",
        monizeNextDueDate: "2026-11-01",
      },
    ]);
  });

  it("leaves an unknown Monize figure null: every row gone, or an investment row without a total", async () => {
    const fake = fakeSyncManager([
      ...COMMON,
      {
        match: "FROM kmy_sync_transaction_rows",
        rows: [
          {
            sync_transaction_id: "k-2",
            transaction_id: null,
            investment_transaction_id: "i-1",
          },
        ],
      },
      {
        match: "FROM investment_transactions",
        rows: [
          {
            id: "i-1",
            account_id: "acc-1",
            action: "BUY",
            transaction_date: "2026-11-02",
            security_id: null,
            quantity: null,
            price: null,
            commission: null,
            total_amount: null,
            description: null,
            transaction_id: null,
          },
        ],
      },
    ]);
    const result = await summarizeKmySync(
      fake.manager,
      "user-1",
      PARSED,
      session([
        {
          kind: "conflict",
          key: "k-1",
          stored: stored("k-1"),
          clearDeleted: false,
          reason: "deletedInMonize",
        },
        {
          kind: "conflict",
          key: "k-2",
          stored: stored("k-2"),
          clearDeleted: false,
          reason: "investmentChanged",
        },
        { kind: "deletedInKmy", key: "k-3", stored: stored("k-3") },
      ]),
    );
    expect(
      result.conflicts.map((row) => [row.reason, row.amount, row.date]),
    ).toEqual([
      ["deletedInMonize", null, ""],
      ["investmentChanged", null, "2026-11-02"],
    ]);
    expect(result.conflicts[1].currencyCode).toBe("CAD");
    expect(result.deletedInKmy).toEqual([
      expect.objectContaining({
        reason: "deletedInKmy",
        kmyDate: null,
        kmyAmount: null,
      }),
    ]);
  });

  it("caps each list and sorts it by date then account", async () => {
    const outcomes: KmySyncOutcome[] = Array.from(
      { length: KMY_SYNC_LIST_LIMIT + 5 },
      (_, index) => ({
        kind: "deletedInKmy" as const,
        key: `k-${index}`,
        stored: stored(`k-${index}`),
      }),
    );
    const fake = fakeSyncManager([
      ...COMMON,
      {
        match: "FROM kmy_sync_transaction_rows",
        rows: outcomes.map((_, index) => ({
          sync_transaction_id: `k-${index}`,
          transaction_id: `t-${index}`,
          investment_transaction_id: null,
        })),
      },
      {
        match: "FROM transactions",
        rows: outcomes.map((_, index) =>
          txRow(`t-${index}`, {
            transaction_date: `2026-${String((index % 12) + 1).padStart(2, "0")}-01`,
          }),
        ),
      },
    ]);
    const result = await summarizeKmySync(
      fake.manager,
      "user-1",
      PARSED,
      session(outcomes),
    );
    expect(result.deletedInKmy).toHaveLength(KMY_SYNC_LIST_LIMIT);
    expect(result.deletedInKmy[0].date).toBe("2026-01-01");
    expect(
      result.deletedInKmy.every(
        (row, index, rows) => index === 0 || rows[index - 1].date <= row.date,
      ),
    ).toBe(true);
  });

  it("reads nothing for a first import with no mapped entity", async () => {
    const fake = fakeSyncManager();
    const result = await summarizeKmySync(
      fake.manager,
      "user-1",
      PARSED,
      session([], {
        mapped: {
          accountIdByKey: new Map(),
          categoryIdByFullName: new Map(),
          payeeIdByName: new Map(),
          tagIdByHandle: new Map(),
          securityIdByHandle: new Map(),
          billIdByHandle: new Map(),
        },
      }),
    );
    expect(result).toMatchObject({
      conflicts: [],
      deletedInKmy: [],
      openingBalanceDiffers: [],
      schedulesBehind: [],
      mappedAccountKeys: [],
    });
    expect(fake.calls).toHaveLength(0);
  });
});
