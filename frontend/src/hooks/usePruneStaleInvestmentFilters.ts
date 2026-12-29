'use client';

import { useEffect, useRef } from 'react';
import { investmentsApi } from '@/lib/investments';
import { payeesApi } from '@/lib/payees';
import { categoriesApi } from '@/lib/categories';
import { isSpecialCategoryFilterId } from '@/lib/categoryUtils';
import { createLogger } from '@/lib/logger';
import { useAuthStore } from '@/store/authStore';
import type { BrokerageFilterValues, CashFilterValues } from '@/lib/investment-register-filters';

const logger = createLogger('InvestmentFilterPrune');

type Updater<T> = (update: (prev: T) => T) => void;

interface PruneTargets {
  /** The brokerage filters as remembered when the page mounted. */
  brokerage: BrokerageFilterValues;
  /** The cash filters as remembered when the page mounted. */
  cash: CashFilterValues;
  setBrokerage: Updater<BrokerageFilterValues>;
  setCash: Updater<CashFilterValues>;
}

/** The ids of `ids` that are still in `known`, or `ids` itself when none went. */
function keepKnown(
  ids: string[],
  known: ReadonlySet<string>,
  keepLast: boolean,
  keep?: (id: string) => boolean,
): string[] {
  const kept = ids.filter((id) => known.has(id) || (keep?.(id) ?? false));
  return kept.length === ids.length || (kept.length === 0 && keepLast) ? ids : kept;
}

/**
 * Drops remembered filter ids whose security, payee or category no longer
 * exists (#2737), once per page mount.
 *
 * The registers' filters outlive the data they name now that they persist. A
 * deleted id matches no row, so the register comes back empty under a badge
 * counting a filter the pickers cannot show ticked or untick. This is the
 * Investments page's version of the Transactions page's stale-filter cleanup
 * (`useTransactionFilters`), checked against the whole catalog rather than the
 * pickers' options: those are only what the selected accounts' rows use, and a
 * filter is not stale merely because another account is selected.
 *
 * A saved filter keeps its ids when every one of them is gone: it then matches
 * nothing, where dropping them would list everything. Not while acting for
 * another person, whose records the reader's saved filters never name.
 *
 * It asks only for the catalogs a remembered filter names, and a failed lookup
 * leaves the filters as they are: an unanswered question is not a deletion.
 */
export function usePruneStaleInvestmentFilters({ brokerage, cash, setBrokerage, setCash }: PruneTargets): void {
  const ranRef = useRef(false);
  const isActing = useAuthStore((s) => s.actingAsUserId !== null);

  useEffect(() => {
    // A ref rather than a cleanup flag: StrictMode's remount must neither run
    // the lookups twice nor discard the only answer.
    if (ranRef.current) return;
    ranRef.current = true;

    // Read from the filters as they are when a lookup answers: a saved one may
    // have been put on meanwhile.
    const keepLast = (filters: { fromSaved?: boolean }) => !!filters.fromSaved && !isActing;
    const securityIds = brokerage.securityIds ?? [];
    const payeeIds = cash.payeeIds ?? [];
    const categoryIds = cash.categoryIds ?? [];

    if (securityIds.length > 0) {
      investmentsApi
        .getSecurities(true)
        .then((securities) => {
          const known = new Set(securities.map((s) => s.id));
          if (keepKnown(securityIds, known, keepLast(brokerage)) === securityIds) return;
          setBrokerage((prev) => {
            const ids = prev.securityIds ?? [];
            const kept = keepKnown(ids, known, keepLast(prev));
            if (kept === ids) return prev;
            return { ...prev, securityIds: kept.length > 0 ? kept : undefined };
          });
        })
        .catch((error) => logger.warn('Could not check remembered security filters:', error));
    }

    if (payeeIds.length > 0) {
      payeesApi
        .getAll('all')
        .then((payees) => {
          const known = new Set(payees.map((p) => p.id));
          if (keepKnown(payeeIds, known, keepLast(cash)) === payeeIds) return;
          setCash((prev) => {
            const kept = keepKnown(prev.payeeIds ?? [], known, keepLast(prev));
            return kept === prev.payeeIds ? prev : { ...prev, payeeIds: kept };
          });
        })
        .catch((error) => logger.warn('Could not check remembered payee filters:', error));
    }

    if (categoryIds.length > 0) {
      categoriesApi
        .getAll()
        .then((categories) => {
          const known = new Set(categories.map((c) => c.id));
          if (keepKnown(categoryIds, known, keepLast(cash), isSpecialCategoryFilterId) === categoryIds) return;
          setCash((prev) => {
            const kept = keepKnown(prev.categoryIds ?? [], known, keepLast(prev), isSpecialCategoryFilterId);
            return kept === prev.categoryIds ? prev : { ...prev, categoryIds: kept };
          });
        })
        .catch((error) => logger.warn('Could not check remembered category filters:', error));
    }
    // Once per mount, against the values remembered when it began.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
