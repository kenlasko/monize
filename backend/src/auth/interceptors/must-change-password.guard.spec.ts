import { readdirSync, readFileSync } from "fs";
import { join } from "path";

const SRC_ROOT = join(__dirname, "..", "..");

/**
 * Every `@SkipPasswordCheck()` by the handler (or class) it sits on, with what
 * it is for. Shrink-only: a new entry is a route an account with a temporary
 * password can still use, so it is a reviewed decision and not the fix for a
 * 403. A route without `AuthGuard("jwt")` signs nobody in and needs none.
 */
const EXEMPT: Record<string, { on: string[]; why: string }> = {
  "auth/auth.controller.ts": {
    on: ["csrfRefresh", "getProfile"],
    why: "the token the change needs, and the profile that says one is due",
  },
  "users/users.controller.ts": {
    on: ["getProfile", "changePassword"],
    why: "the password change, and the profile that says one is due",
  },
  "mcp/mcp-http.controller.ts": {
    on: ["McpHttpController"],
    why: "authenticates its own bearer and checks the flag there",
  },
  "push/push-chart.controller.ts": {
    on: ["PushChartController"],
    why: "the one-use token in the URL is the credential",
  },
};

const read = (rel: string): string => readFileSync(join(SRC_ROOT, rel), "utf8");

const files = readdirSync(SRC_ROOT, { recursive: true, encoding: "utf8" })
  .map((file) => file.split("\\").join("/"))
  .filter((file) => file.endsWith(".ts") && !file.endsWith(".spec.ts"));

/** Whole-line and block comments blanked, so prose may name a banned shape. */
const codeOf = (rel: string): string =>
  read(rel)
    .replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, "")
    .replace(/^[ \t]*(\/\/|\*).*$/gm, "");

/** Class names registered as `APP_GUARD`, by any module. */
const globalGuards = files.flatMap((file) =>
  [
    ...codeOf(file).matchAll(
      /provide:\s*APP_GUARD,\s*use(?:Class|Existing):\s*(\w+)/g,
    ),
  ].map((match) => match[1]),
);

/**
 * The request's user, however it is read: `request.user`, `req["user"]`, or
 * destructured out of `getRequest()`.
 */
const READS_USER = [
  /\b\w*req(?:uest)?\w*\s*(?:!|\?)?\.\s*user\b/i,
  /\[\s*["'`]user["'`]\s*\]/,
  /\{[^{}]*\buser\b[^{}]*\}\s*(?::[^=]+)?=[^;]*(?:getRequest|\breq(?:uest)?\b)/,
  /getRequest(?:<[\s\S]*?>)?\(\)\s*(?:!|\?)?\.\s*user\b/,
];

/** The flag read as a property, by key, or destructured; never a write to it. */
const READS_FLAG = [
  /\.\s*mustChangePassword\b(?!\s*=[^=])/,
  /\[\s*["'`]mustChangePassword["'`]\s*\](?!\s*=[^=])/,
  /\{[^{}]*\bmustChangePassword\b[^{}]*\}\s*(?::[^=;]+)?=(?!=)/,
  /\(\s*\{[^{}]*\bmustChangePassword\b[^{}]*\}\s*(?::|\)\s*=>)/,
];

describe("the forced password change is enforced where a user is known", () => {
  /**
   * A global guard runs before the route's `AuthGuard("jwt")`, so `req.user` is
   * always undefined in one and a check on it passes for everybody. That is how
   * the forced password change went unenforced. Use a global interceptor.
   */
  it("has no global guard that reads the request's user", () => {
    const own = globalGuards.filter((name) => name !== "ThrottlerGuard");
    expect(own).toEqual(
      expect.arrayContaining([
        "CsrfGuard",
        "DemoModeGuard",
        "PatAccessGuard",
        "AccountDelegateGuard",
      ]),
    );

    const offenders = own.filter((name) => {
      const file = files.find((candidate) =>
        new RegExp(`export class ${name}\\b`).test(read(candidate)),
      );
      // A guard this scan cannot open is one it cannot vouch for.
      return !file || READS_USER.some((shape) => shape.test(codeOf(file)));
    });
    expect(offenders).toEqual([]);
  });

  it.each([
    "const { user } = context.switchToHttp().getRequest();",
    "const { user }: { user?: User } = context.switchToHttp().getRequest();",
    "const request = ctx.switchToHttp().getRequest(); if (request.user) {}",
    "return !!req?.user;",
    'return !!request["user"];',
    "return context.switchToHttp().getRequest<Request>().user;",
  ])("recognises %s", (source) => {
    expect(READS_USER.some((shape) => shape.test(source))).toBe(true);
  });

  it("is registered for the whole app, before the request context", () => {
    const interceptors = [
      ...codeOf("app.module.ts").matchAll(
        /provide:\s*APP_INTERCEPTOR,\s*useClass:\s*(\w+)/g,
      ),
    ].map((match) => match[1]);
    expect(interceptors[0]).toBe("MustChangePasswordInterceptor");
    expect(interceptors).toContain("RequestContextInterceptor");
  });

  it("exempts only the routes listed here", () => {
    /** What a decorator sits on: the next method or class declared after it. */
    const decorated = (source: string): string[] =>
      source
        .split("@SkipPasswordCheck()")
        .slice(1)
        .map((rest) => {
          const name =
            /^export class (\w+)|^ {2}(?:(?:public|async) )*(\w+)\(/m.exec(
              rest,
            );
          return name?.[1] ?? name?.[2] ?? "unreadable";
        });
    const uses = Object.fromEntries(
      files
        .map((file): [string, string[]] => [file, decorated(codeOf(file))])
        .filter(([, names]) => names.length > 0),
    );
    expect(uses).toEqual(
      Object.fromEntries(
        Object.entries(EXEMPT).map(([file, { on }]) => [file, on]),
      ),
    );
  });

  /**
   * The stored flag is not the question a caller asks: where the password does
   * not sign in the change cannot be made, and an account held to it is stuck.
   * `passwordChangeDue` answers it; these files read its answer or are it.
   */
  it("reads the stored flag only through passwordChangeDue", () => {
    const readers = files.filter((file) =>
      READS_FLAG.some((shape) => shape.test(codeOf(file))),
    );
    expect(readers.sort()).toEqual([
      "auth/interceptors/must-change-password.interceptor.ts",
      "auth/oidc/oidc-password-login.ts",
      "auth/pat.service.ts",
      "auth/strategies/jwt.strategy.ts",
      "auth/user-state.util.ts",
    ]);
  });

  it.each([
    ["if (user.mustChangePassword) return null;", true],
    ["if (user?.mustChangePassword === true) {}", true],
    ['return user["mustChangePassword"];', true],
    ["const { isActive, mustChangePassword } = await load(id);", true],
    ["const { mustChangePassword: due }: User = user;", true],
    ["refuse(({ mustChangePassword }) => mustChangePassword);", true],
    ["function due({ mustChangePassword }: User) {}", true],
    ["user.mustChangePassword = false;", false],
    ["repo.create({ email, mustChangePassword: true });", false],
    ['select: ["id", "mustChangePassword", "role"],', false],
  ])("reads the flag in %s: %s", (source, reads) => {
    expect(READS_FLAG.some((shape) => shape.test(source))).toBe(reads);
  });

  it("sends an account's own holder toOwnProfile, not the stored flag", () => {
    const senders = files.filter((file) =>
      /\btoUserProfile\(/.test(codeOf(file)),
    );
    expect(senders.sort()).toEqual([
      "admin/admin.service.ts",
      "users/user-profile.ts",
    ]);
  });
});
