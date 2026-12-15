'use client';

import { useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { markReportDrillDown } from '@/store/reportReturnStore';

/** A Transactions URL carrying filters: what a report's drill-down opens. */
export function isFilteredTransactionsHref(href: string): boolean {
  const [path, query = ''] = href.split('?', 2);
  return path === '/transactions' && query.length > 0;
}

/**
 * `useRouter` for a report. A `push` of a filtered `/transactions` URL is a
 * drill-down: it marks the report as the way back, so the Transactions page
 * offers "Back to report" (issue #3061). Every other navigation, and every
 * route into Transactions that is not a report's drill-down (the menu, a
 * shortcut), leaves no mark.
 */
export function useReportRouter(): ReturnType<typeof useRouter> {
  const router = useRouter();
  return useMemo(
    () => ({
      ...router,
      push: (...args: Parameters<typeof router.push>) => {
        if (isFilteredTransactionsHref(args[0])) markReportDrillDown();
        return router.push(...args);
      },
    }),
    [router],
  );
}
