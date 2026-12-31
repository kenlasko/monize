import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  clearIdentityScopedLocalStorage,
  clearIdentityScopedSessionStorage,
  IDENTITY_SCOPED_LOCAL_KEYS,
  IDENTITY_SCOPED_SESSION_KEYS,
  INTRADAY_CACHE_PREFIX,
} from './identity-session-storage';
import { LAST_TRANSACTION_CURRENCY_KEY } from './lastTransactionCurrency';
import { BINARY_IMPORT_RESUME_KEY } from './binary-import-resume';
import {
  readRememberedRestoreRun,
  rememberRestoreRun,
  RESTORE_RUN_MEMORY_KEY,
} from './restore-run-memory';
import {
  LAST_TRANSACTION_DATE_KEY,
  LAST_INVESTMENT_TRANSACTION_DATE_KEY,
} from './lastTransactionDate';

describe('clearIdentityScopedSessionStorage', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it('names every key that remembers a value from one account', () => {
    expect([...IDENTITY_SCOPED_SESSION_KEYS].sort()).toEqual(
      [
        LAST_TRANSACTION_CURRENCY_KEY,
        LAST_TRANSACTION_DATE_KEY,
        LAST_INVESTMENT_TRANSACTION_DATE_KEY,
        BINARY_IMPORT_RESUME_KEY,
        RESTORE_RUN_MEMORY_KEY,
      ].sort(),
    );
  });

  it('removes the intraday entries and the remembered values', () => {
    window.sessionStorage.setItem(`${INTRADAY_CACHE_PREFIX}u:a|a:self|1d||USD`, '1');
    window.sessionStorage.setItem(`${INTRADAY_CACHE_PREFIX}u:b|a:o1|1w||EUR`, '2');
    for (const k of IDENTITY_SCOPED_SESSION_KEYS) {
      window.sessionStorage.setItem(k, '3');
    }

    clearIdentityScopedSessionStorage();

    expect(window.sessionStorage.length).toBe(0);
  });

  it("forgets the restore memory's copy in the module too", () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    rememberRestoreRun({ kind: 'run', id: '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b' });

    clearIdentityScopedSessionStorage();

    expect(readRememberedRestoreRun()).toBeNull();
    vi.restoreAllMocks();
  });

  it('leaves identity-neutral entries alone', () => {
    window.sessionStorage.setItem('postLoginReturnTo', '/accounts');
    window.sessionStorage.setItem('swipe-enter', 'from-left');

    clearIdentityScopedSessionStorage();

    expect(window.sessionStorage.getItem('postLoginReturnTo')).toBe('/accounts');
    expect(window.sessionStorage.getItem('swipe-enter')).toBe('from-left');
  });
});

describe('clearIdentityScopedLocalStorage', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("names the Investments registers' remembered filters, those of Bills & Deposits and the What If plan", () => {
    expect([...IDENTITY_SCOPED_LOCAL_KEYS].sort()).toEqual(
      [
        'monize-bills-account-ids',
        'monize-bills-account-status',
        'monize-bills-account-types',
        'monize-bills-category-ids',
        'monize-bills-filter-type',
        'monize-bills-institution-ids',
        'monize-bills-name-search',
        'monize-bills-payee-ids',
        'monize-bills-tax-advantaged',
        'monize-bills-what-if',
        'monize-investments-brokerage-filters',
        'monize-investments-cash-filters',
      ].sort(),
    );
  });

  it('removes the remembered filters and leaves screen settings alone', () => {
    for (const k of IDENTITY_SCOPED_LOCAL_KEYS) {
      window.localStorage.setItem(k, '{"search":"rent"}');
    }
    window.localStorage.setItem('monize-density', '{"state":{}}');

    clearIdentityScopedLocalStorage();

    for (const k of IDENTITY_SCOPED_LOCAL_KEYS) {
      expect(window.localStorage.getItem(k)).toBeNull();
    }
    expect(window.localStorage.getItem('monize-density')).toBe('{"state":{}}');
  });
});
