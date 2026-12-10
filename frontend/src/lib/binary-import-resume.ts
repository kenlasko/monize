import type { BinaryImportFormatId } from '@/lib/binary-import-format';
import { isUuid } from '@/lib/uuid';

/**
 * The Money or KMyMoney import job this tab is showing, kept so a reload can
 * put the wizard back on it.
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
  readonly format: BinaryImportFormatId;
  readonly jobId: string;
  readonly fileName: string;
  /** The file's base currency, for the verification report's figures. */
  readonly baseCurrency: string;
}

/**
 * Remembers the job. Saving the same job again keeps its first `savedAt`, so
 * the window runs from when the job started, not from the latest visit.
 */
export function rememberRunningImport(entry: RunningBinaryImport): void {
  if (typeof window === 'undefined') return;
  sessionStorage.setItem(
    BINARY_IMPORT_RESUME_KEY,
    JSON.stringify({ ...entry, savedAt: firstSavedAt(entry.jobId) }),
  );
}

function firstSavedAt(jobId: string): number {
  try {
    const stored: unknown = JSON.parse(
      sessionStorage.getItem(BINARY_IMPORT_RESUME_KEY) ?? 'null',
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
  if (typeof window === 'undefined') return;
  sessionStorage.removeItem(BINARY_IMPORT_RESUME_KEY);
}

/** The remembered job, or null when there is none, it is stale or malformed. */
export function readRunningImport(): RunningBinaryImport | null {
  if (typeof window === 'undefined') return null;
  const stored = sessionStorage.getItem(BINARY_IMPORT_RESUME_KEY);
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
  sessionStorage.removeItem(BINARY_IMPORT_RESUME_KEY);
  return null;
}

function isRunningImport(
  value: unknown,
): value is RunningBinaryImport & { savedAt: number } {
  if (typeof value !== 'object' || value === null) return false;
  const entry = value as Record<string, unknown>;
  return (
    (entry.format === 'mny' || entry.format === 'kmy') &&
    typeof entry.jobId === 'string' &&
    isUuid(entry.jobId) &&
    typeof entry.fileName === 'string' &&
    typeof entry.baseCurrency === 'string' &&
    typeof entry.savedAt === 'number' &&
    Date.now() - entry.savedAt < RESUME_WINDOW_MS
  );
}
