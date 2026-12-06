/**
 * Simple pub/sub signal for undo/redo notifications.
 * More reliable than DOM CustomEvent since it uses direct function calls.
 */
const listeners = new Set<() => void>();

export function subscribeUndoRedo(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function notifyUndoRedo(): void {
  listeners.forEach((fn) => fn());
}

// The server refuses some undos (409 + errorCode) before writing anything and
// always picks the same newest entry, so retrying cannot succeed until the
// history changes. Holds the server's message while Undo is unavailable.
const UNDO_REFUSAL_CODES: ReadonlySet<string> = new Set([
  'UNDO_SPLIT_LEGS_CHANGED',
  'UNDO_VOID_WITH_LEGS',
  'UNDO_STATUS_CHANGED_SINCE',
  'UNDO_DELETED_SPLIT_HAS_TRANSFER_LINE',
  'UNDO_TRANSFER_LEG_DELETED',
  'UNDO_CROSS_OWNER_TRANSFER_NOT_SUPPORTED',
  'UNDO_TRANSFER_CHANGE_NOT_SUPPORTED',
  'UNDO_BULK_DELETED_SPLIT',
  'LOAN_EDIT_NOT_UNDOABLE',
  'RULE_RUN_UNDO_LATER_SETTLEMENT',
  'RULE_RUN_UNDO_STRUCTURE_CHANGED',
  'SCHEDULED_POSTING_UNDO_LATER_OCCURRENCE',
  'SCHEDULED_POSTING_UNDO_CURSOR_MOVED',
  'SCHEDULED_POSTING_UNDO_REFERENCE_GONE',
  'UNDO_BUDGET_HAS_HISTORY',
]);

let undoRefusal: string | null = null;
const refusalListeners = new Set<() => void>();

function setUndoRefusal(message: string | null): void {
  if (undoRefusal === message) return;
  undoRefusal = message;
  refusalListeners.forEach((fn) => fn());
}

export function isUndoRefusal(status: unknown, errorCode: unknown): boolean {
  return status === 409 && typeof errorCode === 'string' && UNDO_REFUSAL_CODES.has(errorCode);
}

export const markUndoRefused = (message: string): void => setUndoRefusal(message);
export const clearUndoRefused = (): void => setUndoRefusal(null);
export const getUndoRefusal = (): string | null => undoRefusal;

export function subscribeUndoRefusal(fn: () => void): () => void {
  refusalListeners.add(fn);
  return () => {
    refusalListeners.delete(fn);
  };
}
