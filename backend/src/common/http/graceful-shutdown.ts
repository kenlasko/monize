import type { Server, ServerResponse } from "node:http";

/**
 * How long a shutdown waits for in-flight requests before closing what is
 * left. An ordinary API request finishes in well under a second; what is still
 * open after this is a long-lived stream (an MCP SSE session, a streamed AI
 * answer) that would never end on its own, so waiting longer only delays the
 * exit. It must stay below the desktop supervisor's SIGTERM-to-SIGKILL grace
 * (`stopGraceMs` in `desktop/src/supervisor/child.ts`, checked by the spec),
 * and with a Kubernetes `preStop` delay it fits inside the default 30s
 * `terminationGracePeriodSeconds`.
 */
export const SHUTDOWN_DRAIN_TIMEOUT_MS = 4_000;

/** How often idle keep-alive sockets are swept while draining. */
const IDLE_SWEEP_INTERVAL_MS = 100;

export interface GracefulShutdownLogger {
  log(message: string): void;
  warn(message: string): void;
  error(message: string, trace?: string): void;
}

export interface GracefulShutdownOptions {
  readonly server: Server;
  /** The rest of the teardown (Nest's lifecycle hooks, the database pool). */
  readonly closeApp: () => Promise<void>;
  readonly logger: GracefulShutdownLogger;
  readonly exit: (code: number) => void;
  readonly drainTimeoutMs?: number;
  readonly signals?: Pick<NodeJS.Process, "on">;
}

export interface GracefulShutdown {
  /** Runs the shutdown once; a second call returns the first call's promise. */
  shutdown(signal: string): Promise<void>;
}

/**
 * Stop the HTTP server cleanly on SIGTERM / SIGINT, then close the app.
 *
 * Without a handler, Node exits on SIGTERM at once: requests in flight are cut
 * and every pooled keep-alive connection a client holds to this process is
 * reset. During a rolling update the frontend reuses one of those and fails
 * with "other side closed", which the user sees as the backend being down
 * while another replica is serving.
 *
 * `server.close()` alone is not enough. It lets in-flight requests finish but
 * still answers them `Connection: keep-alive`, so the client keeps the socket
 * and the server waits on it until the client's own idle timeout. So while
 * draining, every response not yet started is sent `Connection: close`, and
 * idle sockets are closed as soon as they become idle. What has not finished
 * by `drainTimeoutMs` is closed outright.
 *
 * The HTTP server is drained BEFORE `app.close()`. Nest's own order is the
 * reverse (module-destroy hooks first, the server last), which would tear down
 * services under requests that are still running.
 */
export function installGracefulShutdown(
  options: GracefulShutdownOptions,
): GracefulShutdown {
  const {
    server,
    closeApp,
    logger,
    exit,
    drainTimeoutMs = SHUTDOWN_DRAIN_TIMEOUT_MS,
    signals = process,
  } = options;

  const inFlight = new Set<ServerResponse>();
  let draining = false;
  let started: Promise<void> | null = null;

  server.on("request", (_req, res: ServerResponse) => {
    inFlight.add(res);
    res.once("close", () => inFlight.delete(res));
    if (draining && !res.headersSent) res.setHeader("Connection", "close");
  });

  async function drainHttpServer(): Promise<boolean> {
    draining = true;
    for (const res of inFlight) {
      if (!res.headersSent) res.setHeader("Connection", "close");
    }
    const closed = new Promise<void>((resolve) =>
      server.close(() => resolve()),
    );
    server.closeIdleConnections();
    const sweep = setInterval(
      () => server.closeIdleConnections(),
      IDLE_SWEEP_INTERVAL_MS,
    );
    let timer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<true>((resolve) => {
      timer = setTimeout(() => resolve(true), drainTimeoutMs);
    });
    try {
      return await Promise.race([closed.then(() => false as const), timedOut]);
    } finally {
      clearInterval(sweep);
      clearTimeout(timer);
    }
  }

  async function run(signal: string): Promise<void> {
    logger.log(
      `Received ${signal}; finishing in-flight requests (up to ` +
        `${Math.round(drainTimeoutMs / 1000)}s) before shutting down`,
    );
    const forced = await drainHttpServer();
    if (forced) {
      logger.warn(
        `${inFlight.size} request(s) still running after ` +
          `${Math.round(drainTimeoutMs / 1000)}s; closing their connections`,
      );
      server.closeAllConnections();
    }
    try {
      await closeApp();
      logger.log("Shutdown complete");
      exit(0);
    } catch (error) {
      logger.error(
        "Shutdown failed while closing the application",
        error instanceof Error ? error.stack : String(error),
      );
      exit(1);
    }
  }

  function shutdown(signal: string): Promise<void> {
    started ??= run(signal);
    return started;
  }

  // `on`, not `once`: with no listener left, Node's default handler would
  // kill the process on a repeated signal and cut the drain short. A repeat
  // joins the shutdown already running.
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    signals.on(signal, () => void shutdown(signal));
  }

  return { shutdown };
}
