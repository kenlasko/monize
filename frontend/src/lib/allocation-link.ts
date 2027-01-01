import type { AllocationView } from '@/types/investment';

/** What a link to the Asset Allocation report says to open. */
export interface AllocationLink {
  view: AllocationView;
  /** The slice to open: a server slice id, `cash` or `other`; null for none. */
  slice: string | null;
  /** The accounts to show, empty for all; null when the link names none. */
  accountIds: string[] | null;
}

const ALL_ACCOUNTS = 'all';
const VIEWS: readonly string[] = ['security', 'assetClass', 'country'] satisfies AllocationView[];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function isAllocationView(value: string | null): value is AllocationView {
  return value !== null && VIEWS.includes(value);
}

/**
 * Reads the report's address. An unknown view opens the default one. Accounts
 * that are not ids are dropped, and a list with none left counts as not given.
 */
export function parseAllocationLink(params: { get(name: string): string | null }): AllocationLink {
  const view = params.get('view');
  const accounts = params.get('accounts');
  const ids = (accounts ?? '').split(',').filter((id) => UUID.test(id));
  return {
    view: isAllocationView(view) ? view : 'security',
    slice: params.get('slice') || null,
    accountIds: accounts === ALL_ACCOUNTS ? [] : ids.length > 0 ? ids : null,
  };
}

/** The report's address for `link`; `accounts` is left out only when it is null. */
export function allocationHref({ view, slice, accountIds }: AllocationLink): string {
  const params = new URLSearchParams({ view });
  if (slice) params.set('slice', slice);
  if (accountIds) params.set('accounts', accountIds.length > 0 ? accountIds.join(',') : ALL_ACCOUNTS);
  return `/reports/asset-allocation?${params}`;
}
