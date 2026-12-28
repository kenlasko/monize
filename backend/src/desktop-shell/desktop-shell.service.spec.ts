import type { AutoBackupService } from "../backup/auto-backup.service";
import { DesktopShellService, ShellPort } from "./desktop-shell.service";
import { parseSchedule, parseShellRequest } from "./shell-messages";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";

const POLICY = {
  enabled: true,
  folderPath: "/data/backups",
  frequency: "daily",
  backupTime: "02:00",
  timezone: "UTC",
  retentionDaily: 7,
  retentionWeekly: 4,
  retentionMonthly: 6,
  accountCount: 2,
  scheduledAccountCount: 2,
  lastBackupAt: new Date("2026-12-27T02:00:00Z"),
  lastBackupStatus: "success",
  lastBackupError: null,
  nextBackupAt: null,
};

type Backups = {
  [
    K in
      | "observeRuns"
      | "activeAccountIds"
      | "fingerprint"
      | "getSettings"
      | "updateSettings"
      | "runManualBackup"
      | "handleAutoBackupCron"
  ]: jest.MockedFunction<AutoBackupService[K]>;
};

function harness(accounts: string[] = [ADMIN, MEMBER]) {
  const backups: Backups = {
    observeRuns: jest.fn(),
    activeAccountIds: jest.fn().mockResolvedValue(accounts),
    fingerprint: jest.fn().mockImplementation(async (id) => `now-${id}`),
    getSettings: jest.fn().mockResolvedValue(POLICY),
    updateSettings: jest.fn().mockResolvedValue(POLICY),
    runManualBackup: jest.fn().mockResolvedValue({
      message: "",
      usersRequested: 1,
      usersBackedUp: 1,
      usersSkipped: 0,
      usersFailed: 0,
      usersPartial: 0,
    }),
    handleAutoBackupCron: jest.fn().mockResolvedValue(undefined),
  };
  const service = new DesktopShellService(
    backups as unknown as AutoBackupService,
  );
  const ask = (command: string, payload?: unknown) => {
    const request = parseShellRequest({ id: 1, command, payload });
    if (request === null) throw new Error(`not a request: ${command}`);
    return service.answer(request);
  };
  return { service, backups, ask };
}

describe("DesktopShellService", () => {
  it("attaches nothing to a process no parent opened a channel to", () => {
    const { service, backups } = harness();
    const port: ShellPort = { on: jest.fn() };
    service.attach(port);
    expect(port.on).not.toHaveBeenCalled();
    expect(backups.observeRuns).not.toHaveBeenCalled();
  });

  it("answers a request, ignores anything else and reports each backup", async () => {
    const { service, backups } = harness();
    const send = jest.fn();
    let receive: (message: unknown) => void = () => undefined;
    service.attach({ send, on: (_event, listener) => (receive = listener) });

    receive("shutdown");
    receive({ id: 1, command: "users.delete" });
    receive({ id: 7, command: "backup.due" });
    await new Promise((resolve) => setImmediate(resolve));
    expect(send.mock.calls).toEqual([[{ reply: 7, ok: true, result: null }]]);
    expect(backups.handleAutoBackupCron).toHaveBeenCalledTimes(1);

    const backup = {
      userId: ADMIN,
      filename: "monize-backup-daily-2026-12-28.mzbe",
      complete: true,
      fingerprint: "f",
    };
    backups.observeRuns.mock.calls[0][0](backup);
    expect(send).toHaveBeenLastCalledWith({ event: "backup.written", backup });
  });

  it("does not throw when the shell has already gone", () => {
    const { service, backups } = harness();
    const send = jest.fn(() => {
      throw new Error("channel closed");
    });
    service.attach({ send, on: jest.fn() });
    expect(() =>
      backups.observeRuns.mock.calls[0][0]({
        userId: ADMIN,
        filename: "x",
        complete: true,
        fingerprint: null,
      }),
    ).not.toThrow();
  });

  it("reports the policy, also before there is an account", async () => {
    const { ask, backups } = harness([]);
    await expect(ask("backup.status")).resolves.toMatchObject({
      ok: true,
      result: {
        accounts: 2,
        frequency: "daily",
        hour: 2,
        retention: { daily: 7, weekly: 4, monthly: 6 },
        lastBackupAt: "2026-12-27T02:00:00.000Z",
        nextBackupAt: null,
      },
    });
    expect(backups.getSettings).toHaveBeenCalledWith(
      expect.stringMatching(/^00000000-/),
    );
  });

  it("saves a schedule, naming `enabled` only when it changes", async () => {
    const { ask, backups } = harness();
    const schedule = {
      enabled: true,
      frequency: "weekly",
      hour: 9,
      timezone: "America/Toronto",
    };
    await ask("backup.schedule", schedule);
    expect(backups.updateSettings).toHaveBeenLastCalledWith(ADMIN, {
      frequency: "weekly",
      backupTime: "09:00",
      timezone: "America/Toronto",
    });
    await ask("backup.schedule", { ...schedule, enabled: false });
    expect(backups.updateSettings).toHaveBeenLastCalledWith(
      ADMIN,
      expect.objectContaining({ enabled: false }),
    );
  });

  it.each([
    { frequency: "hourly" },
    { hour: 24 },
    { hour: 1.5 },
    { timezone: "Mars/Olympus" },
    { enabled: "yes" },
  ])("refuses a schedule with %j", (wrong) => {
    const good = {
      enabled: true,
      frequency: "daily",
      hour: 2,
      timezone: "UTC",
    };
    expect(() => parseSchedule({ ...good, ...wrong })).toThrow();
    expect(parseSchedule(good)).toEqual(good);
  });

  it("backs up only the accounts that changed, without waiting on a remote copy", async () => {
    const { ask, backups } = harness();
    const reply = await ask("backup.run", {
      known: { [ADMIN]: `now-${ADMIN}`, [MEMBER]: "before" },
    });
    expect(backups.runManualBackup).toHaveBeenCalledWith(MEMBER, {
      only: new Set([MEMBER]),
      skipOffsite: true,
    });
    expect(reply).toMatchObject({
      result: { accounts: 2, unchanged: 1, written: 1 },
    });
  });

  it("treats an account with no known backup as changed", async () => {
    const { ask, backups } = harness([ADMIN]);
    await ask("backup.run", { known: {} });
    expect(backups.runManualBackup).toHaveBeenCalled();
  });

  it("writes nothing when nothing changed, or there is no account", async () => {
    const same = harness([ADMIN]);
    await expect(
      same.ask("backup.run", { known: { [ADMIN]: `now-${ADMIN}` } }),
    ).resolves.toMatchObject({
      ok: true,
      result: { unchanged: 1, written: 0 },
    });
    expect(same.backups.runManualBackup).not.toHaveBeenCalled();

    const empty = harness([]);
    await expect(empty.ask("backup.run")).resolves.toMatchObject({
      ok: true,
      result: { accounts: 0, written: 0 },
    });
    expect(empty.backups.runManualBackup).not.toHaveBeenCalled();
  });

  it("backs everything up, off-machine copies included, when asked to", async () => {
    const { ask, backups } = harness();
    await ask("backup.run");
    expect(backups.fingerprint).not.toHaveBeenCalled();
    expect(backups.runManualBackup).toHaveBeenCalledWith(ADMIN, {
      only: new Set([ADMIN, MEMBER]),
      skipOffsite: false,
    });
  });

  it("answers a failure with its reason", async () => {
    const { ask, backups } = harness();
    backups.runManualBackup.mockRejectedValue(new Error("disk full"));
    await expect(ask("backup.run")).resolves.toEqual({
      reply: 1,
      ok: false,
      error: "disk full",
    });
  });
});
