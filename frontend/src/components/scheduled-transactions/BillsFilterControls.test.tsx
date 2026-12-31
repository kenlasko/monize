import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@/test/render';
import { EMPTY_BILLS_FILTERS, type BillsFilterState, type BillsTypeFilter } from '@/lib/bills-filters';
import { savedFiltersApi, type SavedFilter } from '@/lib/saved-filters';
import { useAccountFiltersStore } from '@/store/accountFiltersStore';
import { useFilterPanelStore } from '@/store/filterPanelStore';
import { offerAccounts } from '@/lib/account-choice';
import type { Account } from '@/types/account';
import type { Category } from '@/types/category';
import type { Institution } from '@/types/institution';
import { BillsFilterControls } from './BillsFilterControls';

vi.mock('@/lib/saved-filters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/saved-filters')>()),
  savedFiltersApi: { getAll: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
}));

const INSTITUTIONS = [
  { id: 'td', name: 'TD' },
  { id: 'rbc', name: 'RBC' },
] as Institution[];
const ACCOUNTS = [
  { id: 'everyday', name: 'Everyday', accountType: 'CHEQUING', isClosed: false, institutionId: 'td' },
  { id: 'card', name: 'Travel card', accountType: 'CREDIT_CARD', isClosed: false, institutionId: 'td' },
  { id: 'b', name: 'TFSA', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', linkedAccountId: 'c', isClosed: false },
  { id: 'c', name: 'TFSA', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_CASH', linkedAccountId: 'b', isClosed: false },
  { id: 'old', name: 'Travel card', accountType: 'CREDIT_CARD', isClosed: true },
  // No schedule is on this one.
  { id: 'house', name: 'House fund', accountType: 'SAVINGS', isClosed: false, institutionId: null },
] as unknown as Account[];
const PAYEES = [
  { id: 'hydro', name: 'Hydro One' },
  { id: 'bell', name: 'Bell' },
];
const CATEGORIES = [
  { id: 'bills', name: 'Bills', parentId: null },
  { id: 'power', name: 'Power', parentId: 'bills' },
  // No schedule has these.
  { id: 'water', name: 'Water', parentId: 'bills' },
  { id: 'hobby', name: 'Hobby', parentId: null },
] as unknown as Category[];

let filters: BillsFilterState;
const OFFERED = offerAccounts(ACCOUNTS, 'schedules', undefined, (name) => name);
const SCHEDULED = new Set(['everyday', 'card', 'old']);
const SCHEDULED_CATEGORIES = new Set(['bills', 'power']);
let typeCounts: Record<BillsTypeFilter, number>;
let institutions: Institution[] | null | undefined;
function Host({ initial }: { initial: Partial<BillsFilterState> }) {
  const [value, setValue] = useState({ ...EMPTY_BILLS_FILTERS, ...initial });
  return (
    <BillsFilterControls
      value={value}
      onChange={(next) => {
        filters = next;
        setValue(next);
      }}
      typeCounts={typeCounts}
      offered={OFFERED}
      scheduledAccounts={SCHEDULED}
      scheduledCategories={SCHEDULED_CATEGORIES}
      institutions={institutions}
      payees={PAYEES}
      categories={CATEGORIES}
      matching={3}
    />
  );
}
const show = (initial: Partial<BillsFilterState> = {}) => {
  filters = { ...EMPTY_BILLS_FILTERS, ...initial };
  render(<Host initial={initial} />);
};
const chips = () => {
  const list = screen.queryByRole('list', { name: /filters? applied/ });
  return list ? Array.from(list.children, (chip) => chip.textContent) : [];
};
const panel = () => within(screen.getByRole('region', { name: 'Filters' }));

describe('BillsFilterControls', () => {
  beforeEach(() => {
    useFilterPanelStore.setState({ open: false, sections: [] });
    // Read once a filter is on; a test that needs the answer gives one.
    vi.mocked(savedFiltersApi.getAll).mockReturnValue(new Promise(() => {}));
    useAccountFiltersStore.getState().clear();
    institutions = INSTITUTIONS;
    typeCounts = { all: 6, bills: 3, deposits: 1, transfers: 2 };
  });

  it('says every filter in words, one chip each', () => {
    show({ type: 'deposits', payeeIds: ['hydro', 'bell'], accountIds: ['card'], categoryIds: ['power'] });
    expect(chips()).toEqual([
      'Schedule type: Deposits',
      'Accounts: Travel card',
      'Category: Bills: Power',
      'Payee: Hydro One +1',
    ]);
  });

  it('counts a payee whose last schedule is gone, so the filter is never out of sight', () => {
    show({ payeeIds: ['gone'] });
    expect(chips()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Remove the Payee filter' }));
    expect(filters).toEqual(EMPTY_BILLS_FILTERS);
  });

  it('offers each type with how many schedules it has', async () => {
    useFilterPanelStore.setState({ open: true, sections: ['type'] });
    show();
    const group = within(panel().getByRole('group', { name: 'Schedule type' }));
    expect(group.getByRole('button', { name: 'All (6)' })).toHaveAttribute('aria-pressed', 'true');
    // The panel then asks whether these filters are saved already.
    await act(async () => fireEvent.click(group.getByRole('button', { name: 'Bills (3)' })));
    expect(filters.type).toBe('bills');
    await act(async () => fireEvent.click(group.getByRole('button', { name: 'Transfers (2)' })));
    expect(filters.type).toBe('transfers');
    expect(chips()).toEqual(['Schedule type: Transfers']);
  });

  it('offers no type without a schedule, unless it is the one set', async () => {
    typeCounts = { all: 1, bills: 1, deposits: 0, transfers: 0 };
    useFilterPanelStore.setState({ open: true, sections: ['type'] });
    await act(async () => show({ type: 'deposits' }));
    const group = within(panel().getByRole('group', { name: 'Schedule type' }));
    expect(group.getAllByRole('button').map((b) => b.textContent)).toEqual(['All (1)', 'Bills (1)', 'Deposits (0)']);
  });

  it('offers only categories a schedule uses', () => {
    useFilterPanelStore.setState({ open: true, sections: ['category'] });
    show();
    expect(panel().getByRole('checkbox', { name: /Power/ })).toBeInTheDocument();
    expect(panel().queryByRole('checkbox', { name: /Hobby/ })).not.toBeInTheDocument();
    const box = screen.getByRole('combobox', { name: 'Search' });
    fireEvent.change(box, { target: { value: 'hobby' } });
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
  });

  it('keeps a ticked category in the list though no schedule has it any more', async () => {
    useFilterPanelStore.setState({ open: true, sections: ['category'] });
    await act(async () => show({ categoryIds: ['hobby'] }));
    expect(panel().getByRole('checkbox', { name: /Hobby/ })).toBeChecked();
  });

  it('brings every category under a ticked parent, though it lists only those in use', async () => {
    useFilterPanelStore.setState({ open: true, sections: ['category'] });
    show();
    const tick = (name: RegExp) =>
      act(async () => {
        fireEvent.click(panel().getByRole('checkbox', { name }));
      });
    await tick(/^Bills/);
    // A bill added to Water later is still under a saved Bills filter.
    expect(filters.categoryIds).toEqual(['bills', 'power', 'water']);
    expect(panel().queryByRole('checkbox', { name: /Water/ })).not.toBeInTheDocument();
    expect(chips()).toEqual(['Category: Bills +1']);
    await tick(/^Bills/);
    expect(filters.categoryIds).toEqual([]);
  });

  it('suggests an account by its name, not by the word that says it is closed', () => {
    show();
    const box = screen.getByRole('combobox', { name: 'Search' });
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'closed' } });
    expect(screen.queryByRole('option', { name: /Travel card/ })).not.toBeInTheDocument();
    fireEvent.change(box, { target: { value: 'travel' } });
    expect(screen.getByRole('option', { name: /Travel card \(Closed\)/ })).toBeInTheDocument();
  });

  it('suggests only accounts that a schedule is on', () => {
    show();
    const box = screen.getByRole('combobox', { name: 'Search' });
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'house' } });
    expect(screen.queryByRole('option', { name: /House fund/ })).not.toBeInTheDocument();
    fireEvent.change(box, { target: { value: 'travel' } });
    expect(screen.getAllByRole('option', { name: /Travel card/ })).toHaveLength(2);
  });

  it('turns typed words into the filter they name, and adds to the ones on', () => {
    show({ payeeIds: ['bell'] });
    const box = screen.getByRole('combobox', { name: 'Search' });
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'hydro' } });
    fireEvent.click(screen.getByRole('option', { name: /Hydro One/ }));
    expect(filters.payeeIds).toEqual(['bell', 'hydro']);
    expect(box).toHaveValue('');
  });

  it('ticks what is under a category named by typing, as the panel does', () => {
    show();
    const box = screen.getByRole('combobox', { name: 'Search' });
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'bills' } });
    fireEvent.click(screen.getByRole('option', { name: /^Bills\s*Category/ }));
    // This list is filtered here, so the parent alone would hide its children's.
    expect(filters.categoryIds).toEqual(['bills', 'power', 'water']);
  });

  describe('the account section', () => {
    const press = (name: string | RegExp) =>
      act(async () => {
        fireEvent.click(panel().getByRole('button', { name }));
      });
    const showAccounts = async (initial: Partial<BillsFilterState> = {}) => {
      useFilterPanelStore.setState({ open: true, sections: ['accounts'] });
      await act(async () => show(initial));
    };
    const offer = (row: Partial<SavedFilter>) =>
      vi.mocked(savedFiltersApi.getAll).mockImplementation(async (surface) =>
        surface === 'accounts' ? [{ id: 'f1', surface, createdAt: '', updatedAt: '', ...row } as SavedFilter] : [],
      );

    it('narrows by institution, type and status, and says so in one chip', async () => {
      await showAccounts();
      await press(/^Institution/);
      await press(/^Account type/);
      // Only the institutions some account is with.
      expect(panel().queryByRole('button', { name: 'RBC' })).not.toBeInTheDocument();
      await press('TD');
      await press('Credit Card');
      await press('Active (1)');
      expect(filters).toEqual({
        ...EMPTY_BILLS_FILTERS,
        institutionIds: ['td'],
        accountTypes: ['CREDIT_CARD'],
        accountStatus: 'active',
      });
      expect(panel().getByText('1 account included')).toBeInTheDocument();
      expect(chips()).toEqual(['Accounts: Active, TD, Credit Card']);

      fireEvent.click(screen.getByRole('button', { name: 'Remove the Accounts filter' }));
      expect(filters).toEqual(EMPTY_BILLS_FILTERS);
    });

    it('puts a saved account filter on beside the other filters, and takes it off', async () => {
      offer({ name: 'My cards', filters: { accountTypes: ['CREDIT_CARD'] } });
      await showAccounts({ payeeIds: ['bell'], accountIds: ['everyday'] });
      await press(/^My cards/);
      expect(filters).toEqual({ ...EMPTY_BILLS_FILTERS, payeeIds: ['bell'], accountTypes: ['CREDIT_CARD'] });
      expect(panel().getByText('Saved as My cards')).toBeInTheDocument();
      await press(/^My cards/);
      expect(filters).toEqual({ ...EMPTY_BILLS_FILTERS, payeeIds: ['bell'] });
    });

    it('names a saved filter only when all of its accounts are ticked, one no schedule is on included', async () => {
      offer({ name: 'Household', filters: { accountIds: ['everyday', 'card', 'house'] } });
      await showAccounts({ accountIds: ['everyday', 'card'] });
      expect(panel().queryByText('Saved as Household')).not.toBeInTheDocument();
      expect(panel().queryByRole('checkbox', { name: /House fund/ })).not.toBeInTheDocument();
      expect(panel().getByRole('button', { name: /^Household/ })).toHaveAttribute('aria-pressed', 'false');

      await press(/^Household/);
      // The one without a schedule yet is kept for the day it has one.
      expect([...filters.accountIds].sort()).toEqual(['card', 'everyday', 'house']);
      expect(panel().getByText('Saved as Household')).toBeInTheDocument();
    });

    it('says when the institutions could not be read', async () => {
      institutions = null;
      await showAccounts();
      expect(panel().getByRole('alert')).toHaveTextContent('Failed to load institutions');
    });

    it('says nothing of institutions that are not read yet, or not for this reader', async () => {
      institutions = undefined;
      await showAccounts({ institutionIds: ['td', 'rbc'] });
      expect(panel().queryByRole('alert')).not.toBeInTheDocument();
      expect(chips()).toEqual(['Accounts: 2 selected']);
      // The ones that are on come off together: no name tells them apart.
      await press('Institution 2 selected');
      expect(panel().queryByRole('button', { name: 'Unknown' })).not.toBeInTheDocument();
      await press('2 selected');
      expect(filters).toEqual(EMPTY_BILLS_FILTERS);
    });

    it('says in the chip that one of the institutions is gone', async () => {
      await showAccounts({ institutionIds: ['td', 'gone'] });
      expect(chips()).toEqual(['Accounts: TD or Unknown']);
    });

    it('tells a closed account from an open one of the same name', async () => {
      await showAccounts();
      const names = panel().getAllByRole('checkbox', { name: /^Travel card/ }).map((box) => box.closest('label')?.textContent);
      expect(new Set(names).size).toBe(2);
      expect(names).toContainEqual(expect.stringMatching(/Closed/));
    });

    it('keeps a deleted institution in the list, so it can be unticked', async () => {
      await showAccounts({ institutionIds: ['gone'] });
      await press(/^Institution/);
      await press('Unknown');
      expect(filters).toEqual(EMPTY_BILLS_FILTERS);
    });

    it('takes the deleted institutions off without the one beside them', async () => {
      await showAccounts({ institutionIds: ['td', 'gone', 'gone too'] });
      await press('Institution TD +2');
      await press('Unknown');
      expect(filters.institutionIds).toEqual(['td']);
    });

    it('keeps the deleted institutions while another one is taken off', async () => {
      await showAccounts({ institutionIds: ['td', 'gone'] });
      await press(/^Institution/);
      await press('TD');
      expect(filters.institutionIds).toEqual(['gone']);
    });

    it('takes a status alone for a filter of this page, on and changed', async () => {
      offer({ name: 'Open ones', filters: { accountStatus: 'active' } });
      await showAccounts({ accountStatus: 'active' });
      expect(panel().getByRole('button', { name: /^Open ones/ })).toHaveAttribute('aria-pressed', 'true');
      await press(/^Open ones/);
      expect(filters).toEqual(EMPTY_BILLS_FILTERS);
    });
  });

  it('knows a saved filter is on though it names the other half of an investment pair', async () => {
    vi.mocked(savedFiltersApi.getAll).mockResolvedValue([
      { id: 's', surface: 'bills', name: 'My TFSA', filters: { accountIds: ['b'] }, createdAt: '', updatedAt: '' },
    ]);
    show();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Saved filters/ })));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /^My TFSA/ })));
    expect(filters.accountIds).toEqual(['c']);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Saved filters/ })));
    expect(screen.getByRole('button', { name: /^My TFSA/ })).toHaveAttribute('aria-current', 'true');
    expect(screen.queryByRole('button', { name: 'Save these filters' })).not.toBeInTheDocument();
  });

  it('brings a saved filter back in place of the filters on', async () => {
    vi.mocked(savedFiltersApi.getAll).mockResolvedValue([
      {
        id: 's',
        surface: 'bills',
        name: 'Power bills',
        filters: { type: 'bills', categoryIds: ['power'] },
        createdAt: '',
        updatedAt: '',
      },
    ]);
    show({ payeeIds: ['bell'], search: 'x' });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Saved filters/ })));
    const saved = screen.getByRole('button', { name: /^Power bills/ });
    expect(saved).toHaveTextContent('Schedule type: Bills; Category: Bills: Power');
    fireEvent.click(saved);
    expect(filters).toEqual({ ...EMPTY_BILLS_FILTERS, type: 'bills', categoryIds: ['power'] });
    expect(screen.getByRole('combobox', { name: 'Search' })).toHaveValue('');
  });
});
