import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedFilter } from '@/lib/saved-filters';

const api = vi.hoisted(() => ({ getAll: vi.fn() }));
vi.mock('@/lib/saved-filters', () => ({ savedFiltersApi: api }));

import { useAccountFiltersStore } from './accountFiltersStore';

const row = (id: string, name: string): SavedFilter =>
  ({ id, name, surface: 'accounts', filters: { accountTypes: ['SAVINGS'] } }) as unknown as SavedFilter;
const store = () => useAccountFiltersStore.getState();
const names = () => store().saved?.map((saved) => saved.name);

describe('accountFiltersStore', () => {
  beforeEach(() => {
    api.getAll.mockReset();
    store().clear();
  });

  it('reads the account filters, and says so when it could not', async () => {
    api.getAll.mockRejectedValueOnce(new Error('offline'));
    await store().load();
    expect(store()).toMatchObject({ saved: null, failed: true });

    api.getAll.mockResolvedValueOnce([row('1', 'Cards')]);
    await store().load();
    expect(api.getAll).toHaveBeenCalledWith('accounts');
    expect(store()).toMatchObject({ saved: [row('1', 'Cards')], failed: false });
  });

  it('keeps the list it has when a later read fails', async () => {
    api.getAll.mockResolvedValueOnce([row('1', 'Cards')]);
    await store().load();
    api.getAll.mockRejectedValueOnce(new Error('offline'));
    await store().load();
    expect(store()).toMatchObject({ saved: [row('1', 'Cards')], failed: false });
  });

  it('adds, replaces and removes by name order', async () => {
    api.getAll.mockResolvedValueOnce([row('2', 'Savings')]);
    await store().load();
    store().put(row('1', 'cards'));
    expect(names()).toEqual(['cards', 'Savings']);
    store().put(row('2', 'Bank'));
    expect(names()).toEqual(['Bank', 'cards']);
    store().remove('1');
    expect(names()).toEqual(['Bank']);
  });

  it('reads the rest after a save over a list that was never read', async () => {
    api.getAll.mockResolvedValueOnce([row('1', 'Cards'), row('2', 'Savings')]);
    store().put(row('2', 'Savings'));
    await vi.waitFor(() => expect(names()).toEqual(['Cards', 'Savings']));
  });

  it('still says the others could not be read after a save', async () => {
    api.getAll.mockRejectedValue(new Error('offline'));
    await store().load();
    store().put(row('2', 'Savings'));
    await vi.waitFor(() => expect(api.getAll).toHaveBeenCalledTimes(2));
    expect(store()).toMatchObject({ saved: [row('2', 'Savings')], failed: true });

    api.getAll.mockResolvedValue([row('1', 'Cards'), row('2', 'Savings')]);
    await store().load();
    expect(names()).toEqual(['Cards', 'Savings']);
    expect(store().failed).toBe(false);
  });

  it('does not adopt an answer asked for before a change', async () => {
    api.getAll.mockResolvedValueOnce([row('1', 'Cards')]);
    await store().load();
    let answer: (rows: SavedFilter[]) => void = () => {};
    api.getAll.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const reading = store().load();
    store().remove('1');
    api.getAll.mockResolvedValueOnce([]);
    answer([row('1', 'Cards')]);
    await reading;
    expect(names()).toEqual([]);
  });

  it('gives nothing of one person to the next', async () => {
    let answer: (rows: SavedFilter[]) => void = () => {};
    api.getAll.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const reading = store().load();
    store().clear();
    answer([row('1', 'Cards')]);
    await reading;
    expect(store().saved).toBeNull();
  });
});
