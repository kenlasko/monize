import { Injectable, Logger } from "@nestjs/common";

import {
  AutoBackupPolicyView,
  AutoBackupService,
} from "../backup/auto-backup.service";
import {
  BACKUP_WRITTEN_EVENT,
  KnownFingerprints,
  parseKnown,
  parseSchedule,
  parseShellRequest,
  SchedulePayload,
  ShellReply,
  ShellRequest,
} from "./shell-messages";

/** The parts of `process` the channel uses; `send` exists only on a child. */
export interface ShellPort {
  send?: (message: unknown) => unknown;
  on(event: "message", listener: (message: unknown) => void): unknown;
}

export interface ShellBackupStatus {
  readonly accounts: number;
  readonly enabled: boolean;
  readonly frequency: string;
  readonly hour: number;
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

export interface ShellBackupResult {
  readonly accounts: number;
  readonly written: number;
  readonly unchanged: number;
  readonly partial: number;
  readonly failed: number;
  readonly skipped: number;
}

/** Stands in for an account where none exists yet; it names a folder, never a row. */
const NO_ACCOUNT = "00000000-0000-4000-8000-000000000000";

/**
 * What the desktop application asks of its own server.
 *
 * The channel is the one Node opens between a process and the child it spawned
 * with an `ipc` pipe, so nothing on the network, and no page in the
 * application's window, can reach these commands: they carry no credential
 * because there is nobody else to refuse. A server started any other way
 * (a container, a terminal) has no `process.send`, and nothing is attached.
 *
 * The commands are the same calls the administrator's backup page makes.
 */
@Injectable()
export class DesktopShellService {
  private readonly logger = new Logger(DesktopShellService.name);

  constructor(private readonly backups: AutoBackupService) {}

  attach(port: ShellPort): void {
    if (typeof port.send !== "function") return;
    const send = (message: unknown): void => {
      try {
        port.send?.(message);
      } catch (error) {
        // The shell has gone, and this process is about to.
        this.logger.warn(`The desktop shell did not answer: ${error.message}`);
      }
    };
    this.backups.observeRuns((backup) =>
      send({ event: BACKUP_WRITTEN_EVENT, backup }),
    );
    port.on("message", (message) => {
      const request = parseShellRequest(message);
      if (request !== null) void this.answer(request).then(send);
    });
  }

  async answer(request: ShellRequest): Promise<ShellReply> {
    try {
      const result = await this.perform(request);
      return { reply: request.id, ok: true, result };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`${request.command} failed: ${message}`);
      return { reply: request.id, ok: false, error: message };
    }
  }

  private perform(request: ShellRequest): Promise<unknown> {
    switch (request.command) {
      case "backup.status":
        return this.status();
      case "backup.schedule":
        return this.schedule(parseSchedule(request.payload));
      case "backup.due":
        // The cron's own sweep: a run missed while the computer was off is
        // due, and each one is claimed, so an hourly tick beside this one
        // cannot repeat it.
        return this.backups.handleAutoBackupCron().then(() => null);
      case "backup.run":
        return this.run(parseKnown(request.payload));
    }
  }

  private async actor(): Promise<string> {
    const [first] = await this.backups.activeAccountIds();
    return first ?? NO_ACCOUNT;
  }

  private async status(): Promise<ShellBackupStatus> {
    return toStatus(await this.backups.getSettings(await this.actor()));
  }

  private async schedule(next: SchedulePayload): Promise<ShellBackupStatus> {
    const actor = await this.actor();
    const { enabled } = await this.backups.getSettings(actor);
    return toStatus(
      await this.backups.updateSettings(actor, {
        // Only when it changes: turning the schedule on proves the folder by
        // creating the acting account's, and before the first account is
        // registered there is none to create.
        ...(next.enabled === enabled ? {} : { enabled: next.enabled }),
        frequency: next.frequency,
        backupTime: `${String(next.hour).padStart(2, "0")}:00`,
        timezone: next.timezone,
      }),
    );
  }

  /** Every account whose data differs from its last complete backup. */
  private async run(
    known: KnownFingerprints | null,
  ): Promise<ShellBackupResult> {
    const accounts = await this.backups.activeAccountIds();
    const changed: string[] = [];
    for (const id of accounts) {
      if (known === null || !(await this.isUnchanged(id, known))) {
        changed.push(id);
      }
    }
    const outcome =
      changed.length === 0
        ? null
        : await this.backups.runManualBackup(changed[0], {
            only: new Set(changed),
            // The person may be waiting for the application to close.
            skipOffsite: known !== null,
          });
    return {
      accounts: accounts.length,
      unchanged: accounts.length - changed.length,
      written: outcome?.usersBackedUp ?? 0,
      partial: outcome?.usersPartial ?? 0,
      failed: outcome?.usersFailed ?? 0,
      skipped: outcome?.usersSkipped ?? 0,
    };
  }

  private async isUnchanged(
    id: string,
    known: KnownFingerprints,
  ): Promise<boolean> {
    const last = known[id];
    return last !== undefined && last === (await this.backups.fingerprint(id));
  }
}

function toStatus(view: AutoBackupPolicyView): ShellBackupStatus {
  return {
    accounts: view.accountCount,
    enabled: view.enabled,
    frequency: view.frequency,
    hour: Number(view.backupTime.slice(0, 2)),
    retention: {
      daily: view.retentionDaily,
      weekly: view.retentionWeekly,
      monthly: view.retentionMonthly,
    },
    lastBackupAt: view.lastBackupAt?.toISOString() ?? null,
    lastBackupStatus: view.lastBackupStatus,
    lastBackupError: view.lastBackupError,
    nextBackupAt: view.nextBackupAt?.toISOString() ?? null,
  };
}
