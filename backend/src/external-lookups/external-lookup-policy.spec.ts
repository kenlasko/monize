import {
  EXTERNAL_LOOKUP_POLICY_TTL_MS,
  ExternalLookupPolicy,
} from "./external-lookup-policy";
import { ProviderHealthService } from "../provider-health/provider-health.service";
import {
  ExternalLookupsDisabledError,
  isProviderUnavailable,
} from "../provider-health/provider-unavailable.error";
import { requestContextStorage } from "../common/request-context";
import {
  createScopedDbMocks,
  DataSourceMock,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";

jest.mock("../common/db/scoped-db", () => {
  const actual = jest
    .requireActual("../test-helpers/scoped-db-testing")
    .scopedDbMockModule();
  return actual;
});

jest.mock("../common/db/with-context", () => ({
  withSystemContext: (fn: () => unknown) => fn(),
}));

const ALICE = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";

const asUser = <T>(userId: string, fn: () => T): T =>
  requestContextStorage.run({ userId }, fn);
const asSystem = <T>(fn: () => T): T =>
  requestContextStorage.run({ system: true }, fn);

describe("ExternalLookupPolicy", () => {
  let manager: ManagerMock;
  let dataSource: DataSourceMock;
  let now: number;
  let policy: ExternalLookupPolicy;

  /** Users with the master switch and online lookups both on. */
  const optedIn = (...ids: string[]) =>
    manager.query.mockResolvedValue(
      ids.map((user_id) => ({ user_id, allow_external_lookups: true })),
    );

  beforeEach(() => {
    jest.clearAllMocks();
    const mocks = createScopedDbMocks();
    manager = mocks.manager;
    dataSource = mocks.dataSource;
    optedIn();
    now = 1_700_000_000_000;
    policy = new ExternalLookupPolicy(dataSource as never, () => now);
  });

  it("refuses everything before the opt-in set has been read", () => {
    manager.query.mockReturnValue(new Promise(() => undefined));
    expect(asSystem(() => policy.isAllowed())).toBe(false);
    expect(asUser(ALICE, () => policy.isAllowed())).toBe(false);
  });

  it("is off by default: nobody opted in refuses requests and jobs alike", async () => {
    await policy.onApplicationBootstrap();
    expect(asUser(ALICE, () => policy.isAllowed())).toBe(false);
    expect(asSystem(() => policy.isAllowed())).toBe(false);
    expect(policy.isAllowed()).toBe(false);
  });

  it("reads only the users who opted in, with a parameterized query", async () => {
    optedIn(ALICE);
    await policy.refresh();
    const [sql, params] = manager.query.mock.calls[0];
    expect(String(sql)).toContain("internet_access_enabled = $1");
    expect(params).toEqual([true]);
    expect([...policy.enabledUserIds()]).toEqual([ALICE]);
  });

  it("answers a request with the requesting user's own choice", async () => {
    optedIn(ALICE);
    await policy.refresh();
    expect(asUser(ALICE, () => policy.isAllowed())).toBe(true);
    expect(asUser(BOB, () => policy.isAllowed())).toBe(false);
    expect(policy.isAllowedForUser(ALICE)).toBe(true);
    expect(policy.isAllowedForUser(BOB)).toBe(false);
  });

  it("refuses lookups for a user with the master switch on but lookups off", async () => {
    manager.query.mockResolvedValue([
      { user_id: ALICE, allow_external_lookups: false },
    ]);
    await policy.refresh();
    expect(asUser(ALICE, () => policy.isAllowed())).toBe(false);
    expect(asSystem(() => policy.isAllowed())).toBe(false);
    expect(policy.isInternetAllowedForUser(ALICE)).toBe(true);
    expect(policy.isInternetAllowedForUser(BOB)).toBe(false);
  });

  it("admits a deployment-wide job while anybody has opted in", async () => {
    optedIn(BOB);
    await policy.refresh();
    expect(asSystem(() => policy.isAllowed())).toBe(true);
    expect(policy.isAllowed()).toBe(true);
  });

  it("applies a saved choice on this replica at once", async () => {
    await policy.refresh();
    policy.setForUser(ALICE, { internetAccess: true, lookups: true });
    expect(asUser(ALICE, () => policy.isAllowed())).toBe(true);
    expect(policy.isInternetAllowedForUser(ALICE)).toBe(true);
    policy.setForUser(ALICE, { internetAccess: true, lookups: false });
    expect(asUser(ALICE, () => policy.isAllowed())).toBe(false);
    expect(policy.isInternetAllowedForUser(ALICE)).toBe(true);
    // The master switch overrides the lookup toggle.
    policy.setForUser(ALICE, { internetAccess: false, lookups: true });
    expect(asUser(ALICE, () => policy.isAllowed())).toBe(false);
    expect(policy.isInternetAllowedForUser(ALICE)).toBe(false);
  });

  it("re-reads in the background once the copy is older than the TTL", async () => {
    await policy.refresh();
    expect(manager.query).toHaveBeenCalledTimes(1);
    policy.isAllowed();
    expect(manager.query).toHaveBeenCalledTimes(1);

    optedIn(ALICE);
    now += EXTERNAL_LOOKUP_POLICY_TTL_MS;
    policy.isAllowed();
    await new Promise((resolve) => setImmediate(resolve));
    expect(manager.query).toHaveBeenCalledTimes(2);
    expect(asUser(ALICE, () => policy.isAllowed())).toBe(true);
  });

  it("keeps the last copy when a re-read fails, and fails closed before any", async () => {
    manager.query.mockRejectedValueOnce(new Error("db down"));
    await policy.refresh();
    expect(asSystem(() => policy.isAllowed())).toBe(false);
    // Not retried on every gate check: once per TTL.
    expect(manager.query).toHaveBeenCalledTimes(1);

    optedIn(ALICE);
    await policy.refresh();
    manager.query.mockRejectedValueOnce(new Error("db down"));
    await policy.refresh();
    expect(asUser(ALICE, () => policy.isAllowed())).toBe(true);
  });
});

describe("ProviderHealthService with the internet lookup gate", () => {
  let policy: { isAllowed: jest.Mock };
  let health: ProviderHealthService;

  beforeEach(() => {
    policy = { isAllowed: jest.fn().mockReturnValue(false) };
    health = new ProviderHealthService(
      createScopedDbMocks().dataSource as never,
      () => 1_700_000_000_000,
      policy as never,
    );
  });

  it.each([
    "yahoo_finance",
    "msn_finance",
    "lse",
    "deutsche_boerse",
    "frankfurter_v2",
    "nbp",
    "gus",
    "obligacjeskarbowe",
    "treasurydirect",
    "bls",
  ])("refuses %s while lookups are off, as a breaker-style refusal", (id) => {
    let thrown: unknown;
    try {
      health.assertAvailable(id);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ExternalLookupsDisabledError);
    // Every call site that already answers null on a breaker refusal does so here.
    expect(isProviderUnavailable(thrown)).toBe(true);
    expect(health.tryRequest(id)).toBe("refused");
    expect(health.wouldRefuse(id)).toBe(true);
  });

  it("takes no breaker slot and counts nothing when it refuses", () => {
    expect(() => health.assertAvailable("yahoo_finance")).toThrow();
    expect(health.snapshot("yahoo_finance").state).toBe("closed");
    expect(health.snapshot("yahoo_finance").recentFailures).toBe(0);
  });

  it.each(["google_places", "enable_banking", "simplefin"])(
    "leaves %s to its own opt-in",
    (id) => {
      expect(() => health.assertAvailable(id)).not.toThrow();
      expect(policy.isAllowed).not.toHaveBeenCalled();
    },
  );

  it("admits a value provider once lookups are on", () => {
    policy.isAllowed.mockReturnValue(true);
    expect(health.assertAvailable("yahoo_finance")).toBe("open-gate");
    expect(health.tryRequest("frankfurter_v2")).toBe("open-gate");
    expect(health.wouldRefuse("lse")).toBe(false);
  });
});
