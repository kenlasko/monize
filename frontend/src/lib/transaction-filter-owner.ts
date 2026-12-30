import { createLogger } from '@/lib/logger';

const logger = createLogger('TransactionFilterOwner');

/** Every localStorage key the Transactions page remembers a filter under. */
export const TRANSACTION_FILTER_PREFIX = 'transactions.filter.';

/** The id of the user the filters under that prefix belong to. */
export const TRANSACTION_FILTER_OWNER_KEY = 'monize-transaction-filters-owner';

/** The filters of a user who is not the current owner, set aside under their id. */
export const SET_ASIDE_FILTERS_PREFIX = 'monize-transaction-filters-of:';

function rememberedFilters(storage: Storage): Record<string, string> {
  const filters: Record<string, string> = {};
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (key?.startsWith(TRANSACTION_FILTER_PREFIX)) filters[key] = storage.getItem(key) ?? '';
  }
  return filters;
}

function parseSetAside(stored: string | null): [string, string][] {
  if (stored === null) return [];
  try {
    const parsed: unknown = JSON.parse(stored);
    if (typeof parsed !== 'object' || parsed === null) return [];
    return Object.entries(parsed).filter(
      (entry): entry is [string, string] =>
        entry[0].startsWith(TRANSACTION_FILTER_PREFIX) && typeof entry[1] === 'string',
    );
  } catch {
    return [];
  }
}

/**
 * Give the Transactions page the filters `userId` left on in this browser
 * (#3442). Called by `authStore.login`, before any page can read them: another
 * user's are set aside under that user's id and come back at their next
 * sign-in. Filters with no recorded owner could be anybody's, so they are dropped.
 *
 * Sign-in and not sign-out, because an expired session signs out before the
 * profile has loaded, when nobody can say whose filters they are.
 */
export function adoptTransactionFilters(userId: string): void {
  if (typeof window === 'undefined') return;
  try {
    const storage = window.localStorage;
    const owner = storage.getItem(TRANSACTION_FILTER_OWNER_KEY);
    if (owner === userId) return;

    const previous = rememberedFilters(storage);
    const setAsideKey = `${SET_ASIDE_FILTERS_PREFIX}${userId}`;
    const own = parseSetAside(storage.getItem(setAsideKey));

    // Removals first: a full storage refuses the writes below, and must then
    // lose filters rather than leave one user's to the next.
    storage.removeItem(TRANSACTION_FILTER_OWNER_KEY);
    Object.keys(previous).forEach((key) => storage.removeItem(key));
    storage.removeItem(setAsideKey);

    storage.setItem(TRANSACTION_FILTER_OWNER_KEY, userId);
    own.forEach(([key, value]) => storage.setItem(key, value));
    if (owner !== null && Object.keys(previous).length > 0) {
      storage.setItem(`${SET_ASIDE_FILTERS_PREFIX}${owner}`, JSON.stringify(previous));
    }
  } catch (error) {
    logger.warn('Failed to switch the remembered transaction filters:', error);
  }
}
