import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@/test/render';
import { SEARCH_DEBOUNCE_MS, useFilterControls } from './useFilterControls';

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
    return { value, setValue, ...controls };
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
