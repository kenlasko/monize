import type { BinaryImportFormatId } from '@/lib/binary-import-format';
import { isUuid } from '@/lib/uuid';

/**
 * The import job this tab is showing (Money, KMyMoney or a full-file QIF), kept
 * so a reload can put the wizard back on it.
 *
 * The job runs on the server whatever the page does, but the wizard's own
 * state lives in React and a reload empties it. A reload is not always the
 * user's: when one request fails with a 502 during a long import, the
 * backend-down banner reloads the page as soon as the backend answers again,
 * and the wizard came back on its upload screen with no word of the import
 * still running behind it (issue #2975).
 *
 * Held in sessionStorage, so it belongs to this tab and ends with it; it holds
 * a job id, the file's name and its base currency, nothing a job id does not
 * already give its owner. The server stays the authority: a job it no longer
 * knows, or one belonging to someone else, is a 404, and the entry is dropped.
 */
export const BINARY_IMPORT_RESUME_KEY = 'monize-binary-import-job';

/**
 * As long as the server keeps a staged file, counted from when the job was
 * first remembered; a job is not looked for after.
 */
const RESUME_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface RunningBinaryImport {
  readonly format: BinaryImportFormatId | 'qif';
  readonly jobId: string;
  readonly fileName: string;
  /** The file's base currency, for the verification report's figures. */
  readonly baseCurrency: string;
}

/**
 * The tab's sessionStorage, or null where there is none or the browser refuses
 * it (all site data blocked raises SecurityError on the first touch). Losing
 * the way back after a reload is better than an import page that will not
 * render.
 */
function tabStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    // An alias the sessionStorage-writer guard recognises, so this file stays
    // classified in SESSION_STORAGE_WRITERS.
    const storage = window.sessionStorage;
    return storage;
  } catch {
    return null;
  }
}

/** Runs one storage call, treating a refusal (quota, SecurityError) as nothing done. */
function attempt<T>(call: (storage: Storage) => T, fallback: T): T {
  const storage = tabStorage();
  if (storage === null) return fallback;
  try {
    return call(storage);
  } catch {
    return fallback;
  }
}

/**
 * Remembers the job. Saving the same job again keeps its first `savedAt`, so
 * the window runs from when the job started, not from the latest visit.
 */
export function rememberRunningImport(entry: RunningBinaryImport): void {
  attempt((storage) => {
    storage.setItem(
      BINARY_IMPORT_RESUME_KEY,
      JSON.stringify({ ...entry, savedAt: firstSavedAt(storage, entry.jobId) }),
    );
  }, undefined);
}

function firstSavedAt(storage: Storage, jobId: string): number {
  try {
    const stored: unknown = JSON.parse(
      storage.getItem(BINARY_IMPORT_RESUME_KEY) ?? 'null',
    );
    if (isRunningImport(stored) && stored.jobId === jobId) {
      return stored.savedAt;
    }
  } catch {
    // Malformed: start the window afresh.
  }
  return Date.now();
}

export function forgetRunningImport(): void {
  attempt((storage) => storage.removeItem(BINARY_IMPORT_RESUME_KEY), undefined);
}

/** The remembered job, or null when there is none, it is stale or malformed. */
export function readRunningImport(): RunningBinaryImport | null {
  const stored = attempt(
    (storage) => storage.getItem(BINARY_IMPORT_RESUME_KEY),
    null,
  );
  if (stored === null) return null;
  try {
    const parsed: unknown = JSON.parse(stored);
    if (isRunningImport(parsed)) {
      return {
        format: parsed.format,
        jobId: parsed.jobId,
        fileName: parsed.fileName,
        baseCurrency: parsed.baseCurrency,
      };
    }
  } catch {
    // Malformed: dropped below.
  }
  forgetRunningImport();
  return null;
}

function isRunningImport(
  value: unknown,
): value is RunningBinaryImport & { savedAt: number } {
  if (typeof value !== 'object' || value === null) return false;
  const entry = value as Record<string, unknown>;
  return (
    (entry.format === 'mny' ||
      entry.format === 'kmy' ||
      entry.format === 'qif') &&
    typeof entry.jobId === 'string' &&
    isUuid(entry.jobId) &&
    typeof entry.fileName === 'string' &&
    typeof entry.baseCurrency === 'string' &&
    typeof entry.savedAt === 'number' &&
    Date.now() - entry.savedAt < RESUME_WINDOW_MS
  );
}
