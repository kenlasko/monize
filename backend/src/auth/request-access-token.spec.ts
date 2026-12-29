import {
  accessTokenOf,
  admitActingToken,
  isActingTokenAdmitted,
} from "./request-access-token";

describe("accessTokenOf", () => {
  it.each([
    ["Bearer t.t.t"],
    ["bearer t.t.t"],
    ["BEARER t.t.t"],
    ["Bearer  t.t.t"],
    ["Bearer\tt.t.t"],
    ["Bearer t.t.t trailing"],
  ])("reads the token of %j", (authorization) => {
    expect(accessTokenOf({ headers: { authorization } })).toBe("t.t.t");
  });

  it("prefers the header over the cookie", () => {
    expect(
      accessTokenOf({
        headers: { authorization: "bearer header" },
        cookies: { auth_token: "cookie" },
      }),
    ).toBe("header");
  });

  it.each([
    ["no Authorization header", { headers: {} }],
    ["another scheme", { headers: { authorization: "Basic abc" } }],
    ["no headers at all", {}],
  ])("falls back to the cookie with %s", (_label, req) => {
    expect(accessTokenOf({ ...req, cookies: { auth_token: "cookie" } })).toBe(
      "cookie",
    );
  });

  it.each([[{}], [{ headers: {} }], [{ headers: {}, cookies: {} }]])(
    "is null when nothing is presented (%j)",
    (req) => {
      expect(accessTokenOf(req)).toBeNull();
    },
  );
});

describe("isActingTokenAdmitted", () => {
  const request = () => ({ headers: { authorization: "Bearer acting" } });

  it("is true only for the admitted request and token", () => {
    const req = request();
    expect(isActingTokenAdmitted(req)).toBe(false);

    admitActingToken(req, "acting");
    expect(isActingTokenAdmitted(req)).toBe(true);
    expect(isActingTokenAdmitted(request())).toBe(false);
  });

  it("is false when another token was admitted, or none is presented", () => {
    const other = request();
    admitActingToken(other, "different");
    expect(isActingTokenAdmitted(other)).toBe(false);

    const empty = { headers: {} };
    admitActingToken(empty, "acting");
    expect(isActingTokenAdmitted(empty)).toBe(false);
  });
});
