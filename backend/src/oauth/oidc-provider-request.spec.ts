import { IncomingMessage } from "http";
import { Socket } from "net";
import type { Request, Response } from "express";
import {
  createOidcProviderMiddleware,
  createProviderHostPin,
} from "./oidc-provider-request";

// The Koa that oidc-provider runs on, so the assertions are about the getters
// that build the provider's URLs and not about a stand-in for them.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Koa = require("koa");

const PUBLIC_URL = "https://money.example.com:8443";

function request(
  url: string,
  headers: Record<string, string>,
): IncomingMessage & { originalUrl?: string } {
  const req: IncomingMessage & { originalUrl?: string } = new IncomingMessage(
    new Socket(),
  );
  req.url = url;
  req.originalUrl = url;
  Object.assign(req.headers, headers);
  return req;
}

/** What the provider would read, configured as `initialize` configures it. */
function koaView(req: IncomingMessage) {
  const app = new Koa();
  app.proxy = true;
  const ctx = app.createContext(req, {});
  return { host: ctx.host, hostname: ctx.hostname, href: ctx.href };
}

describe("createProviderHostPin", () => {
  const pin = createProviderHostPin(PUBLIC_URL);
  const PINNED = {
    host: "money.example.com:8443",
    hostname: "money.example.com",
    href: "https://money.example.com:8443/oauth/auth?x=1",
  };

  it.each([
    "evil.example\\money.example.com",
    "evil.example/money.example.com",
    "evil.example?money.example.com",
    "evil.example#money.example.com",
    "evil.example",
  ])("replaces a Host of %s", (hostile) => {
    const req = request("/oauth/auth?x=1", { host: hostile });

    pin(req);

    expect(koaView(req)).toEqual(PINNED);
  });

  it("replaces X-Forwarded-Host, which Koa prefers over Host", () => {
    const req = request("/oauth/auth?x=1", {
      host: "money.example.com:8443",
      "x-forwarded-host": "evil.example#money.example.com",
    });

    pin(req);

    expect(koaView(req)).toEqual(PINNED);
  });

  it("replaces X-Forwarded-Proto with the public URL's scheme", () => {
    const req = request("/oauth/auth?x=1", { "x-forwarded-proto": "http" });

    pin(req);

    expect(koaView(req)).toEqual(PINNED);
  });

  it.each([
    "http://evil.example/oauth/auth?x=1",
    "HTTPS://user@evil.example/oauth/auth?x=1",
  ])("strips the origin from an absolute-form target %s", (target) => {
    const req = request(target, { host: "evil.example" });

    pin(req);

    expect(req.url).toBe("/oauth/auth?x=1");
    expect(req.originalUrl).toBe("/oauth/auth?x=1");
    expect(koaView(req)).toEqual(PINNED);
  });

  it("leaves a rooted path for an absolute-form target without one", () => {
    const req = request("http://evil.example?x=1", {});

    pin(req);

    expect(req.url).toBe("/?x=1");
  });

  it("keeps a URL carried in the query string", () => {
    const target = "/oauth/auth?redirect_uri=https://client.example/cb";
    const req = request(target, {});

    pin(req);

    expect(req.url).toBe(target);
  });
});

describe("createOidcProviderMiddleware", () => {
  function run(path: string) {
    const req = Object.assign(request(path, { host: "evil.example" }), {
      path,
    }) as unknown as Request;
    const handler = jest.fn((seen: IncomingMessage) => seen.headers.host);
    const next = jest.fn();
    createOidcProviderMiddleware(handler, PUBLIC_URL)(
      req,
      {} as Response,
      next,
    );
    return { req, handler, next };
  }

  it("hands a provider path to the handler with the host already pinned", () => {
    const { handler, next } = run("/oauth/token");

    expect(handler).toHaveReturnedWith("money.example.com:8443");
    expect(next).not.toHaveBeenCalled();
  });

  it("leaves any other request alone", () => {
    const { req, handler, next } = run("/api/v1/accounts");

    expect(handler).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalled();
    expect(req.headers.host).toBe("evil.example");
  });
});
