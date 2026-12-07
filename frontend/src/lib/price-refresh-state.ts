import { investmentsApi } from '@/lib/investments';
import { externalLookupsOn } from '@/lib/internet-access';
import { createLogger } from '@/lib/logger';
import {
  AUTO_PRICE_REFRESH_INTERVAL_MS,
  autoRefreshSecurityIds,
} from '@/lib/price-auto-refresh';
import { notifyAutoPriceRefresh } from '@/lib/autoPriceRefreshSignal';
import { usePreferencesStore } from '@/store/preferencesStore';

/**
 * The one price refresh a tab runs at a time, when the last one ran, and the
 * automatic refresh itself. Shared by `usePriceRefresh` (the Refresh buttons)
 * and `PriceAutoRefresher` (the open site's 15-minute refresh), and free of
 * React and translations so the root layout can mount the second on every
 * page, the signed-out ones included.
 */

const logger = createLogger('PriceRefresh');

// Module-level state — persists across component mounts within the same SPA session
let lastRefreshTimestamp = 0;
let refreshInProgress = false;
// The automatic refresh still running, if any. The reader sees nothing of it,
// so a click made meanwhile waits for it rather than being dropped.
let automaticRefresh: Promise<void> | null = null;
// How many pages are loading their first figures (`holdAutomaticPriceRefresh`),
// and what a refresh that wrote meanwhile has yet to tell the price surfaces.
let firstLoadHolds = 0;
let heldNotification: { lastUpdated?: string } | null = null;

/**
 * Whether the signed-in user allows the server to fetch prices from the
 * internet (the master `internetAccessEnabled` switch and
 * `allowExternalLookups`, both off by default). While either is off no
 * refresh asks the server: every quote would be refused, and the prices the
 * user entered are the ones to show.
 */
export function externalLookupsAllowed(): boolean {
  return externalLookupsOn(usePreferencesStore.getState().preferences);
}

export function getRefreshInProgress(): boolean {
  return refreshInProgress;
}

/**
 * Marks a refresh as running (or finished). A refresh starting is also the
 * last refresh, which restarts the automatic interval, unless
 * `restartsInterval` is false: a manual refresh scoped to a few securities
 * (one security's page, the holdings an account filter shows) leaves every
 * other quote as old as it was, so it must not hold their refresh back.
 */
export function setRefreshInProgress(
  value: boolean,
  { restartsInterval = true }: { restartsInterval?: boolean } = {},
): void {
  refreshInProgress = value;
  if (value && restartsInterval) {
    lastRefreshTimestamp = Date.now();
  }
}

/** Records that a refresh just wrote, which restarts the automatic interval. */
export function markPricesRefreshed(): void {
  lastRefreshTimestamp = Date.now();
}

/** The automatic refresh still running, for a click to wait on; null when none is. */
export function pendingAutomaticRefresh(): Promise<void> | null {
  return automaticRefresh;
}

/** Resets the module-level state between tests. */
export function __resetPriceRefreshStateForTesting(): void {
  lastRefreshTimestamp = 0;
  refreshInProgress = false;
  automaticRefresh = null;
  firstLoadHolds = 0;
  heldNotification = null;
}

/**
 * Holds the automatic refresh while a page's first figures load, and returns
 * the release. Meanwhile none starts, and one already running that writes
 * tells the price surfaces only once every hold is released: a reload landing
 * beside a page's first valuation values the same history twice (#1888). The
 * page asks for its own refresh (`triggerAutoRefresh`) once its figures are in.
 */
export function holdAutomaticPriceRefresh(): () => void {
  firstLoadHolds += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    firstLoadHolds -= 1;
    if (firstLoadHolds > 0 || !heldNotification) return;
    const { lastUpdated } = heldNotification;
    heldNotification = null;
    notifyAutoPriceRefresh(lastUpdated);
  };
}

/**
 * Whether an automatic refresh would run at `nowMs`: no page is loading its
 * first figures, no refresh is running, and none ran or was attempted within
 * `AUTO_PRICE_REFRESH_INTERVAL_MS`.
 */
export function isAutomaticPriceRefreshDue(nowMs: number = Date.now()): boolean {
  return (
    firstLoadHolds === 0 &&
    !refreshInProgress &&
    nowMs - lastRefreshTimestamp >= AUTO_PRICE_REFRESH_INTERVAL_MS
  );
}

/**
 * Refresh, without a word to the reader, the quotes of every security whose
 * market is trading now (`autoRefreshSecurityIds`: a coin always, anything
 * else while its session is open), at most once per
 * `AUTO_PRICE_REFRESH_INTERVAL_MS`. Run by a page once its first figures are
 * in (`usePriceRefresh`'s `triggerAutoRefresh`) and by `PriceAutoRefresher`
 * while the site stays open.
 *
 * No toast and no spinner: a refusal or a failure is logged, and the next
 * attempt is one interval later. When a quote was written it fires
 * `notifyAutoPriceRefresh`, and the surfaces showing prices reload in the
 * background (`useOnAutoPriceRefresh`). Never rejects.
 */
export function runAutomaticPriceRefresh(): Promise<void> {
  if (!externalLookupsAllowed()) return automaticRefresh ?? Promise.resolve();
  if (!isAutomaticPriceRefreshDue()) return automaticRefresh ?? Promise.resolve();
  // Stamped before the request, so an attempt that found no market open, or
  // failed, waits out the interval like one that refreshed.
  setRefreshInProgress(true);
  const run = async () => {
    let wrote = false;
    let lastUpdated: string | undefined;
    try {
      const securities = await investmentsApi.getSecurities(false);
      const securityIds = autoRefreshSecurityIds(securities, new Date());
      if (securityIds.length === 0) {
        logger.debug('Skipping auto-refresh: no market open');
        return;
      }
      const result = await investmentsApi.refreshSelectedPrices(securityIds);
      markPricesRefreshed();
      // `updated` is the server's count of rows it wrote: nothing written,
      // nothing on screen to reload (`docs/frontend/api-and-cache.md`).
      wrote = result.updated > 0;
      lastUpdated = result.lastUpdated || undefined;
    } catch (error) {
      logger.error('Automatic price refresh failed:', error);
    } finally {
      refreshInProgress = false;
      automaticRefresh = null;
    }
    if (!wrote) return;
    if (firstLoadHolds > 0) {
      heldNotification = { lastUpdated };
    } else {
      notifyAutoPriceRefresh(lastUpdated);
    }
  };
  automaticRefresh = run();
  return automaticRefresh;
}
