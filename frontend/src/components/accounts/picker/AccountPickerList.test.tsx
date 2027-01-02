import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutEffect, useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@/test/render';
import type { SavedFilter } from '@/lib/saved-filters';

const api = vi.hoisted(() => ({
  getAll: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
}));
vi.mock('@/lib/saved-filters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/saved-filters')>()),
  savedFiltersApi: api,
}));
vi.mock('@/hooks/useInstitutionLogos', () => {
  const logos = new Map([
    ['td', { id: 'td', name: 'TD' }],
    ['rbc', { id: 'rbc', name: 'RBC' }],
  ]);
  return { useInstitutionLogos: () => logos };
});

import { ReportAccountMultiSelect } from '@/components/reports/ReportAccountMultiSelect';
import { Modal } from '@/components/ui/Modal';
import { useAccountPick, useFixedAccountPick, type AccountPickOptions } from '@/hooks/useAccountPick';
import type { AccountChoice } from '@/lib/account-choice';
import { NO_ACCOUNT_ID } from '@/lib/account-scope';
import { useAccountFiltersStore } from '@/store/accountFiltersStore';
import { useAuthStore } from '@/store/authStore';
import type { Account } from '@/types/account';

const account = (id: string, name: string, rest: Partial<Account>): Account =>
  ({
    id,
    name,
    accountType: 'CHEQUING',
    accountSubType: null,
    linkedAccountId: null,
    institutionId: 'td',
    isClosed: false,
    isTaxAdvantaged: false,
    ...rest,
  }) as Account;

const accounts = [
  account('chq', 'Everyday', {}),
  account('visa', 'Visa', { accountType: 'CREDIT_CARD' }),
  account('mc', 'Mastercard', { accountType: 'CREDIT_CARD', institutionId: 'rbc' }),
  account('sav', 'Rainy Day', { accountType: 'SAVINGS', institutionId: 'rbc' }),
];

const saved = (id: string, name: string, filters: SavedFilter['filters']): SavedFilter =>
  ({ id, name, surface: 'accounts', filters }) as unknown as SavedFilter;

/** The accounts and the last choice the host was told, as a report holds them. */
let chosen: AccountChoice;
let asked: string[];
const publish = (ids: string[]) => {
  asked = ids;
};

function Report({
  initial = { accountIds: [] },
  all = accounts,
  ...options
}: { initial?: AccountChoice; all?: Account[] } & AccountPickOptions) {
  const [choice, setChoice] = useState(initial);
  const { current: _current, ...pick } = useAccountPick({
    accounts: all,
    choice,
    onChange: (next) => {
      chosen = next;
      setChoice(next);
    },
    ...options,
  });
  useLayoutEffect(() => publish(pick.ids));
  return <ReportAccountMultiSelect pick={pick} />;
}

function Form({ all = accounts, ...options }: { all?: Account[] } & AccountPickOptions) {
  const [accountIds, setAccountIds] = useState<string[]>([]);
  useLayoutEffect(() => publish(accountIds));
  const pick = useFixedAccountPick({ accounts: all, accountIds, onChange: setAccountIds, ...options });
  return <ReportAccountMultiSelect pick={pick} />;
}

const trigger = () => screen.getByRole('button', { name: /^Filter by account:/ });
const open = async () => {
  await act(async () => {
    fireEvent.click(trigger());
  });
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const tick = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }));
/** Presses Delete, and answers the question it asks. */
const deleteFilter = async () => {
  press('Delete');
  const dialog = screen.getByRole('dialog', { name: 'Delete Account Filter' });
  await act(async () => void fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' })));
};
/** Past the pause a report waits for before it is told. */
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 400))));
const listed = () =>
  accounts.map((a) => a.name).filter((name) => screen.queryByRole('checkbox', { name }) !== null);
const byType = async (type: string) => {
  await open();
  press('Filter');
  press('Type');
  press(type);
};

describe('the account picker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getAll.mockResolvedValue([]);
    useAccountFiltersStore.getState().clear();
    useAuthStore.setState({ actingAsUserId: null });
    chosen = { accountIds: [] };
    asked = [];
  });

  it('shows one word until it is called upon', async () => {
    render(<Report />);
    await open();
    expect(screen.getByRole('button', { name: 'Filter' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Type' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save as account filter' })).not.toBeInTheDocument();

    press('Filter');
    const group = screen.getByRole('group', { name: 'Filter' });
    // Every account here is open and taxable, so neither tells them apart.
    expect(within(group).getAllByRole('button').map((chip) => chip.textContent)).toEqual(['Institution', 'Type']);
  });

  it('is the plain picker where nothing tells the accounts apart', async () => {
    render(<Report all={[accounts[0]]} />);
    await open();
    expect(screen.queryByRole('button', { name: 'Filter' })).not.toBeInTheDocument();
  });

  it('ticks every match, and an account opened later joins', async () => {
    const { rerender } = render(<Report />);
    await byType('Credit Card');
    expect(listed()).toEqual(['Visa', 'Mastercard']);
    expect(screen.getByRole('checkbox', { name: 'Visa' })).toBeChecked();
    expect(screen.getByText('Every match, and new ones as you open them')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Filter (1)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Type: Credit Card' })).toBeInTheDocument();
    expect(trigger()).toHaveTextContent('Credit Card');
    await settle();
    expect(asked).toEqual(['visa', 'mc']);

    await act(async () => {
      rerender(<Report all={[...accounts, account('amex', 'Amex', { accountType: 'CREDIT_CARD' })]} />);
    });
    expect(asked).toEqual(['visa', 'mc', 'amex']);
  });

  it('becomes a list of the reader\'s own when a match is unticked, and the rule again when it is ticked', async () => {
    render(<Report />);
    await byType('Credit Card');
    tick('Visa');
    expect(screen.getByText('Only the accounts you ticked')).toBeInTheDocument();
    expect(listed()).toEqual(['Visa', 'Mastercard']);
    await settle();
    expect(chosen).toEqual({ accountIds: ['mc'] });

    tick('Visa');
    expect(screen.getByText('Every match, and new ones as you open them')).toBeInTheDocument();
    await settle();
    expect(chosen.facets?.accountTypes).toEqual(['CREDIT_CARD']);
  });

  it('brings the other accounts back, and ticking one drops the criteria', async () => {
    render(<Report />);
    await byType('Credit Card');
    press('Show the other 2 accounts');
    expect(listed()).toHaveLength(4);
    tick('Rainy Day');
    expect(screen.getByRole('button', { name: 'Filter' })).toBeInTheDocument();
    await settle();
    expect(chosen).toEqual({ accountIds: ['visa', 'mc', 'sav'] });
  });

  it('narrows by several criteria, and clears them with the ticks', async () => {
    render(<Report />);
    await byType('Credit Card');
    press('Institution');
    press('RBC');
    expect(listed()).toEqual(['Mastercard']);
    expect(trigger()).toHaveTextContent('RBC; Credit Card');

    press('Clear');
    expect(listed()).toHaveLength(4);
    expect(trigger()).toHaveTextContent('All Accounts');
    await settle();
    expect(asked).toEqual([]);
  });

  it('reads "No accounts", never "All Accounts", when a rule matches none', async () => {
    render(
      <Report
        initial={{
          accountIds: ['gone'],
          facets: { status: '', institutionIds: [], accountTypes: ['LOAN'], taxAdvantaged: '' },
        }}
      />,
    );
    expect(trigger()).toHaveTextContent('No accounts');
    expect(asked).not.toEqual([]);
    await open();
    expect(screen.getByText('No account matches')).toBeInTheDocument();
  });

  it('puts a saved filter on, follows it by name, and takes it off when pressed again', async () => {
    api.getAll.mockResolvedValue([saved('f1', 'My cards', { accountTypes: ['CREDIT_CARD'] })]);
    render(<Report />);
    await open();
    const row = screen.getByRole('button', { name: /My cards/ });
    expect(row).toHaveTextContent('2 accounts');
    fireEvent.click(row);
    expect(trigger()).toHaveTextContent('My cards');
    expect(screen.getByRole('button', { name: /My cards.*2 accounts/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Saved as My cards')).toBeInTheDocument();
    await settle();
    expect(chosen).toMatchObject({ filterId: 'f1', accountIds: ['visa', 'mc'] });

    // Changed somewhere else, it changes here.
    act(() => useAccountFiltersStore.getState().put(saved('f1', 'My cards', { accountTypes: ['SAVINGS'] })));
    expect(asked).toEqual(['sav']);

    fireEvent.click(screen.getByRole('button', { name: /My cards.*1 account/ }));
    expect(trigger()).toHaveTextContent('All Accounts');
  });

  it('follows a saved filter again once what was unticked is ticked', async () => {
    api.getAll.mockResolvedValue([saved('f1', 'My cards', { accountTypes: ['CREDIT_CARD'] })]);
    render(<Report initial={{ accountIds: ['visa', 'mc'], filterId: 'f1' }} />);
    await open();
    expect(await screen.findByText('Saved as My cards')).toBeInTheDocument();
    tick('Visa');
    expect(screen.queryByText('Saved as My cards')).not.toBeInTheDocument();
    await settle();
    expect(chosen).toEqual({ accountIds: ['mc'] });

    tick('Visa');
    expect(screen.getByText('Saved as My cards')).toBeInTheDocument();
    await settle();
    expect(chosen.filterId).toBe('f1');
  });

  it('does not follow a saved filter the ticks only happen to match, nor offer to replace it', async () => {
    api.getAll.mockResolvedValue([saved('f1', 'Joint', { accountIds: ['visa', 'mc'] })]);
    render(<Report />);
    await open();
    tick('Visa');
    tick('Mastercard');
    expect(screen.queryByText('Saved as Joint')).not.toBeInTheDocument();
    await settle();
    expect(chosen).toEqual({ accountIds: ['visa', 'mc'] });

    tick('Rainy Day');
    press('Save as account filter');
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('');
  });

  it('offers to replace the saved filter that was changed', async () => {
    api.getAll.mockResolvedValue([saved('f1', 'Joint', { accountIds: ['visa', 'mc'] })]);
    render(<Report />);
    await open();
    fireEvent.click(screen.getByRole('button', { name: /Joint/ }));
    tick('Rainy Day');
    press('Save as account filter');
    // Never in the name box, where Enter would overwrite it.
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Update "Joint"' })).toBeInTheDocument();
  });

  it('keeps the accounts of a filter it replaces that this place does not list', async () => {
    const joint = saved('f1', 'Joint', { accountIds: ['visa', 'elsewhere'] });
    api.getAll.mockResolvedValue([joint, saved('f2', 'Other', { accountIds: ['mc', 'far'] })]);
    api.update.mockImplementation(async (id: string, change: object) => ({ ...joint, id, ...change }));
    render(<Report />);
    await open();
    fireEvent.click(screen.getByRole('button', { name: /Joint/ }));
    tick('Rainy Day');
    press('Save as account filter');
    await act(async () => press('Update "Joint"'));
    expect(api.update).toHaveBeenLastCalledWith('f1', { filters: { accountIds: ['visa', 'sav', 'elsewhere'] } });

    // Another one's name is a replacement of all it said.
    tick('Everyday');
    press('Save as account filter');
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Other' } });
    await act(async () => press('Replace'));
    expect(api.update.mock.calls.at(-1)?.[0]).toBe('f2');
    expect(api.update.mock.calls.at(-1)?.[1].filters.accountIds).not.toContain('far');
  });

  it('takes several types, each a pill that says whether it is on', async () => {
    render(<Report />);
    await byType('Credit Card');
    const types = within(screen.getByRole('group', { name: 'Type' }));
    expect(types.getAllByRole('button').map((pill) => pill.textContent)).toEqual(['Chequing', 'Credit Card', 'Savings']);
    press('Savings');
    expect(types.getByRole('button', { name: 'Credit Card' })).toHaveAttribute('aria-pressed', 'true');
    expect(types.getByRole('button', { name: 'Savings' })).toHaveAttribute('aria-pressed', 'true');
    expect(types.getByRole('button', { name: 'Chequing' })).toHaveAttribute('aria-pressed', 'false');
    expect(listed()).toEqual(['Visa', 'Mastercard', 'Rainy Day']);
  });

  it('chooses the tax treatment and the status with one press, each with how many accounts it leaves', async () => {
    const all = [
      ...accounts.map((a) => (a.id === 'sav' ? { ...a, isTaxAdvantaged: true } : a)),
      account('old', 'Old card', { accountType: 'CREDIT_CARD', isClosed: true }),
    ];
    render(<Report all={all} />);
    await open();
    press('Filter');
    press('Tax');
    const texts = (name: string) =>
      within(screen.getByRole('group', { name })).getAllByRole('button').map((choice) => choice.textContent);
    expect(texts('Tax treatment')).toEqual(['Any (5)', 'Tax-advantaged (1)', 'Taxable (4)']);
    press('Taxable (4)');
    expect(listed()).not.toContain('Rainy Day');
    expect(trigger()).toHaveTextContent('Taxable');

    press('Status');
    // Counted among the taxable ones, which stays on.
    expect(texts('Show accounts')).toEqual(['All (4)', 'Active (3)', 'Closed (1)']);
    press('Closed (1)');
    expect(screen.getByRole('checkbox', { name: /Old card/ })).toBeChecked();
    press('All (4)');
    press(/^Tax/);
    press('Any (5)');
    expect(trigger()).toHaveTextContent('All Accounts');
  });

  it('keeps an account unticked by hand when the choice that is on is pressed again', async () => {
    const all = accounts.map((a) => (a.id === 'mc' ? { ...a, isTaxAdvantaged: true } : a));
    render(<Report all={all} />);
    await byType('Credit Card');
    tick('Visa');
    press('Tax');
    press('Any (2)');
    await settle();
    expect(chosen).toEqual({ accountIds: ['mc'] });
    expect(screen.getByRole('checkbox', { name: 'Visa' })).not.toBeChecked();
  });

  it('takes institutions whose names are not known off together, without the one beside them', async () => {
    render(
      <Report
        initial={{
          accountIds: [],
          facets: { status: '', institutionIds: ['td', 'gone', 'gone too'], accountTypes: [], taxAdvantaged: '' },
        }}
      />,
    );
    await open();
    press(/^Filter \(/);
    press(/^Institution/);
    press('Unknown');
    await settle();
    expect(chosen.facets?.institutionIds).toEqual(['td']);
  });

  it('keeps the ticks when the last criterion over them goes', async () => {
    render(<Report />);
    await byType('Credit Card');
    tick('Visa');
    expect(listed()).toEqual(['Visa', 'Mastercard']);
    press('Credit Card');
    expect(listed()).toHaveLength(4);
    expect(trigger()).toHaveTextContent('Mastercard');
    await settle();
    expect(chosen).toEqual({ accountIds: ['mc'] });
  });

  it('names no saved filter over criteria kept from before it was saved', async () => {
    api.getAll.mockResolvedValue([saved('f1', 'My cards', { accountTypes: ['CREDIT_CARD'] })]);
    render(
      <Report
        initial={{
          accountIds: ['visa', 'mc'],
          facets: { status: '', institutionIds: [], accountTypes: ['CREDIT_CARD'], taxAdvantaged: '' },
        }}
      />,
    );
    await open();
    expect(await screen.findByRole('button', { name: /My cards/ })).toHaveAttribute('aria-pressed', 'false');
    expect(trigger()).toHaveTextContent('Credit Card');
    expect(screen.queryByText('Saved as My cards')).not.toBeInTheDocument();
  });

  it('claims none of the saved filters that say what the criteria do, until one is pressed', async () => {
    api.getAll.mockResolvedValue([
      saved('f1', 'My cards', { accountTypes: ['CREDIT_CARD'] }),
      saved('f2', 'Plastic', { accountTypes: ['CREDIT_CARD'] }),
    ]);
    render(<Report />);
    await byType('Credit Card');
    expect(screen.queryByText(/^Saved as/)).not.toBeInTheDocument();
    press('Filter (1)');
    fireEvent.click(screen.getByRole('button', { name: /Plastic/ }));
    expect(screen.getByText('Saved as Plastic')).toBeInTheDocument();
  });

  it('leaves alone what was chosen while a delete was on its way', async () => {
    api.getAll.mockResolvedValue([saved('f1', 'My cards', { accountTypes: ['CREDIT_CARD'] })]);
    let answer = () => {};
    api.delete.mockReturnValue(new Promise<void>((resolve) => (answer = resolve)));
    render(<Report initial={{ accountIds: ['visa', 'mc'], filterId: 'f1' }} />);
    await open();
    await waitFor(() => expect(trigger()).toHaveTextContent('My cards'));
    await deleteFilter();
    press('Clear');
    tick('Rainy Day');
    await act(async () => answer());
    await settle();
    expect(trigger()).toHaveTextContent('Rainy Day');
    expect(chosen).toEqual({ accountIds: ['sav'] });
  });

  it('keeps the keyboard on Delete while the filter is being deleted', async () => {
    api.getAll.mockResolvedValue([saved('f1', 'My cards', { accountTypes: ['CREDIT_CARD'] })]);
    api.delete.mockReturnValue(new Promise<void>(() => {}));
    render(<Report initial={{ accountIds: ['visa', 'mc'], filterId: 'f1' }} />);
    await open();
    await waitFor(() => expect(trigger()).toHaveTextContent('My cards'));
    await deleteFilter();
    const button = screen.getByRole('button', { name: 'Delete' });
    expect(button).toBeEnabled();
    expect(button).toHaveAttribute('aria-disabled', 'true');
    press('Delete');
    expect(screen.queryByRole('dialog', { name: 'Delete Account Filter' })).not.toBeInTheDocument();
  });

  it('finds a saved filter by the text typed', async () => {
    api.getAll.mockResolvedValue([
      saved('f1', 'My cards', { accountTypes: ['CREDIT_CARD'] }),
      saved('f2', 'Rainy money', { accountTypes: ['SAVINGS'] }),
    ]);
    render(<Report />);
    await open();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'rainy' } });
    expect(screen.getByRole('button', { name: /Rainy money/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /My cards/ })).not.toBeInTheDocument();
    expect(listed()).toEqual(['Rainy Day']);
  });

  it('saves the criteria under a name typed in place', async () => {
    api.create.mockImplementation(async (row: Omit<SavedFilter, 'id'>) => ({ id: 'new', ...row }));
    render(<Report />);
    await byType('Credit Card');
    press('Save as account filter');
    const name = screen.getByRole('textbox', { name: 'Name' });
    expect(name).toHaveFocus();
    fireEvent.change(name, { target: { value: 'My cards' } });
    api.getAll.mockResolvedValue([saved('new', 'My cards', { accountTypes: ['CREDIT_CARD'] })]);
    await act(async () => press('Save'));
    expect(api.create).toHaveBeenCalledWith(
      expect.objectContaining({ surface: 'accounts', name: 'My cards', filters: { accountTypes: ['CREDIT_CARD'] } }),
    );
    expect(screen.getByText('Saved as My cards')).toBeInTheDocument();
    expect(trigger()).toHaveTextContent('My cards');
  });

  it('offers to save ticks only from the second account', async () => {
    render(<Report />);
    await open();
    tick('Visa');
    expect(screen.queryByRole('button', { name: 'Save as account filter' })).not.toBeInTheDocument();
    tick('Rainy Day');
    expect(screen.getByRole('button', { name: 'Save as account filter' })).toBeInTheDocument();
  });

  it('keeps the filter and the last choice when the last tick goes', async () => {
    render(<Report />);
    await byType('Savings');
    await settle();
    expect(asked).toEqual(['sav']);

    tick('Rainy Day');
    await settle();
    expect(screen.getByRole('checkbox', { name: 'Rainy Day' })).not.toBeChecked();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Nothing is ticked. The last choice stays until you tick an account.',
    );
    expect(screen.getByRole('button', { name: 'Type: Savings' })).toBeInTheDocument();
    expect(trigger()).toHaveTextContent('Savings');
    expect(asked).toEqual(['sav']);
    expect(chosen.facets?.accountTypes).toEqual(['SAVINGS']);
    expect(screen.queryByRole('button', { name: 'Save as account filter' })).not.toBeInTheDocument();

    tick('Rainy Day');
    expect(screen.getByText('Every match, and new ones as you open them')).toBeInTheDocument();
  });

  it('moves from one match to another without passing through every account', async () => {
    render(<Report />);
    await byType('Credit Card');
    tick('Visa');
    tick('Mastercard');
    await settle();
    expect(asked).toEqual(['mc']);
    tick('Visa');
    await settle();
    expect(asked).toEqual(['visa']);
    expect(listed()).toEqual(['Visa', 'Mastercard']);
  });

  it('keeps the last choice when a saved list of accounts is unticked, and gives the list back when it is pressed', async () => {
    api.getAll.mockResolvedValue([saved('f1', 'My two', { accountIds: ['visa', 'mc'] })]);
    render(<Report />);
    await open();
    press(/^My two/);
    await settle();
    tick('Visa');
    tick('Mastercard');
    await settle();
    expect(asked).toEqual(['mc']);
    expect(screen.getByRole('status')).toHaveTextContent('Nothing is ticked.');

    press(/^My two/);
    await settle();
    expect([...asked].sort()).toEqual(['mc', 'visa']);
  });

  it('puts the filter in force back when it is pressed with nothing ticked', async () => {
    api.getAll.mockResolvedValue([saved('f1', 'Rainy money', { accountTypes: ['SAVINGS'] })]);
    render(<Report />);
    await open();
    press(/^Rainy money/);
    tick('Rainy Day');
    press(/^Rainy money/);
    await settle();
    expect(chosen.filterId).toBe('f1');
    expect(screen.getByRole('checkbox', { name: 'Rainy Day' })).toBeChecked();
  });

  it('says that the last choice stands while a search is typed too', async () => {
    render(<Report />);
    await byType('Savings');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'rainy' } });
    tick('Rainy Day');
    expect(screen.getByRole('status')).toHaveTextContent('Nothing is ticked.');
  });

  it('still means every account when the last tick of a plain list goes', async () => {
    render(<Report initial={{ accountIds: ['visa'] }} />);
    await open();
    tick('Visa');
    await settle();
    expect(chosen).toEqual({ accountIds: [] });
    expect(trigger()).toHaveTextContent('All Accounts');
  });

  it('names no accounts on Select All, so the figures are those of All Accounts', async () => {
    render(<Report initial={{ accountIds: ['visa'] }} />);
    await open();
    press('Select all');
    for (const { name } of accounts) expect(screen.getByRole('checkbox', { name })).toBeChecked();
    expect(screen.getByRole('status')).toHaveTextContent('Every account, and new ones as you open them');
    expect(trigger()).toHaveAccessibleName('Filter by account: All Accounts');
    await settle();
    expect(chosen).toEqual({ accountIds: [] });

    tick('Visa');
    await settle();
    expect([...asked].sort()).toEqual(['chq', 'mc', 'sav']);

    tick('Visa');
    await settle();
    expect(chosen).toEqual({ accountIds: [] });
  });

  it('opens with every box ticked again after Select All, and none after Clear', async () => {
    render(<Report />);
    await open();
    press('Select all');
    await settle();
    await open();
    expect(screen.queryByRole('checkbox', { name: 'Visa' })).not.toBeInTheDocument();
    await open();
    expect(screen.getByRole('checkbox', { name: 'Visa' })).toBeChecked();
    press('Clear');
    expect(screen.getByRole('checkbox', { name: 'Visa' })).not.toBeChecked();
  });

  it('ticks only what is found when Select All follows a search', async () => {
    render(<Report />);
    await open();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'visa' } });
    press('Select all');
    await settle();
    expect(chosen).toEqual({ accountIds: ['visa'] });
  });

  it('ticks each account on Select All where no choice is only some of them', async () => {
    render(<Report partialDefault />);
    await open();
    press('Select all');
    await settle();
    expect([...chosen.accountIds].sort()).toEqual(['chq', 'mc', 'sav', 'visa']);
  });

  it('finds an account the filter leaves out, and says that it is outside', async () => {
    render(<Report />);
    await byType('Credit Card');
    expect(screen.queryByText('Not in this filter')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'rainy' } });
    expect(screen.getByText('Not in this filter')).toBeInTheDocument();
    expect(listed()).toEqual(['Rainy Day']);
    tick('Rainy Day');
    await settle();
    expect([...asked].sort()).toEqual(['mc', 'sav', 'visa']);
  });

  it('says so when none of the accounts has an institution', async () => {
    const all = [...accounts, account('car', 'Car', { accountType: 'ASSET', institutionId: null })];
    render(<Report all={all} />);
    await byType('Asset');
    press('Institution');
    expect(screen.getByText('None of these accounts has an institution')).toBeInTheDocument();
  });

  it('asks before a saved filter is deleted, and stays open behind the question', async () => {
    api.getAll.mockResolvedValue([saved('f1', 'My cards', { accountTypes: ['CREDIT_CARD'] })]);
    render(<Report initial={{ accountIds: ['visa', 'mc'], filterId: 'f1' }} />);
    await open();
    await waitFor(() => expect(trigger()).toHaveTextContent('My cards'));
    press('Delete');
    const question = () => screen.queryByRole('dialog', { name: 'Delete Account Filter' });
    expect(question()).toHaveTextContent('Delete the account filter "My cards"?');
    expect(api.delete).not.toHaveBeenCalled();

    const cancel = within(question()!).getByRole('button', { name: 'Cancel' });
    fireEvent.mouseDown(cancel);
    expect(screen.getByText('Saved as My cards')).toBeInTheDocument();
    fireEvent.keyDown(cancel, { key: 'Escape' });
    expect(question()).not.toBeInTheDocument();
    expect(screen.getByText('Saved as My cards')).toBeInTheDocument();
    expect(api.delete).not.toHaveBeenCalled();
  });

  it('keeps the same accounts when the filter in force is deleted', async () => {
    api.getAll.mockResolvedValue([saved('f1', 'My cards', { accountTypes: ['CREDIT_CARD'] })]);
    api.delete.mockResolvedValue(undefined);
    render(<Report initial={{ accountIds: ['visa', 'mc'], filterId: 'f1' }} />);
    await open();
    await waitFor(() => expect(trigger()).toHaveTextContent('My cards'));
    await deleteFilter();
    expect(api.delete).toHaveBeenCalledWith('f1');
    expect(trigger()).toHaveTextContent('Credit Card');
    await settle();
    expect(chosen.filterId).toBeUndefined();
    expect(chosen.facets?.accountTypes).toEqual(['CREDIT_CARD']);
    expect(asked).toEqual(['visa', 'mc']);
  });

  it('still covers no account once a filter none of whose accounts exist is deleted', async () => {
    api.getAll.mockResolvedValue([saved('f1', 'Old bank', { accountIds: ['gone-1', 'gone-2'] })]);
    api.delete.mockResolvedValue(undefined);
    render(<Report initial={{ accountIds: ['gone-1'], filterId: 'f1' }} />);
    await open();
    await waitFor(() => expect(trigger()).toHaveTextContent('Old bank'));
    await deleteFilter();
    await settle();
    expect(trigger()).toHaveTextContent('No accounts');
    expect(asked).toEqual([NO_ACCOUNT_ID]);
  });

  it('shows no saved filters to somebody acting for another person', async () => {
    useAuthStore.setState({ actingAsUserId: 'owner-1' });
    render(<Report />);
    await byType('Credit Card');
    expect(api.getAll).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Save as account filter' })).not.toBeInTheDocument();
  });

  it('says the saved filters could not be read, and still picks accounts', async () => {
    api.getAll.mockRejectedValue(new Error('offline'));
    render(<Report />);
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent('Your saved filters could not be loaded.');
    tick('Visa');
    expect(trigger()).toHaveTextContent('Visa');
  });

  describe('in a place that keeps a plain list', () => {
    it('ticks what matches now, says so, and tells the form at once', async () => {
      render(<Form />);
      await byType('Credit Card');
      expect(asked).toEqual(['visa', 'mc']);
      expect(
        screen.getByText('The matches as of now. An account you open later is not added.'),
      ).toBeInTheDocument();
      expect(trigger()).toHaveTextContent('2 selected');
    });

    it('ticks the accounts of a saved filter, and will not use one that matches none', async () => {
      api.getAll.mockResolvedValue([
        saved('f1', 'My cards', { accountTypes: ['CREDIT_CARD'] }),
        saved('f2', 'Loans', { accountTypes: ['LOAN'] }),
      ]);
      render(<Form />);
      await open();
      expect(screen.getByRole('button', { name: /Loans/ })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: /My cards/ }));
      expect(asked).toEqual(['visa', 'mc']);
      expect(screen.getByText('Saved as My cards')).toBeInTheDocument();
    });

    it('clears the ticks that stayed when the criteria match no account', async () => {
      render(<Form />);
      await byType('Credit Card');
      press('Savings');
      press('Institution');
      press('TD');
      press(/^Type/);
      press('Credit Card');
      expect(screen.getByText('No account matches')).toBeInTheDocument();
      expect(asked).toEqual(['visa']);
      press('Clear');
      expect(asked).toEqual([]);
      expect(listed()).toHaveLength(4);
    });

    it('names and deletes the saved filter that was pressed, not another with the same accounts', async () => {
      api.getAll.mockResolvedValue([
        saved('f1', 'My cards', { accountTypes: ['CREDIT_CARD'] }),
        saved('f2', 'Plastic', { accountIds: ['visa', 'mc'] }),
      ]);
      api.delete.mockResolvedValue(undefined);
      render(<Form />);
      await open();
      tick('Visa');
      tick('Mastercard');
      expect(screen.queryByText(/^Saved as/)).not.toBeInTheDocument();
      press('Clear');
      fireEvent.click(screen.getByRole('button', { name: /Plastic/ }));
      expect(screen.getByText('Saved as Plastic')).toBeInTheDocument();
      await deleteFilter();
      expect(api.delete).toHaveBeenCalledWith('f2');
      expect(asked).toEqual(['visa', 'mc']);
    });

    it('stays as it was ticked when it is saved, where the halves of a pair are apart', async () => {
      const half = (id: string, name: string, accountSubType: string, linkedAccountId: string) =>
        account(id, name, { accountType: 'INVESTMENT', accountSubType, linkedAccountId } as Partial<Account>);
      const all = [
        ...accounts,
        half('tfsa-b', 'TFSA - Brokerage', 'INVESTMENT_BROKERAGE', 'tfsa-c'),
        half('tfsa-c', 'TFSA - Cash', 'INVESTMENT_CASH', 'tfsa-b'),
      ];
      api.create.mockImplementation(async (row: Omit<SavedFilter, 'id'>) => ({ id: 'new', ...row }));
      render(<Form all={all} mode="ledgers" />);
      await open();
      const boxes = () => screen.getAllByRole('checkbox', { name: /TFSA/ });
      fireEvent.click(boxes()[0]);
      tick('Visa');
      const before = [...asked];
      expect(before).toHaveLength(2);
      press('Save as account filter');
      fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Mine' } });
      await act(async () => press('Save'));
      expect(api.create.mock.calls[0][0].filters.accountIds.toSorted()).toEqual(before.toSorted());
      expect(asked).toEqual(before);
      expect(screen.getByText('Saved as Mine')).toBeInTheDocument();
      expect(boxes().filter((box) => (box as HTMLInputElement).checked)).toHaveLength(1);
    });

    it('does not take criteria for a saved filter that ticks the same accounts', async () => {
      api.getAll.mockResolvedValue([
        saved('f1', 'Open cards', { accountTypes: ['CREDIT_CARD'], accountStatus: 'active' }),
      ]);
      render(<Form />);
      await byType('Credit Card');
      expect(asked).toEqual(['visa', 'mc']);
      expect(screen.getByRole('button', { name: 'Save as account filter' })).toBeInTheDocument();
      expect(screen.queryByText('Saved as Open cards')).not.toBeInTheDocument();
    });
  });

  describe('in a dialog', () => {
    const onClose = vi.fn();
    const inDialog = async () => {
      render(
        <Modal isOpen onClose={onClose} title="Settings">
          <Report />
        </Modal>,
      );
      await open();
      tick('Visa');
      tick('Rainy Day');
    };

    it('takes Escape for the name first, then for itself, and never for the dialog', async () => {
      await inDialog();
      press('Save as account filter');
      const escape = () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      escape();
      expect(screen.queryByRole('textbox', { name: 'Name' })).not.toBeInTheDocument();
      expect(screen.getByRole('checkbox', { name: 'Visa' })).toBeInTheDocument();
      escape();
      expect(screen.queryByRole('checkbox', { name: 'Visa' })).not.toBeInTheDocument();
      expect(trigger()).toHaveFocus();
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    });

    it('takes Escape after a control that went as it was pressed', async () => {
      await inDialog();
      press('Filter');
      press('Type');
      press('Credit Card');
      const others = screen.getByRole('button', { name: /^Show the other/ });
      others.focus();
      fireEvent.click(others);
      expect(others).not.toBeInTheDocument();
      const popup = screen.getByRole('dialog', { name: 'Filter by account' });
      expect(popup).toHaveFocus();
      // Back from the list itself is its last control, not the page.
      fireEvent.keyDown(popup, { key: 'Tab', shiftKey: true });
      expect(popup).toContainElement(document.activeElement as HTMLElement);
      expect(popup).not.toHaveFocus();
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect(popup).not.toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('keeps Tab among its own controls', async () => {
      await inDialog();
      const popup = screen.getByRole('dialog', { name: 'Filter by account' });
      const filter = within(popup).getByRole('button', { name: 'Filter' });
      filter.focus();
      // Moving on from here is the browser's own; the dialog around must not take it.
      expect(fireEvent.keyDown(filter, { key: 'Tab' })).toBe(true);
      expect(filter).toHaveFocus();
      const last = within(popup).getByRole('button', { name: 'Save as account filter' });
      last.focus();
      fireEvent.keyDown(last, { key: 'Tab' });
      expect(popup).toContainElement(document.activeElement as HTMLElement);
    });
  });

  it('counts no accounts for a saved filter until there are accounts to count', async () => {
    api.getAll.mockResolvedValue([saved('f1', 'My cards', { accountTypes: ['CREDIT_CARD'] })]);
    render(<Report all={[]} />);
    await open();
    expect(screen.getByRole('button', { name: 'My cards' })).toBeInTheDocument();
  });
});
