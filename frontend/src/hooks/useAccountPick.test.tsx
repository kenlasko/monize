import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@/test/render';
import type { AccountChoiceSettings } from '@/lib/account-choice';
import { NO_ACCOUNT_ID } from '@/lib/no-account';
import type { SavedFilter } from '@/lib/saved-filters';
import type { Account } from '@/types/account';

const api = vi.hoisted(() => ({ getAll: vi.fn() }));
vi.mock('@/lib/saved-filters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/saved-filters')>()),
  savedFiltersApi: api,
}));

import { useAccountFiltersStore } from '@/store/accountFiltersStore';
import { useAuthStore } from '@/store/authStore';
import { useAccountPick, useDefaultScopeShown, useWidgetAccountPick } from './useAccountPick';

const account = (id: string, accountType = 'CHEQUING'): Account =>
  ({ id, name: id, accountType, linkedAccountId: null, isClosed: false }) as Account;
const accounts = [account('chq'), account('visa', 'CREDIT_CARD'), account('mc', 'CREDIT_CARD')];
const cards = (accountTypes: string[]): SavedFilter =>
  ({ id: 'f1', name: 'Cards', surface: 'accounts', filters: { accountTypes } }) as unknown as SavedFilter;
const settle = () => act(async () => {});

describe('useWidgetAccountPick', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAccountFiltersStore.getState().clear();
  });

  const renderWidget = (config: AccountChoiceSettings) => {
    const update = vi.fn();
    const hook = renderHook((props: { config: AccountChoiceSettings }) =>
      useWidgetAccountPick(props.config, update, accounts), { initialProps: { config } });
    return { ...hook, update };
  };

  it('saves a choice flat among the widget\'s own settings', () => {
    const { result, update } = renderWidget({ accountIds: [] });
    act(() =>
      result.current.onChange({
        accountIds: ['visa', 'mc'],
        facets: { status: 'active', institutionIds: [], accountTypes: ['CREDIT_CARD'], taxAdvantaged: '' },
      }),
    );
    expect(update).toHaveBeenCalledWith({
      accountIds: ['visa', 'mc'],
      accountFilterId: undefined,
      accountStatus: 'active',
      accountInstitutionIds: undefined,
      accountTypes: ['CREDIT_CARD'],
      accountTaxAdvantaged: undefined,
    });
    expect(api.getAll).not.toHaveBeenCalled();
  });

  it('follows a saved filter changed since, and copies it once', async () => {
    api.getAll.mockResolvedValue([cards(['CREDIT_CARD'])]);
    const { result, update, rerender } = renderWidget({
      accountIds: ['chq'],
      accountTypes: ['CHEQUING'],
      accountFilterId: 'f1',
    });
    expect(result.current.ids).toEqual(['chq']);
    await settle();
    expect(result.current.ids).toEqual(['visa', 'mc']);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ accountFilterId: 'f1', accountTypes: ['CREDIT_CARD'] }),
    );
    // A refused save is not sent again on every render.
    rerender({ config: { accountIds: ['chq'], accountTypes: ['CHEQUING'], accountFilterId: 'f1' } });
    await settle();
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('stands on its own copy when the filter is gone or could not be read', async () => {
    api.getAll.mockResolvedValue([]);
    const gone = renderWidget({ accountIds: ['visa', 'mc'], accountTypes: ['CREDIT_CARD'], accountFilterId: 'f1' });
    await settle();
    expect(gone.result.current.ids).toEqual(['visa', 'mc']);
    expect(gone.update).not.toHaveBeenCalled();
    gone.unmount();

    useAccountFiltersStore.getState().clear();
    api.getAll.mockRejectedValue(new Error('offline'));
    const unread = renderWidget({ accountIds: ['visa', 'mc'], accountTypes: ['CREDIT_CARD'], accountFilterId: 'f1' });
    await settle();
    expect(unread.result.current.ids).toEqual(['visa', 'mc']);
    expect(unread.update).not.toHaveBeenCalled();
  });
});

describe('the accounts a widget\'s criteria match, as they are kept', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({ actingAsUserId: null });
  });

  const renderKept = (accountIds: string[], accountTypes = ['CREDIT_CARD']) => {
    const update = vi.fn();
    const hook = renderHook((props: { config: AccountChoiceSettings; accounts: Account[] }) =>
      useWidgetAccountPick(props.config, update, props.accounts), {
      initialProps: { config: { accountIds, accountTypes }, accounts: [] as Account[] },
    });
    return { ...hook, update };
  };

  it('are brought up to date once the accounts are known, and only then', () => {
    const { rerender, update } = renderKept(['visa']);
    expect(update).not.toHaveBeenCalled();
    rerender({ config: { accountIds: ['visa'], accountTypes: ['CREDIT_CARD'] }, accounts });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ accountIds: ['visa', 'mc'], accountTypes: ['CREDIT_CARD'] }),
    );
    rerender({ config: { accountIds: ['visa', 'mc'], accountTypes: ['CREDIT_CARD'] }, accounts });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('are kept as none where nothing matches, without asking to save that twice', () => {
    const { result, rerender, update } = renderKept(['gone'], ['LOAN']);
    rerender({ config: { accountIds: ['gone'], accountTypes: ['LOAN'] }, accounts });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ accountIds: [], accountTypes: ['LOAN'] }));
    rerender({ config: { accountIds: [], accountTypes: ['LOAN'] }, accounts });
    expect(update).toHaveBeenCalledTimes(1);
    expect(result.current.ids).toEqual([NO_ACCOUNT_ID]);
  });

  it('are left as they are by somebody acting for another person', () => {
    useAuthStore.setState({ actingAsUserId: 'owner-1' });
    const { rerender, update } = renderKept(['mine']);
    rerender({ config: { accountIds: ['mine'], accountTypes: ['CREDIT_CARD'] }, accounts });
    expect(update).not.toHaveBeenCalled();
  });
});

describe('useAccountPick', () => {
  it('keeps the same ids array while a rule matches the same accounts', () => {
    const choice = {
      accountIds: [],
      facets: { status: '' as const, institutionIds: [], accountTypes: ['CREDIT_CARD'], taxAdvantaged: '' as const },
    };
    const { result, rerender } = renderHook(
      (props: { accounts: Account[] }) =>
        useAccountPick({ accounts: props.accounts, choice, onChange: () => {} }),
      { initialProps: { accounts } },
    );
    const first = result.current.ids;
    rerender({ accounts: accounts.map((a) => ({ ...a })) });
    expect(first).toEqual(['visa', 'mc']);
    expect(result.current.ids).toBe(first);
  });

  it('asks only for ticked accounts still on offer where the place says so', () => {
    const choice = { accountIds: ['chq', 'visa'] };
    const { result } = renderHook(() =>
      useAccountPick({ accounts: [accounts[0]], choice, onChange: () => {}, onlyOffered: true }),
    );
    expect(result.current.ids).toEqual(['chq']);
  });

  it('shows the scope the server chose while the reader has chosen none', () => {
    const { result } = renderHook(() => {
      const { current: _current, ...pick } = useAccountPick({ accounts, choice: { accountIds: [] }, onChange: () => {} });
      return useDefaultScopeShown(pick, ['chq']);
    });
    expect(result.current.choice).toEqual({ accountIds: ['chq'] });
    expect(result.current.ids).toEqual([]);
  });
});
