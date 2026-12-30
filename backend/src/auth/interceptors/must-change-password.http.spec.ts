import {
  Controller,
  Get,
  INestApplication,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { APP_GUARD, APP_INTERCEPTOR } from "@nestjs/core";
import { JwtModule, JwtService } from "@nestjs/jwt";
import { AuthGuard, PassportModule } from "@nestjs/passport";
import { Test } from "@nestjs/testing";
import cookieParser from "cookie-parser";
import request from "supertest";
import { generateCsrfToken } from "../../common/csrf.util";
import { CsrfGuard } from "../../common/guards/csrf.guard";
import { CrossOwnerAccessService } from "../../delegation/cross-owner-access.service";
import { AllowDelegate } from "../../delegation/decorators/delegate-access.decorator";
import { DelegationService } from "../../delegation/delegation.service";
import { AccountDelegateGuard } from "../../delegation/guards/account-delegate.guard";
import { ACCESS_TOKEN_TYPE } from "../access-token";
import { AuthService } from "../auth.service";
import { derivePurposeKey } from "../crypto.util";
import { SkipPasswordCheck } from "../decorators/skip-password-check.decorator";
import { JwtStrategy } from "../strategies/jwt.strategy";
import { MustChangePasswordInterceptor } from "./must-change-password.interceptor";

const SECRET = "test-secret-at-least-32-characters-long";
const OWNER = "11111111-1111-4111-8111-111111111111";
const FLAGGED = "22222222-2222-4222-8222-222222222222";
const DELEGATION = "33333333-3333-4333-8333-333333333333";

/** The shape of every feature controller, and of the two kinds of exception. */
@Controller("probe")
class ProbeController {
  @Get("data")
  @UseGuards(AuthGuard("jwt"))
  read(@Req() req: { user: { id: string } }) {
    return { id: req.user.id };
  }

  @Post("data")
  @UseGuards(AuthGuard("jwt"))
  write(@Req() req: { user: { id: string } }) {
    return { id: req.user.id };
  }

  @Get("shared")
  @UseGuards(AuthGuard("jwt"))
  @AllowDelegate()
  shared(@Req() req: { user: { id: string } }) {
    return { id: req.user.id };
  }

  @Get("change-password")
  @UseGuards(AuthGuard("jwt"))
  @SkipPasswordCheck()
  @AllowDelegate()
  exempt(@Req() req: { user: { id: string } }) {
    return { id: req.user.id };
  }

  @Get("public")
  open() {
    return { id: null };
  }
}

/**
 * INV-AUTH-007 through the real pipeline: the global guards, passport-jwt and
 * the interceptor, over HTTP. The check was correct in its own unit suite,
 * which put a user on the request; as a global guard it never had one.
 */
describe("an account that must change its password, over HTTP", () => {
  let app: INestApplication;
  const jwt = new JwtService({ secret: SECRET });
  const tokenOf = (sub: string, claims: object = {}) =>
    jwt.sign({ sub, type: ACCESS_TOKEN_TYPE, ...claims });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: SECRET })],
      controllers: [ProbeController],
      providers: [
        { provide: APP_GUARD, useClass: CsrfGuard },
        { provide: APP_GUARD, useClass: AccountDelegateGuard },
        { provide: APP_INTERCEPTOR, useClass: MustChangePasswordInterceptor },
        JwtStrategy,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) => (key === "JWT_SECRET" ? SECRET : undefined),
          },
        },
        {
          provide: AuthService,
          useValue: {
            getUserStateById: (id: string) =>
              Promise.resolve({
                id,
                isActive: true,
                mustChangePassword: id === FLAGGED,
                role: "user",
              }),
          },
        },
        {
          provide: DelegationService,
          useValue: {
            validateActingContext: () => Promise.resolve({}),
            readableAccountIds: () => Promise.resolve([]),
          },
        },
        { provide: CrossOwnerAccessService, useValue: {} },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    await app.init();
  });

  afterAll(() => app.close());

  const get = (path: string, token: string) =>
    request(app.getHttpServer())
      .get(`/probe/${path}`)
      .set("Cookie", `auth_token=${token}`);

  it("is refused a read", async () => {
    await get("data", tokenOf(FLAGGED))
      .expect(403)
      .expect((res) =>
        expect(res.body.message).toMatch(/Password change required/),
      );
  });

  it("is refused a write that carries a valid CSRF pair", async () => {
    const csrf = generateCsrfToken(
      FLAGGED,
      derivePurposeKey(SECRET, "csrf-token"),
    );
    await request(app.getHttpServer())
      .post("/probe/data")
      .set("Cookie", [`auth_token=${tokenOf(FLAGGED)}`, `csrf_token=${csrf}`])
      .set("X-CSRF-Token", csrf)
      .expect(403)
      .expect((res) =>
        expect(res.body.message).toMatch(/Password change required/),
      );
  });

  it("is refused while acting for an owner who has nothing to change", async () => {
    const acting = tokenOf(FLAGGED, {
      actingAsUserId: OWNER,
      delegationId: DELEGATION,
    });
    await get("shared", acting)
      .expect(403)
      .expect((res) =>
        expect(res.body.message).toMatch(/Password change required/),
      );
  });

  /** `GET /auth/profile` is exempt, and answers with the owner's profile then. */
  it("is refused even an exempt route while acting for an owner", async () => {
    const acting = tokenOf(FLAGGED, {
      actingAsUserId: OWNER,
      delegationId: DELEGATION,
    });
    await get("change-password", acting)
      .expect(403)
      .expect((res) =>
        expect(res.body.errorCode).toBe("PASSWORD_CHANGE_REQUIRED"),
      );
  });

  it("still reaches the password change itself", async () => {
    await get("change-password", tokenOf(FLAGGED)).expect(200, { id: FLAGGED });
  });

  it("still reaches a route that signs nobody in", async () => {
    await get("public", tokenOf(FLAGGED)).expect(200, { id: null });
  });

  it("does not hold back anybody else", async () => {
    await get("data", tokenOf(OWNER)).expect(200, { id: OWNER });
  });
});
