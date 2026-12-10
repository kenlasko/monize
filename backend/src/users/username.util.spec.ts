import {
  defaultUsernameFor,
  isPasswordlessAccount,
  normalizeUsername,
  USERNAME_PATTERN,
} from "./username.util";

describe("username.util", () => {
  it("normalizes a username by trimming and lower-casing", () => {
    expect(normalizeUsername("  Jane.Doe ")).toBe("jane.doe");
  });

  it("accepts every character an email address uses, and nothing else", () => {
    expect(USERNAME_PATTERN.test("jane.doe+x@example.com")).toBe(true);
    expect(USERNAME_PATTERN.test("jane_doe-1")).toBe(true);
    expect(USERNAME_PATTERN.test("jane doe")).toBe(false);
    expect(USERNAME_PATTERN.test("<jane>")).toBe(false);
  });

  it("defaults the username to the email address, as the migration did", () => {
    expect(defaultUsernameFor(" Jane@Example.com ")).toBe("jane@example.com");
  });

  it("makes up a username when there is no email address", () => {
    expect(defaultUsernameFor(null)).toMatch(/^user-[0-9a-f]{8}$/);
    expect(defaultUsernameFor("")).toMatch(/^user-[0-9a-f]{8}$/);
  });

  describe("isPasswordlessAccount", () => {
    const base = {
      authProvider: "local",
      passwordless: true,
      passwordHash: null,
    };

    it("is true only for a local account its holder made passwordless", () => {
      expect(isPasswordlessAccount(base)).toBe(true);
    });

    it("is false for an invited account waiting to set a password", () => {
      expect(isPasswordlessAccount({ ...base, passwordless: false })).toBe(
        false,
      );
    });

    it("is false once a password is set, whatever the flag says", () => {
      expect(isPasswordlessAccount({ ...base, passwordHash: "$2a$x" })).toBe(
        false,
      );
    });

    it("is false for an SSO account", () => {
      expect(isPasswordlessAccount({ ...base, authProvider: "oidc" })).toBe(
        false,
      );
    });
  });
});
