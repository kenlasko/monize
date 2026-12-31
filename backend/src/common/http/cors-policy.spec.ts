import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import express from "express";
import { ExpressAdapter } from "@nestjs/platform-express";
import request from "supertest";
import { GlobalExceptionFilter } from "../filters/http-exception.filter";
import {
  ORIGIN_NOT_ALLOWED,
  buildAllowedOrigins,
  createCorsDelegate,
} from "./cors-policy";

// Drives the middleware the Express adapter's enableCors installs, so the
// assertions are the headers a browser reads, not the options object.
const APP_ORIGIN = "https://app.monize.test";
const FOREIGN_ORIGIN = "https://evil.example";

function buildApp() {
  const adapter = new ExpressAdapter(express());
  adapter.enableCors(createCorsDelegate([APP_ORIGIN]));
  const app = adapter.getInstance();
  app.all(/.*/, (_req, res) => {
    res.status(200).json({ ok: true });
  });
  return app;
}

function preflight(path: string, origin: string) {
  return request(buildApp())
    .options(path)
    .set("Origin", origin)
    .set("Access-Control-Request-Method", "POST")
    .set(
      "Access-Control-Request-Headers",
      "authorization,content-type,mcp-protocol-version",
    );
}

describe("createCorsDelegate", () => {
  describe("/api/v1/mcp (kenlasko/monize#2178)", () => {
    it.each(["/api/v1/mcp", "/api/v1/mcp/anything"])(
      "gives a foreign origin's preflight on %s no Access-Control-Allow-Origin",
      async (path) => {
        const res = await preflight(path, FOREIGN_ORIGIN);
        expect(res.headers["access-control-allow-origin"]).toBeUndefined();
      },
    );

    it("gives a foreign origin's POST no Access-Control-Allow-Origin, so the body is unreadable", async () => {
      const res = await request(buildApp())
        .post("/api/v1/mcp")
        .set("Origin", FOREIGN_ORIGIN)
        .set("Authorization", "Bearer token");
      expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    });

    it("reflects an allow-listed origin with the MCP headers, without credentials", async () => {
      const res = await preflight("/api/v1/mcp", APP_ORIGIN);
      expect(res.status).toBe(204);
      expect(res.headers["access-control-allow-origin"]).toBe(APP_ORIGIN);
      expect(res.headers["access-control-allow-credentials"]).toBeUndefined();
      expect(res.headers["access-control-allow-headers"]).toContain(
        "Mcp-Protocol-Version",
      );
      expect(res.headers["vary"]).toContain("Origin");
    });

    it("serves a native client that sends no Origin", async () => {
      const res = await request(buildApp())
        .post("/api/v1/mcp")
        .set("Authorization", "Bearer token");
      expect(res.status).toBe(200);
    });

    it("does not widen to a path that only starts with the same letters", async () => {
      // Only the strict branch sets credentials, so this fails if /mcpx
      // were treated as an MCP path.
      const res = await preflight("/api/v1/mcpx", APP_ORIGIN);
      expect(res.headers["access-control-allow-credentials"]).toBe("true");
    });

    it("lets an allow-listed page read a POST and its challenge headers", async () => {
      const res = await request(buildApp())
        .post("/api/v1/mcp")
        .set("Origin", APP_ORIGIN)
        .set("Authorization", "Bearer token");
      expect(res.headers["access-control-allow-origin"]).toBe(APP_ORIGIN);
      const exposed = String(
        res.headers["access-control-expose-headers"],
      ).toLowerCase();
      expect(exposed).toContain("www-authenticate");
      expect(exposed).toContain("mcp-session-id");
    });
  });

  describe("OAuth and discovery", () => {
    it.each([
      "/oauth/token",
      "/oauth/reg",
      "/api/v1/oauth-consent/abc",
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-authorization-server",
      "/.well-known/oauth-authorization-server/api/v1/mcp",
      "/.well-known/openid-configuration",
    ])("answers any origin on %s", async (path) => {
      const res = await preflight(path, FOREIGN_ORIGIN);
      expect(res.headers["access-control-allow-origin"]).toBe("*");
      // The wildcard is safe only while credentials stay off: some of these
      // paths read a cookie.
      expect(res.headers["access-control-allow-credentials"]).toBeUndefined();
    });
  });

  describe("the rest of the app", () => {
    it("reflects an allow-listed origin with credentials", async () => {
      const res = await preflight("/api/v1/accounts", APP_ORIGIN);
      expect(res.headers["access-control-allow-origin"]).toBe(APP_ORIGIN);
      expect(res.headers["access-control-allow-credentials"]).toBe("true");
    });

    it("refuses a foreign origin", async () => {
      const res = await preflight("/api/v1/accounts", FOREIGN_ORIGIN);
      expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    });

    it("lets a request with no Origin through", async () => {
      const res = await request(buildApp()).get("/api/v1/accounts");
      expect(res.status).toBe(200);
    });
  });
});

// The whole answer, through the filter main.ts installs: the refusal is thrown
// from middleware, ahead of every Nest route.
describe("a refused origin (kenlasko/monize#3446)", () => {
  class EmptyModule {}

  afterEach(() => jest.restoreAllMocks());

  it("answers 403 naming PUBLIC_APP_URL, and logs the origin without an error", async () => {
    const warn = jest.spyOn(Logger.prototype, "warn").mockImplementation();
    const error = jest.spyOn(Logger.prototype, "error").mockImplementation();
    const app = await NestFactory.create(
      { module: EmptyModule },
      new ExpressAdapter(express()),
      { logger: false },
    );
    try {
      app.useGlobalFilters(new GlobalExceptionFilter());
      app.enableCors(createCorsDelegate(["http://localhost:3001"]));
      await app.init();

      const res = await request(app.getHttpServer())
        .post("/api/v1/auth/register")
        .set("Origin", APP_ORIGIN);

      expect(res.status).toBe(403);
      expect(res.body.errorCode).toBe(ORIGIN_NOT_ALLOWED);
      expect(res.body.message).toContain("PUBLIC_APP_URL");
      expect(res.headers["access-control-allow-origin"]).toBeUndefined();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(APP_ORIGIN));
      expect(error).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
});

describe("buildAllowedOrigins (kenlasko/monize#2645)", () => {
  const prod = { NODE_ENV: "production" };

  it("keeps a single CORS_ORIGIN working as before", () => {
    expect(
      buildAllowedOrigins({
        ...prod,
        PUBLIC_APP_URL: "https://money.example.com",
        CORS_ORIGIN: "http://umbrel.local:3663",
      }),
    ).toEqual(["https://money.example.com", "http://umbrel.local:3663"]);
  });

  it("splits a comma-separated CORS_ORIGIN, trimming whitespace and dropping blanks", () => {
    expect(
      buildAllowedOrigins({
        ...prod,
        PUBLIC_APP_URL: "http://umbrel.local:3663",
        CORS_ORIGIN:
          " http://192.168.1.20:3663 ,http://umbrel.tailnet.ts.net:3663,, ",
      }),
    ).toEqual([
      "http://umbrel.local:3663",
      "http://192.168.1.20:3663",
      "http://umbrel.tailnet.ts.net:3663",
    ]);
  });

  it("lists an origin repeated across PUBLIC_APP_URL and CORS_ORIGIN once", () => {
    expect(
      buildAllowedOrigins({
        ...prod,
        PUBLIC_APP_URL: "https://money.example.com",
        CORS_ORIGIN: "https://money.example.com",
      }),
    ).toEqual(["https://money.example.com"]);
  });

  it.each([
    ["https://money.example.com/", "https://money.example.com"],
    ["https://money.example.com/login", "https://money.example.com"],
    ["https://Money.Example.com", "https://money.example.com"],
    ["https://money.example.com:443", "https://money.example.com"],
    ["http://192.168.1.20:4001/", "http://192.168.1.20:4001"],
  ])("reads %s as the origin a browser sends (#3446)", (address, origin) => {
    expect(buildAllowedOrigins({ ...prod, PUBLIC_APP_URL: address })).toEqual([
      origin,
    ]);
    expect(buildAllowedOrigins({ ...prod, CORS_ORIGIN: address })).toEqual([
      origin,
    ]);
  });

  it.each(["umbrel.local:3663", "money.example.com", "*", "https://"])(
    "never turns %s, which is not an http(s) URL, into another origin",
    (address) => {
      const origins = buildAllowedOrigins({ ...prod, PUBLIC_APP_URL: address });
      expect(origins).toEqual([address]);
      expect(origins).not.toContain("null");
    },
  );

  it("returns nothing in production when neither variable is set", () => {
    expect(buildAllowedOrigins(prod)).toEqual([]);
  });

  it("adds the localhost origins outside production", () => {
    expect(buildAllowedOrigins({ CORS_ORIGIN: "http://a.test" })).toEqual([
      "http://a.test",
      "http://localhost:3001",
      "http://localhost:3000",
      "http://127.0.0.1:3001",
      "http://127.0.0.1:3000",
    ]);
  });

  it("lets every listed origin through the credentialed app CORS", async () => {
    const origins = buildAllowedOrigins({
      ...prod,
      PUBLIC_APP_URL: "http://umbrel.local:3663",
      CORS_ORIGIN: "http://192.168.1.20:3663, http://umbrel.ts.net:3663",
    });
    const adapter = new ExpressAdapter(express());
    adapter.enableCors(createCorsDelegate(origins));
    const app = adapter.getInstance();
    app.all(/.*/, (_req, res) => {
      res.status(200).json({ ok: true });
    });
    for (const origin of origins) {
      const res = await request(app)
        .options("/api/v1/auth/login")
        .set("Origin", origin)
        .set("Access-Control-Request-Method", "POST");
      expect(res.status).toBe(204);
      expect(res.headers["access-control-allow-origin"]).toBe(origin);
    }
    const foreign = await request(app)
      .options("/api/v1/auth/login")
      .set("Origin", "http://umbrel.local:3663,http://192.168.1.20:3663")
      .set("Access-Control-Request-Method", "POST");
    expect(foreign.headers["access-control-allow-origin"]).toBeUndefined();
  });
});
