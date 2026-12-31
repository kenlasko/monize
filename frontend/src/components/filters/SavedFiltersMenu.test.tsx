import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AxiosError, type AxiosResponse } from 'axios';
import toast from 'react-hot-toast';
import { act, fireEvent, render, screen, waitFor, within } from '@/test/render';
import { savedFiltersApi, type SavedFilter, type SavedFilterValues } from '@/lib/saved-filters';
import { useAuthStore } from '@/store/authStore';
import { useFilterPanelStore } from '@/store/filterPanelStore';
import { FilterBar } from './FilterBar';
import { FilterPanel } from './FilterPanel';
import { useSavedFilters } from './useSavedFilters';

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

const refusal = (status: number, message: string) =>
  new AxiosError(message, undefined, undefined, undefined, { status, data: { message } } as AxiosResponse);
/** A reply the test sends when it chooses. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Beside the bar, what a reader edits and a link or Back that replaces the filters. */
function Host({ initial = {}, onApply }: { initial?: SavedFilterValues; onApply?: (v: SavedFilterValues) => void }) {
  const [current, setCurrent] = useState(initial);
  const [replacements, setReplacements] = useState(0);
  const saved = useSavedFilters({
    surface: 'transactions',
    current,
    describe: (values) => Object.keys(values).join(' and '),
    onApply: (values) => {
      onApply?.(values);
      setCurrent(values);
    },
    replacements,
  });
  return (
    <>
    <button onClick={() => setCurrent((was) => ({ ...was, search: 'rent' }))}>Edit</button>
    <button onClick={() => setCurrent({})}>Clear</button>
    <button
      onClick={() => {
        setCurrent({ payeeIds: ['elsewhere'] });
        setReplacements((n) => n + 1);
      }}
    >
      Link
    </button>
    <FilterBar
      filters={[]}
      results="14 transactions"
      canClear={false}
      onClearAll={() => {}}
      canUndo={false}
      onUndo={() => {}}
      saved={saved}
    />
    <FilterPanel saved={saved} canClear={false} onClearAll={() => {}} results="14 transactions" doneLabel="Show">
      {null}
    </FilterPanel>
    </>
  );
}
const outside = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });

const trigger = () => screen.getByRole('button', { name: /^Saved filters/ });
const menu = () => within(screen.getByRole('dialog', { name: 'Saved filters' }));
async function open(props: Parameters<typeof Host>[0] = {}) {
  render(<Host {...props} />);
  await act(async () => fireEvent.click(trigger()));
}
const click = (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(menu().getByRole('button', { name }));
  });
/** The question asked before a saved filter goes, in a dialog of its own. */
const confirmDelete = () =>
  act(async () => {
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Delete Saved Filter' })).getByRole('button', { name: 'Delete' }),
    );
  });
const type = (value: string) =>
  fireEvent.change(menu().getByRole('textbox', { name: 'Name' }), { target: { value } });

describe('SavedFiltersMenu', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getAll.mockResolvedValue([GROCERIES, TRAVEL]);
    useAuthStore.setState({ actingAsUserId: null });
    useFilterPanelStore.setState({ open: false, sections: [] });
  });

  it('asks for the list only once it is opened', async () => {
    render(<Host />);
    expect(api.getAll).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(trigger()));
    expect(api.getAll).toHaveBeenCalledWith('transactions');
  });

  it('says what it is beside the icon, in the words of its full name', () => {
    render(<Host />);
    expect(trigger()).toHaveTextContent('Saved');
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
    expect(api.delete).not.toHaveBeenCalled();
    await confirmDelete();
    expect(api.delete).toHaveBeenCalledWith('t');
    expect(menu().queryByText('Travel')).not.toBeInTheDocument();
    expect(menu().getByRole('button', { name: /^Groceries/ })).toBeInTheDocument();
  });

  it('offers to replace the one in force after an edit, not after a link replaced the filters', async () => {
    await open();
    await click(/^Travel/);
    await outside('Edit');
    await act(async () => fireEvent.click(trigger()));
    expect(menu().getByRole('button', { name: 'Update "Travel"' })).toBeInTheDocument();
    expect(menu().getByRole('textbox', { name: 'Name' })).toHaveValue('');

    await outside('Link');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await act(async () => fireEvent.click(trigger()));
    expect(menu().queryByRole('button', { name: /^Update/ })).not.toBeInTheDocument();
  });

  it('keeps two changes made at once, and the editor of the row still open', async () => {
    const renamed = deferred<SavedFilter>();
    const removed = deferred<void>();
    api.update.mockReturnValue(renamed.promise);
    api.delete.mockReturnValue(removed.promise);
    await open();
    await click('Rename or delete Travel');
    type('Rome');
    await click('Rename');
    await click('Rename or delete Groceries');
    await click('Delete');
    await confirmDelete();

    await act(async () => renamed.resolve({ ...TRAVEL, name: 'Rome' }));
    // Groceries is still being edited; the other row's reply leaves it open.
    expect(menu().getByRole('textbox', { name: 'Name' })).toHaveValue('Groceries');
    await act(async () => removed.resolve());
    expect(menu().getByRole('button', { name: /^Rome/ })).toBeInTheDocument();
    expect(menu().queryByText('Travel')).not.toBeInTheDocument();
    expect(menu().queryByText('Groceries')).not.toBeInTheDocument();
  });

  it('gives the keyboard back to the pencil when an editor closes', async () => {
    api.update.mockResolvedValue({ ...TRAVEL, name: 'Rome' });
    await open();
    await click('Rename or delete Travel');
    await click('Cancel');
    expect(menu().getByRole('button', { name: 'Rename or delete Travel' })).toHaveFocus();
    await click('Rename or delete Travel');
    type('Rome');
    await click('Rename');
    expect(menu().getByRole('button', { name: 'Rename or delete Rome' })).toHaveFocus();
  });

  it('reads the list again when the server says it has changed', async () => {
    const said = vi.spyOn(toast, 'error');
    await open({ initial: { payeeIds: ['a'] } });
    // Named on another device meanwhile: the same name can now be replaced.
    api.create.mockRejectedValue(refusal(409, 'That name is taken'));
    api.getAll.mockResolvedValue([row('n', 'Fuel', { payeeIds: ['b'] }), GROCERIES, TRAVEL]);
    type('Fuel');
    await click('Save');
    expect(menu().getByText('That name is taken')).toBeInTheDocument();
    expect(menu().getByRole('button', { name: 'Replace' })).toBeInTheDocument();

    // Deleted on another device meanwhile: it goes, and the reason is said.
    api.update.mockRejectedValue(refusal(404, 'No such saved filter'));
    api.getAll.mockResolvedValue([GROCERIES]);
    await click('Rename or delete Travel');
    fireEvent.change(menu().getAllByRole('textbox', { name: 'Name' })[0], { target: { value: 'Rome' } });
    await click('Rename');
    expect(menu().queryByRole('button', { name: /Travel/ })).not.toBeInTheDocument();
    expect(said).toHaveBeenCalledWith('No such saved filter');
  });

  it('never draws a list asked for before a change over that change', async () => {
    const renamed = deferred<SavedFilter>();
    api.update.mockReturnValue(renamed.promise);
    api.delete.mockRejectedValue(refusal(404, 'No such saved filter'));
    await open();
    await click('Rename or delete Travel');
    type('Rome');
    await click('Rename');
    // Groceries is gone already, so the list is read again, slowly.
    const older = deferred<SavedFilter[]>();
    api.getAll.mockReturnValueOnce(older.promise);
    await click('Rename or delete Groceries');
    await click('Delete');
    await confirmDelete();

    const ROME = { ...TRAVEL, name: 'Rome' };
    api.getAll.mockResolvedValue([ROME]);
    await act(async () => renamed.resolve(ROME));
    await act(async () => older.resolve([TRAVEL]));
    expect(menu().getByRole('button', { name: /^Rome/ })).toBeInTheDocument();
    expect(menu().queryByText('Travel')).not.toBeInTheDocument();
  });

  it('says why a change failed after its menu was closed, and shows one that landed in the next', async () => {
    const said = vi.spyOn(toast, 'error');
    const failing = deferred<SavedFilter>();
    api.update.mockReturnValueOnce(failing.promise.then(() => Promise.reject(new Error('offline'))));
    await open();
    await click('Rename or delete Travel');
    type('Rome');
    await click('Rename');
    await act(async () => fireEvent.click(trigger()));
    await act(async () => failing.resolve(TRAVEL));
    expect(said).toHaveBeenCalledWith('offline');

    const landing = deferred<SavedFilter>();
    api.update.mockReturnValueOnce(landing.promise);
    await act(async () => fireEvent.click(trigger()));
    await click('Rename or delete Travel');
    type('Rome');
    await click('Rename');
    await act(async () => fireEvent.click(trigger()));
    await act(async () => fireEvent.click(trigger()));
    const ROME = { ...TRAVEL, name: 'Rome' };
    api.getAll.mockResolvedValue([GROCERIES, ROME]);
    await act(async () => landing.resolve(ROME));
    expect(menu().getByRole('button', { name: /^Rome/ })).toBeInTheDocument();
  });

  it('leaves a menu opened since alone when a slow save lands', async () => {
    const saving = deferred<SavedFilter>();
    api.create.mockReturnValue(saving.promise);
    await open({ initial: { payeeIds: ['a'] } });
    type('Fuel');
    await click('Save');
    await act(async () => fireEvent.click(trigger()));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await act(async () => fireEvent.click(trigger()));

    const FUEL = row('n', 'Fuel', { payeeIds: ['a'] });
    api.getAll.mockResolvedValue([FUEL, GROCERIES, TRAVEL]);
    await act(async () => saving.resolve(FUEL));
    expect(menu().getByRole('button', { name: /^Fuel/ })).toBeInTheDocument();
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

describe('the saved filter that is on', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getAll.mockResolvedValue([GROCERIES, TRAVEL]);
    useAuthStore.setState({ actingAsUserId: null });
    useFilterPanelStore.setState({ open: false, sections: [] });
  });
  const show = (props: Parameters<typeof Host>[0]) =>
    act(async () => {
      render(<Host {...props} />);
    });

  it('is named by the closed menu, also where nobody put it on this visit', async () => {
    await show({ initial: TRAVEL.filters });
    expect(trigger()).toHaveAccessibleName('Saved filters: Travel');
    expect(trigger()).toHaveTextContent('Travel');
    await outside('Clear');
    expect(trigger()).toHaveAccessibleName('Saved filters');
  });

  it('says it was changed, until the filters are cleared', async () => {
    await show({});
    // Nothing is on, so nobody has asked for the list yet.
    expect(api.getAll).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(trigger());
    });
    await act(async () => {
      fireEvent.click(menu().getByRole('button', { name: /^Travel/ }));
    });
    expect(trigger()).toHaveAccessibleName('Saved filters: Travel');
    await outside('Edit');
    expect(trigger()).toHaveAccessibleName('Saved filters: Travel, changed');
    await outside('Clear');
    expect(trigger()).toHaveAccessibleName('Saved filters');
  });

  it('is not asked for by somebody acting for its owner', async () => {
    useAuthStore.setState({ actingAsUserId: 'owner' });
    await show({ initial: TRAVEL.filters });
    expect(api.getAll).not.toHaveBeenCalled();
  });
});

describe('saving from the filter panel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getAll.mockResolvedValue([GROCERIES, TRAVEL]);
    useAuthStore.setState({ actingAsUserId: null });
    useFilterPanelStore.setState({ open: true, sections: [] });
  });

  const show = (props: Parameters<typeof Host>[0]) =>
    act(async () => {
      render(<Host {...props} />);
    });
  const panel = () => within(screen.getByRole('region', { name: 'Filters' }));
  const saveThese = () => panel().queryByRole('button', { name: 'Save these filters' });
  const press = (name: string) =>
    act(async () => {
      fireEvent.click(panel().getByRole('button', { name }));
    });
  const nameBox = () => panel().getByRole('textbox', { name: 'Name' });
  const FUEL = row('n', 'Fuel', { payeeIds: ['a'] });

  it('names the filters on now without leaving the panel, and then has nothing left to offer', async () => {
    api.create.mockResolvedValue(FUEL);
    await show({ initial: { payeeIds: ['a'] } });
    await press('Save these filters');
    expect(nameBox()).toHaveFocus();

    fireEvent.change(nameBox(), { target: { value: 'Fuel' } });
    api.getAll.mockResolvedValue([FUEL, GROCERIES, TRAVEL]);
    await press('Save');
    expect(api.create).toHaveBeenCalledWith({
      surface: 'transactions',
      name: 'Fuel',
      filters: { payeeIds: ['a'] },
    });
    expect(panel().queryByRole('textbox')).not.toBeInTheDocument();
    expect(saveThese()).not.toBeInTheDocument();
    // The button it came from is gone, so the panel's heading has the keyboard.
    expect(screen.getByRole('heading', { name: 'Filters' })).toHaveFocus();
  });

  it('offers to replace the filter it saved, once that is edited', async () => {
    api.create.mockResolvedValue(FUEL);
    await show({ initial: { payeeIds: ['a'] } });
    await press('Save these filters');
    fireEvent.change(nameBox(), { target: { value: 'Fuel' } });
    api.getAll.mockResolvedValue([FUEL, GROCERIES, TRAVEL]);
    await press('Save');
    await outside('Edit');
    await press('Save these filters');
    expect(nameBox()).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Update "Fuel"' })).toBeInTheDocument();
  });

  it('cannot be left by Cancel or Escape while a save is under way', async () => {
    const reply = deferred<SavedFilter>();
    api.create.mockReturnValue(reply.promise);
    await show({ initial: { payeeIds: ['a'] } });
    await press('Save these filters');
    fireEvent.change(nameBox(), { target: { value: 'Fuel' } });
    await press('Save');
    expect(panel().getByRole('button', { name: 'Cancel' })).toBeDisabled();
    fireEvent.keyDown(nameBox(), { key: 'Escape' });
    // Neither the form nor the panel around it.
    expect(nameBox()).toBeInTheDocument();
    await act(async () => reply.resolve(FUEL));
    expect(panel().queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('leaves the filters a link put on alone when a save lands after it', async () => {
    const reply = deferred<SavedFilter>();
    api.create.mockReturnValue(reply.promise);
    await show({ initial: { payeeIds: ['a'] } });
    await press('Save these filters');
    fireEvent.change(nameBox(), { target: { value: 'Fuel' } });
    await press('Save');
    await outside('Link');
    api.getAll.mockResolvedValue([FUEL, GROCERIES, TRAVEL]);
    await act(async () => reply.resolve(FUEL));
    // Not an edit of the filter just saved, and the keyboard is not moved.
    expect(screen.getByRole('heading', { name: 'Filters' })).not.toHaveFocus();
    await press('Save these filters');
    expect(nameBox()).toHaveValue('');
  });

  it('learns of filters the menu saved', async () => {
    api.create.mockResolvedValue(FUEL);
    await show({ initial: { payeeIds: ['a'] } });
    expect(saveThese()).toBeInTheDocument();
    await act(async () => fireEvent.click(trigger()));
    type('Fuel');
    api.getAll.mockResolvedValue([FUEL, GROCERIES, TRAVEL]);
    await click('Save');
    expect(saveThese()).not.toBeInTheDocument();
  });

  it('has nothing left to offer after a save, though the list cannot be read', async () => {
    api.getAll.mockRejectedValue(new Error('offline'));
    api.create.mockResolvedValue(FUEL);
    await show({ initial: { payeeIds: ['a'] } });
    await press('Save these filters');
    fireEvent.change(nameBox(), { target: { value: 'Fuel' } });
    await press('Save');
    expect(saveThese()).not.toBeInTheDocument();
  });

  it('is there only while there is something to save', async () => {
    await show({});
    expect(saveThese()).not.toBeInTheDocument();
    expect(api.getAll).not.toHaveBeenCalled();
    await outside('Edit');
    expect(saveThese()).toBeInTheDocument();
  });

  it('is not offered for filters already saved, however they were put on', async () => {
    await show({ initial: { timePeriod: 'last_month', categoryIds: ['food'] } });
    expect(saveThese()).not.toBeInTheDocument();
    await outside('Edit');
    expect(saveThese()).toBeInTheDocument();
  });

  it('offers to replace the saved filter the menu put on, once it is edited', async () => {
    api.update.mockResolvedValue({ ...TRAVEL, filters: { tagIds: ['rome'], search: 'rent' } });
    await show({});
    await act(async () => fireEvent.click(trigger()));
    await click(/^Travel/);
    expect(saveThese()).not.toBeInTheDocument();
    await outside('Edit');
    await press('Save these filters');
    await press('Update "Travel"');
    expect(api.update).toHaveBeenCalledWith('t', { filters: { tagIds: ['rome'], search: 'rent' } });
  });

  it('does not offer to replace a saved filter once its filters were cleared', async () => {
    await show({});
    await act(async () => fireEvent.click(trigger()));
    await click(/^Travel/);
    await outside('Clear');
    await outside('Edit');
    await press('Save these filters');
    expect(nameBox()).toHaveValue('');
  });

  it('learns of a saved filter the menu deleted', async () => {
    api.delete.mockResolvedValue(undefined);
    await show({ initial: TRAVEL.filters });
    expect(saveThese()).not.toBeInTheDocument();
    await act(async () => fireEvent.click(trigger()));
    await click('Rename or delete Travel');
    api.getAll.mockResolvedValue([GROCERIES]);
    await click('Delete');
    await confirmDelete();
    expect(saveThese()).toBeInTheDocument();
  });

  it('closes one layer for each Escape: the name box, then the panel', async () => {
    await show({ initial: { payeeIds: ['a'] } });
    await press('Save these filters');
    fireEvent.keyDown(nameBox(), { key: 'Escape' });
    expect(panel().queryByRole('textbox')).not.toBeInTheDocument();
    expect(saveThese()).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Filters' })).not.toBeInTheDocument();
  });

  it('gives the keyboard back to its button on Cancel, and forgets the name', async () => {
    await show({ initial: { payeeIds: ['a'] } });
    await press('Save these filters');
    fireEvent.change(nameBox(), { target: { value: 'Fuel' } });
    await press('Cancel');
    expect(saveThese()).toHaveFocus();
    await press('Save these filters');
    expect(nameBox()).toHaveValue('');
  });

  it('does not go on naming filters that a link replaced', async () => {
    await show({ initial: { payeeIds: ['a'] } });
    await press('Save these filters');
    await outside('Link');
    expect(panel().queryByRole('textbox')).not.toBeInTheDocument();
    expect(saveThese()).toBeInTheDocument();
  });

  it('still saves when the list could not be read, and says when the name is taken', async () => {
    api.getAll.mockRejectedValueOnce(new Error('offline'));
    await show({ initial: { payeeIds: ['a'] } });
    await press('Save these filters');
    fireEvent.change(nameBox(), { target: { value: 'Travel' } });
    api.create.mockRejectedValue(refusal(409, 'That name is taken'));
    await press('Save');
    expect(panel().getByText('That name is taken')).toBeInTheDocument();
    // The list was read again, so the same name can now be replaced.
    expect(panel().getByRole('button', { name: 'Replace' })).toBeInTheDocument();
  });

  it('is not offered to somebody acting for the owner', async () => {
    useAuthStore.setState({ actingAsUserId: 'owner' });
    await show({ initial: { payeeIds: ['a'] } });
    expect(saveThese()).not.toBeInTheDocument();
    expect(api.getAll).not.toHaveBeenCalled();
  });
});
