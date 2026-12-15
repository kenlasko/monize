import { isUuid } from '@/lib/uuid';

/**
 * The restore this tab started or followed, kept so its outcome is reported
 * even when it ends while the page is closed (issue #3077).
 *
 * The restore runs on the server whatever the page does, but the page's own
 * state lives in React, and leaving or reloading empties it. Without this, a
 * restore that committed or failed in the meantime came back as an idle form,
 * and the person never learned whether their data was replaced.
 *
 * Two shapes:
 * - `run`: the id of the run this tab is following;
 * - `after`: the upload has not been answered (it is in flight, or its answer
 *   was lost and the server could not be reached to ask), so the run is the
 *   first one newer than `previousId` (the newest run before the upload; null
 *   when there was none).
 *
 * Held in sessionStorage, so it belongs to this tab and ends with it; it holds
 * a run id, nothing a run id does not already give its owner. Cleared by
 * `clearIdentityScopedSessionStorage` on logout and context switch, and the
 * server stays the authority: the entry only ever picks out the signed-in
 * user's own latest restore, and is dropped when that is not the remembered
 * one. sessionStorage survives both an in-app navigation and a reload; a
 * module variable holds the same entry where the browser refuses storage.
 */
export const RESTORE_RUN_MEMORY_KEY = 'monize-restore-run';

/** As long as the server keeps a finished run; nothing is looked for after. */
const MEMORY_WINDOW_MS = 24 * 60 * 60 * 1000;

export type RememberedRestoreRun =
  | { readonly kind: 'run'; readonly id: string }
  | { readonly kind: 'after'; readonly previousId: string | null };

type StoredEntry = RememberedRestoreRun & { readonly savedAt: number };

let inMemory: StoredEntry | null = null;

/**
 * The tab's sessionStorage, or null where there is none or the browser refuses
 * it (all site data blocked raises SecurityError on the first touch).
 */
// allow-duplicate: each sessionStorage writer keeps its own alias so session-storage.guard.test.ts still classifies it; a shared helper would hide the writer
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

function attempt(call: (storage: Storage) => void): void {
  const storage = tabStorage();
  if (storage === null) return;
  try {
    call(storage);
  } catch {
    // Quota or SecurityError: the module variable still holds the entry.
  }
}

/** Remember the run this tab follows, or what to look for when it is unknown. */
export function rememberRestoreRun(entry: RememberedRestoreRun): void {
  const stored: StoredEntry = { ...entry, savedAt: Date.now() };
  inMemory = stored;
  attempt((storage) =>
    storage.setItem(RESTORE_RUN_MEMORY_KEY, JSON.stringify(stored)),
  );
}

export function forgetRestoreRun(): void {
  inMemory = null;
  attempt((storage) => storage.removeItem(RESTORE_RUN_MEMORY_KEY));
}

/** The remembered entry, or null when there is none, it is stale or malformed. */
export function readRememberedRestoreRun(): RememberedRestoreRun | null {
  // The tab's storage is the authority where the browser allows it; the
  // module's copy stands in only where it refuses.
  let candidate: unknown = inMemory;
  const raw = readStored();
  if (raw !== undefined) {
    try {
      candidate = raw === null ? null : JSON.parse(raw);
    } catch {
      candidate = undefined;
    }
  }
  if (candidate === null) return null;
  if (isStoredEntry(candidate)) {
    return candidate.kind === 'run'
      ? { kind: 'run', id: candidate.id }
      : { kind: 'after', previousId: candidate.previousId };
  }
  forgetRestoreRun();
  return null;
}

/** The stored text, null when there is none, undefined when storage refused. */
function readStored(): string | null | undefined {
  const storage = tabStorage();
  if (storage === null) return undefined;
  try {
    return storage.getItem(RESTORE_RUN_MEMORY_KEY);
  } catch {
    return undefined;
  }
}

function isStoredEntry(value: unknown): value is StoredEntry {
  if (typeof value !== 'object' || value === null) return false;
  const entry = value as Record<string, unknown>;
  if (
    typeof entry.savedAt !== 'number' ||
    Date.now() - entry.savedAt >= MEMORY_WINDOW_MS
  ) {
    return false;
  }
  if (entry.kind === 'run') {
    return typeof entry.id === 'string' && isUuid(entry.id);
  }
  if (entry.kind === 'after') {
    return (
      entry.previousId === null ||
      (typeof entry.previousId === 'string' && isUuid(entry.previousId))
    );
  }
  return false;
}
