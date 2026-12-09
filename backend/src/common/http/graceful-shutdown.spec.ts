import { Agent, createServer, request } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { installGracefulShutdown } from "./graceful-shutdown";

interface Reply {
  status: number;
  connection: string | undefined;
  body: string;
}

function get(port: number, path: string, agent: Agent): Promise<Reply> {
  return new Promise((resolve, reject) => {
    request({ port, path, agent }, (res) => {
      let body = "";
      res.on("data", (chunk: Buffer) => (body += chunk.toString()));
      res.on("end", () =>
        resolve({
          status: res.statusCode ?? 0,
          connection: res.headers.connection,
          body,
        }),
      );
    })
      .on("error", reject)
      .end();
  });
}

function fakeLogger() {
  return { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
}

describe("installGracefulShutdown", () => {
  let server: Server;
  let port: number;
  let agent: Agent;
  let release: (() => void) | null;

  beforeEach(async () => {
    release = null;
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      if (req.url === "/slow") {
        release = () => res.end("slow");
        return;
      }
      if (req.url === "/started") {
        res.writeHead(200);
        res.write("part");
        release = () => res.end("-rest");
        return;
      }
      res.end("ok");
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    port = (server.address() as AddressInfo).port;
    agent = new Agent({ keepAlive: true, keepAliveMsecs: 60_000 });
  });

  afterEach(() => {
    agent.destroy();
    server.closeAllConnections();
    server.close();
  });

  function install(
    overrides: { drainTimeoutMs?: number; closeApp?: () => Promise<void> } = {},
  ) {
    const exit = jest.fn();
    const logger = fakeLogger();
    const closeApp = jest.fn(overrides.closeApp ?? (() => Promise.resolve()));
    const signals = { once: jest.fn() };
    const handle = installGracefulShutdown({
      server,
      closeApp,
      logger,
      exit,
      drainTimeoutMs: overrides.drainTimeoutMs ?? 5_000,
      signals: signals as unknown as Pick<NodeJS.Process, "once">,
    });
    return { handle, exit, logger, closeApp, signals };
  }

  it("registers for SIGTERM and SIGINT", () => {
    const { signals } = install();
    expect(signals.once.mock.calls.map(([name]) => name)).toEqual([
      "SIGTERM",
      "SIGINT",
    ]);
  });

  it("lets an in-flight request finish, tells the client to drop the connection, then closes the app", async () => {
    const { handle, exit, closeApp } = install();
    const slow = get(port, "/slow", agent);
    await new Promise((resolve) => setTimeout(resolve, 50));

    const done = handle.shutdown("SIGTERM");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(closeApp).not.toHaveBeenCalled();
    release?.();

    await expect(slow).resolves.toEqual({
      status: 200,
      connection: "close",
      body: "slow",
    });
    await done;
    expect(closeApp).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });

  // The defect this exists for: a socket the client will keep. A response
  // whose headers went out as keep-alive before the signal cannot be changed
  // to `Connection: close`, and once it finishes server.close() waits on the
  // now-idle socket until the client's own idle timeout (60s for this agent),
  // long past the drain deadline. The sweep closes it as soon as it is idle.
  it("closes a connection whose response had already started, once it finishes", async () => {
    const { handle, logger } = install({ drainTimeoutMs: 5_000 });
    const started = get(port, "/started", agent);
    await new Promise((resolve) => setTimeout(resolve, 50));

    const t0 = Date.now();
    const done = handle.shutdown("SIGTERM");
    release?.();
    await expect(started).resolves.toMatchObject({
      status: 200,
      body: "part-rest",
    });
    await done;

    expect(Date.now() - t0).toBeLessThan(1_000);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("closes a request still running at the deadline and shuts down anyway", async () => {
    const { handle, exit, logger } = install({ drainTimeoutMs: 200 });
    const hung = get(port, "/slow", agent).catch(
      (error: NodeJS.ErrnoException) => error,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));

    await handle.shutdown("SIGTERM");

    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("1 request(s) still running"),
    );
    expect(exit).toHaveBeenCalledWith(0);
    await expect(hung).resolves.toHaveProperty("code", "ECONNRESET");
  });

  it("runs once when a second signal arrives during shutdown", async () => {
    const { handle, closeApp, exit } = install();
    await Promise.all([handle.shutdown("SIGTERM"), handle.shutdown("SIGINT")]);
    expect(closeApp).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it("exits 1 when closing the application fails", async () => {
    const { handle, exit, logger } = install({
      closeApp: () => Promise.reject(new Error("pool stuck")),
    });
    await handle.shutdown("SIGTERM");
    expect(logger.error).toHaveBeenCalledWith(
      "Shutdown failed while closing the application",
      expect.stringContaining("pool stuck"),
    );
    expect(exit).toHaveBeenCalledWith(1);
  });
});
