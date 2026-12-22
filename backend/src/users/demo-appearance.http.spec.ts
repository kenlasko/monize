import { ExecutionContext, INestApplication } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { AuthGuard } from "@nestjs/passport";
import { Test } from "@nestjs/testing";
import cookieParser from "cookie-parser";
import request from "supertest";

import { DemoModeService } from "../common/demo-mode.service";
import { createGlobalValidationPipe } from "../common/pipes/global-validation.pipe";
import {
  DemoAppearanceService,
  withoutDemoAppearance,
} from "./demo-appearance.service";
import { UpdatePreferencesDto } from "./dto/update-preferences.dto";
import { UserPreference } from "./entities/user-preference.entity";
import { UsersController } from "./users.controller";
import { UsersService } from "./users.service";

const STORED = {
  theme: "system",
  colorTheme: "default",
  uiStyle: "standard",
  language: "en",
  weekStartsOn: 1,
};
const CHOSEN = {
  theme: "dark",
  colorTheme: "nord",
  uiStyle: "folio",
  language: "pl",
};

// Two browsers signed in to one account: each supertest agent keeps its own
// cookie jar, and the row they read and write is the same object.
describe("demo appearance over HTTP", () => {
  let app: INestApplication;
  let row: UserPreference;

  async function start(isDemo: boolean, env: Record<string, string> = {}) {
    row = Object.assign(new UserPreference(), STORED);
    const module = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [
        DemoAppearanceService,
        { provide: DemoModeService, useValue: { isDemo } },
        {
          provide: ConfigService,
          useValue: { get: (key: string, or?: string) => env[key] ?? or },
        },
        {
          provide: UsersService,
          useValue: {
            getPreferences: async () => row,
            // What the real service persists; users.service.spec.ts holds it.
            updatePreferences: async (
              _userId: string,
              dto: UpdatePreferencesDto,
            ) => Object.assign(row, isDemo ? withoutDemoAppearance(dto) : dto),
          },
        },
      ],
    })
      .overrideGuard(AuthGuard("jwt"))
      .useValue({
        canActivate: (context: ExecutionContext) => {
          context.switchToHttp().getRequest().user = { id: "demo-user" };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
  }

  afterEach(() => app.close());

  const browser = () => request.agent(app.getHttpServer());
  const read = async (agent: ReturnType<typeof browser>) =>
    (await agent.get("/users/preferences").expect(200)).body;

  it("keeps one visitor's choices out of another's session and across a reload", async () => {
    await start(true);
    const first = browser();
    const second = browser();

    const saved = await first
      .patch("/users/preferences")
      .send(CHOSEN)
      .expect(200);

    expect(saved.body).toMatchObject(CHOSEN);
    expect(await read(first)).toMatchObject(CHOSEN);
    expect(await read(second)).toMatchObject(STORED);
    expect(row).toMatchObject(STORED);
  });

  it("lets each visitor hold a different style, and keeps earlier choices", async () => {
    await start(true);
    const first = browser();
    const second = browser();

    await first.patch("/users/preferences").send({ uiStyle: "folio" });
    await second.patch("/users/preferences").send({ uiStyle: "pebble" });
    const later = await first
      .patch("/users/preferences")
      .send({ language: "fr" });

    expect(later.body).toMatchObject({ uiStyle: "folio", language: "fr" });
    expect(await read(second)).toMatchObject({
      uiStyle: "pebble",
      language: "en",
    });
  });

  it("still shares every other preference", async () => {
    await start(true);
    const response = await browser()
      .patch("/users/preferences")
      .send({ weekStartsOn: 0 })
      .expect(200);

    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(await read(browser())).toMatchObject({ weekStartsOn: 0 });
  });

  it("writes only the changed preference's cookie, unreadable to scripts", async () => {
    await start(true, { NODE_ENV: "production" });
    const response = await browser()
      .patch("/users/preferences")
      .send({ uiStyle: "folio" });

    const cookies = response.headers["set-cookie"] as unknown as string[];
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatch(/^demo_pref_uiStyle=folio;/);
    expect(cookies[0]).toMatch(/HttpOnly/);
    expect(cookies[0]).toMatch(/Secure/);
    expect(cookies[0]).toMatch(/SameSite=Lax/);
  });

  it("omits Secure where the deployment serves plain HTTP", async () => {
    await start(true, {
      NODE_ENV: "production",
      DISABLE_HTTPS_HEADERS: "true",
    });
    const response = await browser()
      .patch("/users/preferences")
      .send({ uiStyle: "folio" });

    expect(response.headers["set-cookie"][0]).not.toMatch(/Secure/);
  });

  it("sets no cookie for a refused value", async () => {
    await start(true);
    const response = await browser()
      .patch("/users/preferences")
      .send({ uiStyle: "nonsense" })
      .expect(400);

    expect(response.headers["set-cookie"]).toBeUndefined();
  });

  it("ignores a cookie the DTO would refuse, keeping the valid ones", async () => {
    await start(true);
    const response = await request(app.getHttpServer())
      .get("/users/preferences")
      .set("Cookie", [
        "demo_pref_uiStyle=nonsense",
        `demo_pref_language=${encodeURIComponent('j:{"a":1}')}`,
        "demo_pref_colorTheme=nord",
      ])
      .expect(200);

    expect(response.body).toMatchObject({ ...STORED, colorTheme: "nord" });
  });

  it("changes nothing outside demo mode: the row is saved and cookies are ignored", async () => {
    await start(false);
    const response = await browser()
      .patch("/users/preferences")
      .set("Cookie", "demo_pref_theme=light")
      .send(CHOSEN)
      .expect(200);

    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(response.body).toMatchObject(CHOSEN);
    expect(row).toMatchObject(CHOSEN);
  });
});
