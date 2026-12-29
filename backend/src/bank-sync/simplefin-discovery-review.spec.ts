import {
  reviewListedInstitution,
  reviewUnlistedInstitution,
  simplefinErrorScope,
} from "./simplefin-discovery-review";
import type {
  SimplefinAccount,
  SimplefinError,
} from "./providers/simplefin/simplefin.mapper";

const account = (connectionId: string, remoteAccountId: string) =>
  ({ connectionId, remoteAccountId }) as SimplefinAccount;
const error = (
  code: string,
  connectionId: string | null = null,
  accountId: string | null = null,
): SimplefinError => ({
  code,
  message: `said ${code}`,
  connectionId,
  accountId,
});
const accounts = [account("a", "a1"), account("a", "a2"), account("b", "b1")];
const scopeOf = (errors: SimplefinError[], stopped: string[] = []) =>
  simplefinErrorScope({ accounts, errors }, (id) => stopped.includes(id));
const listed = (
  errors: SimplefinError[],
  over: Partial<Parameters<typeof reviewListedInstitution>[0]> = {},
) =>
  reviewListedInstitution({
    connectionId: "a",
    accounts: accounts.filter((row) => row.connectionId === "a"),
    scope: scopeOf(errors),
    missing: [],
    currencyChanged: [],
    redact: (value) => value,
    ...over,
  });
const healthy = { lastError: null, issues: [] };

describe("SimpleFIN error scope", () => {
  it("sorts errors by the institution they are confined to", () => {
    const con = error("con.auth", "a");
    const act = error("act.failed", null, "b1");
    const unknownAccount = error("act.failed", null, "nobody");
    const gen = error("gen.api");
    const unscopedCon = error("con.auth");
    const scope = scopeOf([con, act, unknownAccount, gen, unscopedCon]);
    expect(scope.named("a")).toEqual([con]);
    expect(scope.named("b")).toEqual([act]);
    expect(scope.unattributed).toEqual([unknownAccount]);
    expect(scope.global).toEqual([gen, unscopedCon]);
  });

  it("drops a stopped institution's own errors and never an unscoped one", () => {
    const gen = error("gen.api");
    const scope = scopeOf([error("con.auth", "a"), gen], ["a"]);
    expect(scope.named("a")).toEqual([]);
    expect(scope.global).toEqual([gen]);
  });
});

describe("a listed institution", () => {
  it("is healthy with no errors, or with another institution's", () => {
    expect(listed([])).toEqual(healthy);
    expect(listed([error("con.auth", "b")])).toEqual(healthy);
    // Listed with no accounts: another institution's error is not its own.
    expect(listed([error("con.auth", "b")], { accounts: [] })).toEqual(healthy);
  });

  it("is blocked by its own error, quoting SimpleFIN", () => {
    const review = listed([error("con.auth", "a")]);
    expect(review.lastError).toContain("said con.auth");
    expect(review.issues).toEqual([
      { code: "partial_data", message: review.lastError },
    ]);
  });

  it("is blocked by an unscoped error, which is not repeated per institution", () => {
    const review = listed([error("gen.api")]);
    expect(review.lastError).toContain("said gen.api");
    expect(review.issues).toEqual([]);
  });

  it("names its missing accounts, unless an error may explain the absence", () => {
    const review = listed([], { missing: ["Checking", "Savings"] });
    expect(review.lastError).toContain("Checking, Savings");
    expect(review.issues[0].code).toBe("identity_review");

    const explained = listed([error("act.failed", "a", "gone")], {
      missing: ["Checking"],
    });
    expect(explained.lastError).toContain("said act.failed");
    expect(explained.issues.map((issue) => issue.code)).toEqual([
      "partial_data",
    ]);
  });

  it("asks for a review of a changed currency, even beside an error", () => {
    const review = listed([error("con.auth", "a")], {
      currencyChanged: ["Checking"],
    });
    expect(review.issues.map((issue) => issue.code)).toEqual([
      "partial_data",
      "identity_review",
    ]);
    expect(review.lastError).toContain("said con.auth");
    expect(review.lastError).toContain("currency");
  });

  it("still names a missing account beside an error about a listed one", () => {
    const review = listed([error("act.failed", "a", "a1")], {
      missing: ["Savings"],
    });
    expect(review.issues.map((issue) => issue.code)).toEqual([
      "partial_data",
      "identity_review",
    ]);
    expect(review.lastError).toContain("Savings");
    expect(review.lastError).toContain("said act.failed");
  });

  it("keeps the instruction in the stored message however many names there are", () => {
    const names = Array.from({ length: 12 }, (_, i) => `${i}`.padEnd(255, "x"));
    const review = listed([error("con.auth", "a")], {
      missing: names,
      currencyChanged: names,
    });
    expect(review.lastError!.length).toBeLessThanOrEqual(500);
    expect(review.lastError).toContain("(+9)");
    expect(review.lastError).toContain("then link them again.");
    const missing = listed([], { missing: names });
    expect(missing.lastError).toContain("already imported are kept.");
  });
});

describe("an institution the response does not list", () => {
  const redact = (value: string | null) => value;

  it("is reported as removed by a response that explains nothing else", () => {
    for (const errors of [[], [error("con.auth", "b")]]) {
      const review = reviewUnlistedInstitution(null, scopeOf(errors), redact);
      expect(review.lastError).toContain("no longer lists this institution");
      expect(review.issues[0].code).toBe("identity_review");
    }
  });

  it.each([
    ["its own error", error("con.auth", "gone"), 1],
    ["an unscoped error", error("gen.api"), 0],
    ["an error about an unlisted account", error("act.failed", null, "x"), 0],
  ])("is incomplete data beside %s", (_name, reported, issueCount) => {
    const review = reviewUnlistedInstitution(
      "gone",
      scopeOf([reported]),
      redact,
    );
    expect(review.lastError).toContain(`said ${reported.code}`);
    expect(review.issues).toHaveLength(issueCount);
    expect(review.issues.every((issue) => issue.code === "partial_data")).toBe(
      true,
    );
  });
});
