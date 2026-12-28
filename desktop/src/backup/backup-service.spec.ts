import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";

import { ShellCommand, WrittenBackup } from "../supervisor/backend-channel";
import { manualClock } from "../test-support/manual-clock";
import { memoryLogger } from "../test-support/memory-logger";
import {
  BackupService,
  CATCH_UP_DELAY_MS,
  createBackupService,
  ServerBackupStatus,
  SETTLE_DELAY_MS,
} from "./backup-service";
import { readBackupSettings } from "./backup-settings";

const ANN = "11111111-1111-4111-8111-111111111111";
const FILE = "monize-backup-daily-2026-12-28.mzbe";

const STATUS: ServerBackupStatus = {
  accounts: 1,
  enabled: true,
  frequency: "daily",
  hour: 2,
  retention: { daily: 7, weekly: 4, monthly: 6 },
  lastBackupAt: null,
  lastBackupStatus: null,
  lastBackupError: null,
  nextBackupAt: null,
};
const SCHEDULE = { enabled: true, frequency: "daily", hour: 2 } as const;

describe("createBackupService", () => {
  let root: string;
  let dataDir: string;
  let folder: string;
  let asked: { command: ShellCommand; payload: unknown }[];
  let answers: Partial<Record<ShellCommand, () => unknown>>;
  let tell: (backup: WrittenBackup) => void;
  let clock: ReturnType<typeof manualClock>;
  let service: BackupService;

  const settingsFile = () => join(dataDir, "backup-copies.json");
  const accountDir = () => join(dataDir, "backups", "11", "11", ANN);
  const copyOf = (name = FILE) => join(folder, "Monize backups", ANN, name);

  /** The server writes a backup, then says so. */
  function serverWrites(text = "backup", fingerprint: string | null = "f1") {
    mkdirSync(accountDir(), { recursive: true });
    writeFileSync(join(accountDir(), FILE), text);
    tell({ userId: ANN, filename: FILE, complete: true, fingerprint });
  }

  function create(): BackupService {
    return createBackupService({
      dataDir,
      backupsDir: join(dataDir, "backups"),
      backend: {
        request: async (command, payload) => {
          asked.push({ command, payload });
          return answers[command]?.();
        },
        onBackupWritten: (listener) => (tell = listener),
      },
      logger: memoryLogger(),
      timezone: () => "America/Toronto",
      clock,
    });
  }

  /** Lets file work, which no fake clock drives, come to an end. */
  async function idle(until: () => boolean): Promise<void> {
    for (let i = 0; i < 400 && !until(); i++) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(until()).toBe(true);
  }

  beforeEach(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "monize-backups-")));
    dataDir = join(root, "data");
    folder = join(root, "cloud");
    mkdirSync(join(dataDir, "backups"), { recursive: true });
    mkdirSync(folder);
    asked = [];
    answers = {
      "backup.status": () => STATUS,
      "backup.schedule": () => STATUS,
      "backup.due": () => null,
      "backup.run": () => {
        serverWrites();
        return { accounts: 1, written: 1, unchanged: 0, partial: 0, failed: 0 };
      },
    };
    clock = manualClock();
    service = create();
    await service.load();
  });
  afterEach(async () => {
    await service.stop();
    rmSync(root, { recursive: true, force: true });
  });

  const save = (over: object = {}) =>
    service.save({ folder, schedule: SCHEDULE, onExit: true, ...over });

  it("saves the schedule in this computer's time zone, and fills the new folder at once", async () => {
    expect(service.backsUpOnExit).toBe(false);
    await save();
    expect(asked[0]).toEqual({
      command: "backup.schedule",
      payload: { ...SCHEDULE, timezone: "America/Toronto" },
    });
    expect(service.backsUpOnExit).toBe(true);
    await idle(() => service.state.settings.copiedAt !== null);
    expect(asked[1]).toEqual({ command: "backup.run", payload: { known: {} } });
    expect(readFileSync(copyOf(), "utf8")).toBe("backup");
    await service.stop();
    await expect(readBackupSettings(settingsFile())).resolves.toMatchObject({
      folder,
      onExit: true,
      complete: { [ANN]: { filename: FILE, fingerprint: "f1" } },
    });
  });

  it("saves nothing when the folder or the server refuses", async () => {
    await expect(save({ folder: dataDir })).rejects.toMatchObject({
      problem: "inside-data",
    });
    expect(asked).toEqual([]);
    answers["backup.schedule"] = () => {
      throw new Error("no");
    };
    await expect(save()).rejects.toThrow("no");
    expect(service.state.settings.folder).toBeNull();
    expect(existsSync(settingsFile())).toBe(false);
  });

  it("names what it knows to be backed up, while that file is still there", async () => {
    serverWrites();
    await service.backUpChanges(1000);
    expect(asked.find(({ command }) => command === "backup.run")).toEqual({
      command: "backup.run",
      payload: { known: { [ANN]: "f1" } },
    });

    rmSync(accountDir(), { recursive: true });
    asked.length = 0;
    await service.backUpChanges(1000);
    expect(asked.find(({ command }) => command === "backup.run")).toEqual({
      command: "backup.run",
      payload: { known: {} },
    });
  });

  it("does not remember a backup whose data it cannot compare", async () => {
    serverWrites("backup", null);
    expect(service.state.settings.complete).toEqual({});
  });

  it("copies a scheduled backup shortly after the server wrote it", async () => {
    await save();
    await idle(() => service.state.settings.copiedAt !== null);
    serverWrites("a later backup");
    await clock.advance(SETTLE_DELAY_MS);
    await idle(() => readFileSync(copyOf(), "utf8") === "a later backup");
  });

  it("catches up on a missed backup a little after the start", async () => {
    service.start();
    await clock.advance(CATCH_UP_DELAY_MS - 1);
    expect(asked.map(({ command }) => command)).not.toContain("backup.due");
    await clock.advance(1);
    expect(asked.map(({ command }) => command)).toContain("backup.due");
  });

  it("copies nothing while the server cannot say how many to keep", async () => {
    await save({ folder: null });
    answers["backup.status"] = () => {
      throw new Error("The server is not running.");
    };
    await service.refresh();
    expect(service.state.server).toBeNull();
    serverWrites();
    await service.stop();
    expect(readdirSync(folder)).toEqual([]);
  });

  it("keeps a failed copy in the state until one works", async () => {
    await save();
    await idle(() => service.state.settings.copiedAt !== null);
    rmSync(folder, { recursive: true });
    await expect(service.backUpNow()).rejects.toMatchObject({
      problem: "missing",
    });
    expect(service.state.copyFailure?.problem).toBe("missing");
    expect(asked.at(-1)?.command).not.toBe("backup.due");

    mkdirSync(folder);
    await service.backUpNow();
    expect(service.state).toMatchObject({ copyFailure: null, busy: null });
    expect(existsSync(copyOf())).toBe(true);
  });

  it("does not complain about an unplugged drive with nothing new to copy", async () => {
    await save();
    await idle(() => service.state.settings.copiedAt !== null);
    answers["backup.run"] = () => ({ accounts: 1, written: 0, failed: 0 });
    rmSync(folder, { recursive: true });
    await service.backUpChanges(1000);
    expect(service.state.copyFailure).toBeNull();

    writeFileSync(join(accountDir(), FILE), "newer, and longer");
    await expect(service.backUpChanges(1000)).rejects.toMatchObject({
      problem: "missing",
    });
  });

  it("takes stopping the copies for an answer", async () => {
    await save();
    expect(service.state.settings.dismissed).toBe(false);
    await save({ folder: null });
    expect(service.state.settings).toMatchObject({
      folder: null,
      dismissed: true,
    });
  });

  it("copies the accounts that worked when another failed, and reports it", async () => {
    await save({ folder: null });
    await save();
    await idle(() => service.state.settings.copiedAt !== null);
    answers["backup.run"] = () => {
      serverWrites("newer backup");
      return { accounts: 2, written: 1, unchanged: 0, partial: 0, failed: 1 };
    };
    await expect(service.backUpNow()).rejects.toThrow("1 of 2 failed");
    expect(service.state.backupFailure).toContain("1 of 2 failed");
    expect(readFileSync(copyOf(), "utf8")).toBe("newer backup");
  });

  it("remembers Don't ask again", async () => {
    await service.dismiss();
    const again = create();
    await again.load();
    expect(again.state.settings.dismissed).toBe(true);
  });
});
