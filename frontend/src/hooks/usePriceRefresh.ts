'use client';

import { useState, useCallback, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { investmentsApi } from '@/lib/investments';
import { createLogger } from '@/lib/logger';
import { getErrorMessage } from '@/lib/errors';
import {
  externalLookupsAllowed,
  getRefreshInProgress,
  holdAutomaticPriceRefresh,
  markPricesRefreshed,
  pendingAutomaticRefresh,
  runAutomaticPriceRefresh,
  setRefreshInProgress,
} from '@/lib/price-refresh-state';

const logger = createLogger('PriceRefresh');

interface UsePriceRefreshOptions {
  /**
   * Called after a manual refresh wrote a price. An automatic refresh does
   * not call it; a surface that follows those subscribes with
   * `useOnAutoPriceRefresh`.
   */
  onRefreshComplete?: (lastUpdated?: string) => Promise<void> | void;
  /**
   * True while the page's first figures are loading. No automatic refresh
   * starts meanwhile, and one already running that writes tells the price
   * surfaces once this is false (`holdAutomaticPriceRefresh`). A manual
   * refresh is not held: the reader asked for it.
   */
  holdAutomaticRefresh?: boolean;
}

interface UsePriceRefreshReturn {
  isRefreshing: boolean;
  /**
   * Manually refresh quote prices.
   *
   * @param scopeSecurityIds When provided, only securities whose ID is in
   *   this list are refreshed (intersected with the usual eligibility
   *   filter). The page passes the IDs of the holdings currently shown so
   *   the Refresh button only re-fetches what the user is looking at,
   *   instead of every active security in their catalog.
   */
  triggerManualRefresh: (scopeSecurityIds?: string[]) => Promise<void>;
  /**
   * Start an automatic refresh (`runAutomaticPriceRefresh`) when one is due.
   * It reports through `useOnAutoPriceRefresh`, not `onRefreshComplete`.
   */
  triggerAutoRefresh: () => void;
}

export function usePriceRefresh({
  onRefreshComplete,
  holdAutomaticRefresh = false,
}: UsePriceRefreshOptions = {}): UsePriceRefreshReturn {
  const t = useTranslations('securities');
  const [isRefreshing, setIsRefreshing] = useState(false);

  useEffect(() => {
    if (!holdAutomaticRefresh) return;
    return holdAutomaticPriceRefresh();
  }, [holdAutomaticRefresh]);

  const triggerManualRefresh = useCallback(
    async (scopeSecurityIds?: string[]) => {
      // An automatic refresh shows nothing, so a click made during one waits
      // for it rather than being dropped.
      const pending = pendingAutomaticRefresh();
      if (pending) {
        setIsRefreshing(true);
        await pending;
      }
      if (getRefreshInProgress()) {
        if (pending) setIsRefreshing(false);
        return;
      }
      // Only a refresh of every eligible security covers what the automatic
      // one would ask for, so only that one restarts its interval.
      const restartsInterval = scopeSecurityIds === undefined;
      setRefreshInProgress(true, { restartsInterval });
      setIsRefreshing(true);
      try {
        // Refresh prices for every active security in the user's catalog
        // unless the caller has narrowed the scope (e.g. the Investments
        // page passes the IDs of the holdings currently visible).
        //
        // Eligibility mirrors the backend's isRefreshEligible(): only a
        // security without skipPriceUpdates is fetched. The flag is the user's
        // "disable price updates" switch, and a provider override or MSN
        // Instrument ID saved beside it does not turn it back on (picking a new
        // one clears the flag server-side when the security is saved).
        const securities = await investmentsApi.getSecurities(false);
        const scopeSet = scopeSecurityIds
          ? new Set(scopeSecurityIds)
          : null;
        const eligible = securities.filter(
          (s) =>
            s.isActive &&
            !s.skipPriceUpdates &&
            (scopeSet === null || scopeSet.has(s.id)),
        );
        // While internet lookups are off only a bond-linked security can be
        // refreshed: its price is the engine's recompute, not a quote. Every
        // other one would be refused, so it is not asked for, and the reader
        // is told where the switch is rather than shown a failure per symbol.
        const lookupsAllowed = externalLookupsAllowed();
        const securityIds = eligible
          .filter((s) => lookupsAllowed || !!s.bondProgramId)
          .map((s) => s.id);
        if (securityIds.length < eligible.length) {
          toast(t('priceRefresh.lookupsDisabled'), { duration: 8000 });
        }
        if (securityIds.length === 0) {
          if (eligible.length === 0) toast.success(t('priceRefresh.noneToUpdate'));
          return;
        }
        const result = await investmentsApi.refreshSelectedPrices(securityIds);
        if (restartsInterval) markPricesRefreshed();
        if (result.failed > 0) {
          const failures = result.results.filter((r) => !r.success);
          const symbolList = failures.map((r) => r.symbol).join(', ');
          // The server already says *why* it refused, translated, and a
          // currency mismatch is repaired by editing the security rather
          // than by refreshing again: a count of failures alone sends the
          // reader nowhere. Distinct, because one refusal usually covers
          // every symbol in a group.
          const reasons = [
            ...new Set(failures.map((r) => r.error).filter((e): e is string => !!e)),
          ];
          const symbols = symbolList ? ` (${symbolList})` : '';
          toast.error(
            reasons.length > 0
              ? t('priceRefresh.partialFailureWithReasons', {
                  updated: result.updated,
                  failed: result.failed,
                  symbols,
                  reasons: reasons.join('\n'),
                })
              : t('priceRefresh.partialFailure', {
                  updated: result.updated,
                  failed: result.failed,
                  symbols,
                }),
            { duration: 8000 },
          );
        } else {
          toast.success(t('priceRefresh.updated', { count: result.updated }));
        }
        // Only when something actually changed. `onRefreshComplete` reloads the
        // page's data -- on the Investments page a portfolio summary and a
        // transaction page, seconds of server work -- and a refresh that
        // updated nothing (market closed, every quote refused, nothing
        // eligible) leaves every one of those answers exactly as it was. The
        // user saw the page "reload" for no reason at t=5.6 s of a 6.8 s page
        // open. `updated` is the server's own count of rows it wrote.
        if (result.updated > 0) {
          await onRefreshComplete?.(result.lastUpdated);
        }
      } catch (error) {
        logger.error('Failed to refresh prices:', error);
        toast.error(getErrorMessage(error, t('priceRefresh.failed')));
      } finally {
        setRefreshInProgress(false);
        setIsRefreshing(false);
      }
    },
    [onRefreshComplete, t],
  );

  const triggerAutoRefresh = useCallback(() => {
    void runAutomaticPriceRefresh();
  }, []);

  return { isRefreshing, triggerManualRefresh, triggerAutoRefresh };
}
