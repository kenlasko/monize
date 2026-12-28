import { Logger } from "../logger";
import { ChildHandle } from "./child";
import { Clock, systemClock } from "./clock";
import { messageOf } from "./errors";

/**
 * What the shell asks of its own backend, over the IPC pipe Node opens to a
 * child process. Nothing on the network, and no page in the window, can reach
 * it, so it carries no credential. The backend's half is
 * `backend/src/desktop-shell/`; `backend-channel.guard.spec.ts` holds the
 * names equal.
 *
 * The backend can be restarted under this object: `connect` is called with
 * each new process, and a request made while there is none, or whose process
 * ends before it answers, is rejected.
 */

export const SHELL_COMMANDS = [
  "backup.status",
  "backup.schedule",
  "backup.due",
  "backup.run",
] as const;
export type ShellCommand = (typeof SHELL_COMMANDS)[number];

export const BACKUP_WRITTEN_EVENT = "backup.written";

/** One backup file the backend has just written, on its schedule or asked to. */
export interface WrittenBackup {
  readonly userId: string;
  readonly filename: string;
  /** False when some attachment could not be included. */
  readonly complete: boolean;
  /** A digest of the data in it; null when it could not be worked out. */
  readonly fingerprint: string | null;
}

export interface BackendRequests {
  /** Rejects with the backend's own reason, or when it does not answer. */
  request(
    command: ShellCommand,
    payload: unknown,
    timeoutMs: number,
  ): Promise<unknown>;
  onBackupWritten(listener: (backup: WrittenBackup) => void): void;
}

export interface BackendChannel extends BackendRequests {
  /** The backend server has been started; its earlier process is gone. */
  connect(child: ChildHandle): void;
}

interface Pending {
  readonly resolve: (result: unknown) => void;
  readonly reject: (error: Error) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asWritten(value: unknown): WrittenBackup | null {
  if (
    !isRecord(value) ||
    typeof value.userId !== "string" ||
    typeof value.filename !== "string"
  ) {
    return null;
  }
  return {
    userId: value.userId,
    filename: value.filename,
    complete: value.complete === true,
    fingerprint:
      typeof value.fingerprint === "string" ? value.fingerprint : null,
  };
}

export function createBackendChannel(deps: {
  readonly logger: Logger;
  readonly clock?: Clock;
}): BackendChannel {
  const clock = deps.clock ?? systemClock;
  const listeners: ((backup: WrittenBackup) => void)[] = [];
  const pending = new Map<number, Pending>();
  let child: ChildHandle | null = null;
  let nextId = 1;

  function receive(message: unknown): void {
    if (!isRecord(message)) return;
    if (message.event === BACKUP_WRITTEN_EVENT) {
      const backup = asWritten(message.backup);
      if (backup !== null) listeners.forEach((listener) => listener(backup));
      return;
    }
    const waiting =
      typeof message.reply === "number" ? pending.get(message.reply) : null;
    if (!waiting) return;
    if (message.ok === true) waiting.resolve(message.result);
    else waiting.reject(new Error(String(message.error ?? "no reason given")));
  }

  return {
    connect(next) {
      child = next;
      next.onMessage(receive);
      void next.exited.then(() => {
        if (child !== next) return;
        child = null;
        for (const { reject } of [...pending.values()]) {
          reject(new Error("The server stopped before it answered."));
        }
      });
    },

    request(command, payload, timeoutMs) {
      const target = child;
      if (target === null) {
        return Promise.reject(new Error("The server is not running."));
      }
      const id = nextId++;
      const answered = new AbortController();
      return new Promise<unknown>((resolve, reject) => {
        pending.set(id, { resolve, reject });
        void clock.sleep(timeoutMs, answered.signal).then(() => {
          reject(new Error(`The server did not answer in time (${command}).`));
        });
        target.send({ id, command, payload }).catch((error: unknown) => {
          deps.logger.warn(`Asking the server failed: ${messageOf(error)}`);
          reject(new Error("The server could not be asked."));
        });
      }).finally(() => {
        pending.delete(id);
        answered.abort();
      });
    },

    onBackupWritten(listener) {
      listeners.push(listener);
    },
  };
}
