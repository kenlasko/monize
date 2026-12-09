import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import {
  Agent,
  IncomingMessage,
  ServerResponse,
  createServer,
  request,
} from "node:http";
import type { Server } from "node:http";
import { Socket } from "node:net";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import {
  SHUTDOWN_DRAIN_TIMEOUT_MS,
  installGracefulShutdown,
} from "./graceful-shutdown";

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

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("installGracefulShutdown", () => {
  let server: Server;
  let port: number;
  let agent: Agent;
  let releases: Array<() => void>;

  beforeEach(async () => {
    releases = [];
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      if (req.url === "/slow") {
        releases.push(() => res.end("slow"));
        return;
      }
      if (req.url === "/started") {
        res.writeHead(200);
        res.write("part");
        releases.push(() => res.end("-rest"));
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

  const releaseAll = () => releases.forEach((release) => release());

  function install(
    overrides: {
      drainTimeoutMs?: number;
      closeApp?: () => Promise<void>;
    } = {},
  ) {
    const exit = jest.fn();
    const logger = fakeLogger();
    const closeApp = jest.fn(overrides.closeApp ?? (() => Promise.resolve()));
    // A real emitter, so a `once` listener really is removed after one call.
    const signals = new EventEmitter();
    const handle = installGracefulShutdown({
      server,
      closeApp,
      logger,
      exit,
      drainTimeoutMs: overrides.drainTimeoutMs ?? 3_000,
      signals: signals as unknown as Pick<NodeJS.Process, "on">,
    });
    const emit = (name: string) => signals.emit(name);
    return { handle, exit, logger, closeApp, signals, emit };
  }

  it("registers for SIGTERM and SIGINT", () => {
    const { signals } = install();
    expect(signals.listenerCount("SIGTERM")).toBe(1);
    expect(signals.listenerCount("SIGINT")).toBe(1);
  });

  it("lets an in-flight request finish, tells the client to drop the connection, then closes the app", async () => {
    const { handle, exit, closeApp } = install();
    const slow = get(port, "/slow", agent);
    await tick(50);

    const done = handle.shutdown("SIGTERM");
    await tick(50);
    expect(closeApp).not.toHaveBeenCalled();
    releaseAll();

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
    const { handle, logger } = install();
    const started = get(port, "/started", agent);
    await tick(50);

    const t0 = Date.now();
    const done = handle.shutdown("SIGTERM");
    releaseAll();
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
    await tick(50);

    await handle.shutdown("SIGTERM");

    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("1 request(s) still running"),
    );
    expect(exit).toHaveBeenCalledWith(0);
    await expect(hung).resolves.toHaveProperty("code", "ECONNRESET");
  });

  // A client that does not yet know the server is draining can still send a
  // request on a socket it already holds. It is told to close the connection,
  // and it is counted if the deadline cuts it.
  it("closes and counts a request that arrives during the drain", async () => {
    const { handle, logger } = install({ drainTimeoutMs: 200 });
    const hung = get(port, "/slow", agent).catch(
      (error: NodeJS.ErrnoException) => error,
    );
    await tick(50);

    const done = handle.shutdown("SIGTERM");
    const req = new IncomingMessage(new Socket());
    req.url = "/slow";
    const res = new ServerResponse(req);
    server.emit("request", req, res);
    await done;
    await hung;

    expect(res.getHeader("connection")).toBe("close");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("2 request(s) still running"),
    );
  });

  // Registered with `on`: a `once` listener is gone after the first signal,
  // and Node's default handler then kills the process on a repeat mid-drain.
  it("keeps handling a repeated signal, and shuts down once", async () => {
    const { closeApp, exit, emit, signals } = install();
    const slow = get(port, "/slow", agent);
    await tick(50);

    emit("SIGTERM");
    // Still listening: with none left, the real process would die here.
    expect(signals.listenerCount("SIGTERM")).toBe(1);
    emit("SIGTERM");
    emit("SIGINT");
    releaseAll();
    await slow;
    await tick(150);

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

  // The desktop supervisor sends SIGKILL `stopGraceMs` after SIGTERM. A drain
  // longer than that is never allowed to finish, and every quit with a stream
  // open would end in a kill.
  it("drains for less time than the desktop supervisor waits before SIGKILL", () => {
    const supervisor = readFileSync(
      join(__dirname, "../../../../desktop/src/supervisor/child.ts"),
      "utf8",
    );
    const match = /stopGraceMs:\s*([\d_]+)/.exec(supervisor);
    expect(match).not.toBeNull();
    const stopGraceMs = Number(match![1].replace(/_/g, ""));
    expect(SHUTDOWN_DRAIN_TIMEOUT_MS).toBeLessThan(stopGraceMs);
  });
});
