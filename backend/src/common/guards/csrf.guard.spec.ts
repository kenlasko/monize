import { ExecutionContext, ForbiddenException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { Test, TestingModule } from "@nestjs/testing";
import { CsrfGuard } from "./csrf.guard";
import { SKIP_CSRF_KEY } from "../decorators/skip-csrf.decorator";
import { generateCsrfToken } from "../csrf.util";
import { derivePurposeKey } from "../../auth/crypto.util";

/** What the client reads to refresh its token and retry; the message is translated. */
const refusalCode = (attempt: () => unknown): unknown => {
  try {
    attempt();
  } catch (error) {
    return (error as ForbiddenException).getResponse();
  }
  return undefined;
};

describe("CsrfGuard", () => {
  let guard: CsrfGuard;
  let reflector: Reflector;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CsrfGuard,
        {
          provide: Reflector,
          useValue: {
            getAllAndOverride: jest.fn().mockReturnValue(false),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn().mockReturnValue(undefined),
          },
        },
        {
          provide: JwtService,
          useValue: {
            decode: jest.fn().mockReturnValue(null),
          },
        },
      ],
    }).compile();

    guard = module.get<CsrfGuard>(CsrfGuard);
    reflector = module.get<Reflector>(Reflector);
  });

  function createMockContext(overrides: {
    method?: string;
    cookies?: Record<string, string>;
    headers?: Record<string, string>;
  }): ExecutionContext {
    const request: Record<string, unknown> = {
      method: overrides.method ?? "POST",
      cookies: overrides.cookies ?? {},
      headers: overrides.headers ?? {},
    };

    return {
      switchToHttp: () => ({
        getRequest: () => request,
      }),
      getHandler: () => jest.fn(),
      getClass: () => jest.fn(),
    } as unknown as ExecutionContext;
  }

  describe("safe HTTP methods", () => {
    it.each(["GET", "HEAD", "OPTIONS"])("skips CSRF check for %s", (method) => {
      const context = createMockContext({ method });
      expect(guard.canActivate(context)).toBe(true);
    });

    it("does not skip for POST", () => {
      const context = createMockContext({ method: "POST" });
      expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
    });

    it("does not skip for PUT", () => {
      const context = createMockContext({ method: "PUT" });
      expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
    });

    it("does not skip for DELETE", () => {
      const context = createMockContext({ method: "DELETE" });
      expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
    });

    it("handles lowercase method names", () => {
      const context = createMockContext({ method: "get" });
      expect(guard.canActivate(context)).toBe(true);
    });
  });

  describe("@SkipCsrf() decorator", () => {
    it("skips CSRF check when @SkipCsrf() is set", () => {
      (reflector.getAllAndOverride as jest.Mock).mockReturnValue(true);

      const context = createMockContext({ method: "POST" });
      expect(guard.canActivate(context)).toBe(true);

      expect(reflector.getAllAndOverride).toHaveBeenCalledWith(SKIP_CSRF_KEY, [
        expect.any(Function),
        expect.any(Function),
      ]);
    });

    it("does not skip when @SkipCsrf() is not set", () => {
      (reflector.getAllAndOverride as jest.Mock).mockReturnValue(false);

      const context = createMockContext({ method: "POST" });
      expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
    });
  });

  describe("personal access token bearer", () => {
    it("passes a POST with a PAT bearer and no CSRF cookie or header", () => {
      const context = createMockContext({
        method: "POST",
        headers: { authorization: "Bearer pat_abc" },
      });
      expect(guard.canActivate(context)).toBe(true);
    });

    it("passes with stale session cookies and no CSRF header", () => {
      const context = createMockContext({
        method: "DELETE",
        cookies: { auth_token: "stale-jwt", csrf_token: "stale-csrf" },
        headers: { authorization: "Bearer pat_abc" },
      });
      expect(guard.canActivate(context)).toBe(true);
    });

    it("still requires CSRF for a JWT bearer", () => {
      const context = createMockContext({
        method: "POST",
        headers: { authorization: "Bearer eyJhbGciOi.e30.sig" },
      });
      expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
      expect(() => guard.canActivate(context)).toThrow("Missing CSRF token");
    });
  });

  describe("missing tokens", () => {
    it("throws ForbiddenException when both tokens are missing", () => {
      const context = createMockContext({
        method: "POST",
        cookies: {},
        headers: {},
      });

      expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
      expect(() => guard.canActivate(context)).toThrow("Missing CSRF token");
    });

    it("throws ForbiddenException when cookie token is missing", () => {
      const context = createMockContext({
        method: "POST",
        cookies: {},
        headers: { "x-csrf-token": "some-token" },
      });

      expect(() => guard.canActivate(context)).toThrow("Missing CSRF token");
    });

    it("throws ForbiddenException when header token is missing", () => {
      const context = createMockContext({
        method: "POST",
        cookies: { csrf_token: "some-token" },
        headers: {},
      });

      expect(() => guard.canActivate(context)).toThrow("Missing CSRF token");
    });
  });

  describe("token mismatch", () => {
    it("throws ForbiddenException when tokens do not match", () => {
      const context = createMockContext({
        method: "POST",
        cookies: { csrf_token: "token-from-cookie" },
        headers: { "x-csrf-token": "different-token-from-header" },
      });
      expect(refusalCode(() => guard.canActivate(context))).toMatchObject({
        errorCode: "CSRF_TOKEN_REJECTED",
      });

      expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
      expect(() => guard.canActivate(context)).toThrow("Invalid CSRF token");
    });

    it("throws ForbiddenException when tokens differ by length", () => {
      const context = createMockContext({
        method: "POST",
        cookies: { csrf_token: "short" },
        headers: { "x-csrf-token": "much-longer-token-value" },
      });

      expect(() => guard.canActivate(context)).toThrow("Invalid CSRF token");
    });
  });

  describe("matching tokens", () => {
    it("returns true when cookie and header tokens match", () => {
      const token =
        "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";
      const context = createMockContext({
        method: "POST",
        cookies: { csrf_token: token },
        headers: { "x-csrf-token": token },
      });

      expect(guard.canActivate(context)).toBe(true);
    });

    it("returns true for PATCH requests with matching tokens", () => {
      const token = "matching-csrf-token";
      const context = createMockContext({
        method: "PATCH",
        cookies: { csrf_token: token },
        headers: { "x-csrf-token": token },
      });

      expect(guard.canActivate(context)).toBe(true);
    });
  });

  describe("HMAC session binding (XC-F1)", () => {
    const jwtSecret = "test-secret-key-32-chars-minimum!!";
    const userId = "user-123";
    let hmacGuard: CsrfGuard;
    let mockJwtService: { decode: jest.Mock };
    let derivedCsrfKey: string;

    beforeEach(async () => {
      derivedCsrfKey = derivePurposeKey(jwtSecret, "csrf-token");
      mockJwtService = {
        decode: jest.fn().mockReturnValue({ sub: userId }),
      };

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          CsrfGuard,
          {
            provide: Reflector,
            useValue: {
              getAllAndOverride: jest.fn().mockReturnValue(false),
            },
          },
          {
            provide: ConfigService,
            useValue: {
              get: jest.fn().mockReturnValue(jwtSecret),
            },
          },
          {
            provide: JwtService,
            useValue: mockJwtService,
          },
        ],
      }).compile();

      hmacGuard = module.get<CsrfGuard>(CsrfGuard);
    });

    it("accepts valid HMAC-bound token when JWT is in cookie", () => {
      const token = generateCsrfToken(userId, derivedCsrfKey);
      const context = createMockContext({
        method: "POST",
        cookies: { csrf_token: token, auth_token: "fake-jwt" },
        headers: { "x-csrf-token": token },
      });

      expect(hmacGuard.canActivate(context)).toBe(true);
    });

    it("accepts valid HMAC-bound token when JWT is in Authorization header", () => {
      const token = generateCsrfToken(userId, derivedCsrfKey);
      const context = createMockContext({
        method: "POST",
        cookies: { csrf_token: token },
        headers: {
          "x-csrf-token": token,
          authorization: "Bearer fake-jwt",
        },
      });

      expect(hmacGuard.canActivate(context)).toBe(true);
    });

    it("rejects HMAC-bound token for a different user", () => {
      const token = generateCsrfToken(userId, derivedCsrfKey);
      mockJwtService.decode.mockReturnValue({ sub: "different-user" });

      const context = createMockContext({
        method: "POST",
        cookies: { csrf_token: token, auth_token: "fake-jwt" },
        headers: { "x-csrf-token": token },
      });

      expect(() => hmacGuard.canActivate(context)).toThrow(
        "Invalid CSRF token",
      );
    });

    it("rejects tampered HMAC token", () => {
      const token = generateCsrfToken(userId, derivedCsrfKey);
      const parts = token.split(":");
      const tampered = `${parts[0]}:${"f".repeat(64)}`;
      const context = createMockContext({
        method: "POST",
        cookies: { csrf_token: tampered, auth_token: "fake-jwt" },
        headers: { "x-csrf-token": tampered },
      });

      expect(() => hmacGuard.canActivate(context)).toThrow(
        "Invalid CSRF token",
      );
    });

    it("refuses a token whose signature has the wrong length", () => {
      const context = createMockContext({
        method: "POST",
        cookies: { csrf_token: "nonce:short", auth_token: "fake-jwt" },
        headers: { "x-csrf-token": "nonce:short" },
      });
      expect(refusalCode(() => hmacGuard.canActivate(context))).toMatchObject({
        errorCode: "CSRF_TOKEN_REJECTED",
      });

      expect(() => hmacGuard.canActivate(context)).toThrow(ForbiddenException);
    });

    it("skips HMAC verification when no JWT is present", () => {
      const token = "plain-token-no-colon";
      const context = createMockContext({
        method: "POST",
        cookies: { csrf_token: token },
        headers: { "x-csrf-token": token },
      });

      // Should pass the double-submit check without HMAC verification
      expect(hmacGuard.canActivate(context)).toBe(true);
    });

    it("skips HMAC verification when JWT decode fails", () => {
      mockJwtService.decode.mockImplementation(() => {
        throw new Error("invalid token");
      });

      const token = "plain-token-no-colon";
      const context = createMockContext({
        method: "POST",
        cookies: { csrf_token: token, auth_token: "bad-jwt" },
        headers: { "x-csrf-token": token },
      });

      expect(hmacGuard.canActivate(context)).toBe(true);
    });
  });
});
