import { BackupService } from "../backup/backup-service";
import { BackupFolderError } from "../backup/backup-folder";
import { Clock } from "../supervisor/clock";
import { messageOf } from "../supervisor/errors";
import { BACKUP_TEXT } from "./backup-strings";
import { SplashView, statusView } from "./splash-view";

/**
 * The backup made when the person closes Monize, or restarts it to update:
 * between their Quit and the shutdown of the stack, in the splash, with a
 * button to skip it. It holds the way out open and never blocks it: `run()`
 * always resolves, after a bounded time even when nobody answers.
 */

/** Longer than any backup should take; the next start catches up. */
export const EXIT_BACKUP_TIMEOUT_MS = 10 * 60_000;
/** How long a failure is shown to somebody who has walked away. */
export const EXIT_FAILURE_WAIT_MS = 2 * 60_000;

export interface ExitBackupDeps {
  /** Null before the stack has been ready. */
  readonly service: () => BackupService | null;
  /** The backend is up, so there is somebody to ask. */
  readonly ready: () => boolean;
  readonly show: (view: SplashView) => void;
  readonly hide: () => void;
  readonly clock: Clock;
  readonly log: (message: string) => void;
}

export interface ExitBackup {
  /** Called on every way out; does nothing unless a backup is wanted. */
  run(): Promise<void>;
  /** The splash's buttons belong to this while it is showing. */
  readonly active: boolean;
  skip(): void;
  retry(): void;
  /**
   * Nobody is there to wait for a backup (the installer, a signal, the system
   * shutting down): make none, and stop waiting for one already under way.
   */
  unattended(): void;
}

type Answer = "skip" | "retry" | "timeout";

export function exitProgressView(): SplashView {
  return {
    ...statusView("stopping", BACKUP_TEXT.exitDetail),
    title: BACKUP_TEXT.exitTitle,
    quitLabel: BACKUP_TEXT.exitSkip,
    canQuit: true,
    progress: null,
  };
}

export function exitFailureView(error: unknown): SplashView {
  const reason =
    error instanceof BackupFolderError
      ? BACKUP_TEXT.problems[error.problem]
      : messageOf(error);
  return {
    ...statusView("stopping", BACKUP_TEXT.exitFailedDetail(reason)),
    title: BACKUP_TEXT.exitFailedTitle,
    quitLabel: BACKUP_TEXT.exitQuit,
    canQuit: true,
    canRetry: true,
    busy: false,
    progress: null,
  };
}

export function createExitBackup(deps: ExitBackupDeps): ExitBackup {
  let running: Promise<void> | null = null;
  let nobodyThere = false;
  let answer: (value: Answer) => void = () => undefined;

  function nextAnswer(): Promise<Answer> {
    return new Promise((resolve) => {
      answer = resolve;
    });
  }

  /** Resolves to null when the backup was made, else to why it was not. */
  async function attempt(service: BackupService): Promise<unknown> {
    const answered = nextAnswer();
    const settled = new AbortController();
    deps.show(exitProgressView());
    const outcome = await Promise.race([
      service.backUpChanges(EXIT_BACKUP_TIMEOUT_MS).then(
        () => ({ failure: null }),
        (error: unknown) => ({ failure: error }),
      ),
      answered,
      deps.clock
        .sleep(EXIT_BACKUP_TIMEOUT_MS, settled.signal)
        .then(() => "timeout" as const),
    ]);
    settled.abort();
    if (typeof outcome === "object") return outcome.failure;
    deps.log(
      outcome === "timeout"
        ? "Shell: the backup before closing took too long; closing."
        : "Shell: the backup before closing was skipped.",
    );
    return null;
  }

  async function perform(service: BackupService): Promise<void> {
    for (;;) {
      const failure = await attempt(service);
      if (failure === null || nobodyThere) return;
      deps.log(
        `Shell: the backup before closing failed: ${messageOf(failure)}`,
      );
      const answered = nextAnswer();
      const settled = new AbortController();
      deps.show(exitFailureView(failure));
      const choice = await Promise.race([
        answered,
        deps.clock
          .sleep(EXIT_FAILURE_WAIT_MS, settled.signal)
          .then((): Answer => "timeout"),
      ]);
      settled.abort();
      if (choice !== "retry") return;
    }
  }

  return {
    get active() {
      return running !== null;
    },
    run() {
      const service = deps.service();
      if (
        running === null &&
        (nobodyThere ||
          service === null ||
          !service.backsUpOnExit ||
          !deps.ready())
      ) {
        return Promise.resolve();
      }
      running ??= perform(service as BackupService).finally(() => {
        running = null;
        deps.hide();
      });
      return running;
    },
    skip: () => answer("skip"),
    retry: () => answer("retry"),
    unattended() {
      nobodyThere = true;
      answer("skip");
    },
  };
}
