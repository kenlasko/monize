import { describe, it, expect, vi, beforeEach } from 'vitest';
import apiClient from './api';
import {
  defaultExcludedAccountHandles,
  mnyImportApi,
  selectionHandle,
} from './import-mny';
import type { MnyPreviewAccount } from './import-mny';
import { setCache, getCached, clearAllCache } from './apiCache';

vi.mock('./api', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    delete: vi.fn(),
  },
}));

const mockedClient = vi.mocked(apiClient);

/**
 * The timeouts, mostly.
 *
 * The shared axios client allows 10 s, which fits none of these calls: parsing
 * a 200 MB Money file takes minutes, starting an import can carry a whole
 * delete-my-data operation, and a poll that hangs for 10 s makes the progress
 * bar look broken. Each override is a single argument that is easy to omit and
 * impossible to notice -- `start` shipped without one -- so each is asserted.
 */
describe('mnyImportApi', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedClient.post.mockResolvedValue({ data: {} } as never);
    mockedClient.get.mockResolvedValue({ data: {} } as never);
    mockedClient.delete.mockResolvedValue({ data: {} } as never);
  });

  describe('parse', () => {
    it('uploads the file as multipart with a timeout that fits a 200 MB file', async () => {
      const file = new File(['bytes'], 'finances.mny');

      await mnyImportApi.parse(file);

      const [url, body, config] = mockedClient.post.mock.calls[0];
      expect(url).toBe('/import/mny/parse');
      expect(body).toBeInstanceOf(FormData);
      expect((body as FormData).get('file')).toBe(file);
      expect(config?.headers?.['Content-Type']).toBe('multipart/form-data');
      expect(config?.timeout).toBeGreaterThanOrEqual(300_000);
    });

    it('sends the password only when there is one', async () => {
      const file = new File(['bytes'], 'finances.mny');

      await mnyImportApi.parse(file);
      expect(
        (mockedClient.post.mock.calls[0][1] as FormData).has('password'),
      ).toBe(false);

      await mnyImportApi.parse(file, 'hunter2');
      expect(
        (mockedClient.post.mock.calls[1][1] as FormData).get('password'),
      ).toBe('hunter2');
    });
  });

  describe('start', () => {
    it('allows far longer than the shared default, because the wipe runs inside it', async () => {
      // The regression: `start` was the one call with no override, so a
      // "start fresh" import of a populated profile aborted client-side at
      // 10 s while the server carried on wiping and importing.
      await mnyImportApi.start('staged-1');

      const [url, , config] = mockedClient.post.mock.calls[0];
      expect(url).toBe('/import/mny/start');
      expect(config?.timeout).toBeGreaterThan(10_000);
    });

    it('omits the wipe credentials when there are none', async () => {
      await mnyImportApi.start('staged-1', { importPrices: false });

      expect(mockedClient.post.mock.calls[0][1]).toEqual({
        stagedFileId: 'staged-1',
        options: { importPrices: false },
      });
    });

    it('forwards the wipe password when one was collected', async () => {
      await mnyImportApi.start('staged-1', undefined, { password: 'hunter2' });

      expect(mockedClient.post.mock.calls[0][1]).toMatchObject({
        wipePassword: 'hunter2',
      });
    });
  });

  describe('getJob', () => {
    it('polls with a short timeout, so a stuck poll does not freeze the bar', async () => {
      await mnyImportApi.getJob('job-1');

      const [url, config] = mockedClient.get.mock.calls[0];
      expect(url).toBe('/import/mny/jobs/job-1');
      expect(config?.timeout).toBeLessThanOrEqual(10_000);
    });
  });
});

describe('mnyImportApi.getJob cache scope (INV-CACHE-001)', () => {
  const KEYS = ['categories:all', 'payees:all', 'tags:all', 'scheduled:all'];

  beforeEach(() => {
    vi.clearAllMocks();
    clearAllCache();
    for (const key of KEYS) setCache(key, [{ id: key }]);
  });

  it.each(['completed', 'failed'])('a %s job drops the reference-data caches', async (status) => {
    mockedClient.get.mockResolvedValue({ data: { status } } as never);
    await mnyImportApi.getJob('job-1');
    for (const key of KEYS) expect(getCached(key)).toBeUndefined();
  });

  it('a running job leaves the caches', async () => {
    mockedClient.get.mockResolvedValue({ data: { status: 'running' } } as never);
    await mnyImportApi.getJob('job-1');
    for (const key of KEYS) expect(getCached(key)).toEqual([{ id: key }]);
  });
});

describe('defaultExcludedAccountHandles', () => {
  const account = (overrides: Partial<MnyPreviewAccount>): MnyPreviewAccount => ({
    key: 'acct-1',
    handle: 1,
    name: 'Investments to Watch - Brokerage',
    moneyName: 'Investments to Watch',
    accountType: 'INVESTMENT',
    accountSubType: 'INVESTMENT_BROKERAGE',
    currencyCode: 'EUR',
    transactionCount: 0,
    investmentCount: 0,
    openingBalance: 0,
    finalBalance: 0,
    closed: false,
    favourite: false,
    excludeFromNetWorth: true,
    linkedKey: null,
    ...overrides,
  });

  it('unticks only a watch account that holds nothing', () => {
    expect(
      defaultExcludedAccountHandles([
        account({ handle: 1 }),
        // The synthesized cash half has no handle of its own.
        account({ key: 'acct-1-cash', handle: null }),
        account({ handle: 2, transactionCount: 3 }),
        account({ handle: 3, investmentCount: 1 }),
        account({ handle: 4, openingBalance: 10 }),
        account({ handle: 5, excludeFromNetWorth: false }),
        // A backend predating the field: no information, so no default.
        account({ handle: 6, excludeFromNetWorth: undefined }),
      ]),
    ).toEqual(new Set([1]));
  });

  // A pair with a cash companion: the brokerage half (handle 10) decides it,
  // and the companion's rows and balance are counted on the cash half only.
  const pair = (cash: Partial<MnyPreviewAccount>) => [
    account({ key: 'acct-10', handle: 10, linkedKey: 'acct-11' }),
    account({
      key: 'acct-11',
      handle: 11,
      name: 'Investments to Watch - Cash',
      accountSubType: 'INVESTMENT_CASH',
      linkedKey: 'acct-10',
      ...cash,
    }),
  ];

  it('unticks an empty pair once, by its brokerage handle', () => {
    expect(defaultExcludedAccountHandles(pair({}))).toEqual(new Set([10]));
  });

  it.each([
    ['transactions', { transactionCount: 3 }],
    ['an opening balance', { openingBalance: 50 }],
  ])('keeps a pair whose cash half holds %s', (_label, cash) => {
    expect(defaultExcludedAccountHandles(pair(cash))).toEqual(new Set());
  });

  it('keeps a brokerage half whose companion the server did not name', () => {
    // A backend from before `linkedKey`: its cash half may hold rows the
    // brokerage half cannot see, and dropping the brokerage drops the pair.
    expect(
      defaultExcludedAccountHandles([account({ linkedKey: undefined })]),
    ).toEqual(new Set());
  });
});

describe('selectionHandle', () => {
  const row = (overrides: Partial<MnyPreviewAccount>): MnyPreviewAccount => ({
    key: 'acct-1',
    handle: 1,
    name: 'Depot',
    moneyName: 'Depot',
    accountType: 'INVESTMENT',
    accountSubType: 'INVESTMENT_BROKERAGE',
    currencyCode: 'EUR',
    transactionCount: 0,
    investmentCount: 0,
    openingBalance: 0,
    finalBalance: 0,
    closed: false,
    favourite: false,
    ...overrides,
  });
  const brokerage = row({ linkedKey: 'acct-1-cash' });
  const synthesizedCash = row({
    key: 'acct-1-cash',
    handle: null,
    accountSubType: 'INVESTMENT_CASH',
    linkedKey: 'acct-1',
  });
  const companionCash = row({
    key: 'acct-2',
    handle: 2,
    accountSubType: 'INVESTMENT_CASH',
    linkedKey: 'acct-1',
  });

  it('answers a cash half with its brokerage half, which the server reads', () => {
    expect(selectionHandle(synthesizedCash, [brokerage, synthesizedCash])).toBe(1);
    expect(selectionHandle(companionCash, [brokerage, companionCash])).toBe(1);
  });

  it('answers every other row with its own handle', () => {
    expect(selectionHandle(brokerage, [brokerage, synthesizedCash])).toBe(1);
    expect(selectionHandle(row({ handle: 5, accountType: 'CHEQUING', accountSubType: null }), [])).toBe(5);
    // A backend predating linkedKey: the row stands alone, as before.
    expect(selectionHandle(row({ handle: null, accountSubType: 'INVESTMENT_CASH' }), [])).toBeNull();
  });
});
