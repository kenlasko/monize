import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@/test/render';
import { SEARCH_DEBOUNCE_MS, useFilterControls } from './useFilterControls';
import { useFilterWayOut } from './useFilterWayOut';

interface Filters {
  search: string;
  action: string;
}
const EMPTY: Filters = { search: '', action: '' };

function setup(initial: Partial<Filters> = {}) {
  const changes: Filters[] = [];
  const view = renderHook(() => {
    const [value, setValue] = useState<Filters>({ ...EMPTY, ...initial });
    const controls = useFilterControls({
      value,
      empty: EMPTY,
      active: value.search !== '' || value.action !== '',
      onChange: (next) => {
        changes.push(next);
        setValue(next);
      },
    });
    const wayOut = useFilterWayOut(value, EMPTY, setValue);
    return { value, setValue, wayOut, ...controls };
  });
  return { ...view, changes, now: () => view.result.current };
}
const rest = () => act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));

describe('useFilterControls', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('searches once typing rests, not per letter', () => {
    const { now, changes } = setup();
    act(() => now().setSearchText('c'));
    act(() => now().setSearchText('costco'));
    expect(changes).toEqual([]);
    rest();
    expect(changes).toEqual([{ ...EMPTY, search: 'costco' }]);
  });

  it('searches at once on Enter, and not again when the pause runs out', () => {
    const { now, changes } = setup();
    act(() => now().setSearchText('costco'));
    act(() => now().submitSearch());
    rest();
    expect(changes).toHaveLength(1);
  });

  it('waits while the reader may be picking a filter, then searches', () => {
    const { now, changes } = setup();
    act(() => {
      now().setSearchText('costco');
      now().holdSearch(true);
    });
    rest();
    expect(changes).toEqual([]);
    act(() => now().holdSearch(false));
    rest();
    expect(changes).toEqual([{ ...EMPTY, search: 'costco' }]);
  });

  it('puts back one filter taken off, and says which', () => {
    const { now } = setup({ action: 'BUY', search: 'costco' });
    act(() => now().remove({ action: '' }, 'Action'));
    expect(now().value).toEqual({ search: 'costco', action: '' });
    expect(now()).toMatchObject({ canUndo: true, removedLabel: 'Action' });
    act(() => now().undo());
    expect(now().value).toEqual({ search: 'costco', action: 'BUY' });
    expect(now().canUndo).toBe(false);
  });

  it('offers Undo for what the empty list took off', () => {
    const { now } = setup({ action: 'BUY', search: 'costco' });
    act(() => now().wayOut.remove({ search: '' }, 'Search'));
    expect(now().value).toEqual({ search: '', action: 'BUY' });
    expect(now()).toMatchObject({ searchText: '', canUndo: true, removedLabel: 'Search' });
    act(() => now().undo());
    act(() => now().wayOut.clear());
    expect(now().value).toEqual(EMPTY);
    expect(now()).toMatchObject({ canUndo: true, removedLabel: undefined });
    act(() => now().undo());
    expect(now().value).toEqual({ search: 'costco', action: 'BUY' });
  });

  it('does not offer an old Undo again when the same filters come back', () => {
    const { now } = setup({ action: 'BUY', search: 'costco' });
    act(() => now().remove({ action: '' }, 'Action'));
    act(() => now().patch({ action: 'SELL' }));
    act(() => now().patch({ action: '' }));
    expect(now().value).toEqual({ search: 'costco', action: '' });
    expect(now().canUndo).toBe(false);
  });

  it('keeps a filter set while the search was waiting', () => {
    const { now } = setup();
    act(() => now().setSearchText('costco'));
    act(() => now().patch({ action: 'BUY' }));
    rest();
    expect(now().value).toEqual({ search: 'costco', action: 'BUY' });
  });

  it('keeps letters typed while its own search lands', () => {
    const { now } = setup();
    act(() => now().setSearchText('cost'));
    act(() => {
      now().submitSearch();
      now().setSearchText('costco');
    });
    expect(now().searchText).toBe('costco');
  });

  it('shows a search set from outside', () => {
    const { now } = setup({ search: 'costco' });
    act(() => now().setValue(EMPTY));
    expect(now().searchText).toBe('');
  });

  it('swaps the typed words for the filter they named', () => {
    const { now } = setup();
    act(() => now().setSearchText('bu'));
    act(() => now().applyTyped({ action: 'BUY' }));
    rest();
    expect(now().value).toEqual({ search: '', action: 'BUY' });
    expect(now().searchText).toBe('');
  });

  it('drops the saved mark once every record the saved filter named is out', () => {
    const { result } = renderHook(() => {
      const [value, setValue] = useState<{ search: string; ids?: string[]; fromSaved?: boolean }>({
        search: '',
        ids: ['a', 'b'],
        fromSaved: true,
      });
      const controls = useFilterControls({
        value,
        empty: { search: '' },
        active: true,
        onChange: setValue,
        recordLists: ['ids'],
      });
      return { value, ...controls };
    });
    act(() => result.current.patch({ ids: ['b', 'c'] }));
    expect(result.current.value.fromSaved).toBe(true);
    act(() => result.current.applyTyped({ ids: ['d'] }));
    expect(result.current.value).toEqual({ search: '', ids: ['d'], fromSaved: undefined });
    // Another saved filter in its place brings its own mark.
    act(() => result.current.replace({ search: '', ids: ['z'], fromSaved: true }));
    expect(result.current.value.fromSaved).toBe(true);
  });

  it('puts back what Clear all removed, until another filter is set', () => {
    const { now } = setup({ search: 'costco', action: 'BUY' });
    act(() => now().clear());
    expect(now().value).toEqual(EMPTY);
    expect(now().canUndo).toBe(true);
    act(() => now().undo());
    expect(now().value).toEqual({ search: 'costco', action: 'BUY' });
    expect(now().searchText).toBe('costco');

    act(() => now().clear());
    act(() => now().patch({ action: 'SELL' }));
    expect(now().canUndo).toBe(false);
  });
});
