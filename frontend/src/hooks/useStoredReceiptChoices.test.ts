import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@/test/render';
import { makeReceipt } from '@/components/email-receipts/email-receipts-fixtures';
import { RECEIPT_CHOICES, useStoredReceiptChoices } from './useStoredReceiptChoices';

const api = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn() }));
vi.mock('@/lib/email-receipts-api', () => ({ emailReceiptsApi: { receipts: { list: api.list, get: api.get } } }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));

const newest = [makeReceipt({ id: 'r-1' }), makeReceipt({ id: 'r-2' })];

async function load(chosenId?: string) {
  const hook = renderHook(() => useStoredReceiptChoices(chosenId));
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
    expect(api.get).not.toHaveBeenCalled();
  });

  it('keeps the chosen email among them when it is older than the newest', async () => {
    api.get.mockResolvedValue(makeReceipt({ id: 'r-old', subject: 'Old order' }));
    const result = await load('r-old');
    expect(api.get).toHaveBeenCalledWith('r-old');
    expect(result.current.receipts?.map((r) => r.id)).toEqual(['r-old', 'r-1', 'r-2']);
  });

  it('does not fetch a chosen email the list already holds', async () => {
    await load('r-2');
    expect(api.get).not.toHaveBeenCalled();
  });

  it('keeps the list when the chosen email cannot be fetched', async () => {
    api.get.mockRejectedValue(new Error('gone'));
    const result = await load('r-old');
    expect(result.current.receipts?.map((r) => r.id)).toEqual(['r-1', 'r-2']);
    expect(result.current.loadFailed).toBe(false);
  });

  it('says the list failed rather than that there are no emails', async () => {
    api.list.mockRejectedValue(new Error('boom'));
    const result = await load();
    expect(result.current.receipts).toBeNull();
    expect(result.current.loadFailed).toBe(true);
  });
});
