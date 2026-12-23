import { describe, it, expect, vi, beforeEach } from 'vitest';
import apiClient from './api';
import { BULK_WRITE_TIMEOUT_MS, transactionsApi } from './transactions';
import { invalidateBalanceCaches } from './apiCache';

vi.mock('./api', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));
vi.mock('./apiCache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./apiCache')>()),
  invalidateBalanceCaches: vi.fn(),
}));

describe('transactionsApi', () => {
  beforeEach(() => vi.clearAllMocks());

  it('create posts to /transactions', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { id: 'tx-1' } });
    const result = await transactionsApi.create({ amount: 100 } as any);
    expect(apiClient.post).toHaveBeenCalledWith('/transactions', { amount: 100 });
    expect(result.id).toBe('tx-1');
  });

  it('getAll fetches /transactions with no params', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { items: [], total: 0 } });
    await transactionsApi.getAll();
    expect(apiClient.get).toHaveBeenCalledWith('/transactions', {
      params: expect.objectContaining({}),
      timeout: 60000,
    });
  });

  it('getAll converts accountIds array to comma-separated', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { items: [], total: 0 } });
    await transactionsApi.getAll({ accountIds: ['a1', 'a2'] });
    const params = vi.mocked(apiClient.get).mock.calls[0][1]!.params as Record<string, unknown>;
    expect(params.accountIds).toBe('a1,a2');
  });

  it('getTagKeyBreakdown sends the payees hidden by an "all except" filter', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [] });
    await transactionsApi.getTagKeyBreakdown({ key: 'country', excludePayeeIds: ['p1', 'p2'] });
    const [url, config] = vi.mocked(apiClient.get).mock.calls[0];
    expect(url).toBe('/transactions/tag-key-breakdown');
    const params = config!.params as Record<string, unknown>;
    expect(params.excludePayeeIds).toBe('p1,p2');
    expect(params.payeeIds).toBeUndefined();
  });

  it('getAll uses accountId when accountIds is empty', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { items: [], total: 0 } });
    await transactionsApi.getAll({ accountId: 'a1', accountIds: [] });
    const params = vi.mocked(apiClient.get).mock.calls[0][1]!.params as Record<string, unknown>;
    expect(params.accountId).toBe('a1');
  });

  it('getAll converts categoryIds array', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { items: [], total: 0 } });
    await transactionsApi.getAll({ categoryIds: ['c1', 'c2'] });
    const params = vi.mocked(apiClient.get).mock.calls[0][1]!.params as Record<string, unknown>;
    expect(params.categoryIds).toBe('c1,c2');
  });

  it('getAll converts payeeIds array', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { items: [], total: 0 } });
    await transactionsApi.getAll({ payeeIds: ['p1', 'p2'] });
    const params = vi.mocked(apiClient.get).mock.calls[0][1]!.params as Record<string, unknown>;
    expect(params.payeeIds).toBe('p1,p2');
  });

  describe('getAllForExport', () => {
    it('asks /transactions/export once, with the filters and no paging', async () => {
      const rows = [{ id: 'tx-1' }, { id: 'tx-2' }];
      vi.mocked(apiClient.get).mockResolvedValue({ data: { data: rows } });

      const result = await transactionsApi.getAllForExport({
        accountIds: ['a1', 'a2'],
        startDate: '2026-01-01',
        statuses: ['CLEARED', 'VOID'] as any,
        hasAttachments: false,
      });

      expect(result).toEqual(rows);
      expect(apiClient.get).toHaveBeenCalledTimes(1);
      const [url, config] = vi.mocked(apiClient.get).mock.calls[0];
      expect(url).toBe('/transactions/export');
      const params = config!.params as Record<string, unknown>;
      expect(params).toMatchObject({
        accountIds: 'a1,a2',
        startDate: '2026-01-01',
        statuses: 'CLEARED,VOID',
        hasAttachments: false,
      });
      expect(params).not.toHaveProperty('page');
      expect(params).not.toHaveProperty('limit');
      // The whole register in one response needs longer than a page does.
      expect(config!.timeout).toBeGreaterThan(60000);
    });
  });

  describe('getAllPages', () => {
    it('returns an empty array when the first page has no results', async () => {
      vi.mocked(apiClient.get).mockResolvedValue({
        data: { data: [], pagination: { hasMore: false } },
      });
      const result = await transactionsApi.getAllPages();
      expect(result).toEqual([]);
      expect(apiClient.get).toHaveBeenCalledTimes(1);
    });

    it('walks until hasMore is false and concatenates pages', async () => {
      vi.mocked(apiClient.get)
        .mockResolvedValueOnce({
          data: { data: [{ id: 't1' }, { id: 't2' }], pagination: { hasMore: true } },
        })
        .mockResolvedValueOnce({
          data: { data: [{ id: 't3' }], pagination: { hasMore: false } },
        });
      const result = await transactionsApi.getAllPages();
      expect(result.map((t) => (t as { id: string }).id)).toEqual(['t1', 't2', 't3']);
      expect(apiClient.get).toHaveBeenCalledTimes(2);
      const secondCall = vi.mocked(apiClient.get).mock.calls[1][1]!.params as Record<string, unknown>;
      expect(secondCall.page).toBe(2);
      expect(secondCall.limit).toBe(200);
    });

    it('honors caller-supplied pageSize and forwards filter params', async () => {
      vi.mocked(apiClient.get).mockResolvedValue({
        data: { data: [], pagination: { hasMore: false } },
      });
      await transactionsApi.getAllPages({
        startDate: '2026-01-01',
        endDate: '2026-01-31',
        pageSize: 50,
      });
      const params = vi.mocked(apiClient.get).mock.calls[0][1]!.params as Record<string, unknown>;
      expect(params.startDate).toBe('2026-01-01');
      expect(params.endDate).toBe('2026-01-31');
      expect(params.limit).toBe(50);
      // pageSize is consumed by the helper, not forwarded to the backend
      expect(params).not.toHaveProperty('pageSize');
    });

    it('stops when a page returns no rows even if hasMore stays true', async () => {
      // A backend bug could report hasMore=true on an empty page; the helper
      // must not loop forever accumulating nothing.
      vi.mocked(apiClient.get)
        .mockResolvedValueOnce({
          data: { data: [{ id: 't1' }], pagination: { hasMore: true } },
        })
        .mockResolvedValueOnce({
          data: { data: [], pagination: { hasMore: true } },
        });
      const result = await transactionsApi.getAllPages();
      expect(result.map((t) => (t as { id: string }).id)).toEqual(['t1']);
      expect(apiClient.get).toHaveBeenCalledTimes(2);
    });
  });

  it('getById fetches /transactions/:id', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { id: 'tx-1' } });
    await transactionsApi.getById('tx-1');
    expect(apiClient.get).toHaveBeenCalledWith('/transactions/tx-1');
  });

  it('update patches /transactions/:id', async () => {
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { id: 'tx-1' } });
    await transactionsApi.update('tx-1', { amount: 200 } as any);
    expect(apiClient.patch).toHaveBeenCalledWith('/transactions/tx-1', { amount: 200 });
  });

  it('delete calls DELETE /transactions/:id', async () => {
    vi.mocked(apiClient.delete).mockResolvedValue({});
    await transactionsApi.delete('tx-1');
    expect(apiClient.delete).toHaveBeenCalledWith('/transactions/tx-1');
  });

  it('markCleared posts to /transactions/:id/clear', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { id: 'tx-1' } });
    await transactionsApi.markCleared('tx-1', true);
    expect(apiClient.post).toHaveBeenCalledWith('/transactions/tx-1/clear', { isCleared: true });
  });

  it('reconcile posts to /transactions/:id/reconcile', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { id: 'tx-1' } });
    await transactionsApi.reconcile('tx-1');
    expect(apiClient.post).toHaveBeenCalledWith('/transactions/tx-1/reconcile');
  });

  it('unreconcile posts to /transactions/:id/unreconcile', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { id: 'tx-1' } });
    await transactionsApi.unreconcile('tx-1');
    expect(apiClient.post).toHaveBeenCalledWith('/transactions/tx-1/unreconcile');
  });

  it('confirmAmount posts to /transactions/:id/confirm-amount and returns the confirmed row', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { id: 'tx-1', amountIsProvisional: false } });
    const result = await transactionsApi.confirmAmount('tx-1');
    expect(apiClient.post).toHaveBeenCalledWith('/transactions/tx-1/confirm-amount');
    expect(result.amountIsProvisional).toBe(false);
    // Every balance surface's provisional count moves, so the cached reads go.
    expect(invalidateBalanceCaches).toHaveBeenCalledTimes(1);
  });

  it('updateStatus patches /transactions/:id/status', async () => {
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { id: 'tx-1' } });
    await transactionsApi.updateStatus('tx-1', 'cleared' as any);
    expect(apiClient.patch).toHaveBeenCalledWith('/transactions/tx-1/status', { status: 'cleared' });
  });

  it('getSummary fetches /transactions/summary with array params', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { total: 500 } });
    await transactionsApi.getSummary({ accountIds: ['a1'], categoryIds: ['c1'], payeeIds: ['p1'] });
    const params = vi.mocked(apiClient.get).mock.calls[0][1]!.params as Record<string, unknown>;
    expect(params.accountIds).toBe('a1');
    expect(params.categoryIds).toBe('c1');
    expect(params.payeeIds).toBe('p1');
  });

  it('getFirstTransactionDate reads the unfiltered summary once and keeps it', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { firstTransactionDate: '2014-03-02' } });
    expect(await transactionsApi.getFirstTransactionDate()).toBe('2014-03-02');
    expect(await transactionsApi.getFirstTransactionDate()).toBe('2014-03-02');
    expect(vi.mocked(apiClient.get).mock.calls.filter(([url]) => url === '/transactions/summary')).toHaveLength(1);
    expect(vi.mocked(apiClient.get).mock.calls[0][1]).toEqual({ timeout: 60000 });
  });

  it('getSummary uses singular ids as fallback', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { total: 500 } });
    await transactionsApi.getSummary({ accountId: 'a1', categoryId: 'c1', payeeId: 'p1' });
    const params = vi.mocked(apiClient.get).mock.calls[0][1]!.params as Record<string, unknown>;
    expect(params.accountId).toBe('a1');
    expect(params.categoryId).toBe('c1');
    expect(params.payeeId).toBe('p1');
  });

  it('getMonthlyTotals fetches /transactions/monthly-totals with array params', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [{ month: '2025-01', total: -500, count: 10 }] });
    await transactionsApi.getMonthlyTotals({
      accountIds: ['a1'],
      categoryIds: ['c1', 'uncategorized'],
      payeeIds: ['p1'],
      startDate: '2025-01-01',
      endDate: '2025-12-31',
      search: 'test',
    });
    const params = vi.mocked(apiClient.get).mock.calls[0][1]!.params as Record<string, unknown>;
    expect(params.accountIds).toBe('a1');
    expect(params.categoryIds).toBe('c1,uncategorized');
    expect(params.payeeIds).toBe('p1');
    expect(params.startDate).toBe('2025-01-01');
    expect(params.endDate).toBe('2025-12-31');
    expect(params.search).toBe('test');
  });

  it('sends a budget float filter to the list and the monthly totals as the server names it', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [] });
    await transactionsApi.getAll({ budgetFloat: { budgetId: 'b-1', categoryId: 'cat-1' } });
    await transactionsApi.getMonthlyTotals({ budgetFloat: { budgetId: 'b-1' } });
    const list = vi.mocked(apiClient.get).mock.calls[0][1]!.params as Record<string, unknown>;
    const months = vi.mocked(apiClient.get).mock.calls[1][1]!.params as Record<string, unknown>;
    expect(list).toMatchObject({ floatBudgetId: 'b-1', floatCategoryId: 'cat-1' });
    expect(list).not.toHaveProperty('budgetFloat');
    expect(months.floatBudgetId).toBe('b-1');
    expect(months).not.toHaveProperty('floatCategoryId');
  });

  it('sends a Sankey transfer filter to the list and the monthly totals as the server names it', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [] });
    const sankeyFlow = { node: 'class:savings', accountIds: ['a-1', 'a-2'] };
    await transactionsApi.getAll({ sankeyFlow });
    await transactionsApi.getMonthlyTotals({ sankeyFlow });
    for (const call of vi.mocked(apiClient.get).mock.calls) {
      expect(call[1]!.params).toMatchObject({ flowNode: 'class:savings', flowAccountIds: 'a-1,a-2' });
      expect(call[1]!.params).not.toHaveProperty('sankeyFlow');
    }
    // The register's own account list is not repeated.
    await transactionsApi.getAll({ sankeyFlow, accountIds: ['a-1', 'a-2'] });
    const params = vi.mocked(apiClient.get).mock.calls.at(-1)![1]!.params;
    expect(params).toMatchObject({ flowNode: 'class:savings', accountIds: 'a-1,a-2' });
    expect(params).not.toHaveProperty('flowAccountIds');
  });

  it('getMonthlyTotals omits empty arrays from params', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [] });
    await transactionsApi.getMonthlyTotals({});
    const params = vi.mocked(apiClient.get).mock.calls[0][1]!.params as Record<string, unknown>;
    expect(params.accountIds).toBeUndefined();
    expect(params.categoryIds).toBeUndefined();
    expect(params.payeeIds).toBeUndefined();
  });

  it('getSplits fetches /transactions/:id/splits', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [{ id: 's1' }] });
    const result = await transactionsApi.getSplits('tx-1');
    expect(apiClient.get).toHaveBeenCalledWith('/transactions/tx-1/splits');
    expect(result).toHaveLength(1);
  });

  it('updateSplits puts /transactions/:id/splits', async () => {
    vi.mocked(apiClient.put).mockResolvedValue({ data: [{ id: 's1' }] });
    await transactionsApi.updateSplits('tx-1', [{ amount: 50 }] as any);
    expect(apiClient.put).toHaveBeenCalledWith('/transactions/tx-1/splits', [{ amount: 50 }]);
  });

  it('addSplit posts to /transactions/:id/splits', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { id: 's1' } });
    await transactionsApi.addSplit('tx-1', { amount: 50 } as any);
    expect(apiClient.post).toHaveBeenCalledWith('/transactions/tx-1/splits', { amount: 50 });
  });

  it('deleteSplit deletes /transactions/:id/splits/:splitId', async () => {
    vi.mocked(apiClient.delete).mockResolvedValue({});
    await transactionsApi.deleteSplit('tx-1', 's1');
    expect(apiClient.delete).toHaveBeenCalledWith('/transactions/tx-1/splits/s1');
  });

  it('createTransfer posts to /transactions/transfer', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { from: {}, to: {} } });
    await transactionsApi.createTransfer({ amount: 100 } as any);
    expect(apiClient.post).toHaveBeenCalledWith('/transactions/transfer', { amount: 100 });
  });

  it('getLinkedTransaction fetches /transactions/:id/linked', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { id: 'tx-2' } });
    const result = await transactionsApi.getLinkedTransaction('tx-1');
    expect(apiClient.get).toHaveBeenCalledWith('/transactions/tx-1/linked');
    expect(result!.id).toBe('tx-2');
  });

  it('deleteTransfer deletes /transactions/:id/transfer', async () => {
    vi.mocked(apiClient.delete).mockResolvedValue({});
    await transactionsApi.deleteTransfer('tx-1');
    expect(apiClient.delete).toHaveBeenCalledWith('/transactions/tx-1/transfer');
  });

  it('convertToTransfer posts to /transactions/:id/convert-to-transfer', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { fromTransaction: {}, toTransaction: {} } });
    await transactionsApi.convertToTransfer('tx-1', { amount: 100 } as any);
    expect(apiClient.post).toHaveBeenCalledWith('/transactions/tx-1/convert-to-transfer', {
      amount: 100,
    });
  });

  it('convertToTransaction posts to /transactions/:id/convert-to-transaction', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { id: 'tx-1' } });
    const result = await transactionsApi.convertToTransaction('tx-1', { amount: -100 } as any);
    expect(apiClient.post).toHaveBeenCalledWith('/transactions/tx-1/convert-to-transaction', {
      amount: -100,
    });
    expect(result.id).toBe('tx-1');
  });

  it('previewUnsplitCashLeg reads what the un-split removes, uncached and without invalidating', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { transactionId: 'tx-1', lines: [] } });
    const result = await transactionsApi.previewUnsplitCashLeg('tx-1');
    expect(apiClient.get).toHaveBeenCalledWith('/transactions/tx-1/unsplit-cash-leg');
    expect(result.transactionId).toBe('tx-1');
    expect(invalidateBalanceCaches).not.toHaveBeenCalled();
  });

  it('unsplitCashLeg posts to the same path and drops the balance caches it moved', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { id: 'tx-1' } });
    const result = await transactionsApi.unsplitCashLeg('tx-1', '2026-12-07T14:03:12.749123');
    // The preview's revision travels with the commit so the server can refuse
    // a row changed since the lines were shown.
    expect(apiClient.post).toHaveBeenCalledWith('/transactions/tx-1/unsplit-cash-leg', {
      expectedRevision: '2026-12-07T14:03:12.749123',
    });
    expect(invalidateBalanceCaches).toHaveBeenCalledTimes(1);
    expect(result.id).toBe('tx-1');
  });

  it('updateTransfer patches /transactions/:id/transfer', async () => {
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { from: {}, to: {} } });
    await transactionsApi.updateTransfer('tx-1', { amount: 200 } as any);
    expect(apiClient.patch).toHaveBeenCalledWith('/transactions/tx-1/transfer', { amount: 200 });
  });

  it('getReconciliationData fetches with params', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { transactions: [] } });
    await transactionsApi.getReconciliationData('acc-1', '2025-01-31', 1000);
    expect(apiClient.get).toHaveBeenCalledWith('/transactions/reconcile/acc-1', {
      params: { statementDate: '2025-01-31', statementBalance: 1000 },
    });
  });

  it('bulkReconcile posts to /transactions/reconcile/:accountId', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { reconciled: 5 } });
    await transactionsApi.bulkReconcile('acc-1', ['tx-1', 'tx-2'], '2025-01-31');
    expect(apiClient.post).toHaveBeenCalledWith('/transactions/reconcile/acc-1', {
      transactionIds: ['tx-1', 'tx-2'],
      reconciledDate: '2025-01-31',
    });
  });

  it('bulkReconcile sends the statement balance when given, a zero included', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { reconciled: 1 } });
    await transactionsApi.bulkReconcile('acc-1', ['tx-1'], '2025-01-31', 0);
    expect(apiClient.post).toHaveBeenCalledWith('/transactions/reconcile/acc-1', {
      transactionIds: ['tx-1'],
      reconciledDate: '2025-01-31',
      statementBalance: 0,
    });
  });

  it('getAll forwards tagIds as comma-separated string', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { items: [], total: 0 } });
    await transactionsApi.getAll({ tagIds: ['t1', 't2'] });
    const params = vi.mocked(apiClient.get).mock.calls[0][1]!.params as Record<string, unknown>;
    expect(params.tagIds).toBe('t1,t2');
  });

  it('getRecent fetches /transactions/recent with default limit', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [] });
    await transactionsApi.getRecent();
    expect(apiClient.get).toHaveBeenCalledWith('/transactions/recent', {
      params: { limit: 5, payeeId: undefined, payeeName: undefined },
    });
  });

  it('getRecent forwards payeeId and limit', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [] });
    await transactionsApi.getRecent({ limit: 10, payeeId: 'p-1' });
    const params = vi.mocked(apiClient.get).mock.calls[0][1]!.params as Record<string, unknown>;
    expect(params.limit).toBe(10);
    expect(params.payeeId).toBe('p-1');
  });

  it('getRecent forwards payeeName', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [] });
    await transactionsApi.getRecent({ payeeName: 'Coffee' });
    const params = vi.mocked(apiClient.get).mock.calls[0][1]!.params as Record<string, unknown>;
    expect(params.payeeName).toBe('Coffee');
  });

  it('getSummary uses tagIds', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: {} });
    await transactionsApi.getSummary({ tagIds: ['t1'] });
    const params = vi.mocked(apiClient.get).mock.calls[0][1]!.params as Record<string, unknown>;
    expect(params.tagIds).toBe('t1');
  });

  it.each(['update', 'delete'] as const)('previews a bulk %s without dropping cached balances', async (action) => {
    const selection = { mode: 'ids' as const, transactionIds: ['tx-1'] };
    const preview = { count: 1, digest: 'reviewed', partial: [] };
    vi.mocked(apiClient.post).mockResolvedValue({ data: preview });
    expect(await transactionsApi.previewReportBulk(action, selection)).toEqual(preview);
    expect(apiClient.post).toHaveBeenCalledWith(`/transactions/bulk-${action}/preview`, selection);
    expect(invalidateBalanceCaches).not.toHaveBeenCalled();
  });

  it('counts a bulk selection on the server', async () => {
    const selection = { mode: 'filter' as const, filters: { accountIds: ['acc-1'] }, excludedIds: ['tx-9'] };
    vi.mocked(apiClient.post).mockResolvedValue({ data: { count: 4 } });
    expect(await transactionsApi.countBulkSelection(selection)).toBe(4);
    expect(apiClient.post).toHaveBeenCalledWith('/transactions/bulk-selection/count', selection);
  });

  it('bulkUpdate posts to /transactions/bulk-update', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { updated: 5 } });
    await transactionsApi.bulkUpdate({ transactionIds: ['tx-1'] } as any);
    // A select-all can reach hundreds of rows: not the client's default 10
    // seconds (issue #3067).
    expect(apiClient.post).toHaveBeenCalledWith('/transactions/bulk-update', {
      transactionIds: ['tx-1'],
    }, { timeout: BULK_WRITE_TIMEOUT_MS });
    expect(invalidateBalanceCaches).toHaveBeenCalledTimes(1);
  });

  it('bulkDelete posts to /transactions/bulk-delete', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { deleted: 3 } });
    await transactionsApi.bulkDelete({ transactionIds: ['tx-1', 'tx-2', 'tx-3'] } as any);
    expect(apiClient.post).toHaveBeenCalledWith('/transactions/bulk-delete', {
      transactionIds: ['tx-1', 'tx-2', 'tx-3'],
    }, { timeout: BULK_WRITE_TIMEOUT_MS });
    expect(invalidateBalanceCaches).toHaveBeenCalledTimes(1);
  });
});
