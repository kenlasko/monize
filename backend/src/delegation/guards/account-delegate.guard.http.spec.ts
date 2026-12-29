import {
  Controller,
  Get,
  INestApplication,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { APP_GUARD } from "@nestjs/core";
import { JwtModule, JwtService } from "@nestjs/jwt";
import { AuthGuard, PassportModule } from "@nestjs/passport";
import { Test } from "@nestjs/testing";
import cookieParser from "cookie-parser";
import request from "supertest";
import { ACCESS_TOKEN_TYPE } from "../../auth/access-token";
import { AuthService } from "../../auth/auth.service";
import { derivePurposeKey } from "../../auth/crypto.util";
import { JwtStrategy } from "../../auth/strategies/jwt.strategy";
import { generateCsrfToken } from "../../common/csrf.util";
import { CsrfGuard } from "../../common/guards/csrf.guard";
import { CrossOwnerAccessService } from "../cross-owner-access.service";
import { AllowDelegate } from "../decorators/delegate-access.decorator";
import { DelegationService } from "../delegation.service";
import { AccountDelegateGuard } from "./account-delegate.guard";

const SECRET = "test-secret-at-least-32-characters-long";
const OWNER = "11111111-1111-4111-8111-111111111111";
const DELEGATE = "22222222-2222-4222-8222-222222222222";
const DELEGATION = "33333333-3333-4333-8333-333333333333";

interface ProbeRequest {
  user: { id: string; isActing: boolean };
}

/** The shape of every owner-only controller: no delegate check of its own. */
@Controller("probe")
@UseGuards(AuthGuard("jwt"))
class ProbeController {
  @Get("owner-only")
  read(@Req() req: ProbeRequest) {
    return { id: req.user.id, isActing: req.user.isActing };
  }

  @Post("owner-only")
  write(@Req() req: ProbeRequest) {
    return { id: req.user.id, isActing: req.user.isActing };
  }

  @Get("shared")
  @AllowDelegate()
  shared(@Req() req: ProbeRequest) {
    return { id: req.user.id, isActing: req.user.isActing };
  }
}

/**
 * INV-DELEGATION-003 through the real pipeline: the global guards, then
 * passport-jwt, over HTTP. The guard and the strategy are each correct alone;
 * what failed (GHSA-w2fp-hw5j-hvc9) was the two reading different tokens out of
 * one header, so neither unit suite could see it.
 */
describe("a delegate's acting token over HTTP", () => {
  let acting: string;
  let self: string;

  const createApp = async (guards: unknown[]): Promise<INestApplication> => {
    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: SECRET })],
      controllers: [ProbeController],
      providers: [
        ...(guards as { new (): object }[]).map((useClass) => ({
          provide: APP_GUARD,
          useClass,
        })),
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
                mustChangePassword: false,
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
    const app = moduleRef.createNestApplication();
    app.use(cookieParser());
    await app.init();
    return app;
  };

  beforeAll(() => {
    const jwt = new JwtService({ secret: SECRET });
    acting = jwt.sign({
      sub: DELEGATE,
      type: ACCESS_TOKEN_TYPE,
      actingAsUserId: OWNER,
      delegationId: DELEGATION,
    });
    self = jwt.sign({ sub: DELEGATE, type: ACCESS_TOKEN_TYPE });
  });

  const headerForms: [string, (token: string) => string][] = [
    ["Bearer", (t) => `Bearer ${t}`],
    ["bearer", (t) => `bearer ${t}`],
    ["BEARER", (t) => `BEARER ${t}`],
    ["two spaces", (t) => `Bearer  ${t}`],
    ["a tab", (t) => `Bearer\t${t}`],
    ["trailing text", (t) => `Bearer ${t} x`],
  ];

  describe("with the guards the app registers", () => {
    let app: INestApplication;

    beforeAll(async () => {
      app = await createApp([CsrfGuard, AccountDelegateGuard]);
    });
    afterAll(() => app.close());

    it.each(headerForms)(
      "is refused on an owner-only read (%s)",
      async (_label, header) => {
        await request(app.getHttpServer())
          .get("/probe/owner-only")
          .set("Authorization", header(acting))
          .expect(403);
      },
    );

    it.each(headerForms)(
      "is refused on an owner-only write with a valid CSRF pair (%s)",
      async (_label, header) => {
        const csrf = generateCsrfToken(
          DELEGATE,
          derivePurposeKey(SECRET, "csrf-token"),
        );
        await request(app.getHttpServer())
          .post("/probe/owner-only")
          .set("Authorization", header(acting))
          .set("Cookie", `csrf_token=${csrf}`)
          .set("X-CSRF-Token", csrf)
          .expect(403)
          .expect((res) => expect(res.body.message).toMatch(/on behalf of/));
      },
    );

    it("is refused from the cookie, and beside the delegate's own cookie", async () => {
      await request(app.getHttpServer())
        .get("/probe/owner-only")
        .set("Cookie", `auth_token=${acting}`)
        .expect(403);
      await request(app.getHttpServer())
        .get("/probe/owner-only")
        .set("Authorization", `bearer ${acting}`)
        .set("Cookie", `auth_token=${self}`)
        .expect(403);
    });

    it.each(headerForms)(
      "reaches a route open to delegates as the owner (%s)",
      async (_label, header) => {
        await request(app.getHttpServer())
          .get("/probe/shared")
          .set("Authorization", header(acting))
          .expect(200, { id: OWNER, isActing: true });
      },
    );

    it("leaves a user's own token alone", async () => {
      await request(app.getHttpServer())
        .get("/probe/owner-only")
        .set("Authorization", `bearer ${self}`)
        .expect(200, { id: DELEGATE, isActing: false });
    });

    it.each(headerForms)(
      "checks the CSRF binding of the token it runs as (%s)",
      async (_label, header) => {
        const foreign = generateCsrfToken(
          OWNER,
          derivePurposeKey(SECRET, "csrf-token"),
        );
        await request(app.getHttpServer())
          .post("/probe/owner-only")
          .set("Authorization", header(self))
          .set("Cookie", `csrf_token=${foreign}`)
          .set("X-CSRF-Token", foreign)
          .expect(403)
          .expect((res) => expect(res.body.message).toBe("Invalid CSRF token"));
      },
    );
  });

  describe("a write carrying one session in the header and another in the cookie", () => {
    let app: INestApplication;

    beforeAll(async () => {
      app = await createApp([CsrfGuard, AccountDelegateGuard]);
    });
    afterAll(() => app.close());

    const write = (csrfFor: string) => {
      const csrf = generateCsrfToken(
        csrfFor,
        derivePurposeKey(SECRET, "csrf-token"),
      );
      const cookieSession = new JwtService({ secret: SECRET }).sign({
        sub: OWNER,
        type: ACCESS_TOKEN_TYPE,
      });
      return request(app.getHttpServer())
        .post("/probe/owner-only")
        .set("Authorization", `Bearer ${self}`)
        .set("Cookie", [`auth_token=${cookieSession}`, `csrf_token=${csrf}`])
        .set("X-CSRF-Token", csrf);
    };

    it("runs as the header's session, with that session's CSRF token", async () => {
      await write(DELEGATE).expect(201, { id: DELEGATE, isActing: false });
    });

    it("is refused with the cookie session's CSRF token", async () => {
      await write(OWNER)
        .expect(403)
        .expect((res) => expect(res.body.message).toBe("Invalid CSRF token"));
    });
  });

  describe("when the delegate guard did not run", () => {
    let app: INestApplication;

    beforeAll(async () => {
      app = await createApp([]);
    });
    afterAll(() => app.close());

    it.each(["owner-only", "shared"])(
      "is refused rather than run as the owner (%s)",
      async (route) => {
        await request(app.getHttpServer())
          .get(`/probe/${route}`)
          .set("Authorization", `Bearer ${acting}`)
          .expect(403);
      },
    );

    it("still signs in a user's own token", async () => {
      await request(app.getHttpServer())
        .get("/probe/owner-only")
        .set("Authorization", `Bearer ${self}`)
        .expect(200);
    });
  });
});
