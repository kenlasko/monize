import { requestContextStorage } from "../../../common/request-context";
import {
  simplefinBudgetRefusal,
  simplefinRequestFailure,
  simplefinRetryTime,
} from "./simplefin.errors";
import { SimplefinTransportError } from "./simplefin.transport";

const keep = (value: string | null) => value;

describe("SimpleFIN failure wording", () => {
  it("states the next request in the request's own time zone", () => {
    const text = requestContextStorage.run(
      { timezone: "America/Toronto" },
      () => simplefinRetryTime("2026-12-18T16:30:00.000Z"),
    );
    expect(text).toContain("11:30");
    expect(text).not.toContain("UTC");
  });

  it("names UTC when no request time zone is known, and keeps ISO for a zone Intl refuses", () => {
    expect(simplefinRetryTime("2026-12-18T16:30:00.000Z")).toMatch(/4:30.*UTC/);
    expect(
      requestContextStorage.run({ timezone: "Not/AZone" }, () =>
        simplefinRetryTime("2026-12-18T16:30:00.000Z"),
      ),
    ).toBe("2026-12-18T16:30:00.000Z");
  });

  it("falls back to the oldest reservation's expiry, and says nothing of a time it does not know", () => {
    expect(
      simplefinBudgetRefusal(
        { allowed: false, remaining: 0, nextEligibleAt: null },
        1,
      ),
    ).toMatchObject({ retryAt: null, kind: "rate_limited" });
    expect(
      simplefinBudgetRefusal(
        { allowed: false, remaining: 0, nextEligibleAt: null },
        1,
      ).message,
    ).not.toContain("next request");
    expect(
      simplefinBudgetRefusal(
        {
          allowed: false,
          remaining: 0,
          nextEligibleAt: "2026-12-18T16:30:00.000Z",
        },
        1,
      ).retryAt,
    ).toBe("2026-12-18T16:30:00.000Z");
  });

  it("bounds a long quote from SimpleFIN", () => {
    const error = simplefinRequestFailure(
      new SimplefinTransportError("http", 500, {
        detail: "x".repeat(300),
        retryAt: null,
      }),
      keep,
    );
    expect(error.message).toContain(`"${"x".repeat(159)}…"`);
    expect(error.shownToUser).toBe(true);
  });

  it.each([
    [401, "bad_request", /cannot be read/],
    [402, "bad_request", /subscription/],
    [404, "invalid_response", /complete account data/],
    [503, "unavailable", /complete account data/],
  ])(
    "keeps HTTP %i's own advice beside SimpleFIN's words",
    (status, kind, advice) => {
      const error = simplefinRequestFailure(
        new SimplefinTransportError("http", status, {
          detail: "Said this.",
          retryAt: null,
        }),
        keep,
      );
      expect(error).toMatchObject({ kind, status, shownToUser: true });
      expect(error.message).toMatch(advice);
      expect(error.message).toContain('SimpleFIN said: "Said this."');
    },
  );

  it("treats a transport failure as unavailable", () => {
    expect(
      simplefinRequestFailure(new SimplefinTransportError("transport"), keep),
    ).toMatchObject({ kind: "unavailable", status: null, shownToUser: false });
    expect(simplefinRequestFailure(new Error("boom"), keep)).toMatchObject({
      kind: "unavailable",
    });
  });
});
