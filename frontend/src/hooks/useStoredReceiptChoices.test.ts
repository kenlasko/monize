import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@/test/render';
import { makeReceipt } from '@/components/email-receipts/email-receipts-fixtures';
import { RECEIPT_CHOICES, useStoredReceiptChoices } from './useStoredReceiptChoices';

const api = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('@/lib/email-receipts-api', () => ({ emailReceiptsApi: { receipts: { list: api.list } } }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));

const newest = [makeReceipt({ id: 'r-1' }), makeReceipt({ id: 'r-2' })];

async function load() {
  const hook = renderHook(() => useStoredReceiptChoices());
  await act(async () => {});
  return hook.result;
}

describe('useStoredReceiptChoices', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.list.mockResolvedValue(newest);
  });

  it('offers the newest stored emails', async () => {
    const result = await load();
    expect(api.list).toHaveBeenCalledWith(undefined, RECEIPT_CHOICES);
    expect(result.current.receipts?.map((r) => r.id)).toEqual(['r-1', 'r-2']);
  });

  it('says the list failed rather than that there are no emails', async () => {
    api.list.mockRejectedValue(new Error('boom'));
    const result = await load();
    expect(result.current.receipts).toBeNull();
    expect(result.current.loadFailed).toBe(true);
  });
});
