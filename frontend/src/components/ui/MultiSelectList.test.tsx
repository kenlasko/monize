import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@/test/render';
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
    press('Select all');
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
    press('Select all');
    expect(chosen).toEqual(['beta']);
  });

  it('offers no Select All over pills, which are few and in view', () => {
    show({ optionStyle: 'pills' });
    expect(screen.queryByRole('button', { name: 'Select all' })).not.toBeInTheDocument();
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

describe('a panel list too long to see whole', () => {
  const LONG = [
    ...Array.from({ length: 12 }, (_, i) => ({ value: `p${i}`, label: `Payee ${i}` })),
    {
      value: 'food',
      label: 'Food',
      children: [{ value: 'groceries', label: 'Groceries', parentId: 'food' }],
    },
  ];
  function Long({ start }: { start: string[] }) {
    const [value, setValue] = useState(start);
    return (
      <>
        <button onClick={() => setValue(['p3'])}>Saved filter</button>
        <MultiSelectList
          variant="panel"
          options={LONG}
          value={value}
          onChange={setValue}
          ariaLabel="Payee"
        />
      </>
    );
  }
  const first = () => {
    const group = screen.queryByRole('group', { name: 'Chosen' });
    return group ? within(group).getAllByRole('checkbox').map((box) => box.closest('label')!.textContent) : [];
  };

  it('starts with what is ticked, a child under the name of its parent', () => {
    render(<Long start={['p11', 'groceries']} />);
    expect(first()).toEqual(['Payee 11', 'Food › Groceries']);
  });

  it("names a child's parent to a screen reader where it stands under it", () => {
    render(<Long start={[]} />);
    expect(screen.getByRole('checkbox', { name: 'Groceries (Food)' })).toBeInTheDocument();
  });

  it('keeps that part still while the reader ticks, and starts again for a set from elsewhere', () => {
    render(<Long start={['p11']} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Payee 2' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Chosen' })).getByRole('checkbox'));
    expect(first()).toEqual(['Payee 11']);
    expect(within(screen.getByRole('group', { name: 'Chosen' })).getByRole('checkbox')).not.toBeChecked();
    press('Saved filter');
    expect(first()).toEqual(['Payee 3']);
  });

  it('is one list where everything is ticked', () => {
    render(<Long start={[...LONG.map(({ value }) => value), 'groceries']} />);
    expect(first()).toEqual([]);
    expect(screen.getAllByRole('checkbox', { name: 'Payee 2' })).toHaveLength(1);
  });

  it('is one list where nothing is ticked, or a search has narrowed it', () => {
    render(<Long start={['p11']} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'payee' } });
    expect(first()).toEqual([]);
  });
});
