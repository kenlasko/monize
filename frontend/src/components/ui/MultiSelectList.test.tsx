import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@/test/render';
import { MultiSelectList } from './MultiSelectList';

const OPTIONS = ['Alpha', 'Beta', 'Gamma'].map((label) => ({ value: label.toLowerCase(), label }));

let chosen: string[];
function Panel({ optionStyle }: { optionStyle?: 'rows' | 'pills' }) {
  const [value, setValue] = useState<string[]>([]);
  return (
    <MultiSelectList
      variant="panel"
      optionStyle={optionStyle}
      options={OPTIONS}
      value={value}
      onChange={(next) => {
        chosen = next;
        setValue(next);
      }}
      ariaLabel="Payee"
    />
  );
}
const show = (props = {}) => {
  chosen = [];
  render(<Panel {...props} />);
};
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const boxes = () => screen.getAllByRole<HTMLInputElement>('checkbox').map((box) => box.checked);

describe('MultiSelectList in the filter panel', () => {
  it('ticks every box for Select All without setting a filter, so some can be taken off', () => {
    show();
    press('Select All');
    expect(boxes()).toEqual([true, true, true]);
    expect(chosen).toEqual([]);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Beta' }));
    expect(chosen).toEqual(['alpha', 'gamma']);
    // Put back, it is everything again, and one bought later is in it too.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Beta' }));
    expect(chosen).toEqual([]);
    expect(boxes()).toEqual([true, true, true]);
    press('Clear');
    expect(boxes()).toEqual([false, false, false]);
  });

  it('keeps boxes ticked one by one as the choice they are', () => {
    show();
    for (const { label } of OPTIONS) fireEvent.click(screen.getByRole('checkbox', { name: label }));
    expect(chosen).toEqual(['alpha', 'beta', 'gamma']);
  });

  it('adds only the matches of a search', () => {
    show();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'bet' } });
    press('Select All');
    expect(chosen).toEqual(['beta']);
  });

  it('offers no Select All over pills, which are few and in view', () => {
    show({ optionStyle: 'pills' });
    expect(screen.queryByRole('button', { name: 'Select All' })).not.toBeInTheDocument();
  });

  it('empties the find box on Escape before the panel hears of it', () => {
    const outer = vi.fn();
    window.addEventListener('keydown', outer);
    show();
    const find = screen.getByRole('textbox');
    fireEvent.change(find, { target: { value: 'bet' } });
    fireEvent.keyDown(find, { key: 'Escape' });
    expect(find).toHaveValue('');
    expect(outer).not.toHaveBeenCalled();
    fireEvent.keyDown(find, { key: 'Escape' });
    expect(outer).toHaveBeenCalledOnce();
    window.removeEventListener('keydown', outer);
  });
});
