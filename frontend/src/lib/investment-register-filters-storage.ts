/**
 * Where the Investments page remembers each register's filters (#2737). Read
 * and written by `useInvestmentData`; dropped on sign-out and on a delegate
 * context switch (`clearIdentityScopedLocalStorage`), because they hold one
 * account's search text and ids.
 */
export const INVESTMENTS_BROKERAGE_FILTERS_KEY = 'monize-investments-brokerage-filters';
export const INVESTMENTS_CASH_FILTERS_KEY = 'monize-investments-cash-filters';
