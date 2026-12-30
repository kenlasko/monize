import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  clearDataLocalStorage,
  isKeptAfterDataWipe,
} from '@/lib/clear-data-local-storage';

const clearChat = vi.fn();
vi.mock('@/store/aiChatStore', () => ({
  useAiChatStore: { getState: () => ({ clear: clearChat }) },
}));

describe('clearDataLocalStorage', () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearChat.mockClear();
  });

  it('drops every filter and remembered value that can name a wiped record (#3063)', () => {
    const doomed = [
      'monize-bills-payee-ids',
      'monize-bills-category-ids',
      'monize-bills-filter-type',
      'transactions.filter.payeeIds',
      'accounts.filter.search',
      'monize-reports-cash-flow-accounts',
      'monize-favourite-reports',
      'monize-last-transaction-date',
      'monize:ai-chat-messages',
      'monize:monte-carlo-results',
      'dashboard.topMovers.filter',
      'securityDetail:range:abc',
    ];
    doomed.forEach((key) => window.localStorage.setItem(key, '"x"'));

    clearDataLocalStorage();

    doomed.forEach((key) => expect(window.localStorage.getItem(key)).toBeNull());
  });

  it('keeps display settings and session keys', () => {
    const kept = [
      'auth-storage',
      'monize-preferences',
      'monize:logout-incomplete',
      'monize-sign-in-email',
      'monize-theme',
      'monize-color-theme',
      'monize-density',
      'monize-transactions-density',
      'monize-hidden-columns',
      'monize-payees-sort-field',
      'monize-payees-sort-dir',
      'monize-transactions-chart-collapsed',
      'accounts.filter.sortField',
      'monize-transaction-filters-owner',
      'monize-transaction-filters-of:another-user',
    ];
    kept.forEach((key) => window.localStorage.setItem(key, '"x"'));

    clearDataLocalStorage();

    kept.forEach((key) => expect(window.localStorage.getItem(key)).toBe('"x"'));
  });

  it('empties the in-memory chat so its store does not write it back', async () => {
    clearDataLocalStorage();
    await vi.waitFor(() => expect(clearChat).toHaveBeenCalled());
  });

  it('treats a filter as data, not display', () => {
    expect(isKeptAfterDataWipe('monize-bills-payee-ids')).toBe(false);
    expect(isKeptAfterDataWipe('monize-tags-density')).toBe(true);
  });
});
