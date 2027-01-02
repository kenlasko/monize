import type { DataSource } from "typeorm";
import { SimplefinProvider } from "./simplefin.provider";
import { SimplefinClient } from "./simplefin.client";
import { SimplefinTransportError } from "./simplefin.transport";
import { SimplefinRequestBudgetService } from "../../simplefin-request-budget.service";
import { SimplefinReadStoreService } from "../../simplefin-read-store.service";
import { hashToken } from "../../../auth/crypto.util";
import { simplefinAccountId } from "./simplefin.identity";
import { planBankImport } from "../../bank-transaction-planner";
import { createScopedDbMocks } from "../../../test-helpers/scoped-db-testing";
import { simplefinAccessUrl } from "../../bank-sync-testing";
import { simplefinWindowsPadded } from "./simplefin.windows";

jest.mock("../../../common/db/scoped-db", () =>
  jest
    .requireActual("../../../test-helpers/scoped-db-testing")
    .scopedDbMockModule(),
);

const origin = "https://bridge.simplefin.org";
const creds = {
  provider: "simplefin" as const,
  credentialId: "credential",
  accessUrl: simplefinAccessUrl(`${origin}/simplefin`, "user", "bridge-opaque"),
};
const range = { dateFrom: "2026-10-01", dateTo: "2026-10-19" };
/** The days a stored download says it covers, when it is the whole range. */
const covered = { dateFrom: range.dateFrom, dateTo: range.dateTo };
/** The stored-read range a reader in this process's time zone asks for. */
const storedRange = () => ({ ...range, padded: simplefinWindowsPadded() });
const id = (account: string) => simplefinAccountId(origin, "con", account);
const tx = (over: Record<string, unknown> = {}) => ({
  id: "same-id",
  posted: Date.parse("2026-10-15T12:00:00Z") / 1000,
  amount: "-12.3456",
  description: "A purchase",
  ...over,
});
const payload = () => ({
  connections: [{ conn_id: "con", org_id: "org", name: "Bank" }],
  accounts: ["a", "b"].map((name) => ({
    id: name,
    conn_id: "con",
    name,
    currency: "USD",
    balance: "-50.2500",
    "balance-date": Date.parse("2026-10-19T12:00:00Z") / 1000,
    transactions: [tx()],
  })),
  errlist: [] as Array<Record<string, unknown>>,
});

describe("SimpleFIN operation-scoped batch reader", () => {
  const { dataSource, manager } = createScopedDbMocks();
  const budget: jest.Mocked<Pick<SimplefinRequestBudgetService, "reserve">> = {
    reserve: jest.fn(),
  };
  const client: jest.Mocked<Pick<SimplefinClient, "accounts">> = {
    accounts: jest.fn(),
  };
  const store: jest.Mocked<Pick<SimplefinReadStoreService, "find" | "save">> = {
    find: jest.fn(),
    save: jest.fn(),
  };
  const service = () =>
    new SimplefinProvider(
      dataSource as unknown as DataSource,
      budget as unknown as SimplefinRequestBudgetService,
      client as unknown as SimplefinClient,
      store as unknown as SimplefinReadStoreService,
    );
  beforeEach(() => {
    jest.clearAllMocks();
    client.accounts.mockReset();
    budget.reserve.mockReset();
    store.find.mockReset().mockResolvedValue(null);
    store.save.mockReset().mockResolvedValue("2026-12-18T10:00:00.000Z");
    manager.query.mockResolvedValue([]);
    budget.reserve.mockResolvedValue({
      allowed: true,
      remaining: 23,
      nextEligibleAt: null,
    });
    client.accounts.mockResolvedValue(payload());
  });
  it("reads transactions and signed balance together with one quota reservation", async () => {
    const result = await service().readAccount("owner", creds, id("a"), range);
    expect(result.balance?.amount).toBe("-50.2500");
    expect(result.transactions[0]).toMatchObject({
      amount: "12.3456",
      direction: "debit",
    });
    expect(client.accounts).toHaveBeenCalledTimes(1);
    expect(budget.reserve).toHaveBeenCalledTimes(1);
  });
  it("shares one account set across accounts in the same operation", async () => {
    const reader = service();
    await reader.withReadContext("owner", [], async () => {
      await reader.readAccount("owner", creds, id("a"), range);
      await reader.readAccount("owner", creds, id("b"), range);
    });
    expect(client.accounts).toHaveBeenCalledTimes(1);
  });
  it("downloads for every operation that may not reuse a download, and stores each one", async () => {
    const reader = service();
    const first = await reader.readAccount("owner", creds, id("a"), range);
    await reader.readAccount("owner", creds, id("a"), range);
    expect(client.accounts).toHaveBeenCalledTimes(2);
    expect(store.find).not.toHaveBeenCalled();
    expect(store.save).toHaveBeenCalledTimes(2);
    expect(store.save).toHaveBeenCalledWith(
      {
        userId: "owner",
        credentialId: "credential",
        accessUrlHash: hashToken(creds.accessUrl),
      },
      storedRange(),
      // The range ended before today: it does not reach the present.
      false,
      [payload()],
      // The bank accounts it can answer for.
      new Set([id("a"), id("b")]),
    );
    expect(first.download).toEqual({
      fetchedAt: "2026-12-18T10:00:00.000Z",
      reused: false,
    });
  });
  it("answers a preview from a stored download without asking SimpleFIN or spending quota", async () => {
    store.find.mockResolvedValue({
      fetchedAt: "2026-12-18T08:00:00.000Z",
      ...covered,
      payloads: [payload()],
    });
    const reader = service();
    const read = await reader.withStoredReads(() =>
      reader.readAccount("owner", creds, id("a"), range),
    );
    expect(read.transactions[0]).toMatchObject({ amount: "12.3456" });
    expect(read.balance?.amount).toBe("-50.2500");
    expect(read.download).toEqual({
      fetchedAt: "2026-12-18T08:00:00.000Z",
      reused: true,
    });
    expect(store.find).toHaveBeenCalledWith(
      {
        userId: "owner",
        credentialId: "credential",
        accessUrlHash: hashToken(creds.accessUrl),
      },
      storedRange(),
      { review: false },
    );
    expect(client.accounts).not.toHaveBeenCalled();
    expect(budget.reserve).not.toHaveBeenCalled();
    expect(store.save).not.toHaveBeenCalled();
  });
  it("maps a stored download's every window, and downloads instead when one leaves the account blocked", async () => {
    const partial = payload();
    partial.accounts = partial.accounts.slice(1);
    store.find.mockResolvedValue({
      fetchedAt: "2026-12-18T08:00:00.000Z",
      ...covered,
      payloads: [payload(), partial],
    });
    const reader = service();
    const read = await reader.withStoredReads(() =>
      reader.readAccount("owner", creds, id("a"), range),
    );
    expect(client.accounts).toHaveBeenCalledTimes(1);
    expect(store.save).toHaveBeenCalledTimes(1);
    expect(read.download).toEqual({
      fetchedAt: "2026-12-18T10:00:00.000Z",
      reused: false,
    });
    // The other account was usable in the stored read: still answered from it.
    const other = await reader.withStoredReads(() =>
      reader.readAccount("owner", creds, id("b"), range),
    );
    expect(other.download!.reused).toBe(true);
    expect(client.accounts).toHaveBeenCalledTimes(1);
  });
  it("downloads instead of answering from a stored download made before the account existed", async () => {
    const before = payload();
    before.accounts = before.accounts.slice(1);
    store.find.mockResolvedValue({
      fetchedAt: "2026-12-18T08:00:00.000Z",
      ...covered,
      payloads: [before],
    });
    const reader = service();
    const read = await reader.withStoredReads(() =>
      reader.readAccount("owner", creds, id("a"), range),
    );
    expect(read.transactions[0]).toMatchObject({ amount: "12.3456" });
    expect(read.download!.reused).toBe(false);
    expect(budget.reserve).toHaveBeenCalledTimes(1);
    expect(client.accounts).toHaveBeenCalledTimes(1);
  });
  it("still refuses an account the new download leaves blocked, quoting SimpleFIN", async () => {
    const before = payload();
    before.accounts = before.accounts.slice(1);
    store.find.mockResolvedValue({
      fetchedAt: "2026-12-18T08:00:00.000Z",
      ...covered,
      payloads: [before],
    });
    const blocked = payload();
    blocked.errlist = [
      {
        code: "act.failed",
        conn_id: "con",
        account_id: "a",
        msg: "Sign in again.",
      },
    ];
    client.accounts.mockResolvedValue(blocked);
    const reader = service();
    await expect(
      reader.withStoredReads(() =>
        reader.readAccount("owner", creds, id("a"), range),
      ),
    ).rejects.toMatchObject({ kind: "invalid_response", shownToUser: true });
    expect(client.accounts).toHaveBeenCalledTimes(1);
  });
  describe("for the review of rows that wait (issue #3491)", () => {
    const unread = { dateFrom: "2026-10-12", dateTo: "2026-10-19" };
    const stored = (fetchedAt: string, data: unknown) => ({
      fetchedAt,
      dateFrom: "2026-10-10",
      dateTo: "2026-10-17",
      payloads: [data],
    });
    /** A download the first account failed in. */
    const failed = () => {
      const data = payload();
      data.errlist = [
        {
          code: "act.failed",
          conn_id: "con",
          account_id: "a",
          msg: "Sign in again.",
        },
      ];
      return data;
    };
    const review = (reader: SimplefinProvider) =>
      reader.withStoredReads(
        () => reader.readAccount("owner", creds, id("a"), range),
        {
          review: unread,
          confirmation: true,
          shown: "2026-10-17T08:00:00.000Z",
        },
      );

    it("asks for the unread days alone, and says which days answered", async () => {
      store.find.mockResolvedValue(
        stored("2026-10-17T08:00:00.000Z", payload()),
      );
      const read = await review(service());
      expect(store.find).toHaveBeenCalledWith(
        expect.anything(),
        { ...unread, padded: simplefinWindowsPadded() },
        {
          review: true,
          confirmation: true,
          shown: "2026-10-17T08:00:00.000Z",
        },
      );
      expect(read.storedDays).toEqual({
        dateFrom: "2026-10-10",
        dateTo: "2026-10-17",
      });
      expect(client.accounts).not.toHaveBeenCalled();
    });

    it("takes the download before one its bank failed in, and downloads only when none is left", async () => {
      store.find
        .mockResolvedValueOnce(stored("2026-10-18T08:00:00.000Z", failed()))
        .mockResolvedValueOnce(stored("2026-10-17T08:00:00.000Z", payload()));
      const read = await review(service());
      expect(read.download).toEqual({
        fetchedAt: "2026-10-17T08:00:00.000Z",
        reused: true,
      });
      expect(store.find.mock.calls[1][2]).toMatchObject({
        before: "2026-10-18T08:00:00.000Z",
      });
      expect(client.accounts).not.toHaveBeenCalled();

      store.find
        .mockResolvedValueOnce(stored("2026-10-18T08:00:00.000Z", failed()))
        .mockResolvedValueOnce(null);
      const fresh = await review(service());
      expect(fresh.download!.reused).toBe(false);
      expect(fresh.storedDays).toBeUndefined();
      expect(client.accounts).toHaveBeenCalledTimes(1);
    });
  });
  it("says which accounts a download can answer for when it stores it", async () => {
    const data = payload();
    data.errlist = [
      { code: "act.failed", conn_id: "con", account_id: "a", msg: "Sign in." },
    ];
    client.accounts.mockResolvedValue(data);
    await service().readAccount("owner", creds, id("b"), range);
    expect(store.save.mock.calls[0][4]).toEqual(new Set([id("b")]));
  });
  it("downloads and stores when a preview finds nothing to reuse", async () => {
    const reader = service();
    const read = await reader.withStoredReads(() =>
      reader.readAccount("owner", creds, id("a"), range),
    );
    expect(client.accounts).toHaveBeenCalledTimes(1);
    expect(store.save).toHaveBeenCalledTimes(1);
    expect(read.download).toEqual({
      fetchedAt: "2026-12-18T10:00:00.000Z",
      reused: false,
    });
  });
  it("still answers with a download it could not store", async () => {
    store.save.mockResolvedValue(null);
    const before = Date.now();
    const read = await service().readAccount("owner", creds, id("a"), range);
    expect(Date.parse(read.download!.fetchedAt)).toBeGreaterThanOrEqual(before);
    expect(read.download!.reused).toBe(false);
  });
  it("never stores a download SimpleFIN reported as failed", async () => {
    client.accounts.mockResolvedValue({
      connections: [],
      accounts: [],
      errlist: [{ code: "gen.api", msg: "down" }],
    });
    await expect(
      service().readAccount("owner", creds, id("a"), range),
    ).rejects.toMatchObject({ kind: "invalid_response" });
    expect(store.save).not.toHaveBeenCalled();
  });
  it("does not share cached data after credential rotation", async () => {
    const reader = service();
    await reader.withReadContext("owner", [], async () => {
      await reader.readAccount("owner", creds, id("a"), range);
      await reader.readAccount(
        "owner",
        {
          ...creds,
          accessUrl: simplefinAccessUrl(
            `${origin}/simplefin`,
            "user",
            "rotated",
          ),
        },
        id("a"),
        range,
      );
    });
    expect(client.accounts).toHaveBeenCalledTimes(2);
  });
  it("refuses owner changes within an operation", async () => {
    const reader = service();
    await expect(
      reader.withReadContext("owner", [], () =>
        reader.readAccount("other", creds, id("a"), range),
      ),
    ).rejects.toThrow("owner changed");
    expect(client.accounts).not.toHaveBeenCalled();
  });
  it("completes all 45-day windows and refuses a later HTTP failure before returning any rows", async () => {
    client.accounts
      .mockResolvedValueOnce(payload())
      .mockRejectedValueOnce(new SimplefinTransportError("http", 503));
    await expect(
      service().readAccount("owner", creds, id("a"), {
        dateFrom: "2026-01-01",
        dateTo: "2026-04-01",
      }),
    ).rejects.toMatchObject({ kind: "unavailable" });
    expect(client.accounts).toHaveBeenCalledTimes(2);
    for (const [, window] of client.accounts.mock.calls)
      expect(window!.endDate - window!.startDate).toBeLessThanOrEqual(
        45 * 86400,
      );
  });
  it("refuses exhausted quota before HTTP", async () => {
    budget.reserve.mockResolvedValue({
      allowed: false,
      remaining: 0,
      nextEligibleAt: null,
    });
    await expect(
      service().readAccount("owner", creds, id("a"), range),
    ).rejects.toMatchObject({ kind: "rate_limited" });
    expect(client.accounts).not.toHaveBeenCalled();
  });
  it("names Monize's own daily limit and when the next request fits", async () => {
    budget.reserve.mockResolvedValue({
      allowed: false,
      remaining: 0,
      nextEligibleAt: "2026-12-18T10:00:00.000Z",
      availableAt: "2026-12-18T11:30:00.000Z",
    });
    const error = await service()
      .readAccount("owner", creds, id("a"), range)
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      kind: "rate_limited",
      retryAt: "2026-12-18T11:30:00.000Z",
      shownToUser: true,
      providerCode: "simplefin.daily_limit",
    });
    const { message } = error as Error;
    expect(message).toContain("needs 1 SimpleFIN requests");
    expect(message).toContain("only 0 of the 24");
    // No request time zone outside a request: the hour is UTC, and says so.
    expect(message).toMatch(/next request can be made at .*11:30.*UTC/);
  });
  it("refuses a read needing more requests than the whole daily limit before reserving", async () => {
    const error = await service()
      .readAccount("owner", creds, id("a"), {
        dateFrom: "2023-01-01",
        dateTo: "2026-10-19",
      })
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ kind: "rate_limited", shownToUser: true });
    expect((error as Error).message).toContain("more than the 24");
    expect(budget.reserve).not.toHaveBeenCalled();
  });
  it("quotes SimpleFIN's own words and Retry-After for its HTTP 429", async () => {
    client.accounts.mockRejectedValue(
      new SimplefinTransportError("http", 429, {
        detail: "Daily limit reached for bridge-opaque.",
        retryAt: "2026-12-19T08:00:00.000Z",
      }),
    );
    const error = await service()
      .readAccount("owner", creds, id("a"), range)
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      kind: "rate_limited",
      status: 429,
      retryAt: "2026-12-19T08:00:00.000Z",
      shownToUser: true,
    });
    const { message } = error as Error;
    expect(message).toContain("too many were made");
    expect(message).toContain(
      'SimpleFIN said: "Daily limit reached for [redacted]."',
    );
    expect(message).not.toContain("bridge-opaque");
  });
  it("redacts a credential that SimpleFIN's bounded error text cut in half", async () => {
    // The transport bounds SimpleFIN's text before Monize sees it whole: here
    // the bound fell inside the access URL, after "https://user:bridge".
    const cut = `${"x".repeat(100)} ${creds.accessUrl}`.slice(0, 120);
    client.accounts.mockRejectedValue(
      new SimplefinTransportError("http", 403, {
        detail: cut,
        retryAt: null,
      }),
    );
    const error = await service()
      .readAccount("owner", creds, id("a"), range)
      .catch((caught: unknown) => caught);
    const { message } = error as Error;
    expect(message).toContain('https://[redacted]:[redacted]"');
    expect(message).not.toContain("bridge");
  });
  it("keeps the kind's own sentence for an HTTP failure SimpleFIN said nothing about", async () => {
    client.accounts.mockRejectedValue(new SimplefinTransportError("http", 502));
    await expect(
      service().readAccount("owner", creds, id("a"), range),
    ).rejects.toMatchObject({ kind: "unavailable", shownToUser: false });
  });
  it("shares a failed read without automatically retrying it for another account", async () => {
    client.accounts.mockRejectedValue(new SimplefinTransportError("transport"));
    const reader = service();
    await reader.withReadContext("owner", [], async () => {
      await expect(
        reader.readAccount("owner", creds, id("a"), range),
      ).rejects.toThrow();
      await expect(
        reader.readAccount("owner", creds, id("b"), range),
      ).rejects.toThrow();
    });
    expect(client.accounts).toHaveBeenCalledTimes(1);
  });
  it("refuses missing transaction arrays but isolates malformed booked rows", async () => {
    const data = payload();
    (data.accounts[0] as Record<string, unknown>).transactions = undefined;
    client.accounts.mockResolvedValue(data);
    await expect(
      service().readAccount("owner", creds, id("a"), range),
    ).rejects.toMatchObject({ kind: "invalid_response" });
    data.accounts[0].transactions = [tx(), tx({ id: "" })];
    const read = await service().readAccount("owner", creds, id("a"), range);
    const plan = planBankImport(read.transactions, {
      accountCurrencyCode: "USD",
      syncFromDate: range.dateFrom,
      today: range.dateTo,
    });
    expect(plan.planned).toHaveLength(1);
    expect(plan.refused.missing_identity).toBe(1);
  });
  it("blocks only the affected account for a scoped provider error", async () => {
    const data = payload();
    data.errlist = [
      {
        code: "act.failed",
        conn_id: "con",
        account_id: "a",
        msg: "provider error",
      },
    ];
    client.accounts.mockResolvedValue(data);
    const reader = service();
    await reader.withReadContext("owner", [], async () => {
      await expect(
        reader.readAccount("owner", creds, id("a"), range),
      ).rejects.toMatchObject({
        kind: "invalid_response",
        shownToUser: true,
        message: expect.stringContaining('SimpleFIN said: "provider error"'),
      });
      await expect(
        reader.readAccount("owner", creds, id("b"), range),
      ).resolves.toMatchObject({ transactions: expect.any(Array) });
    });
  });
  it("refuses unknown global errors even with an empty account set", async () => {
    client.accounts.mockResolvedValue({
      connections: [],
      accounts: [],
      errlist: [{ code: "gen.unknown", msg: "secret-password" }],
    });
    await expect(
      service().readAccount("owner", creds, id("a"), range),
    ).rejects.toMatchObject({ kind: "invalid_response" });
  });
  it("quotes a blocking global error, with the credential redacted", async () => {
    client.accounts.mockResolvedValue({
      connections: [],
      accounts: [],
      errlist: [
        { code: "gen.api", msg: "Request rejected for bridge-opaque." },
      ],
    });
    const error = await service()
      .readAccount("owner", creds, id("a"), range)
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      kind: "invalid_response",
      shownToUser: true,
      providerCode: "simplefin.errlist",
    });
    expect((error as Error).message).toContain(
      'SimpleFIN said: "Request rejected for [redacted]."',
    );
  });
  it("never returns missing account identities as empty success", async () => {
    await expect(
      service().readAccount("owner", creds, id("missing"), range),
    ).rejects.toMatchObject({ kind: "invalid_response" });
  });
  it("keeps the provider key through the existing planner, scoped to its remote account", async () => {
    const reader = service();
    const a = await reader.readAccount("owner", creds, id("a"), range);
    const b = await reader.readAccount("owner", creds, id("b"), range);
    const context = {
      accountCurrencyCode: "USD",
      syncFromDate: range.dateFrom,
      today: range.dateTo,
    };
    const first = planBankImport(a.transactions, context).planned[0];
    expect(first.externalKey).toBe(a.transactions[0].externalKey);
    expect(first.externalKey).toMatch(/^simplefin:v1:[a-f0-9]{64}$/);
    expect(first.externalKey).not.toBe(
      planBankImport(b.transactions, context).planned[0].externalKey,
    );
    expect(first.amount).toBe(-12.3456);
  });
  it("counts pending rows without converting them into ledger transactions", async () => {
    const data = payload();
    data.accounts[0].transactions.push(tx({ pending: true }));
    client.accounts.mockResolvedValue(data);
    const result = await service().readAccount("owner", creds, id("a"), range);
    expect(result.pending).toBe(1);
    expect(result.transactions).toHaveLength(1);
  });
  it("shares a union window for accounts with different cutoffs and filters each account's rows", async () => {
    // The union window runs to today, and is shared only while it spans at
    // most two SimpleFIN windows, so "today" is pinned to the fixtures' last
    // day. On the real clock the test failed once the calendar moved a month
    // past the fixtures. Only Date is faked; the reader's timers stay real.
    jest.useFakeTimers({
      doNotFake: [
        "nextTick",
        "setImmediate",
        "clearImmediate",
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "queueMicrotask",
      ],
    });
    jest.setSystemTime(new Date("2026-10-19T12:00:00Z"));
    try {
      await sharesUnionWindow();
    } finally {
      jest.useRealTimers();
    }
  });
  async function sharesUnionWindow() {
    manager.query.mockResolvedValue([
      {
        sync_from_date: "2026-10-01",
        last_success_at: new Date("2026-10-10T12:00:00Z"),
      },
    ]);
    const reader = service();
    await reader.withReadContext("owner", ["one", "two"], async () => {
      const a = await reader.readAccount("owner", creds, id("a"), {
        dateFrom: "2026-10-10",
        dateTo: "2026-10-19",
      });
      const b = await reader.readAccount("owner", creds, id("b"), {
        dateFrom: "2026-10-16",
        dateTo: "2026-10-19",
      });
      expect(a.transactions).toHaveLength(1);
      expect(b.transactions).toHaveLength(0);
    });
    expect(client.accounts).toHaveBeenCalledTimes(1);
  }
  it("counts dated refusals only inside each account window, retaining undatable refusals", async () => {
    const data = payload();
    const rows = [
      tx({
        id: "early-refusal",
        amount: "bad",
        posted: Date.parse("2026-10-12T12:00:00Z") / 1000,
      }),
      tx({
        id: "inside-refusal",
        amount: "bad",
        posted: Date.parse("2026-10-17T12:00:00Z") / 1000,
      }),
      tx({ id: "undated-refusal", posted: 0 }),
      tx({
        id: "padded-refusal",
        amount: "bad",
        posted: Date.parse("2026-10-20T12:00:00Z") / 1000,
      }),
      tx({
        id: "inside-good",
        posted: Date.parse("2026-10-18T12:00:00Z") / 1000,
      }),
    ];
    data.accounts.forEach((account) => {
      account.transactions = rows;
    });
    client.accounts.mockResolvedValue(data);
    const reader = service();
    await reader.withReadContext("owner", ["one", "two"], async () => {
      const earlier = await reader.readAccount("owner", creds, id("a"), {
        dateFrom: "2026-10-10",
        dateTo: "2026-10-19",
      });
      const later = await reader.readAccount("owner", creds, id("b"), {
        dateFrom: "2026-10-16",
        dateTo: "2026-10-19",
      });
      expect(earlier.transactions).toHaveLength(4);
      expect(later.transactions).toHaveLength(3);
      expect(
        later.transactions.filter((row) => row.refusalReason !== undefined),
      ).toHaveLength(2);
      const next = await reader.readAccount("owner", creds, id("b"), {
        dateFrom: "2026-10-20",
        dateTo: "2026-10-21",
      });
      expect(
        next.transactions.filter(
          (row) => row.refusalReason === "invalid_amount",
        ),
      ).toHaveLength(1);
    });
  });
  it("redacts credentials echoed in transaction descriptions before preview or writing", async () => {
    const data = payload();
    data.accounts[0].transactions[0].description = "Echo " + creds.accessUrl;
    client.accounts.mockResolvedValue(data);
    const result = await service().readAccount("owner", creds, id("a"), range);
    expect(JSON.stringify(result.transactions)).not.toContain("bridge-opaque");
    expect(result.transactions[0].remittance[0]).toContain("[redacted]");
  });
  it("refuses amounts the number-based writer cannot preserve at four decimals", async () => {
    const data = payload();
    data.accounts[0].transactions[0].amount = "9999999999999999.9999";
    client.accounts.mockResolvedValue(data);
    const read = await service().readAccount("owner", creds, id("a"), range);
    const plan = planBankImport(read.transactions, {
      accountCurrencyCode: "USD",
      syncFromDate: range.dateFrom,
      today: range.dateTo,
    });
    expect(plan.planned).toHaveLength(0);
    expect(plan.refused.invalid_amount).toBe(1);
  });
});
