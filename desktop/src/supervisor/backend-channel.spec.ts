import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

import {
  FAKE_PARENT_WATCH_DEPS,
  FakeProcess,
  fakeSpawner,
} from "../test-support/fake-process";
import { flush, manualClock } from "../test-support/manual-clock";
import { memoryLogger } from "../test-support/memory-logger";
import { REPO_PARENT_WATCH } from "../test-support/parent-watch-processes";
import { createBackendChannel, WrittenBackup } from "./backend-channel";
import { ChildHandle, startChild } from "./child";

const SPEC = {
  source: "backend",
  args: ["dist/main.js"],
  cwd: "/res/backend",
  env: {},
  channel: true,
} as const;

function setup() {
  const spawner = fakeSpawner();
  const sent: { id: number; command: string; payload: unknown }[] = [];
  let refuse: Error | null = null;
  spawner.onSpawn = (process) => {
    (process as FakeProcess & { send: unknown }).send = (
      message: (typeof sent)[number],
      done: (error: Error | null) => void,
    ) => {
      sent.push(message);
      done(refuse);
      return true;
    };
  };
  const clock = manualClock();
  const logger = memoryLogger();
  const channel = createBackendChannel({ logger, clock });
  const start = (): FakeProcess => {
    const child = startChild(SPEC, {
      execPath: "/opt/monize/Monize",
      ...FAKE_PARENT_WATCH_DEPS,
      logger,
      spawn: spawner.spawn,
      clock,
    });
    channel.connect(child);
    return spawner.processes[spawner.processes.length - 1];
  };
  return {
    channel,
    clock,
    sent,
    start,
    refuse: (error: Error) => (refuse = error),
  };
}

describe("createBackendChannel", () => {
  it("opens an IPC pipe beside the three the child always has", () => {
    expect(setup().start().options.stdio).toEqual([
      "pipe",
      "pipe",
      "pipe",
      "ipc",
    ]);
  });

  it("matches each answer to its question", async () => {
    const { channel, start, sent } = setup();
    const process = start();
    const first = channel.request("backup.status", null, 1000);
    const second = channel.request("backup.run", { known: {} }, 1000);
    expect(sent.map(({ command }) => command)).toEqual([
      "backup.status",
      "backup.run",
    ]);
    process.emit("message", { reply: sent[1].id, ok: false, error: "full" });
    process.emit("message", { reply: 999, ok: true, result: "nobody asked" });
    process.emit("message", "noise");
    process.emit("message", { reply: sent[0].id, ok: true, result: 5 });
    await expect(first).resolves.toBe(5);
    await expect(second).rejects.toThrow("full");
  });

  it("rejects when there is no server, it does not answer, or it ends", async () => {
    const { channel, start, clock } = setup();
    await expect(channel.request("backup.due", null, 1000)).rejects.toThrow(
      "not running",
    );
    const process = start();
    const slow = channel.request("backup.due", null, 1000);
    slow.catch(() => undefined);
    await clock.advance(1000);
    await expect(slow).rejects.toThrow("did not answer in time");

    const cut = channel.request("backup.due", null, 1000);
    cut.catch(() => undefined);
    process.exit(1);
    await expect(cut).rejects.toThrow("stopped before it answered");
    await expect(channel.request("backup.due", null, 1)).rejects.toThrow(
      "not running",
    );
  });

  it("asks the new server after a restart", async () => {
    const { channel, start, sent } = setup();
    start().exit(1);
    await flush();
    const process = start();
    const asked = channel.request("backup.status", null, 1000);
    process.emit("message", { reply: sent[0].id, ok: true, result: "new" });
    await expect(asked).resolves.toBe("new");
  });

  it("rejects when the message cannot be sent", async () => {
    const { channel, start, refuse } = setup();
    start();
    refuse(new Error("EPIPE"));
    await expect(channel.request("backup.due", null, 1000)).rejects.toThrow(
      "could not be asked",
    );
  });

  it("tells of each backup written, and drops what is not one", () => {
    const { channel, start } = setup();
    const process = start();
    const seen: WrittenBackup[] = [];
    channel.onBackupWritten((backup) => seen.push(backup));
    process.emit("message", { event: "backup.written", backup: { userId: 1 } });
    process.emit("message", {
      event: "backup.written",
      backup: { userId: "u", filename: "f", complete: true },
    });
    expect(seen).toEqual([
      { userId: "u", filename: "f", complete: true, fingerprint: null },
    ]);
  });

  describe("over a real process", () => {
    let dir: string;
    let child: ChildHandle | null = null;
    beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "monize-channel-"))));
    afterEach(async () => {
      await child?.stop();
      rmSync(dir, { recursive: true, force: true });
    });

    it("asks and is answered", async () => {
      writeFileSync(
        join(dir, "echo.js"),
        `process.on("message", (m) =>
           process.send({ reply: m.id, ok: true, result: m.payload }));`,
      );
      const logger = memoryLogger();
      const channel = createBackendChannel({ logger });
      child = startChild(
        { ...SPEC, args: ["echo.js"], cwd: dir },
        { execPath: process.execPath, parentWatch: REPO_PARENT_WATCH, logger },
      );
      channel.connect(child);
      await expect(
        channel.request("backup.run", { known: { a: "b" } }, 20_000),
      ).resolves.toEqual({ known: { a: "b" } });
    });
  });
});
