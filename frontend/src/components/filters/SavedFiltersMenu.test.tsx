import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@/test/render';
import { savedFiltersApi, type SavedFilter, type SavedFilterValues } from '@/lib/saved-filters';
import { useAuthStore } from '@/store/authStore';
import { FilterBar } from './FilterBar';

vi.mock('@/lib/saved-filters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/saved-filters')>()),
  savedFiltersApi: { getAll: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
}));

const api = vi.mocked(savedFiltersApi);

const row = (id: string, name: string, filters: SavedFilterValues): SavedFilter => ({
  id,
  surface: 'transactions',
  name,
  filters,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});
const GROCERIES = row('g', 'Groceries', { categoryIds: ['food'], timePeriod: 'last_month' });
const TRAVEL = row('t', 'Travel', { tagIds: ['rome'] });

function Host({ initial = {}, onApply }: { initial?: SavedFilterValues; onApply?: (v: SavedFilterValues) => void }) {
  const [current, setCurrent] = useState(initial);
  return (
    <FilterBar
      filters={[]}
      canClear={false}
      onClearAll={() => {}}
      canUndo={false}
      onUndo={() => {}}
      saved={{
        surface: 'transactions',
        current,
        describe: (values) => Object.keys(values).join(' and '),
        onApply: (values) => {
          onApply?.(values);
          setCurrent(values);
        },
      }}
    />
  );
}

const trigger = () => screen.getByRole('button', { name: 'Saved filters' });
const menu = () => within(screen.getByRole('dialog', { name: 'Saved filters' }));
async function open(props: Parameters<typeof Host>[0] = {}) {
  render(<Host {...props} />);
  await act(async () => fireEvent.click(trigger()));
}
const click = (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(menu().getByRole('button', { name }));
  });
const type = (value: string) =>
  fireEvent.change(menu().getByRole('textbox', { name: 'Name' }), { target: { value } });

describe('SavedFiltersMenu', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getAll.mockResolvedValue([GROCERIES, TRAVEL]);
    useAuthStore.setState({ actingAsUserId: null });
  });

  it('asks for the list only once it is opened', async () => {
    render(<Host />);
    expect(api.getAll).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(trigger()));
    expect(api.getAll).toHaveBeenCalledWith('transactions');
  });

  it('says each saved filter in words, and puts one in force in one click', async () => {
    const onApply = vi.fn();
    await open({ onApply });
    expect(menu().getByText('categoryIds and timePeriod')).toBeInTheDocument();

    await click(/^Groceries/);
    expect(onApply).toHaveBeenCalledWith(GROCERIES.filters);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger()).toHaveFocus();
  });

  it('marks the one in force, whatever order its lists are in, and does not offer to save it again', async () => {
    api.getAll.mockResolvedValue([row('g', 'Both', { payeeIds: ['a', 'b'] }), TRAVEL]);
    await open({ initial: { payeeIds: ['b', 'a'] } });
    expect(menu().getByRole('button', { name: /^Both/ })).toHaveAttribute('aria-current', 'true');
    expect(menu().getByRole('button', { name: /^Travel/ })).not.toHaveAttribute('aria-current');
    expect(menu().queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('saves the filters on now under a name', async () => {
    api.create.mockResolvedValue(row('n', 'Fuel', { payeeIds: ['a'] }));
    await open({ initial: { payeeIds: ['a'] } });
    expect(menu().getByRole('button', { name: 'Save' })).toBeDisabled();
    type('  Fuel ');
    await click('Save');
    expect(api.create).toHaveBeenCalledWith({
      surface: 'transactions',
      name: 'Fuel',
      filters: { payeeIds: ['a'] },
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('offers to replace the one whose name is typed, in any case', async () => {
    api.update.mockResolvedValue(GROCERIES);
    await open({ initial: { payeeIds: ['a'] } });
    type('groceries');
    await click('Replace');
    expect(api.update).toHaveBeenCalledWith('g', { filters: { payeeIds: ['a'] } });
    expect(api.create).not.toHaveBeenCalled();
  });

  it('keeps the menu and the name when saving fails, and says why', async () => {
    api.create.mockRejectedValue(new Error('offline'));
    await open({ initial: { payeeIds: ['a'] } });
    type('Fuel');
    await click('Save');
    expect(menu().getByRole('textbox', { name: 'Name' })).toHaveValue('Fuel');
    expect(menu().getByText('offline')).toBeInTheDocument();
  });

  it('renames one', async () => {
    api.update.mockResolvedValue({ ...TRAVEL, name: 'Rome' });
    await open();
    await click('Rename or delete Travel');
    type('Rome');
    await click('Rename');
    expect(api.update).toHaveBeenCalledWith('t', { name: 'Rome' });
    expect(menu().getByRole('button', { name: /^Rome/ })).toBeInTheDocument();
  });

  it('deletes one and stays open on the rest', async () => {
    api.delete.mockResolvedValue(undefined);
    await open();
    await click('Rename or delete Travel');
    await click('Delete');
    expect(api.delete).toHaveBeenCalledWith('t');
    expect(menu().queryByText('Travel')).not.toBeInTheDocument();
    expect(menu().getByRole('button', { name: /^Groceries/ })).toBeInTheDocument();
  });

  it('says how to make the first one', async () => {
    api.getAll.mockResolvedValue([]);
    await open();
    expect(menu().getByText(/Set the filters you want, then save them here/)).toBeInTheDocument();
  });

  it('says a failed load is one, never an empty list, and tries again', async () => {
    api.getAll.mockRejectedValueOnce(new Error('offline'));
    await open();
    expect(menu().getByRole('alert')).toBeInTheDocument();
    expect(menu().queryByText(/no saved filters/)).not.toBeInTheDocument();
    await click('Try again');
    await waitFor(() => expect(menu().getByRole('button', { name: /^Groceries/ })).toBeInTheDocument());
  });

  it('is not offered to somebody acting for the owner', () => {
    useAuthStore.setState({ actingAsUserId: 'owner' });
    render(<Host />);
    expect(screen.queryByRole('button', { name: 'Saved filters' })).not.toBeInTheDocument();
  });
});
