/**
 * Where the Investments page remembers each register's filters (#2737). Read
 * and written by `useInvestmentData`; dropped on a delegate context
 * switch (`clearIdentityScopedLocalStorage`), because they hold one account's
 * search text and ids, and kept per user across sign-ins
 * (`adoptUserLocalStorage`).
 */
export const INVESTMENTS_BROKERAGE_FILTERS_KEY = 'monize-investments-brokerage-filters';
export const INVESTMENTS_CASH_FILTERS_KEY = 'monize-investments-cash-filters';
