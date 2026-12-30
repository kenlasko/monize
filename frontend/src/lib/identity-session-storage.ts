import { createLogger } from '@/lib/logger';
import { BINARY_IMPORT_RESUME_KEY } from '@/lib/binary-import-resume';
import {
  forgetRestoreRun,
  RESTORE_RUN_MEMORY_KEY,
} from '@/lib/restore-run-memory';
import { LAST_TRANSACTION_CURRENCY_KEY } from '@/lib/lastTransactionCurrency';
import {
  LAST_TRANSACTION_DATE_KEY,
  LAST_INVESTMENT_TRANSACTION_DATE_KEY,
} from '@/lib/lastTransactionDate';
import {
  INVESTMENTS_BROKERAGE_FILTERS_KEY,
  INVESTMENTS_CASH_FILTERS_KEY,
} from '@/lib/investment-register-filters-storage';
import { BILLS_FILTER_KEYS } from '@/lib/bills-filters-storage';
import { WHAT_IF_PLAN_KEY } from '@/lib/what-if/plan';

const logger = createLogger('IdentitySessionStorage');

/**
 * sessionStorage prefix for cached intraday portfolio responses. Per-tab, so
 * the data persists during a navigation but not across browser sessions. The
 * key carries the identity (`buildIntradayCacheKey`); this prefix is what
 * `clearAllIntradayCache` sweeps.
 */
export const INTRADAY_CACHE_PREFIX = 'monize-intraday|';

/**
 * Fixed sessionStorage keys that remember a value from one account's data (an
 * entry date, an entry currency). sessionStorage survives a reload, so a
 * sign-out or a context switch has to drop them (INV-SHARE-003).
 */
export const IDENTITY_SCOPED_SESSION_KEYS: readonly string[] = [
  LAST_TRANSACTION_DATE_KEY,
  LAST_INVESTMENT_TRANSACTION_DATE_KEY,
  LAST_TRANSACTION_CURRENCY_KEY,
  BINARY_IMPORT_RESUME_KEY,
  RESTORE_RUN_MEMORY_KEY,
];

export function clearAllIntradayCache(): void {
  if (typeof window === 'undefined') return;
  try {
    const ss = window.sessionStorage;
    const keys: string[] = [];
    for (let i = 0; i < ss.length; i++) {
      const k = ss.key(i);
      if (k && k.startsWith(INTRADAY_CACHE_PREFIX)) keys.push(k);
    }
    keys.forEach((k) => ss.removeItem(k));
  } catch (error) {
    logger.warn('Failed to clear intraday cache:', error);
  }
}

/**
 * Drop every sessionStorage entry that carries one identity's data. Called by
 * `logout()` and before the reload of a delegate context switch, the two moments
 * the tab's identity changes while sessionStorage survives.
 */
export function clearIdentityScopedSessionStorage(): void {
  clearAllIntradayCache();
  // The restore memory also keeps a copy in the module, which outlives a
  // sign-out that does not reload the page.
  forgetRestoreRun();
  if (typeof window === 'undefined') return;
  try {
    IDENTITY_SCOPED_SESSION_KEYS.forEach((k) =>
      window.sessionStorage.removeItem(k),
    );
  } catch (error) {
    logger.warn('Failed to clear identity-scoped session storage:', error);
  }
}

/**
 * localStorage keys a switch to another person's finances drops: the
 * Investments registers' filters hold that account's search text and the ids
 * of its securities, payees and categories (#2737), the Bills & Deposits
 * filters the same of its payees and accounts, and the What If plan its bills,
 * their amounts and accounts (docs/specs/bills-what-if.md section 7).
 * localStorage outlives the reload the switch does. A sign-in as a different
 * user is not handled here: `adoptUserLocalStorage` sets every page's values
 * aside for their owner.
 */
export const IDENTITY_SCOPED_LOCAL_KEYS: readonly string[] = [
  INVESTMENTS_BROKERAGE_FILTERS_KEY,
  INVESTMENTS_CASH_FILTERS_KEY,
  ...Object.values(BILLS_FILTER_KEYS),
  WHAT_IF_PLAN_KEY,
];

/** Drop every localStorage entry in `IDENTITY_SCOPED_LOCAL_KEYS`. */
export function clearIdentityScopedLocalStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    IDENTITY_SCOPED_LOCAL_KEYS.forEach((k) => window.localStorage.removeItem(k));
  } catch (error) {
    logger.warn('Failed to clear identity-scoped local storage:', error);
  }
}
