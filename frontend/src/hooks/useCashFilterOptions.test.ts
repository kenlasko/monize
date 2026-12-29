import { describe, it, expect, vi, beforeEach } from 'vitest';
import { StrictMode } from 'react';
import { act, renderHook, waitFor } from '@/test/render';
import { transactionsApi } from '@/lib/transactions';
import { useCashFilterOptions } from './useCashFilterOptions';

vi.mock('@/lib/transactions', () => ({
  transactionsApi: { getRegisterFilterOptions: vi.fn() },
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));

const getOptions = transactionsApi.getRegisterFilterOptions as ReturnType<typeof vi.fn>;

const OPTIONS = {
  payees: [{ id: 'payee-1', name: 'Payroll' }],
  categories: [{ id: 'cat-bills', name: 'Bills', parentId: null }],
};

describe('useCashFilterOptions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getOptions.mockResolvedValue(OPTIONS);
  });

  it('asks for the accounts on screen once the register is showing', async () => {
    const { result } = renderHook(() => useCashFilterOptions(true, ['cash-1']));

    await waitFor(() => expect(result.current.payees).toHaveLength(1));
    expect(getOptions).toHaveBeenCalledWith(['cash-1']);
  });

  it('asks for nothing while the register is not on screen', async () => {
    renderHook(() => useCashFilterOptions(false, ['cash-1']));
    await act(async () => {});

    expect(getOptions).not.toHaveBeenCalled();
  });

  it('asks again when the accounts change, and not on a bare re-render', async () => {
    const { rerender } = renderHook(
      ({ ids }: { ids: string[] }) => useCashFilterOptions(true, ids),
      { initialProps: { ids: ['cash-1'] } },
    );
    await waitFor(() => expect(getOptions).toHaveBeenCalledTimes(1));

    // A fresh array of the same ids is the same question.
    rerender({ ids: ['cash-1'] });
    await act(async () => {});
    expect(getOptions).toHaveBeenCalledTimes(1);

    rerender({ ids: ['cash-1', 'cash-2'] });
    await waitFor(() => expect(getOptions).toHaveBeenCalledTimes(2));
    expect(getOptions).toHaveBeenLastCalledWith(['cash-1', 'cash-2']);
  });

  it('still lands its options under a double-invoked effect', async () => {
    // React's development StrictMode mounts, unmounts and remounts, so a
    // cleanup flag that discards the response throws away the only request
    // that ever ran -- the second pass finds the key already claimed and starts
    // none. Both pickers then read "No options found" for the whole session,
    // which is exactly what dev showed while the tests were green.
    const { result } = renderHook(() => useCashFilterOptions(true, ['cash-1']), {
      wrapper: StrictMode,
    });

    await waitFor(() => expect(result.current.payees).toHaveLength(1));
  });

  it('leaves a failed lookup retryable rather than reporting an empty ledger', async () => {
    getOptions.mockRejectedValueOnce(new Error('offline'));
    const { rerender } = renderHook(
      ({ on }: { on: boolean }) => useCashFilterOptions(on, ['cash-1']),
      { initialProps: { on: true } },
    );
    await waitFor(() => expect(getOptions).toHaveBeenCalledTimes(1));

    // Nothing latched: coming back to the register asks again, rather than
    // showing an empty picker for the rest of the session.
    getOptions.mockResolvedValue(OPTIONS);
    rerender({ on: false });
    rerender({ on: true });
    await waitFor(() => expect(getOptions).toHaveBeenCalledTimes(2));
  });
});
