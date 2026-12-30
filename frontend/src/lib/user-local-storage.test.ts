import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_STORAGE_OWNER_KEY, SET_ASIDE_PREFIX } from './clear-data-local-storage';
import { adoptUserLocalStorage } from './user-local-storage';

/** One remembered value from each page that keeps any. */
const ALICES: Record<string, string> = {
  'transactions.filter.search': 'clinic',
  'transactions.filter.accountStatus': '"closed"',
  'accounts.filter.search': '"savings"',
  'monize-bills-name-search': '"rent"',
  'monize-bills-payee-ids': '["p1"]',
  'cashFlowForecast.accountIds': '["a1"]',
  'monize-investments-cash-filters': '{"search":"dividend"}',
  'monize-investments-accounts': '["a2"]',
  'monize-reports-cash-flow-accounts': '["a3"]',
  'reports.investment-performance.range': '{"dateRange":"1y"}',
  'dashboard.topMovers.filter': 'gainers',
  'securityDetail:range:s1': '{"dateRange":"1m"}',
};

const DISPLAY: Record<string, string> = {
  'monize-theme': 'dark',
  'monize-density': '{"state":{}}',
  'monize-hero-mask': '{"state":{}}',
  'monize-transaction-entry': '{"state":{}}',
};

function stored(): Record<string, string | null> {
  const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '');
  return Object.fromEntries(keys.map((key) => [key, localStorage.getItem(key)]));
}

function write(values: Record<string, string>): void {
  Object.entries(values).forEach(([key, value]) => localStorage.setItem(key, value));
}

/** The remembered values in force, without the bookkeeping. */
function inForce(): Record<string, string | null> {
  return Object.fromEntries(
    Object.entries(stored()).filter(
      ([key]) => key !== LOCAL_STORAGE_OWNER_KEY && !key.startsWith(SET_ASIDE_PREFIX),
    ),
  );
}

describe('adoptUserLocalStorage', () => {
  beforeEach(() => localStorage.clear());

  it("keeps every page's values from another user, and gives the first theirs back", () => {
    adoptUserLocalStorage('alice');
    write(ALICES);

    adoptUserLocalStorage('bob');
    expect(inForce()).toEqual({});
    write({ 'accounts.filter.search': '"loan"' });

    adoptUserLocalStorage('alice');
    expect(inForce()).toEqual(ALICES);

    adoptUserLocalStorage('bob');
    expect(inForce()).toEqual({ 'accounts.filter.search': '"loan"' });
  });

  it('leaves display settings to the browser', () => {
    adoptUserLocalStorage('alice');
    write(DISPLAY);
    adoptUserLocalStorage('bob');
    expect(inForce()).toEqual(DISPLAY);
  });

  it('leaves the values alone when the same user signs in again', () => {
    adoptUserLocalStorage('alice');
    write(ALICES);
    adoptUserLocalStorage('alice');
    expect(inForce()).toEqual(ALICES);
  });

  it('drops values nobody is recorded as owning', () => {
    write(ALICES);
    adoptUserLocalStorage('bob');
    expect(stored()).toEqual({ [LOCAL_STORAGE_OWNER_KEY]: 'bob' });
  });

  it('drops a conversation and cached results instead of setting them aside', () => {
    adoptUserLocalStorage('alice');
    write({ 'monize:ai-chat-messages': 'private', 'monize:monte-carlo-results': 'private' });
    adoptUserLocalStorage('bob');
    expect(stored()).toEqual({ [LOCAL_STORAGE_OWNER_KEY]: 'bob' });
  });

  it.each(['not json', 'null', '{"monize-theme":"x","accounts.filter.search":7}'])(
    'restores nothing from a damaged copy: %s',
    (damaged) => {
      localStorage.setItem(`${SET_ASIDE_PREFIX}bob`, damaged);
      adoptUserLocalStorage('bob');
      expect(stored()).toEqual({ [LOCAL_STORAGE_OWNER_KEY]: 'bob' });
    },
  );

  it('still removes the previous values when storage refuses writes', () => {
    adoptUserLocalStorage('alice');
    write(ALICES);
    vi.mocked(localStorage.setItem).mockImplementationOnce(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(() => adoptUserLocalStorage('bob')).not.toThrow();
    expect(stored()).toEqual({});
  });
});
