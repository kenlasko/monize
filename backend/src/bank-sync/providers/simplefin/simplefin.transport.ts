import * as https from "node:https";
import type { IncomingMessage } from "node:http";
import { simplefinLookup } from "./simplefin.lookup";
import { simplefinAccessRequest, simplefinClaimUrl } from "./simplefin.urls";

export const SIMPLEFIN_REQUEST_DEADLINE_MS = 30_000;
export const SIMPLEFIN_RESPONSE_LIMIT = 10 * 1024 * 1024;

export type SimplefinTransportFailure =
  | "transport"
  | "redirect"
  | "http"
  | "encoding"
  | "oversized"
  | "invalid_response";

/** The most of an HTTP error body read for the provider's own error text. */
export const SIMPLEFIN_ERROR_BODY_LIMIT = 4 * 1024;
/** The longest provider error text carried. */
export const SIMPLEFIN_ERROR_DETAIL_MAX_LENGTH = 300;
/** A `Retry-After` further out than this is not believed. */
const RETRY_AFTER_MAX_MS = 7 * 86_400_000;

/** What SimpleFIN said about an HTTP error, beyond its status. */
export interface SimplefinHttpFailureDetail {
  /**
   * SimpleFIN's own error text from a plain-text or JSON body: control
   * characters replaced, whitespace collapsed, bounded. It is provider text, so
   * the caller redacts the credential from it before it is stored or shown.
   */
  detail: string | null;
  /** When `Retry-After` says the next request may be made (ISO 8601). */
  retryAt: string | null;
}

/**
 * Internal boundary error. Its message never carries provider text, URLs,
 * headers or causes; an HTTP error keeps SimpleFIN's own bounded error text
 * and `Retry-After` apart, in `detail` and `retryAt`, for the provider to
 * redact and show.
 */
export class SimplefinTransportError extends Error {
  readonly detail: string | null;
  readonly retryAt: string | null;

  constructor(
    readonly kind: SimplefinTransportFailure,
    readonly status?: number,
    http?: SimplefinHttpFailureDetail,
  ) {
    super("SimpleFIN request failed");
    this.name = "SimplefinTransportError";
    this.detail = http?.detail ?? null;
    this.retryAt = http?.retryAt ?? null;
  }
}

/** Provider text made safe to carry: no control characters, one line, bounded. */
export function simplefinErrorText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = Array.from(value)
    .map((char) => {
      const code = char.charCodeAt(0);
      return code < 32 || code === 127 ? " " : char;
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned ? cleaned.slice(0, SIMPLEFIN_ERROR_DETAIL_MAX_LENGTH) : null;
}

/**
 * The error text of an HTTP error body: the messages of a JSON body
 * (`errlist[].msg`, `errors[]`, `message`, `error`) or a plain-text body. An
 * HTML page or anything else says nothing a person can use.
 */
export function simplefinErrorBodyText(
  body: string,
  contentType: string | undefined,
): string | null {
  const type = (contentType ?? "").split(";")[0].trim().toLowerCase();
  if (type === "application/json" || /^\s*[{[]/.test(body)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return type === "application/json" ? null : simplefinErrorText(body);
    }
    if (parsed === null || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    const texts: unknown[] = [];
    if (Array.isArray(record.errlist))
      for (const item of record.errlist)
        texts.push(
          item !== null && typeof item === "object"
            ? (item as Record<string, unknown>).msg
            : null,
        );
    if (Array.isArray(record.errors)) texts.push(...record.errors);
    texts.push(record.message, record.error);
    const found = texts
      .map(simplefinErrorText)
      .filter((text): text is string => text !== null);
    return found.length === 0 ? null : simplefinErrorText(found.join(" "));
  }
  if (type === "" || type === "text/plain") return simplefinErrorText(body);
  return null;
}

/** `Retry-After` (seconds or an HTTP date) as an instant; null when absent or unbelievable. */
export function simplefinRetryAt(
  header: string | string[] | undefined,
  now = Date.now(),
): string | null {
  const value = (Array.isArray(header) ? header[0] : header)?.trim();
  if (!value) return null;
  const at = /^\d+$/.test(value)
    ? now + Number(value) * 1000
    : Date.parse(value);
  if (!Number.isFinite(at) || at < now || at - now > RETRY_AFTER_MAX_MS)
    return null;
  return new Date(at).toISOString();
}

/**
 * One attempt only. Callers must durably reserve quota / claim ownership before
 * calling this boundary; it never retries or follows a Location header.
 */
export class SimplefinTransport {
  constructor(private readonly send: typeof https.request = https.request) {}

  async claim(setupToken: string): Promise<string> {
    const body = await this.request(simplefinClaimUrl(setupToken), "POST");
    const accessUrl = body.trim();
    try {
      simplefinAccessRequest(accessUrl);
    } catch {
      throw new SimplefinTransportError("invalid_response");
    }
    return accessUrl;
  }

  async accounts(
    accessUrl: string,
    window?: { startDate: number; endDate: number },
  ): Promise<unknown> {
    const { root, authorization } = simplefinAccessRequest(accessUrl);
    root.pathname += "/accounts";
    root.searchParams.set("version", "2");
    if (window) {
      if (
        !Number.isSafeInteger(window.startDate) ||
        !Number.isSafeInteger(window.endDate) ||
        window.startDate < 0 ||
        window.endDate <= window.startDate ||
        window.endDate - window.startDate > 90 * 86400
      ) {
        throw new SimplefinTransportError("invalid_response");
      }
      root.searchParams.set("start-date", String(window.startDate));
      root.searchParams.set("end-date", String(window.endDate));
    } else {
      root.searchParams.set("balances-only", "1");
    }
    const body = await this.request(root, "GET", authorization);
    try {
      return JSON.parse(body) as unknown;
    } catch {
      throw new SimplefinTransportError("invalid_response");
    }
  }

  private request(
    url: URL,
    method: "GET" | "POST",
    authorization?: string,
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      let settled = false;
      // An HTTP error whose body is still being read for its text: the
      // deadline settles it as itself, without the text.
      let httpFailure: SimplefinTransportError | undefined;
      let response: IncomingMessage | undefined;
      let request: ReturnType<typeof https.request> | undefined;
      const finish = (error?: SimplefinTransportError, body?: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(deadline);
        if (error) {
          response?.destroy();
          request?.destroy();
          reject(error);
        } else {
          resolve(body ?? "");
        }
      };
      // The total deadline includes DNS, TLS, headers and body, even a stalled body.
      const deadline = setTimeout(
        () => finish(httpFailure ?? new SimplefinTransportError("transport")),
        SIMPLEFIN_REQUEST_DEADLINE_MS,
      );
      try {
        request = this.send(
          url,
          {
            method,
            agent: false,
            lookup: simplefinLookup,
            servername: url.hostname,
            rejectUnauthorized: true,
            headers: {
              "User-Agent": "Monize-SimpleFIN/1.0",
              Accept: method === "GET" ? "application/json" : "text/plain",
              // No decompression ambiguity: encoded responses fail closed.
              "Accept-Encoding": "identity",
              ...(authorization ? { Authorization: authorization } : {}),
            },
          },
          (incoming) => {
            response = incoming;
            if (settled) {
              incoming.destroy();
              return;
            }
            incoming.on("error", () =>
              finish(httpFailure ?? new SimplefinTransportError("transport")),
            );
            incoming.on("aborted", () =>
              finish(httpFailure ?? new SimplefinTransportError("transport")),
            );
            const status = incoming.statusCode ?? 0;
            if (status >= 300 && status < 400) {
              finish(new SimplefinTransportError("redirect", status));
              return;
            }
            const encoding = incoming.headers["content-encoding"];
            if (status < 200 || status >= 300) {
              const retryAt = simplefinRetryAt(incoming.headers["retry-after"]);
              httpFailure = new SimplefinTransportError("http", status, {
                detail: null,
                retryAt,
              });
              if (encoding && encoding !== "identity") {
                finish(httpFailure);
                return;
              }
              // Only the first few KiB, for SimpleFIN's own error text.
              const chunks: Buffer[] = [];
              let size = 0;
              const settleHttp = () =>
                finish(
                  new SimplefinTransportError("http", status, {
                    detail: simplefinErrorBodyText(
                      Buffer.concat(chunks).toString("utf8"),
                      incoming.headers["content-type"],
                    ),
                    retryAt,
                  }),
                );
              incoming.on("data", (chunk: Buffer) => {
                if (settled) return;
                const kept = chunk.subarray(
                  0,
                  SIMPLEFIN_ERROR_BODY_LIMIT - size,
                );
                size += kept.length;
                chunks.push(kept);
                if (size >= SIMPLEFIN_ERROR_BODY_LIMIT) settleHttp();
              });
              incoming.on("end", settleHttp);
              return;
            }
            if (encoding && encoding !== "identity") {
              finish(new SimplefinTransportError("encoding"));
              return;
            }
            const chunks: Buffer[] = [];
            let size = 0;
            incoming.on("data", (chunk: Buffer) => {
              if (settled) return;
              size += chunk.length;
              if (size > SIMPLEFIN_RESPONSE_LIMIT) {
                finish(new SimplefinTransportError("oversized"));
                return;
              }
              chunks.push(chunk);
            });
            incoming.on("end", () => {
              if (!incoming.complete) {
                finish(new SimplefinTransportError("transport"));
                return;
              }
              finish(undefined, Buffer.concat(chunks).toString("utf8"));
            });
          },
        );
        request.on("error", () =>
          finish(new SimplefinTransportError("transport")),
        );
        request.end();
      } catch {
        finish(new SimplefinTransportError("transport"));
      }
    });
  }
}
