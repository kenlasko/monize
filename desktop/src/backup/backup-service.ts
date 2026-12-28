import { basename, join } from "path";

import { listBackups } from "../backup-files";
import { Logger } from "../logger";
import { BackendRequests, WrittenBackup } from "../supervisor/backend-channel";
import { Clock, systemClock } from "../supervisor/clock";
import { messageOf } from "../supervisor/errors";
import {
  copyBackups,
  CopyReport,
  CopyRequest,
  hasUncopied,
  unencryptedAccounts,
} from "./backup-copier";
import {
  assertBackupFolder,
  BackupFolderError,
  FolderProblem,
} from "./backup-folder";
import {
  BACKUP_SETTINGS_FILE,
  BackupSettings,
  NO_BACKUP_SETTINGS,
  readBackupSettings,
  writeBackupSettings,
} from "./backup-settings";

/**
 * Backups as the shell sees them: the server makes them (on its schedule, or
 * when asked here), this copies each finished file to the folder the person
 * chose, remembers what they decided, and knows what to tell them when
 * something is wrong. Electron-free; the window and the quit path are glue.
 *
 * Everything that writes runs one at a time, in the order it was asked for.
 */

export const BACKUP_FREQUENCIES = [
  "every6hours",
  "every12hours",
  "daily",
  "weekly",
] as const;
export type BackupFrequency = (typeof BACKUP_FREQUENCIES)[number];

export interface BackupSchedule {
  readonly enabled: boolean;
  readonly frequency: BackupFrequency;
  /** The local hour, 0 to 23. */
  readonly hour: number;
}

/** `ShellBackupStatus` in `backend/src/desktop-shell/desktop-shell.service.ts`. */
export interface ServerBackupStatus extends BackupSchedule {
  readonly accounts: number;
  readonly retention: {
    readonly daily: number;
    readonly weekly: number;
    readonly monthly: number;
  };
  readonly lastBackupAt: string | null;
  readonly lastBackupStatus: string | null;
  readonly lastBackupError: string | null;
  readonly nextBackupAt: string | null;
}

/** `ShellBackupResult`, likewise. */
export interface BackupRunResult {
  readonly accounts: number;
  readonly written: number;
  readonly unchanged: number;
  readonly partial: number;
  readonly failed: number;
  readonly skipped: number;
}

export interface CopyFailure {
  readonly problem: FolderProblem;
  readonly message: string;
}

export interface BackupState {
  readonly settings: BackupSettings;
  /** Null while the server cannot be asked. */
  readonly server: ServerBackupStatus | null;
  readonly busy: "backing-up" | "copying" | null;
  /** The last time copying was tried and did not work; null once it has. */
  readonly copyFailure: CopyFailure | null;
  /** The last backup asked for here failed, with the server's reason. */
  readonly backupFailure: string | null;
  /** How many accounts' backups are not encrypted, so not copied. */
  readonly unencrypted: number;
}

export interface BackupServiceDeps {
  readonly dataDir: string;
  readonly backupsDir: string;
  readonly backend: BackendRequests;
  readonly logger: Logger;
  /** The computer's own time zone, which the schedule's hour is in. */
  readonly timezone: () => string;
  readonly clock?: Clock;
}

export interface BackupService {
  readonly state: BackupState;
  onChange(listener: () => void): void;
  /** Read what was decided. Everything else waits for it. */
  load(): Promise<void>;
  /** Ask the server for its schedule again. */
  refresh(): Promise<void>;
  /** The stack is ready: catch up on a missed backup soon, and copy. */
  start(): void;
  /** Back from sleep: a run may have been missed. */
  resumed(): void;
  /** Rejects with a `BackupFolderError` and changes nothing. */
  checkFolder(folder: string): Promise<void>;
  /** Rejects with the reason, having saved nothing, when the server refuses. */
  save(choice: {
    readonly folder: string | null;
    readonly schedule: BackupSchedule;
    readonly onExit: boolean;
  }): Promise<void>;
  /** "Don't ask again". */
  dismiss(): Promise<void>;
  /** Back every account up, changed or not, then copy. */
  backUpNow(): Promise<void>;
  /** Whether closing Monize should make a backup first. */
  readonly backsUpOnExit: boolean;
  /**
   * Back up the accounts whose data changed since their last backup, then
   * copy. Rejects with the reason when a backup or a copy could not be made.
   */
  backUpChanges(timeoutMs: number): Promise<void>;
  /** Nothing new is started from now on. Resolves once nothing is written. */
  stop(): Promise<void>;
}

const STATUS_TIMEOUT_MS = 30_000;
const RUN_TIMEOUT_MS = 60 * 60_000;
/** After the boot, so that opening Monize is not slowed down by it. */
export const CATCH_UP_DELAY_MS = 60_000;
/** The server makes the weekly and monthly files just after the daily one. */
export const SETTLE_DELAY_MS = 10_000;

export function createBackupService(deps: BackupServiceDeps): BackupService {
  const { backend, logger } = deps;
  const clock = deps.clock ?? systemClock;
  const file = join(deps.dataDir, BACKUP_SETTINGS_FILE);
  const listeners: (() => void)[] = [];
  const lifetime = new AbortController();
  let queue: Promise<unknown> = Promise.resolve();
  let writes: Promise<void> = Promise.resolve();
  let copyScheduled = false;
  let state: BackupState = {
    settings: NO_BACKUP_SETTINGS,
    server: null,
    busy: null,
    copyFailure: null,
    backupFailure: null,
    unencrypted: 0,
  };

  function set(change: Partial<BackupState>): void {
    state = { ...state, ...change };
    listeners.forEach((listener) => listener());
  }

  function remember(change: Partial<BackupSettings>): Promise<void> {
    set({ settings: { ...state.settings, ...change } });
    // One write after another, each of the newest state, so two that overlap
    // cannot leave the older one in the file.
    writes = writes
      .then(() => writeBackupSettings(file, state.settings))
      .catch((error: unknown) =>
        logger.warn(`Backups: could not write ${file}: ${messageOf(error)}`),
      );
    return writes;
  }

  /** One at a time; a failure does not stop what was asked for after it. */
  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = queue.then(work);
    queue = result.catch(() => undefined);
    return result;
  }

  async function readServer(): Promise<ServerBackupStatus | null> {
    try {
      const server = (await backend.request(
        "backup.status",
        null,
        STATUS_TIMEOUT_MS,
      )) as ServerBackupStatus;
      set({ server });
      return server;
    } catch (error) {
      logger.warn(`Backups: no answer from the server: ${messageOf(error)}`);
      set({ server: null });
      return null;
    }
  }

  async function copyNow(): Promise<void> {
    if (lifetime.signal.aborted) return;
    const { folder } = state.settings;
    if (folder === null) {
      const files = await listBackups(deps.backupsDir);
      set({ unencrypted: unencryptedAccounts(files).length });
      return;
    }
    const server = state.server ?? (await readServer());
    // Without the counts nothing may be removed, so nothing is copied yet.
    if (server === null) return;
    const request: CopyRequest = {
      backupsDir: deps.backupsDir,
      dataDir: deps.dataDir,
      folder,
      retention: server.retention,
      copied: state.settings.copied,
    };
    set({ busy: "copying" });
    try {
      const report: CopyReport = await copyBackups(request);
      if (report.written > 0) {
        logger.info(`Backups: copied ${report.written} file(s) to ${folder}.`);
      }
      set({ copyFailure: null, unencrypted: report.unencrypted.length });
      await remember({
        copied: report.copied,
        copiedAt: new Date().toISOString(),
      });
    } catch (error) {
      const { problem, message } = error as BackupFolderError;
      if (problem === "missing" && !(await hasUncopied(request))) {
        logger.info(`Backups: ${folder} is not there; nothing new to copy.`);
        return;
      }
      logger.warn(`Backups: copying to ${folder} failed: ${message}`);
      set({ copyFailure: { problem, message } });
      throw error;
    } finally {
      set({ busy: null });
    }
  }

  function copyInBackground(): void {
    // The failure is in the state, which the window and the tray show.
    void enqueue(copyNow).catch(() => undefined);
  }

  async function run(payload: unknown, timeoutMs: number): Promise<void> {
    set({ busy: "backing-up", backupFailure: null });
    try {
      const result = (await backend.request(
        "backup.run",
        payload,
        timeoutMs,
      )) as BackupRunResult;
      logger.info(
        `Backups: ${result.written} written, ${result.unchanged} unchanged, ` +
          `${result.failed} failed, ${result.skipped} skipped.`,
      );
      if (result.failed > 0) {
        throw new Error(`${result.failed} of ${result.accounts} failed.`);
      }
    } catch (error) {
      set({ backupFailure: messageOf(error) });
      throw error;
    } finally {
      set({ busy: null });
      if (!lifetime.signal.aborted) void readServer();
    }
  }

  /** Digests of the last backups, for those whose file is still there. */
  async function knownFingerprints(): Promise<Record<string, string>> {
    const files = await listBackups(deps.backupsDir);
    return Object.fromEntries(
      Object.entries(state.settings.complete)
        .filter(([id, last]) =>
          files.some(
            (one) => basename(one.folder) === id && one.name === last.filename,
          ),
        )
        .map(([id, last]) => [id, last.fingerprint]),
    );
  }

  /** Copies even when some account failed: the others' files are new. */
  async function backUpAndCopy(
    payload: unknown,
    timeoutMs: number,
  ): Promise<void> {
    try {
      await run(payload, timeoutMs);
    } catch (error) {
      await copyNow().catch(() => undefined);
      throw error;
    }
    await copyNow();
  }

  async function backUpChanges(timeoutMs: number): Promise<void> {
    await backUpAndCopy({ known: await knownFingerprints() }, timeoutMs);
  }

  function written(backup: WrittenBackup): void {
    const { userId, filename, complete, fingerprint } = backup;
    if (complete && fingerprint !== null) {
      void remember({
        complete: {
          ...state.settings.complete,
          [userId]: { filename, fingerprint },
        },
      });
    }
    if (copyScheduled) return;
    copyScheduled = true;
    void clock.sleep(SETTLE_DELAY_MS, lifetime.signal).then(() => {
      copyScheduled = false;
      if (lifetime.signal.aborted) return;
      copyInBackground();
      void readServer();
    });
  }

  function catchUp(): void {
    void clock.sleep(CATCH_UP_DELAY_MS, lifetime.signal).then(async () => {
      if (lifetime.signal.aborted) return;
      try {
        await backend.request("backup.due", null, RUN_TIMEOUT_MS);
      } catch (error) {
        logger.warn(`Backups: the catch-up failed: ${messageOf(error)}`);
      }
      if (lifetime.signal.aborted) return;
      copyInBackground();
    });
  }

  backend.onBackupWritten(written);

  return {
    get state() {
      return state;
    },
    get backsUpOnExit() {
      return state.settings.onExit === true;
    },
    onChange(listener) {
      listeners.push(listener);
    },
    async load() {
      set({ settings: await readBackupSettings(file) });
    },
    async refresh() {
      await readServer();
    },
    start() {
      void readServer().then(() => {
        if (!lifetime.signal.aborted) copyInBackground();
      });
      catchUp();
    },
    resumed: catchUp,
    checkFolder: (folder) => assertBackupFolder(folder, deps.dataDir),

    async save({ folder, schedule, onExit }) {
      if (folder !== null) await assertBackupFolder(folder, deps.dataDir);
      const server = (await backend.request(
        "backup.schedule",
        {
          enabled: schedule.enabled,
          frequency: schedule.frequency,
          hour: schedule.hour,
          timezone: deps.timezone(),
        },
        STATUS_TIMEOUT_MS,
      )) as ServerBackupStatus;
      const changed = folder !== state.settings.folder;
      set({ server, copyFailure: null });
      await remember({
        folder,
        onExit,
        // Whoever stops the copies has been asked, and has answered.
        ...(folder === null && changed ? { dismissed: true } : {}),
        ...(changed ? { copied: {}, copiedAt: null } : {}),
      });
      logger.info(
        `Backups: saved; ${folder === null ? "no folder" : `copies go to ${folder}`}.`,
      );
      if (folder !== null && changed) {
        // So the new folder holds today's data, not last night's.
        // A failure is in the state, which the window shows.
        void enqueue(() => backUpChanges(RUN_TIMEOUT_MS)).catch(
          () => undefined,
        );
      }
    },

    dismiss: () => remember({ dismissed: true }),

    backUpNow: () => enqueue(() => backUpAndCopy(null, RUN_TIMEOUT_MS)),

    backUpChanges: (timeoutMs) => enqueue(() => backUpChanges(timeoutMs)),

    async stop() {
      lifetime.abort();
      await queue;
      await writes;
    },
  };
}
