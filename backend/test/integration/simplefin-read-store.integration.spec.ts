import { ConfigService } from "@nestjs/config";
import { hashToken } from "@/auth/crypto.util";
import { BankSyncCredentialsService } from "@/bank-sync/bank-sync-credentials.service";
import { BankSyncProviderRegistry } from "@/bank-sync/providers/bank-sync-provider.registry";
import { withScopedDb } from "@/common/db/scoped-db";
import { withSystemContext, withUserContext } from "@/common/db/with-context";
import { SimplefinCredentialsService } from "@/bank-sync/simplefin-credentials.service";
import { SimplefinRequestBudgetService } from "@/bank-sync/simplefin-request-budget.service";
import {
  SIMPLEFIN_STORED_READ_MAX_CHARS,
  SimplefinReadStoreService,
  type SimplefinReadKey,
  type SimplefinReadRange,
  type StoredReadLookup,
} from "@/bank-sync/simplefin-read-store.service";
import {
  simplefinAccessUrl,
  testEncryption,
} from "@/bank-sync/bank-sync-testing";
import {
  createEnforcedIntegrationModule,
  createTestUserDirect,
  type EnforcedIntegrationHarness,
} from "../helpers/integration-setup";

/**
 * Stored SimpleFIN downloads (issue #3134): what answers a preview, what a
 * newer read replaces, what expires, and that nothing crosses users, access
 * URLs or the plain-text boundary.
 */
describe("Stored SimpleFIN downloads under real PostgreSQL/RLS", () => {
  jest.setTimeout(180000);
  let harness: EnforcedIntegrationHarness;
  let store: SimplefinReadStoreService;
  let setup: SimplefinCredentialsService;
  let credentials: BankSyncCredentialsService;
  let alice: string;
  let bob: string;
  let key: SimplefinReadKey;
  const access = simplefinAccessUrl(
    "https://beta-bridge.simplefin.org/simplefin/test",
    "demo-user",
    "demo-opaque",
  );
  const scoped = <T>(userId: string, fn: () => Promise<T>) =>
    withUserContext(userId, fn);
  const PAYLOAD = { accounts: [{ id: "a", memo: "Coffee shop" }] };
  const OCTOBER = {
    dateFrom: "2026-10-01",
    dateTo: "2026-10-31",
    padded: true,
  };
  const rows = () =>
    harness.owner.query(
      "SELECT TO_CHAR(date_from, 'YYYY-MM-DD') AS date_from, payload_enc FROM bank_sync_simplefin_reads ORDER BY date_from",
    ) as Promise<Array<{ date_from: string; payload_enc: string }>>;

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([]);
    store = new SimplefinReadStoreService(harness.app, testEncryption());
    credentials = new BankSyncCredentialsService(
      harness.app,
      testEncryption(),
      new ConfigService(),
      {} as BankSyncProviderRegistry,
    );
    setup = new SimplefinCredentialsService(
      harness.app,
      testEncryption(),
      new SimplefinRequestBudgetService(harness.app),
    );
    alice = (
      await createTestUserDirect(harness.owner, {
        email: "simplefin-reads-alice@example.com",
      })
    ).id;
    bob = (
      await createTestUserDirect(harness.owner, {
        email: "simplefin-reads-bob@example.com",
      })
    ).id;
  });
  afterAll(async () => {
    if (harness) await harness.close();
  });
  // The downloads below are October's: "today" is its last day, for the store's
  // own clock alone (PostgreSQL stamps `fetched_at` with the real time).
  beforeEach(() =>
    jest.useFakeTimers({
      now: new Date("2026-10-31T12:00:00.000Z"),
      doNotFake: [
        "hrtime",
        "nextTick",
        "performance",
        "queueMicrotask",
        "setImmediate",
        "clearImmediate",
        "setInterval",
        "clearInterval",
        "setTimeout",
        "clearTimeout",
      ],
    }),
  );
  afterEach(() => jest.useRealTimers());
  beforeEach(async () => {
    await harness.owner.query("DELETE FROM bank_sync_connections");
    await harness.owner.query("DELETE FROM bank_sync_simplefin_reads");
    await harness.owner.query("DELETE FROM bank_sync_credentials");
    await scoped(alice, () => setup.storeClaimedAccessUrl(alice, access));
    const { credentialId } = await scoped(alice, () =>
      credentials.resolveCredentials(alice, "simplefin"),
    );
    key = { userId: alice, credentialId, accessUrlHash: hashToken(access) };
  });

  it("stores a read encrypted and answers a range inside it", async () => {
    const fetchedAt = await scoped(alice, () =>
      store.save(key, OCTOBER, false, [PAYLOAD]),
    );
    expect(fetchedAt).not.toBeNull();
    const [row] = await rows();
    expect(row.payload_enc).not.toContain("Coffee shop");
    await expect(
      scoped(alice, () =>
        store.find(key, {
          dateFrom: "2026-10-05",
          dateTo: "2026-10-20",
          padded: true,
        }),
      ),
    ).resolves.toEqual({
      fetchedAt,
      dateFrom: "2026-10-01",
      dateTo: "2026-10-31",
      payloads: [PAYLOAD],
    });
  });

  it("answers no range it does not cover", async () => {
    await scoped(alice, () => store.save(key, OCTOBER, false, [PAYLOAD]));
    for (const range of [
      { dateFrom: "2026-09-30", dateTo: "2026-10-20", padded: true },
      { dateFrom: "2026-10-05", dateTo: "2026-11-01", padded: true },
    ])
      await expect(scoped(alice, () => store.find(key, range))).resolves.toBe(
        null,
      );
  });

  it("does not answer a preview for days a newer, shorter read downloaded again", async () => {
    await scoped(alice, () => store.save(key, OCTOBER, true, [PAYLOAD]));
    const lastWeek = {
      dateFrom: "2026-10-24",
      dateTo: "2026-10-31",
      padded: true,
    };
    await scoped(alice, () => store.save(key, lastWeek, true, [PAYLOAD]));
    // A review of the whole month would miss what the newer read found.
    await expect(scoped(alice, () => store.find(key, OCTOBER))).resolves.toBe(
      null,
    );
    await expect(
      scoped(alice, () => store.find(key, lastWeek)),
    ).resolves.not.toBeNull();
    // A confirmation reads what its preview read.
    await expect(
      scoped(alice, () => store.find(key, OCTOBER, { confirmation: true })),
    ).resolves.not.toBeNull();
    // So does a review, which shows from elsewhere what the newer read found.
    await expect(
      scoped(alice, () => store.find(key, OCTOBER, { review: lastWeek })),
    ).resolves.not.toBeNull();
    // The days before it have no newer answer than the older read's.
    await expect(
      scoped(alice, () =>
        store.find(key, {
          dateFrom: "2026-10-01",
          dateTo: "2026-10-23",
          padded: true,
        }),
      ),
    ).resolves.not.toBeNull();
  });

  it("answers a preview beside a newer batch of another account's history", async () => {
    await scoped(alice, () => store.save(key, OCTOBER, true, [PAYLOAD]));
    await scoped(alice, () =>
      store.save(
        key,
        { dateFrom: "2026-09-01", dateTo: "2026-10-15", padded: true },
        false,
        [PAYLOAD],
      ),
    );
    await expect(
      scoped(alice, () => store.find(key, OCTOBER)),
    ).resolves.not.toBeNull();
  });

  it("answers a later end date from a read that reached the day it was fetched", async () => {
    await scoped(alice, () => store.save(key, OCTOBER, true, [PAYLOAD]));
    await expect(
      scoped(alice, () =>
        store.find(key, {
          dateFrom: "2026-10-05",
          dateTo: "2026-11-01",
          padded: true,
        }),
      ),
    ).resolves.toMatchObject({ payloads: [PAYLOAD] });
  });

  it("answers nobody else, and no other access URL", async () => {
    await scoped(alice, () => store.save(key, OCTOBER, false, [PAYLOAD]));
    await expect(
      scoped(bob, () => store.find({ ...key, userId: bob }, OCTOBER)),
    ).resolves.toBeNull();
    expect(
      await scoped(bob, () =>
        withScopedDb(harness.app, (m) =>
          m.query("SELECT id FROM bank_sync_simplefin_reads"),
        ),
      ),
    ).toEqual([]);
    await expect(
      scoped(alice, () =>
        store.find({ ...key, accessUrlHash: hashToken("rotated") }, OCTOBER),
      ),
    ).resolves.toBeNull();
  });

  it("stops answering after 24 hours, and the purge deletes it", async () => {
    await scoped(alice, () => store.save(key, OCTOBER, false, [PAYLOAD]));
    await harness.owner.query(
      "UPDATE bank_sync_simplefin_reads SET fetched_at = clock_timestamp() - INTERVAL '25 hours'",
    );
    await expect(scoped(alice, () => store.find(key, OCTOBER))).resolves.toBe(
      null,
    );
    await expect(withSystemContext(() => store.purgeExpired())).resolves.toBe(
      1,
    );
    expect(await rows()).toEqual([]);
  });

  it("answers a confirmation with the read its preview showed, and never with an older one", async () => {
    const shownAt = async (range: SimplefinReadRange, memo: string) => {
      const fetchedAt = await scoped(alice, () =>
        store.save(key, range, true, [{ memo }]),
      );
      // Two reads in one millisecond could not be told apart.
      await new Promise((resolve) => setTimeout(resolve, 5));
      return fetchedAt!;
    };
    const older = await shownAt(OCTOBER, "older");
    const newer = await shownAt(
      { ...OCTOBER, dateFrom: "2026-10-02" },
      "newer",
    );
    const range = { ...OCTOBER, dateFrom: "2026-10-05" };
    const find = (lookup: StoredReadLookup) =>
      scoped(alice, () =>
        store.find(key, range, { confirmation: true, ...lookup }),
      );
    await expect(find({ shown: older })).resolves.toMatchObject({
      payloads: [{ memo: "older" }],
    });
    await expect(find({})).resolves.toMatchObject({ fetchedAt: newer });
    await expect(find({ before: newer })).resolves.toMatchObject({
      fetchedAt: older,
    });
    await harness.owner.query(
      "DELETE FROM bank_sync_simplefin_reads WHERE date_from = '2026-10-01'",
    );
    // Gone: a newer one may do, and the fingerprint decides.
    await expect(find({ shown: older })).resolves.toMatchObject({
      fetchedAt: newer,
    });
    await expect(
      find({ shown: new Date(Date.parse(newer) + 1).toISOString() }),
    ).resolves.toBeNull();
  });

  it("answers a review for 30 days, but not a history batch that ends after the read and before today", async () => {
    await scoped(alice, () => store.save(key, OCTOBER, true, [PAYLOAD]));
    const aged = (days: number) =>
      harness.owner.query(
        "UPDATE bank_sync_simplefin_reads SET fetched_at = clock_timestamp() - make_interval(days => $1)",
        [days],
      );
    // The rows that wait are older than the read: only the unread days count.
    const review = (dateTo: string, rowsFrom = "2026-09-01") =>
      scoped(alice, () =>
        store.find(
          key,
          { dateFrom: rowsFrom, dateTo, padded: true },
          { review: { dateFrom: "2026-10-05", dateTo } },
        ),
      );
    jest.setSystemTime(new Date("2026-11-29T12:00:00.000Z"));
    await aged(29);
    await expect(review("2026-11-29")).resolves.not.toBeNull();
    await expect(review("2026-10-20")).resolves.not.toBeNull();
    await expect(review("2026-11-02")).resolves.toBeNull();
    // The bank posted more on the day of the download, after it was made.
    await expect(review("2026-10-31")).resolves.toBeNull();
    await aged(31);
    await expect(review("2026-11-29")).resolves.toBeNull();
  });

  it("answers a review whose rows are too old to reach from today from its own download", async () => {
    const old = {
      dateFrom: "2026-05-01",
      dateTo: "2026-07-20",
      padded: true,
    };
    await scoped(alice, () => store.save(key, old, false, [PAYLOAD]));
    const unread = { dateFrom: "2026-10-20", dateTo: "2026-10-31" };
    await expect(
      scoped(alice, () => store.find(key, old, { review: unread })),
    ).resolves.toMatchObject({ dateTo: "2026-07-20" });
    // It answers nothing but that.
    await expect(
      scoped(alice, () =>
        store.find(key, { ...old, dateTo: "2026-07-21" }, { review: unread }),
      ),
    ).resolves.toBeNull();
  });

  it("does not bring back a download of an access URL replaced while it was in flight", async () => {
    await scoped(alice, () => store.save(key, OCTOBER, false, [PAYLOAD]));
    await scoped(alice, () =>
      setup.storeClaimedAccessUrl(
        alice,
        simplefinAccessUrl(
          "https://beta-bridge.simplefin.org/simplefin/test",
          "demo-user",
          "demo-replaced",
        ),
        true,
      ),
    );
    expect(await rows()).toEqual([]);
    await expect(
      scoped(alice, () => store.save(key, OCTOBER, false, [PAYLOAD])),
    ).resolves.toBeNull();
    expect(await rows()).toEqual([]);
  });

  it("replaces the reads a newer one covers or makes pointless, and keeps the rest", async () => {
    const save = (range: SimplefinReadRange) =>
      scoped(alice, () => store.save(key, range, false, [PAYLOAD]));
    await save({
      dateFrom: "2026-08-01",
      dateTo: "2026-08-02",
      padded: true,
    });
    await harness.owner.query(
      "UPDATE bank_sync_simplefin_reads SET access_url_hash = $1",
      [hashToken("old")],
    );
    await save({
      dateFrom: "2026-10-10",
      dateTo: "2026-10-20",
      padded: true,
    });
    await save({
      dateFrom: "2026-09-01",
      dateTo: "2026-09-15",
      padded: true,
    });
    await save(OCTOBER);
    // The old access URL's read went with the first read stored after it; the
    // 10-20 October read is inside the new one; September is kept.
    expect((await rows()).map((row) => row.date_from)).toEqual([
      "2026-09-01",
      "2026-10-01",
    ]);
  });

  it("answers a reader outside UTC only from a padded read", async () => {
    const unpadded = { ...OCTOBER, padded: false };
    await scoped(alice, () => store.save(key, unpadded, false, [PAYLOAD]));
    await expect(scoped(alice, () => store.find(key, OCTOBER))).resolves.toBe(
      null,
    );
    await expect(
      scoped(alice, () => store.find(key, unpadded)),
    ).resolves.toMatchObject({ payloads: [PAYLOAD] });
    await scoped(alice, () => store.save(key, OCTOBER, false, [PAYLOAD]));
    // The padded read replaced the unpadded one and answers both readers.
    expect(await rows()).toHaveLength(1);
    await expect(
      scoped(alice, () => store.find(key, unpadded)),
    ).resolves.toMatchObject({ payloads: [PAYLOAD] });
    // An unpadded read cannot stand in for a padded one, so it keeps it.
    await scoped(alice, () => store.save(key, unpadded, false, [PAYLOAD]));
    expect(await rows()).toHaveLength(2);
    await expect(
      scoped(alice, () => store.find(key, OCTOBER)),
    ).resolves.toMatchObject({ payloads: [PAYLOAD] });
  });

  it("drops the reads a newer download supersedes even when it is too large to keep", async () => {
    await scoped(alice, () => store.save(key, OCTOBER, false, [PAYLOAD]));
    const large = { memo: "x".repeat(SIMPLEFIN_STORED_READ_MAX_CHARS) };
    await expect(
      scoped(alice, () => store.save(key, OCTOBER, false, [large])),
    ).resolves.toBeNull();
    // A confirmation must not answer from the read older than its preview's.
    expect(await rows()).toEqual([]);
    await expect(scoped(alice, () => store.find(key, OCTOBER))).resolves.toBe(
      null,
    );
  });

  it("drops the reads a newer download supersedes when storing it fails", async () => {
    await scoped(alice, () => store.save(key, OCTOBER, false, [PAYLOAD]));
    // A payload PostgreSQL refuses: a NUL character cannot be stored in TEXT.
    const encryption = testEncryption();
    jest.spyOn(encryption, "encrypt").mockReturnValue("\u0000");
    const failing = new SimplefinReadStoreService(harness.app, encryption);
    await expect(
      scoped(alice, () => failing.save(key, OCTOBER, false, [PAYLOAD])),
    ).resolves.toBeNull();
    expect(await rows()).toEqual([]);
  });

  it("dies with the credential", async () => {
    await scoped(alice, () => store.save(key, OCTOBER, false, [PAYLOAD]));
    await harness.owner.query("DELETE FROM bank_sync_credentials");
    expect(await rows()).toEqual([]);
  });

  it("downloads again rather than answering a read it cannot decrypt", async () => {
    await scoped(alice, () => store.save(key, OCTOBER, false, [PAYLOAD]));
    await harness.owner.query(
      "UPDATE bank_sync_simplefin_reads SET payload_enc = 'not-ciphertext'",
    );
    await expect(scoped(alice, () => store.find(key, OCTOBER))).resolves.toBe(
      null,
    );
  });
});
