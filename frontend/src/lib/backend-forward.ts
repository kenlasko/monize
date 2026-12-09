import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { assertedClientAddress } from '@/lib/client-address';
import { createLogger } from '@/lib/logger';
import {
  DEFAULT_LOCALE,
  LOCALE_COOKIE,
  LOCALE_HEADER,
  isSupportedLocale,
  matchAcceptLanguage,
} from '@/i18n/config';

const logger = createLogger('BackendForward');

/**
 * What every path to the backend shares: the proxy (`src/proxy.ts`) and the
 * streaming upload route handlers (`large-upload-proxy.ts`) build the same
 * request, so a header rule written once holds on both.
 */

export function resolveRequestLocale(request: NextRequest): {
  locale: string;
  fromCookie: boolean;
} {
  const cookieValue = request.cookies.get(LOCALE_COOKIE)?.value;
  if (cookieValue && isSupportedLocale(cookieValue)) {
    return { locale: cookieValue, fromCookie: true };
  }
  const fromAccept = matchAcceptLanguage(request.headers.get('accept-language'));
  return { locale: fromAccept || DEFAULT_LOCALE, fromCookie: false };
}

export function backendBaseUrl(): string {
  return process.env.INTERNAL_API_URL || 'http://localhost:3001';
}

/**
 * Hop-by-hop headers (RFC 9110 section 7.6.1) describe one connection, not the
 * request, and undici refuses several of them outright on an outgoing fetch.
 */
const HOP_BY_HOP = [
  'connection',
  'keep-alive',
  'proxy-connection',
  'transfer-encoding',
  'te',
  'trailer',
  'upgrade',
  'expect',
];

/**
 * The headers a request carries to the backend.
 *
 * X-Forwarded-For is REPLACED, never passed through, so a browser's own cannot
 * reach the backend: the one address the trusted edge vouches for travels (read
 * from the right of the chain, `assertedClientAddress`), or nothing does. The
 * backend keys every per-IP rate limit on it. The literal `127.0.0.1` this used
 * to fall back to was worse than nothing -- it was recorded against every push
 * registration and trusted device, indistinguishable from a real connection
 * from the server itself.
 *
 * The resolved locale travels too, so the backend's nestjs-i18n HeaderResolver
 * renders error messages and email content in the right language.
 */
export function backendRequestHeaders(
  request: NextRequest,
  { stripHopByHop = false }: { stripHopByHop?: boolean } = {},
): Headers {
  const headers = new Headers(request.headers);
  headers.delete('host');
  if (stripHopByHop) {
    for (const name of HOP_BY_HOP) headers.delete(name);
  }
  const clientIp = assertedClientAddress(request.headers);
  if (clientIp) headers.set('x-forwarded-for', clientIp);
  else headers.delete('x-forwarded-for');
  headers.set(LOCALE_HEADER, resolveRequestLocale(request).locale);
  return headers;
}

/**
 * Methods a retry cannot apply twice (RFC 9110 section 9.2.2 safe methods).
 * A POST, PUT, PATCH or DELETE is replayed only after `ECONNREFUSED`: a
 * connection that died mid-request may already have delivered it, and the
 * backend would act twice.
 */
const RETRYABLE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Connection-level failures that mean "this pooled socket was dead", not "the
 * backend refused the request". `UND_ERR_SOCKET` is undici's "other side
 * closed": a keep-alive connection the backend closed (a pod exiting during a
 * rollout, or its idle timeout) at the moment the proxy reused it.
 */
const STALE_CONNECTION_CODES = new Set([
  'UND_ERR_SOCKET',
  'UND_ERR_CLOSED',
  'ECONNRESET',
  'ECONNREFUSED',
  'EPIPE',
]);

function staleConnectionCode(error: unknown): string | null {
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause;
  const code = cause?.code;
  return typeof code === 'string' && STALE_CONNECTION_CODES.has(code) ? code : null;
}

/**
 * `fetch` to the backend, retried once when a safe request fails because its
 * pooled connection was already dead.
 *
 * During a rolling update the frontend holds keep-alive connections to a
 * backend pod that is about to exit. They stay pinned to that pod after it
 * leaves the Service, and when it exits the next request on one of them fails
 * with "other side closed". Without a retry that single request becomes a 502
 * and the client shows the backend-down banner although another replica is
 * serving. The retry opens a fresh connection, which the Service routes to a
 * live pod. Only safe methods are retried (`RETRYABLE_METHODS`), or any method
 * whose connection was refused, and only once: a backend that is really down
 * still fails the second attempt.
 */
export async function fetchBackend(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    const method = (init.method ?? 'GET').toUpperCase();
    const code = staleConnectionCode(error);
    // A refused connection never delivered the request, so it is safe to
    // resend whatever the method. Every other code may have.
    const neverSent = code === 'ECONNREFUSED';
    if (!code || (!neverSent && !RETRYABLE_METHODS.has(method))) throw error;
    logger.warn(`Backend connection lost (${code}) on ${method}; retrying once`);
    return fetch(url, init);
  }
}

/**
 * The backend connection dying after headers were already read (the backend
 * restarting, a reset connection) surfaces as `response.body` erroring while
 * Next pipes it to the client. By then the 200 is already committed, so there
 * is no turning this into the 502 a pre-flight `fetch()` failure gets; left
 * alone, the rejection reaches Next's own `pipeToNodeResponse`, which logs it
 * as an opaque, alarming-looking "failed to pipe response" with none of this
 * context. Reading it here instead turns that into a clean end of the stream,
 * logged with the real cause.
 */
function guardBackendStream(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        controller.enqueue(value);
      } catch (error) {
        logger.error('Backend connection lost while streaming a response:', error);
        controller.close();
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}

/** The backend's response, streamed back as it arrives. */
export function responseFromBackend(response: Response): NextResponse {
  const responseHeaders = new Headers(response.headers);
  responseHeaders.delete('transfer-encoding');
  const body = response.body ? guardBackendStream(response.body) : response.body;
  return new NextResponse(body, {
    status: response.status,
    statusText: response.statusText,
    headers: responseHeaders,
  });
}

/**
 * A 413 answered by the frontend itself. The body mirrors the shape the
 * backend's own exception filter writes, so a client that reads `message` or
 * branches on `statusCode` treats both the same.
 */
export function payloadTooLarge(): NextResponse {
  return NextResponse.json(
    {
      statusCode: 413,
      message: 'Request body too large',
      error: 'Payload Too Large',
    },
    { status: 413 },
  );
}
