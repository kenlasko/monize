import { AppPathsError } from "../app-paths";
import { ConfigError } from "../app-config";
import { ChildEnvError } from "../env";
import { formatConsoleLine, LogRecord } from "../logger";
import { PortError } from "../ports";
import { SecretError } from "../secrets";
import {
  BOOT_STEPS,
  BootFailure,
  describeCause,
  SupervisorStatus,
} from "../supervisor/types";
import { PostgresRunnerError } from "../supervisor/postgres-errors";
import { STATUS_TEXT, TEXT } from "./strings";

/**
 * What the splash window shows, as plain data sent over IPC. The page renders
 * every field with `textContent`, so nothing here is ever markup.
 */

export interface SplashView {
  readonly title: string;
  readonly detail: string;
  /** Log lines, oldest first; empty while booting. */
  readonly lines: readonly string[];
  readonly retryLabel: string;
  readonly repairLabel: string;
  readonly quitLabel: string;
  readonly canRetry: boolean;
  /** The database is damaged, and a new one can be started. */
  readonly canRepair: boolean;
  readonly canQuit: boolean;
  /** True while work is in progress (the page shows a progress bar). */
  readonly busy: boolean;
  /**
   * How far the boot has got, from 0 to 1, for the progress bar; null when
   * the work has no place in the boot order (a restart, a shutdown) or none
   * is in progress, and the bar, if shown, runs without a fill.
   */
  readonly progress: number | null;
}

/** Caps what reaches the page, whatever the supervisor's tail length. */
export const MAX_SPLASH_LINES = 50;
export const MAX_SPLASH_LINE_CHARS = 500;

const LABELS = {
  retryLabel: TEXT.retry,
  repairLabel: TEXT.repair.button,
  quitLabel: TEXT.quit,
} as const;

function clip(line: string): string {
  return line.length > MAX_SPLASH_LINE_CHARS
    ? `${line.slice(0, MAX_SPLASH_LINE_CHARS)}...`
    : line;
}

export function splashLines(records: readonly LogRecord[]): readonly string[] {
  return records
    .slice(-MAX_SPLASH_LINES)
    .map((record) => clip(formatConsoleLine(record).trimEnd()));
}

/**
 * The share of the boot done when `status` starts: each of the boot steps is
 * one equal part, so starting the first shows a sliver and starting the last
 * leaves one part to fill. Not a measure of time (the first boot's initdb
 * takes longest), only of where the boot is.
 */
export function bootProgress(status: SupervisorStatus): number | null {
  if (status === "idle") return 0;
  const index = (BOOT_STEPS as readonly SupervisorStatus[]).indexOf(status);
  return index === -1 ? null : (index + 1) / (BOOT_STEPS.length + 1);
}

export function preparingView(): SplashView {
  return {
    title: STATUS_TEXT.idle,
    detail: TEXT.splashPreparing,
    lines: [],
    ...LABELS,
    canRetry: false,
    canRepair: false,
    canQuit: false,
    busy: true,
    progress: 0,
  };
}

/** `detail` is the line under the title, empty unless there is more to say. */
export function statusView(status: SupervisorStatus, detail = ""): SplashView {
  return {
    title: STATUS_TEXT[status],
    detail,
    lines: [],
    ...LABELS,
    canRetry: false,
    canRepair: false,
    canQuit: false,
    busy: true,
    progress: bootProgress(status),
  };
}

/** The server refused the database itself, which Retry does not change. */
export function isDamagedDatabase(failure: BootFailure): boolean {
  const { cause } = failure;
  return (
    cause.kind === "error" &&
    cause.error instanceof PostgresRunnerError &&
    cause.error.failure === "damaged"
  );
}

/**
 * What a failure in the splash offers besides Retry: nothing; Repair, for a
 * damaged database; or `go-back`, for a damaged one in a folder the data was
 * just moved to, whose good copy is still where it came from.
 */
export type RepairOffer = "none" | "offered" | "go-back";

function failureText(
  failure: BootFailure,
  repair: RepairOffer,
): Pick<SplashView, "title" | "detail"> {
  if (repair === "none") {
    return {
      title: TEXT.bootFailedTitle,
      detail: `${TEXT.bootFailedAt} ${STATUS_TEXT[failure.step]} (${describeCause(failure.cause)})`,
    };
  }
  const { splashTitle, splashDetail, splashDetailGoBack } = TEXT.repair;
  return {
    title: splashTitle,
    detail: repair === "offered" ? splashDetail : splashDetailGoBack,
  };
}

/** A boot step failed; the supervisor has stopped what it started. */
export function failedView(
  failure: BootFailure,
  repair: RepairOffer = "none",
): SplashView {
  return {
    ...failureText(failure, repair),
    lines: splashLines(failure.logTail),
    ...LABELS,
    canRetry: true,
    canRepair: repair === "offered",
    canQuit: true,
    busy: false,
    progress: null,
  };
}

/**
 * The typed errors of the modules `createRuntime` calls carry a message
 * written for the person and free of any secret, so it is shown as it is.
 */
export function isPresentableError(error: unknown): boolean {
  return (
    error instanceof ConfigError ||
    error instanceof SecretError ||
    error instanceof PortError ||
    error instanceof ChildEnvError ||
    error instanceof AppPathsError
  );
}

/** `createRuntime` threw: nothing was started, and Retry would fail the same way. */
export function startupErrorView(error: unknown): SplashView {
  const message = error instanceof Error ? error.message : String(error);
  const detail = isPresentableError(error)
    ? message
    : `${TEXT.startupErrorUnknown} ${message}`;
  return {
    title: TEXT.startupErrorTitle,
    detail,
    lines: [],
    ...LABELS,
    canRetry: false,
    canRepair: false,
    canQuit: true,
    busy: false,
    progress: null,
  };
}
