import { beforeEach, describe, expect, it, vi } from 'vitest';
import toast from 'react-hot-toast';
import { act, fireEvent, render, screen, within } from '@/test/render';
import { EntitySwitcher } from '@/components/ui/EntitySwitcher';
import { NO_FACETS } from '@/lib/account-choice';
import type { AccountFacets } from '@/lib/account-scope';
import { savedFiltersApi, type SavedFilter } from '@/lib/saved-filters';
import { useAccountFiltersStore } from '@/store/accountFiltersStore';
import type { Account } from '@/types/account';
import { useAccountSwitcherPanel } from './AccountSwitcherPanel';

vi.mock('@/lib/saved-filters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/saved-filters')>()),
  savedFiltersApi: { getAll: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
}));

const ACCOUNTS = [
  { id: 'visa', name: 'WS Visa', accountType: 'CREDIT_CARD', isClosed: false },
  { id: 'master', name: 'Rogers Mastercard', accountType: 'CREDIT_CARD', isClosed: false },
  { id: 'chequing', name: 'WS Chequing', accountType: 'CHEQUING', isClosed: false },
  ...['Bills', 'Car', 'Gifts', 'House', 'Rainy day', 'Spare', 'Travel'].map((name) => ({
    id: name, name, accountType: 'SAVINGS', isClosed: false,
  })),
  { id: 'old', name: 'Old card', accountType: 'CREDIT_CARD', isClosed: true },
] as unknown as Account[];
const OPEN = ACCOUNTS.filter((account) => !account.isClosed);
const ACTIVE: AccountFacets = { ...NO_FACETS, status: 'active' };
const CARDS = {
  id: 'cards', surface: 'accounts', name: 'My cards', filters: { accountTypes: ['CREDIT_CARD'] }, createdAt: '', updatedAt: '',
} as SavedFilter;

const onSelect = vi.fn();
const onShowMatches = vi.fn();
const onApplySaved = vi.fn();
function Host() {
  const panel = useAccountSwitcherPanel({
    accounts: ACCOUNTS, switchable: OPEN, facets: ACTIVE, onShowMatches, onApplySaved,
  });
  return (
    <EntitySwitcher
      currentId="visa"
      items={OPEN.map(({ id, name }) => ({ id, primary: name }))}
      onSelect={onSelect}
      triggerLabel="Switch account"
      filterPlaceholder="Filter accounts..."
      noMatchesLabel="No match"
      panel={panel}
    />
  );
}
const press = (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
const openMenu = async () => {
  await act(async () => {
    render(<Host />);
  });
  await press('Switch account');
};
const EVERY_OTHER = OPEN.filter(({ id }) => id !== 'visa').map(({ name }) => name);
const search = (value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: 'Filter accounts...' }), { target: { value } });
const rows = () => screen.getAllByRole('menuitem').map((row) => row.textContent);
const pickCards = async () => {
  await press('Filter');
  await press('Type');
  await act(async () => fireEvent.click(screen.getByRole('checkbox', { name: 'Credit Card' })));
};

describe('the account switcher with the picker in it', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(savedFiltersApi.getAll).mockResolvedValue([CARDS]);
    useAccountFiltersStore.getState().clear();
  });

  it('still switches with one click', async () => {
    await openMenu();
    expect(rows()).toEqual(EVERY_OTHER);
    fireEvent.click(screen.getByRole('menuitem', { name: 'WS Chequing' }));
    expect(onSelect).toHaveBeenCalledWith('chequing');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('puts a saved account filter on, over every account it covers', async () => {
    await openMenu();
    await press(/^My cards/);
    expect(onApplySaved).toHaveBeenCalledWith(
      expect.objectContaining({ facets: expect.objectContaining({ accountTypes: ['CREDIT_CARD'] }) }),
      ['visa', 'master', 'old'],
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shortens the list by criteria, the account on screen included, and shows the matches together', async () => {
    await openMenu();
    await pickCards();
    expect(rows()).toEqual(['WS Visa', 'Rogers Mastercard']);
    await press('Show these 2 accounts');
    // The page's own Show Accounts stays with it.
    expect(onShowMatches).toHaveBeenCalledWith({ ...NO_FACETS, status: 'active', accountTypes: ['CREDIT_CARD'] });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('clears the criteria, and forgets them with the menu', async () => {
    await openMenu();
    await pickCards();
    await press('Clear');
    expect(rows()).toEqual(EVERY_OTHER);
    await act(async () => fireEvent.click(screen.getByRole('checkbox', { name: 'Credit Card' })));
    await press('Switch account');
    await press('Switch account');
    expect(rows()).toEqual(EVERY_OTHER);
    expect(screen.getByRole('button', { name: 'Filter' })).toBeInTheDocument();
  });

  it('acts on the accounts on screen: criteria clear the search, and a search hides what covers more', async () => {
    await openMenu();
    search('visa');
    await pickCards();
    expect(rows()).toEqual(['WS Visa', 'Rogers Mastercard']);
    search('visa');
    expect(rows()).toEqual(['WS Visa']);
    expect(screen.queryByRole('button', { name: /^Show these/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save as account filter' })).not.toBeInTheDocument();
  });

  it('keeps a name being typed while the search is used', async () => {
    await openMenu();
    await pickCards();
    await press('Save as account filter');
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'My ca' } });
    search('visa');
    expect(screen.queryByRole('textbox', { name: 'Name' })).not.toBeInTheDocument();
    search('');
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('My ca');
  });

  describe('a save that ends while the reader searches', () => {
    const saveThenSearch = async () => {
      await openMenu();
      await pickCards();
      await press('Save as account filter');
      fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Open cards' } });
      await press('Save');
      search('visa');
    };

    it('leaves the menu and the page alone', async () => {
      let answer: (row: SavedFilter) => void = () => {};
      vi.mocked(savedFiltersApi.create).mockReturnValue(new Promise((resolve) => (answer = resolve)));
      await saveThenSearch();
      await act(async () => answer({ ...CARDS, id: 'mine', name: 'Open cards' }));
      expect(onApplySaved).not.toHaveBeenCalled();
      expect(rows()).toEqual(['WS Visa']);
    });

    it('says when it failed where the reader can see it', async () => {
      let refuse: (cause: Error) => void = () => {};
      vi.mocked(savedFiltersApi.create).mockReturnValue(new Promise((_, reject) => (refuse = reject)));
      const said = vi.spyOn(toast, 'error');
      await saveThenSearch();
      await act(async () => refuse(new Error('offline')));
      expect(said).toHaveBeenCalledTimes(1);
      search('');
      expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Open cards');
    });
  });

  it('finds a saved filter by name without saying nothing matches', async () => {
    await openMenu();
    search('my car');
    expect(screen.getByRole('button', { name: /^My cards/ })).toBeInTheDocument();
    expect(screen.queryByText('No match')).not.toBeInTheDocument();
    search('zzz');
    expect(screen.getByText('No match')).toBeInTheDocument();
  });

  it('names criteria that are saved already in place of saving them twice', async () => {
    vi.mocked(savedFiltersApi.getAll).mockResolvedValue([
      { ...CARDS, filters: { accountTypes: ['CREDIT_CARD'], accountStatus: 'active' } },
    ]);
    await openMenu();
    await pickCards();
    expect(screen.getByText('Saved as My cards')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save as account filter' })).not.toBeInTheDocument();
  });

  it('saves the criteria as an account filter; Escape leaves the naming, not the menu', async () => {
    const mine = { ...CARDS, id: 'mine', name: 'Open cards', filters: { accountTypes: ['CREDIT_CARD'], accountStatus: 'active' } } as SavedFilter;
    vi.mocked(savedFiltersApi.create).mockResolvedValue(mine);
    await openMenu();
    await pickCards();
    await press('Save as account filter');
    const menu = within(screen.getByRole('dialog'));
    fireEvent.keyDown(menu.getByRole('textbox', { name: 'Name' }), { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await press('Save as account filter');
    fireEvent.change(menu.getByRole('textbox', { name: 'Name' }), { target: { value: 'Open cards' } });
    await press('Save');
    expect(savedFiltersApi.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Open cards', filters: { accountTypes: ['CREDIT_CARD'], accountStatus: 'active' } }),
    );
    expect(onApplySaved).toHaveBeenCalledTimes(1);
  });
});
