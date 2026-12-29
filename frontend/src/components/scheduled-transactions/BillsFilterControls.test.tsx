import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@/test/render';
import { EMPTY_BILLS_FILTERS, type BillsFilterState } from '@/lib/bills-filters';
import { savedFiltersApi } from '@/lib/saved-filters';
import { useFilterPanelStore } from '@/store/filterPanelStore';
import type { Account } from '@/types/account';
import type { Category } from '@/types/category';
import { BillsFilterControls } from './BillsFilterControls';

vi.mock('@/lib/saved-filters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/saved-filters')>()),
  savedFiltersApi: { getAll: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
}));

const ACCOUNTS = [
  { id: 'everyday', name: 'Everyday', accountType: 'CHEQUING' },
  { id: 'card', name: 'Travel card', accountType: 'CREDIT_CARD' },
] as Account[];
const PAYEES = [
  { id: 'hydro', name: 'Hydro One' },
  { id: 'bell', name: 'Bell' },
];
const CATEGORIES = [
  { id: 'bills', name: 'Bills', parentId: null },
  { id: 'power', name: 'Power', parentId: 'bills' },
] as unknown as Category[];

let filters: BillsFilterState;
function Host({ initial }: { initial: Partial<BillsFilterState> }) {
  const [value, setValue] = useState({ ...EMPTY_BILLS_FILTERS, ...initial });
  return (
    <BillsFilterControls
      value={value}
      onChange={(next) => {
        filters = next;
        setValue(next);
      }}
      typeCounts={{ all: 6, bills: 3, deposits: 1 }}
      accounts={ACCOUNTS}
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
    useFilterPanelStore.setState({ open: false, section: null });
    vi.mocked(savedFiltersApi.getAll).mockResolvedValue([]);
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
    useFilterPanelStore.setState({ open: true, section: 'type' });
    show();
    const group = within(panel().getByRole('group', { name: 'Schedule type' }));
    expect(group.getByRole('button', { name: 'All (6)' })).toHaveAttribute('aria-pressed', 'true');
    // The panel then asks whether these filters are saved already.
    await act(async () => fireEvent.click(group.getByRole('button', { name: 'Bills (3)' })));
    expect(filters.type).toBe('bills');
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
    expect(filters.categoryIds).toEqual(['bills', 'power']);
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
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Saved filters' })));
    const saved = screen.getByRole('button', { name: /^Power bills/ });
    expect(saved).toHaveTextContent('Schedule type: Bills; Category: Bills: Power');
    fireEvent.click(saved);
    expect(filters).toEqual({ ...EMPTY_BILLS_FILTERS, type: 'bills', categoryIds: ['power'] });
    expect(screen.getByRole('combobox', { name: 'Search' })).toHaveValue('');
  });
});
