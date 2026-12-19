import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@/test/render';
import type { Account } from '@/types/account';
import type { AccountStatement } from '@/types/account-statement';
import { usePreviousStatement } from './usePreviousStatement';

const listMock = vi.fn();
vi.mock('@/lib/account-statements', () => ({
  accountStatementsApi: { list: (...args: unknown[]) => listMock(...args) },
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));

const auth = vi.hoisted(() => ({ actingAsUserId: null as string | null }));
vi.mock('@/store/authStore', () => ({
  useAuthStore: (selector: (s: typeof auth) => unknown) => selector(auth),
}));

const account = (over: Partial<Account> = {}) => ({ id: 'acc-1', isJoint: false, ...over }) as Account;

const statement = (accountId: string, statementDate: string): AccountStatement => ({
  id: `${accountId}-${statementDate}`,
  accountId,
  statementDate,
  periodStart: null,
  statementBalance: 10,
  currencyCode: 'USD',
  attachmentCount: 0,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
});

describe('usePreviousStatement', () => {
  beforeEach(() => {
    listMock.mockReset().mockResolvedValue([]);
    auth.actingAsUserId = null;
  });

  it('is hidden, and reads nothing, without an account, for a joint account or for a delegate', async () => {
    const { result, rerender } = renderHook(
      ({ acc }: { acc: Account | undefined }) => usePreviousStatement(acc, '2026-12-31', 0),
      { initialProps: { acc: undefined as Account | undefined } },
    );
    expect(result.current).toEqual({ kind: 'hidden' });
    rerender({ acc: account({ isJoint: true }) });
    expect(result.current).toEqual({ kind: 'hidden' });
    auth.actingAsUserId = 'owner-1';
    rerender({ acc: account() });
    expect(result.current).toEqual({ kind: 'hidden' });
    await act(async () => {});
    expect(listMock).not.toHaveBeenCalled();
  });

  it('picks again from the list already read when the date changes, and re-reads on a finished reconciliation', async () => {
    listMock.mockResolvedValue([statement('acc-1', '2026-11-30'), statement('acc-1', '2026-10-31')]);
    const { result, rerender } = renderHook(
      ({ date, reload }: { date: string; reload: number }) => usePreviousStatement(account(), date, reload),
      { initialProps: { date: '2026-12-31', reload: 0 } },
    );
    expect(result.current).toEqual({ kind: 'loading' });
    await waitFor(() => expect(result.current.kind).toBe('found'));
    expect(result.current).toMatchObject({ statement: { statementDate: '2026-11-30' } });

    rerender({ date: '2026-11-30', reload: 0 });
    expect(result.current).toMatchObject({ statement: { statementDate: '2026-10-31' } });
    expect(listMock).toHaveBeenCalledTimes(1);

    listMock.mockResolvedValue([statement('acc-1', '2026-12-31'), statement('acc-1', '2026-11-30')]);
    rerender({ date: '2027-01-31', reload: 1 });
    expect(result.current).toEqual({ kind: 'loading' });
    await waitFor(() => expect(result.current).toMatchObject({ statement: { statementDate: '2026-12-31' } }));
    expect(listMock).toHaveBeenCalledTimes(2);
  });

  it('never shows one account\'s statement while another account\'s list is loading', async () => {
    listMock.mockResolvedValueOnce([statement('acc-1', '2026-11-30')]);
    const { result, rerender } = renderHook(({ acc }: { acc: Account }) => usePreviousStatement(acc, '2026-12-31', 0), {
      initialProps: { acc: account() },
    });
    await waitFor(() => expect(result.current.kind).toBe('found'));
    listMock.mockReturnValueOnce(new Promise(() => {}));
    rerender({ acc: account({ id: 'acc-2' }) });
    expect(result.current).toEqual({ kind: 'loading' });
    listMock.mockReturnValueOnce(new Promise(() => {}));
    rerender({ acc: account() });
    expect(result.current).toEqual({ kind: 'loading' });
  });

  it('reports a failed read as failed, and retry reads again', async () => {
    listMock.mockRejectedValueOnce(new Error('down'));
    const { result } = renderHook(() => usePreviousStatement(account(), '2026-12-31', 0));
    await waitFor(() => expect(result.current.kind).toBe('failed'));
    listMock.mockResolvedValue([]);
    await act(async () => {
      if (result.current.kind === 'failed') result.current.retry();
    });
    await waitFor(() => expect(result.current).toEqual({ kind: 'none' }));
  });
});
