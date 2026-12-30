import { createLogger } from '@/lib/logger';

const logger = createLogger('ClearDataLocalStorage');

/** The id of the user whose values the pages' keys hold (`user-local-storage.ts`). */
export const LOCAL_STORAGE_OWNER_KEY = 'monize-local-storage-owner';

/** Another user's remembered values, set aside under their id until they sign in. */
export const SET_ASIDE_PREFIX = 'monize-local-storage-of:';

/**
 * localStorage keys that survive a wipe of the user's data: how the screen
 * looks, and the session and device plumbing. Everything else this origin
 * keeps in localStorage is a filter, a picked account, a remembered entry
 * value or a cached result that can point at a record the wipe deleted
 * (#3063: Bills & Deposits payee and category filters counted ids that no
 * longer existed), so it is cleared rather than reconciled key by key. The same
 * split decides what is one user's and changes hands at sign-in (#3442).
 */
const KEPT_KEYS: ReadonlySet<string> = new Set([
  // Session and device plumbing
  'auth-storage',
  'monize-preferences',
  'monize:logout-incomplete',
  'monize-token-refresh',
  'monize.push.promptDismissed',
  'monize.push.registeredEndpoint',
  'monize-push-subscription-changed',
  'monize-offline-strings',
  'monize:whats-new-announced-version',
  'monize:whats-new-login-pending',
  'monize:weak-jwt-secret-banner-dismissed',
  'postLoginReturnTo',
  'monize-sign-in-email',
  LOCAL_STORAGE_OWNER_KEY,
  // Display settings
  'monize-theme',
  'monize-color-theme',
  'monize-ui-style',
  'monize-resolved-theme',
  'monize-density',
  'monize-hidden-columns',
  'monize-help-width',
  'monize-view-mode',
  'monize-hero-mask',
  'monize-transaction-entry',
  'monize-register-date-display',
  'monize-settings-sections',
  'monize-retirement-plan-years',
  'monize-scan-settings',
  'monize-auth-slide',
  'monize.aiBubble.placement',
  'monize-transaction-submit-mode',
  'monize-investment-transaction-submit-mode',
  'monize-account-detail-register-view',
  'monize-investments-transaction-view',
  'monize-categories-group-by',
  'accounts.groupBy',
  'accounts.filter.expanded',
  'accounts.filter.sortField',
  'accounts.filter.sortDirection',
]);

/** Families of display keys: per-view density, list sort order, folded panels. */
const KEPT_PATTERNS: readonly RegExp[] = [
  /-density$/,
  /-sort-(field|dir)$/,
  /-collapsed$/,
];

export function isKeptAfterDataWipe(key: string): boolean {
  return (
    KEPT_KEYS.has(key) ||
    // Another user's values: the wipe did not touch that user's records.
    key.startsWith(SET_ASIDE_PREFIX) ||
    KEPT_PATTERNS.some((re) => re.test(key))
  );
}

/**
 * Drop every localStorage entry except display settings and session keys.
 * Called once the server has accepted a wipe of the user's data (a
 * clean-start import, or Settings > Delete my data), so the pages start
 * fresh instead of restoring filters over records that are gone.
 */
export function clearDataLocalStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    const storage = window.localStorage;
    const doomed: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key !== null && !isKeptAfterDataWipe(key)) doomed.push(key);
    }
    doomed.forEach((key) => storage.removeItem(key));
  } catch (error) {
    logger.warn('Failed to clear local storage after a data wipe:', error);
  }
  // The chat is held in memory and re-persisted by its store, so emptying
  // storage alone would bring it back on the next message.
  void import('@/store/aiChatStore').then(({ useAiChatStore }) => {
    useAiChatStore.getState().clear();
  });
}
