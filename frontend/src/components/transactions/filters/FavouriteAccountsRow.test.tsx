import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { render } from '@/test/render';
import type { Account } from '@/types/account';
import { FavouriteAccountsRow } from './FavouriteAccountsRow';

vi.mock('@/hooks/useInstitutionLogos', () => ({
  useInstitutionLogos: () => new Map([['north', { id: 'north', name: 'Northern Bank', hasLogo: true }]]),
}));

const account = (id: string, name: string, fields: Partial<Account> = {}) =>
  ({
    id,
    name,
    accountType: 'CHEQUING',
    isFavourite: true,
    favouriteSortOrder: 0,
    institutionId: null,
    icon: null,
    ...fields,
  }) as Account;

const ACCOUNTS = [
  account('visa', 'Visa', { favouriteSortOrder: 2, institutionId: 'north' }),
  account('plain', 'Not starred', { isFavourite: false }),
  account('daily', 'Daily', { favouriteSortOrder: 1, icon: 'landmark' }),
];

async function show(
  selectedIds: string[] = [],
  accounts = ACCOUNTS,
  matchingIds: ReadonlySet<string> = new Set(accounts.map(({ id }) => id)),
) {
  const onSwitchAccount = vi.fn();
  const onShowAll = vi.fn();
  const row = (ids: string[], offered = accounts) => (
    <FavouriteAccountsRow
      accounts={offered}
      matchingIds={matchingIds}
      selectedIds={ids}
      onSwitchAccount={onSwitchAccount}
      onShowAll={onShowAll}
    />
  );
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(row(selectedIds));
  });
  return { onSwitchAccount, onShowAll, select: (ids: string[], offered?: Account[]) => view.rerender(row(ids, offered)) };
}
const pill = (name: string) => screen.getByRole('button', { name });

describe('FavouriteAccountsRow', () => {
  afterEach(() => vi.restoreAllMocks());

  it('offers the starred accounts in the arranged order', async () => {
    await show();
    const row = within(screen.getByRole('group', { name: 'Favourites' }));
    expect(row.getAllByRole('button').map((b) => b.textContent)).toEqual(['Daily', 'Visa']);
  });

  it('is not drawn without a starred account', async () => {
    await show([], [ACCOUNTS[1]]);
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
  });

  it('marks each account with its own icon, else its bank logo, before the name', async () => {
    await show();
    // By name alone: the logo does not add the bank's name to the button.
    const daily = pill('Daily');
    expect(within(daily).getByTestId('account-icon')).toHaveAttribute('data-icon', 'landmark');
    expect(daily.lastElementChild).toHaveTextContent('Daily');
    const logo = pill('Visa').querySelector('img');
    expect(logo).toHaveAttribute('src', expect.stringContaining('north'));
    expect(pill('Visa').firstElementChild).toContainElement(logo);
  });

  it('switches to an account, and back to all of them from the one in force', async () => {
    const { onSwitchAccount, onShowAll } = await show(['visa']);
    expect(pill('Visa')).toHaveAttribute('aria-pressed', 'true');
    expect(pill('Daily')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(pill('Daily'));
    expect(onSwitchAccount).toHaveBeenCalledExactlyOnceWith('daily');
    fireEvent.click(pill('Visa'));
    expect(onShowAll).toHaveBeenCalledOnce();
    expect(onSwitchAccount).toHaveBeenCalledOnce();
  });

  it('keeps a starred account the filters leave out, muted, and drops a closed one', async () => {
    const closed = account('closed', 'Closed', { favouriteSortOrder: 3, isClosed: true });
    const { onSwitchAccount } = await show([], [...ACCOUNTS, closed], new Set(['daily']));
    expect(pill('Visa')).toHaveClass('border-dashed');
    expect(pill('Daily')).not.toHaveClass('border-dashed');
    expect(screen.queryByRole('button', { name: 'Closed' })).not.toBeInTheDocument();
    fireEvent.click(pill('Visa'));
    expect(onSwitchAccount).toHaveBeenCalledExactlyOnceWith('visa');
  });

  it('narrows to the account clicked when several are in force', async () => {
    const { onSwitchAccount, onShowAll } = await show(['visa', 'daily']);
    fireEvent.click(pill('Visa'));
    expect(onSwitchAccount).toHaveBeenCalledExactlyOnceWith('visa');
    expect(onShowAll).not.toHaveBeenCalled();
  });

  it('takes the accent of the colour theme for the account in force', async () => {
    await show(['visa']);
    // The blue ramp is what a palette redefines; a named colour stays itself.
    expect(pill('Visa')).toHaveClass('bg-blue-600', 'text-white');
    expect(pill('Daily')).not.toHaveClass('bg-blue-600');
  });

  it('scrolls the row, not the page, to an account that is out of sight', async () => {
    const { select } = await show();
    const row = screen.getByRole('group', { name: 'Favourites' });
    const rect = (left: number, width: number) => () => ({ left, right: left + width, width }) as DOMRect;
    vi.spyOn(row, 'getBoundingClientRect').mockImplementation(rect(0, 300));
    vi.spyOn(pill('Daily'), 'getBoundingClientRect').mockImplementation(rect(40, 100));
    vi.spyOn(pill('Visa'), 'getBoundingClientRect').mockImplementation(rect(400, 100));
    select(['daily']);
    expect(row.scrollLeft).toBe(0);
    select(['visa']);
    expect(row.scrollLeft).toBe(300);
    // Swiped away since: the same accounts read again leave the row alone.
    row.scrollLeft = 20;
    select(['visa'], [...ACCOUNTS]);
    expect(row.scrollLeft).toBe(20);
  });
});
