import {
  isKeptAfterDataWipe,
  LOCAL_STORAGE_OWNER_KEY,
  SET_ASIDE_PREFIX,
} from '@/lib/clear-data-local-storage';
import { createLogger } from '@/lib/logger';

const logger = createLogger('UserLocalStorage');

/**
 * Results and conversations `logout()` deletes on purpose. If a session was
 * replaced without a sign-out they are dropped here too, never set aside.
 */
const NEVER_SET_ASIDE: ReadonlySet<string> = new Set([
  'monize:ai-chat-messages',
  'monize:monte-carlo-results',
]);

/** What the pages remember for the current owner: filters, searches, picked accounts, periods. */
function rememberedValues(storage: Storage): Record<string, string> {
  const values: Record<string, string> = {};
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (key !== null && !isKeptAfterDataWipe(key)) values[key] = storage.getItem(key) ?? '';
  }
  return values;
}

function parseSetAside(stored: string | null): [string, string][] {
  if (stored === null) return [];
  try {
    const parsed: unknown = JSON.parse(stored);
    if (typeof parsed !== 'object' || parsed === null) return [];
    return Object.entries(parsed).filter(
      (entry): entry is [string, string] =>
        !isKeptAfterDataWipe(entry[0]) && typeof entry[1] === 'string',
    );
  } catch {
    return [];
  }
}

/**
 * Give every page the filters, search text and selections `userId` left in this
 * browser (#3442). Called by `authStore.login`, before any page can read them:
 * another user's are set aside under that user's id and come back at their next
 * sign-in. Values with no recorded owner could be anybody's, so they are dropped.
 *
 * What counts is every key `isKeptAfterDataWipe` does not name as a display or
 * session key, so a new page's filter is covered without being listed.
 *
 * Sign-in and not sign-out, because an expired session signs out before the
 * profile has loaded, when nobody can say whose values they are.
 */
export function adoptUserLocalStorage(userId: string): void {
  if (typeof window === 'undefined') return;
  try {
    const storage = window.localStorage;
    const owner = storage.getItem(LOCAL_STORAGE_OWNER_KEY);
    if (owner === userId) return;

    const previous = rememberedValues(storage);
    const setAsideKey = `${SET_ASIDE_PREFIX}${userId}`;
    const own = parseSetAside(storage.getItem(setAsideKey));

    // Removals first: a full storage refuses the writes below, and must then
    // lose values rather than leave one user's to the next.
    storage.removeItem(LOCAL_STORAGE_OWNER_KEY);
    Object.keys(previous).forEach((key) => storage.removeItem(key));
    storage.removeItem(setAsideKey);

    storage.setItem(LOCAL_STORAGE_OWNER_KEY, userId);
    own.forEach(([key, value]) => storage.setItem(key, value));
    const setAside = Object.entries(previous).filter(([key]) => !NEVER_SET_ASIDE.has(key));
    if (owner !== null && setAside.length > 0) {
      storage.setItem(
        `${SET_ASIDE_PREFIX}${owner}`,
        JSON.stringify(Object.fromEntries(setAside)),
      );
    }
  } catch (error) {
    logger.warn('Failed to switch the remembered page values:', error);
  }
}
