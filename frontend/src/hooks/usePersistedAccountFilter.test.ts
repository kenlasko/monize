import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@/test/render';
import { useAuthStore } from '@/store/authStore';
import type { Account } from '@/types/account';
import { NO_ACCOUNT_ID, type AccountFacets } from '@/lib/account-scope';
import { usePersistedAccountFilter, usePersistedAccountId } from './usePersistedAccountFilter';

const KEY = 'monize-reports-test-accounts';

const account = (id: string, rest: Partial<Account> = {}): Account =>
  ({ id, name: id, accountType: 'CHEQUING', isClosed: false, linkedAccountId: null, ...rest }) as Account;

describe('usePersistedAccountFilter', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('starts empty when nothing is stored', () => {
    const { result } = renderHook(() => usePersistedAccountFilter(KEY, []));
    expect(result.current.ids).toEqual([]);
  });

  it('restores a stored selection', () => {
    window.localStorage.setItem(KEY, JSON.stringify(['acc-1']));
    const { result } = renderHook(() =>
      usePersistedAccountFilter(KEY, [account('acc-1'), account('acc-2')]),
    );
    expect(result.current.ids).toEqual(['acc-1']);
    expect(window.localStorage.getItem(KEY)).toBe(JSON.stringify(['acc-1']));
  });

  it('persists a new selection', () => {
    const { result } = renderHook(() =>
      usePersistedAccountFilter(KEY, [account('acc-1')]),
    );
    act(() => {
      result.current.onChange({ accountIds: ['acc-1'] });
    });
    expect(result.current.ids).toEqual(['acc-1']);
    expect(window.localStorage.getItem(KEY)).toBe(JSON.stringify(['acc-1']));
  });

  it('prunes stored IDs once the account list loads', () => {
    window.localStorage.setItem(KEY, JSON.stringify(['acc-1', 'gone']));
    const { result, rerender } = renderHook(
      ({ accounts }) => usePersistedAccountFilter(KEY, accounts),
      { initialProps: { accounts: [] as Account[] } },
    );
    // Nothing to prune against before the accounts arrive.
    expect(result.current.ids).toEqual(['acc-1', 'gone']);

    rerender({ accounts: [account('acc-1')] });
    expect(result.current.ids).toEqual(['acc-1']);
    expect(window.localStorage.getItem(KEY)).toBe(JSON.stringify(['acc-1']));
  });

  it('keeps the selection stable when the account list is rebuilt unchanged', () => {
    window.localStorage.setItem(KEY, JSON.stringify(['acc-1']));
    const { result, rerender } = renderHook(
      ({ accounts }) => usePersistedAccountFilter(KEY, accounts),
      { initialProps: { accounts: [account('acc-1')] } },
    );
    const first = result.current.ids;
    // A fresh array with the same IDs (every report reload rebuilds one).
    rerender({ accounts: [account('acc-1')] });
    expect(result.current.ids).toBe(first);
  });

  it('prunes via pruneAgainst for reports that load accounts later', () => {
    window.localStorage.setItem(KEY, JSON.stringify(['acc-1', 'gone']));
    const { result, rerender } = renderHook(
      ({ accounts }) => {
        const filter = usePersistedAccountFilter(KEY);
        filter.pruneAgainst(accounts);
        return filter;
      },
      { initialProps: { accounts: [] as Account[] } },
    );
    expect(result.current.ids).toEqual(['acc-1', 'gone']);

    rerender({ accounts: [account('acc-1')] });
    expect(result.current.ids).toEqual(['acc-1']);
    expect(window.localStorage.getItem(KEY)).toBe(JSON.stringify(['acc-1']));
  });

  it('ignores a stored value that is not an array', () => {
    window.localStorage.setItem(KEY, JSON.stringify('acc-1'));
    const { result } = renderHook(() =>
      usePersistedAccountFilter(KEY, [account('acc-1')]),
    );
    expect(result.current.ids).toEqual([]);
  });

  it('keeps criteria as a rule, and works it out over the accounts of each visit', () => {
    const { result } = renderHook(() =>
      usePersistedAccountFilter(KEY, [account('acc-1'), account('card-1', { accountType: 'CREDIT_CARD' })]),
    );
    act(() => {
      result.current.onChange({
        accountIds: ['card-1'],
        facets: { status: '', institutionIds: [], accountTypes: ['CREDIT_CARD'], taxAdvantaged: '' },
      });
    });
    expect(result.current.ids).toEqual(['card-1']);
    expect(JSON.parse(window.localStorage.getItem(KEY)!)).toEqual({
      accountIds: ['card-1'],
      accountTypes: ['CREDIT_CARD'],
    });

    // The next visit asks for the last matches until its accounts arrive, then for a new card too.
    const next = renderHook(({ accounts }) => usePersistedAccountFilter(KEY, accounts), {
      initialProps: { accounts: [] as Account[] },
    });
    expect(next.result.current.ids).toEqual(['card-1']);
    next.rerender({
      accounts: [
        account('acc-1'),
        account('card-1', { accountType: 'CREDIT_CARD' }),
        account('card-2', { accountType: 'CREDIT_CARD' }),
      ],
    });
    expect(next.result.current.ids).toEqual(['card-1', 'card-2']);
    expect(JSON.parse(window.localStorage.getItem(KEY)!).accountIds).toEqual(['card-1', 'card-2']);
  });

  it('does not hand one person\'s rule to the next one using the browser', () => {
    const accounts = [account('mine', { accountType: 'CREDIT_CARD' })];
    const facets: AccountFacets = { status: '', institutionIds: [], accountTypes: ['CREDIT_CARD'], taxAdvantaged: '' };
    const visit = (id: string) => {
      useAuthStore.setState({ user: { id } as never });
      return renderHook(() => usePersistedAccountFilter(KEY, accounts));
    };
    const first = visit('ann');
    act(() => first.result.current.onChange({ accountIds: ['mine'], facets }));
    const kept = window.localStorage.getItem(KEY);
    first.unmount();

    const second = visit('bob');
    expect(second.result.current.choice).toEqual({ accountIds: [] });
    expect(window.localStorage.getItem(KEY)).toBe(kept);
    second.unmount();

    const again = visit('ann');
    expect(again.result.current.ids).toEqual(['mine']);
    expect(again.result.current.choice.facets).toEqual(facets);
    again.unmount();
    useAuthStore.setState({ user: null });
  });

  it('asks for no account, never for all of them, when the criteria match nothing', () => {
    window.localStorage.setItem(
      KEY,
      JSON.stringify({ accountIds: ['card-1'], accountTypes: ['CREDIT_CARD'] }),
    );
    const { result } = renderHook(() => usePersistedAccountFilter(KEY, [account('acc-1')]));
    expect(result.current.ids).toEqual([NO_ACCOUNT_ID]);
  });

  it('keeps the copy of a saved list while acting for somebody with other accounts', () => {
    const own = { accountIds: ['acc-1', 'acc-2'], accountFilterId: 'f1' };
    window.localStorage.setItem(KEY, JSON.stringify(own));
    useAuthStore.setState({ actingAsUserId: 'owner-1' });
    const { result } = renderHook(() => usePersistedAccountFilter(KEY, [account('theirs')]));
    expect(result.current.ids).toEqual([NO_ACCOUNT_ID]);
    expect(JSON.parse(window.localStorage.getItem(KEY)!)).toEqual(own);
    act(() => useAuthStore.setState({ actingAsUserId: null }));
  });

  it('keeps the matches of the reader\'s own accounts while acting for somebody else', () => {
    const own = { accountIds: ['card-1'], accountTypes: ['CREDIT_CARD'] };
    window.localStorage.setItem(KEY, JSON.stringify(own));
    useAuthStore.setState({ actingAsUserId: 'owner-1' });
    const { result } = renderHook(() =>
      usePersistedAccountFilter(KEY, [account('theirs', { accountType: 'CREDIT_CARD' })]),
    );
    expect(result.current.ids).toEqual(['theirs']);
    expect(JSON.parse(window.localStorage.getItem(KEY)!)).toEqual(own);
    act(() => useAuthStore.setState({ actingAsUserId: null }));
  });
});

describe('usePersistedAccountId', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('starts with no selection when nothing is stored', () => {
    const { result } = renderHook(() => usePersistedAccountId(KEY, [{ id: 'acc-1' }]));
    expect(result.current[0]).toBe('');
  });

  it('restores a stored account once the account list loads', () => {
    window.localStorage.setItem(KEY, JSON.stringify('acc-2'));
    const { result, rerender } = renderHook(
      ({ accounts }) => usePersistedAccountId(KEY, accounts),
      { initialProps: { accounts: [] as Array<{ id: string }> } },
    );
    // Nothing to match against while the accounts are still loading.
    expect(result.current[0]).toBe('');

    rerender({ accounts: [{ id: 'acc-1' }, { id: 'acc-2' }] });
    expect(result.current[0]).toBe('acc-2');
  });

  it('persists a new selection', () => {
    const { result } = renderHook(() =>
      usePersistedAccountId(KEY, [{ id: 'acc-1' }, { id: 'acc-2' }]),
    );
    act(() => {
      result.current[1]('acc-2');
    });
    expect(result.current[0]).toBe('acc-2');
    expect(window.localStorage.getItem(KEY)).toBe(JSON.stringify('acc-2'));
  });

  it('reads back as no selection when the stored account is gone', () => {
    window.localStorage.setItem(KEY, JSON.stringify('gone'));
    const { result } = renderHook(() => usePersistedAccountId(KEY, [{ id: 'acc-1' }]));
    expect(result.current[0]).toBe('');
  });

  it('ignores a stored value that is not a string', () => {
    window.localStorage.setItem(KEY, JSON.stringify(['acc-1']));
    const { result } = renderHook(() => usePersistedAccountId(KEY, [{ id: 'acc-1' }]));
    expect(result.current[0]).toBe('');
  });
});
