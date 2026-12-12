import type { PayeeCategoryFilter, PayeeStatusFilter } from '@/types/payee';

/**
 * The Payees list's page, search and filters, kept in its URL so the browser's
 * Back button from a payee's detail page lands on the same page of the same
 * list. The URL is rewritten in place (router.replace), so moving between pages
 * does not add history entries.
 */
export interface PayeeListState {
  page: number;
  search: string;
  status: PayeeStatusFilter;
  category: PayeeCategoryFilter;
}

const STATUSES: readonly PayeeStatusFilter[] = ['active', 'inactive', 'all'];
const CATEGORIES: readonly PayeeCategoryFilter[] = ['all', 'noDefaultCategory', 'uncategorizedTransactions'];

export const DEFAULT_PAYEE_LIST_STATE: PayeeListState = {
  page: 1,
  search: '',
  status: 'active',
  category: 'all',
};

/** Read the list state from a query string; anything unknown falls back to the default. */
export function parsePayeeListState(params: Pick<URLSearchParams, 'get'>): PayeeListState {
  const page = Number(params.get('page'));
  const status = params.get('status') as PayeeStatusFilter | null;
  const category = params.get('category') as PayeeCategoryFilter | null;
  return {
    page: Number.isInteger(page) && page >= 1 ? page : DEFAULT_PAYEE_LIST_STATE.page,
    search: params.get('q') ?? DEFAULT_PAYEE_LIST_STATE.search,
    status: status && STATUSES.includes(status) ? status : DEFAULT_PAYEE_LIST_STATE.status,
    category: category && CATEGORIES.includes(category) ? category : DEFAULT_PAYEE_LIST_STATE.category,
  };
}

/** The query string (without `?`) for a list state, leaving out every default. */
export function payeeListQuery(state: PayeeListState): string {
  const params = new URLSearchParams();
  if (state.search) params.set('q', state.search);
  if (state.status !== DEFAULT_PAYEE_LIST_STATE.status) params.set('status', state.status);
  if (state.category !== DEFAULT_PAYEE_LIST_STATE.category) params.set('category', state.category);
  if (state.page !== DEFAULT_PAYEE_LIST_STATE.page) params.set('page', String(state.page));
  return params.toString();
}
