import { BackupFolderError } from "../backup/backup-folder";
import { BackupService } from "../backup/backup-service";
import { flush, manualClock } from "../test-support/manual-clock";
import { BACKUP_TEXT } from "./backup-strings";
import {
  createExitBackup,
  EXIT_BACKUP_TIMEOUT_MS,
  EXIT_FAILURE_WAIT_MS,
} from "./exit-backup";
import { SplashView } from "./splash-view";

function setup(over: { wanted?: boolean; ready?: boolean } = {}) {
  const views: SplashView[] = [];
  const attempts: {
    resolve: () => void;
    reject: (error: Error) => void;
  }[] = [];
  const clock = manualClock();
  const hide = jest.fn();
  const exit = createExitBackup({
    service: () =>
      ({
        backsUpOnExit: over.wanted ?? true,
        backUpChanges: () =>
          new Promise<void>((resolve, reject) =>
            attempts.push({ resolve, reject }),
          ),
      }) as unknown as BackupService,
    ready: () => over.ready ?? true,
    show: (view) => views.push(view),
    hide,
    clock,
    log: () => undefined,
  });
  let done = false;
  const run = (): void => {
    void exit.run().then(() => (done = true));
  };
  return {
    attempts,
    clock,
    exit,
    hide,
    isDone: async () => {
      await flush();
      return done;
    },
    run,
    views,
  };
}

describe("createExitBackup", () => {
  it.each([{ wanted: false }, { ready: false }])(
    "lets Monize close at once when %j",
    async (over) => {
      const h = setup(over);
      h.run();
      expect(await h.isDone()).toBe(true);
      expect(h.views).toEqual([]);
      expect(h.attempts).toHaveLength(0);
    },
  );

  it("shows progress with a way to skip, and closes when the backup is made", async () => {
    const h = setup();
    h.run();
    expect(h.exit.active).toBe(true);
    expect(h.views[0]).toMatchObject({
      title: BACKUP_TEXT.exitTitle,
      quitLabel: BACKUP_TEXT.exitSkip,
      canQuit: true,
      canRetry: false,
      busy: true,
    });
    expect(await h.isDone()).toBe(false);
    h.attempts[0].resolve();
    expect(await h.isDone()).toBe(true);
    expect(h.exit.active).toBe(false);
    expect(h.hide).toHaveBeenCalledTimes(1);
    expect(h.clock.pending).toBe(0);
  });

  it("closes on Skip, whatever the backup is doing", async () => {
    const h = setup();
    h.run();
    h.exit.skip();
    expect(await h.isDone()).toBe(true);
  });

  it("joins a second quit to the one backup", async () => {
    const h = setup();
    h.run();
    h.run();
    expect(h.attempts).toHaveLength(1);
  });

  it("says why it failed, tries again on request, or closes without", async () => {
    const h = setup();
    h.run();
    h.attempts[0].reject(new BackupFolderError("missing", "ENOENT"));
    expect(await h.isDone()).toBe(false);
    expect(h.views[1]).toMatchObject({
      title: BACKUP_TEXT.exitFailedTitle,
      quitLabel: BACKUP_TEXT.exitQuit,
      canRetry: true,
      canQuit: true,
      busy: false,
    });
    expect(h.views[1].detail).toContain(BACKUP_TEXT.problems.missing);
    h.exit.retry();
    await flush();
    expect(h.attempts).toHaveLength(2);
    h.attempts[1].reject(new Error("again"));
    await flush();
    h.exit.skip();
    expect(await h.isDone()).toBe(true);
  });

  it("closes by itself when a backup hangs or nobody reads the failure", async () => {
    const hung = setup();
    hung.run();
    await hung.clock.advance(EXIT_BACKUP_TIMEOUT_MS);
    expect(await hung.isDone()).toBe(true);

    const unread = setup();
    unread.run();
    unread.attempts[0].reject(new Error("no"));
    await flush();
    await unread.clock.advance(EXIT_FAILURE_WAIT_MS);
    expect(await unread.isDone()).toBe(true);
  });

  it("makes no backup, and waits for none, when nobody is there", async () => {
    const before = setup();
    before.exit.unattended();
    before.run();
    expect(await before.isDone()).toBe(true);
    expect(before.attempts).toHaveLength(0);

    const during = setup();
    during.run();
    during.exit.unattended();
    expect(await during.isDone()).toBe(true);
  });
});
