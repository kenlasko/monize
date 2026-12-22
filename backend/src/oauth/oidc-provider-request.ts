import type { IncomingMessage, ServerResponse } from "http";
import type { NextFunction, Request, Response } from "express";
import { isOidcProviderPath } from "./oidc-provider-paths";

/** Scheme and authority of an absolute-form request target. */
const ABSOLUTE_FORM_ORIGIN = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i;

/**
 * Makes `PUBLIC_APP_URL` the only origin node-oidc-provider can see.
 *
 * The provider builds its endpoint, redirect and form-action URLs from Koa's
 * `ctx.href`, which is assembled from `X-Forwarded-Host` / `Host` (the provider
 * runs with `proxy = true`), and Koa does not validate either one
 * (GHSA-hmmp-q352-cg4j / CVE-2026-142247, no patched version). A request line
 * in absolute form (`GET http://host/path`) replaces `ctx.href` outright. The
 * issuer is already fixed to the public URL, so no client-supplied host is ever
 * a correct answer.
 *
 * Returns a function that rewrites the request in place; call it before handing
 * the request to the provider's callback.
 */
export function createProviderHostPin(
  publicUrl: string,
): (req: IncomingMessage & { originalUrl?: string }) => void {
  const { host, protocol } = new URL(publicUrl);
  const scheme = protocol.slice(0, -1);
  const toOriginForm = (target: string): string => {
    if (!ABSOLUTE_FORM_ORIGIN.test(target)) return target;
    const rest = target.replace(ABSOLUTE_FORM_ORIGIN, "");
    return rest.startsWith("/") ? rest : `/${rest}`;
  };

  return (req) => {
    req.headers.host = host;
    req.headers["x-forwarded-host"] = host;
    req.headers["x-forwarded-proto"] = scheme;
    if (req.url !== undefined) req.url = toOriginForm(req.url);
    if (req.originalUrl !== undefined) {
      req.originalUrl = toOriginForm(req.originalUrl);
    }
  };
}

/**
 * The root mount of the provider: its own paths go to `handler` with the origin
 * pinned, every other request falls through. The one way to mount the callback.
 */
export function createOidcProviderMiddleware(
  handler: (req: IncomingMessage, res: ServerResponse) => unknown,
  publicUrl: string,
): (req: Request, res: Response, next: NextFunction) => void {
  const pinHost = createProviderHostPin(publicUrl);
  return (req, res, next) => {
    if (!isOidcProviderPath(req.path)) {
      next();
      return;
    }
    pinHost(req);
    handler(req, res);
  };
}
