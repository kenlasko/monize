import {
  AUTO_BACKUP_FREQUENCIES,
  AutoBackupFrequency,
} from "../backup/dto/update-auto-backup-settings.dto";
import { isRecord } from "../common/helpers/is-record";

/**
 * What the desktop shell and this server say to each other over the child
 * process's IPC channel. The shell's half is
 * `desktop/src/supervisor/backend-channel.ts`; the two packages share no code,
 * and `desktop/src/supervisor/backend-channel.guard.spec.ts` holds the names
 * equal.
 */

export const SHELL_COMMANDS = [
  "backup.status",
  "backup.schedule",
  "backup.due",
  "backup.run",
] as const;
export type ShellCommand = (typeof SHELL_COMMANDS)[number];

export const BACKUP_WRITTEN_EVENT = "backup.written";

export interface ShellRequest {
  readonly id: number;
  readonly command: ShellCommand;
  readonly payload: unknown;
}

export type ShellReply =
  | { readonly reply: number; readonly ok: true; readonly result: unknown }
  | { readonly reply: number; readonly ok: false; readonly error: string };

/** An account id to the fingerprint of its last complete backup. */
export type KnownFingerprints = Readonly<Record<string, string>>;

export interface SchedulePayload {
  readonly enabled: boolean;
  readonly frequency: AutoBackupFrequency;
  /** The local hour, 0 to 23; the schedule runs on the hour. */
  readonly hour: number;
  readonly timezone: string;
}

/** Null for anything that is not a request: another parent's own messages. */
export function parseShellRequest(message: unknown): ShellRequest | null {
  if (!isRecord(message) || !Number.isInteger(message.id)) return null;
  const command = SHELL_COMMANDS.find((name) => name === message.command);
  if (command === undefined) return null;
  return { id: message.id as number, command, payload: message.payload };
}

function isTimezone(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 100) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function parseSchedule(payload: unknown): SchedulePayload {
  if (
    isRecord(payload) &&
    typeof payload.enabled === "boolean" &&
    AUTO_BACKUP_FREQUENCIES.some((name) => name === payload.frequency) &&
    Number.isInteger(payload.hour) &&
    (payload.hour as number) >= 0 &&
    (payload.hour as number) <= 23 &&
    isTimezone(payload.timezone)
  ) {
    return payload as unknown as SchedulePayload;
  }
  throw new Error("Not a backup schedule.");
}

/** Null when the shell asks for a backup whether or not anything changed. */
export function parseKnown(payload: unknown): KnownFingerprints | null {
  if (!isRecord(payload) || !isRecord(payload.known)) return null;
  return Object.fromEntries(
    Object.entries(payload.known).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}
