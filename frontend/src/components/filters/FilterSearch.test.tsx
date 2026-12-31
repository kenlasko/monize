import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { act, fireEvent, screen } from '@testing-library/react';
import { render } from '@/test/render';
import { FILTER_CHOICE_MS, FilterSearch, type FilterSuggestion } from './FilterSearch';

const SUGGESTIONS: FilterSuggestion[] = [
  { id: 'payee-1', label: 'Costco', kind: 'Payee' },
  { id: 'category-1', label: 'Closing costs', kind: 'Category' },
];

function setup(suggestions = SUGGESTIONS) {
  const onSubmit = vi.fn();
  const onChoose = vi.fn();
  const onChange = vi.fn();
  const onHold = vi.fn();
  function Host() {
    const [value, setValue] = useState('');
    return (
      <FilterSearch
        label="Search"
        placeholder="Search or filter"
        value={value}
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
        onSubmit={onSubmit}
        onHold={onHold}
        suggestions={suggestions}
        onChoose={onChoose}
      />
    );
  }
  render(<Host />);
  const box = screen.getByRole('combobox', { name: 'Search' });
  const held = () => onHold.mock.lastCall?.[0];
  return { box, onSubmit, onChoose, onChange, held, type: (value: string) => fireEvent.change(box, { target: { value } }) };
}

describe('FilterSearch', () => {
  it('offers the filters the text names under the search itself, saying what each is', () => {
    const { type } = setup();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    type('cost');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Rows containing "cost"',
      'CostcoPayee',
      'Closing costsCategory',
    ]);
    expect(screen.getByRole('status')).toHaveTextContent('2 matching filters');
  });

  it('searches on Enter, and never applies a filter the reader did not pick', () => {
    const { box, type, onSubmit, onChoose } = setup();
    type('cost');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onChoose).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('is worked from the keyboard, and says which entry is highlighted', () => {
    const { box, type, onChoose } = setup();
    type('cost');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    const highlighted = screen.getByRole('option', { selected: true });
    expect(highlighted).toHaveTextContent('Costco');
    expect(box).toHaveAttribute('aria-activedescendant', highlighted.id);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onChoose).toHaveBeenCalledWith(SUGGESTIONS[0]);
  });

  it('wraps from the top to the last entry', () => {
    const { box, type } = setup();
    type('cost');
    fireEvent.keyDown(box, { key: 'ArrowUp' });
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent('Closing costs');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent('Rows containing');
  });

  it('applies the entry that is clicked and keeps the cursor in the box', () => {
    const { box, type, onChoose } = setup();
    type('cost');
    fireEvent.click(screen.getByRole('option', { name: /Closing costs/ }));
    expect(onChoose).toHaveBeenCalledWith(SUGGESTIONS[1]);
    expect(box).toHaveFocus();
  });

  it('closes on Escape without reaching what is around it, and keeps the text', () => {
    const outer = vi.fn();
    window.addEventListener('keydown', outer);
    const { box, type } = setup();
    type('cost');
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(box).toHaveValue('cost');
    expect(outer).not.toHaveBeenCalled();
    window.removeEventListener('keydown', outer);
  });

  it('is a plain search box while nothing matches', () => {
    const { box, type, onSubmit } = setup([]);
    type('zzz');
    expect(box).toHaveAttribute('aria-expanded', 'false');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('clears the text from its own button', () => {
    const { box, type, onChange } = setup();
    type('cost');
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(box).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument();
  });

  describe('holding the search back while a filter may be picked', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });
    const wait = () => act(() => vi.advanceTimersByTime(FILTER_CHOICE_MS));

    it('lets go a moment after the last letter', () => {
      const { type, held } = setup();
      type('cos');
      expect(held()).toBe(true);
      wait();
      expect(held()).toBe(false);
      type('cost');
      expect(held()).toBe(true);
    });

    it('holds on while an entry is highlighted or the pointer is on the list', () => {
      const { box, type, held } = setup();
      type('cost');
      fireEvent.keyDown(box, { key: 'ArrowDown' });
      wait();
      expect(held()).toBe(true);
      type('costc');
      wait();
      fireEvent.mouseEnter(screen.getByRole('listbox'), { clientX: 10, clientY: 10 });
      fireEvent.mouseMove(screen.getByRole('listbox'), { clientX: 10, clientY: 14 });
      expect(held()).toBe(true);
      fireEvent.mouseLeave(screen.getByRole('listbox'));
      expect(held()).toBe(false);
    });

    it('lets go under a pointer that only rests where the list opened', () => {
      const { type, held } = setup();
      type('cost');
      const at = { clientX: 10, clientY: 10 };
      fireEvent.mouseEnter(screen.getByRole('listbox'), at);
      fireEvent.mouseMove(screen.getByRole('listbox'), at);
      wait();
      expect(held()).toBe(false);
      // Pointed at, then typed over: the pointer is resting again.
      fireEvent.mouseMove(screen.getByRole('listbox'), { clientX: 10, clientY: 14 });
      expect(held()).toBe(true);
      type('costc');
      wait();
      expect(held()).toBe(false);
    });

    it('lets go once the list is closed', () => {
      const { box, type, held } = setup();
      type('cost');
      fireEvent.keyDown(box, { key: 'Escape' });
      expect(held()).toBe(false);
    });

    it('does not hold a search no filter answers to', () => {
      const { type, held } = setup([]);
      type('zzz');
      expect(held()).toBe(false);
    });
  });
});
