import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { act, fireEvent, render, screen } from '@/test/render';
import { REGISTER_SEARCH_DEBOUNCE_MS, RegisterSearchField } from './RegisterSearchField';

/** A parent that applies what the field sends, as a register's filters do. */
function Harness({ onApplied, initial = '' }: { onApplied: (v: string) => void; initial?: string }) {
  const [applied, setApplied] = useState(initial);
  return (
    <>
      <RegisterSearchField
        id="search"
        label="Search"
        placeholder="Search"
        value={applied}
        onChange={(next) => {
          setApplied(next);
          onApplied(next);
        }}
        variant="investments"
      />
      <button type="button" onClick={() => setApplied('')}>
        Clear
      </button>
    </>
  );
}

const rest = () =>
  act(() => {
    vi.advanceTimersByTime(REGISTER_SEARCH_DEBOUNCE_MS);
  });

describe('RegisterSearchField', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends the text once typing rests, not per keystroke', () => {
    const onApplied = vi.fn();
    render(<Harness onApplied={onApplied} />);
    const box = screen.getByLabelText('Search');

    fireEvent.change(box, { target: { value: 'h' } });
    fireEvent.change(box, { target: { value: 'has:' } });
    act(() => {
      vi.advanceTimersByTime(REGISTER_SEARCH_DEBOUNCE_MS - 1);
    });
    expect(onApplied).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: 'has:fees' } });
    rest();

    expect(onApplied.mock.calls).toEqual([['has:fees']]);
  });

  it('keeps a letter typed after the send when its own value comes back', () => {
    const onApplied = vi.fn();
    render(<Harness onApplied={onApplied} />);
    const box = screen.getByLabelText('Search');

    fireEvent.change(box, { target: { value: 'appl' } });
    rest();
    expect(onApplied).toHaveBeenLastCalledWith('appl');
    // Typed while the request for "appl" runs; the parent re-renders with
    // "appl" as the applied value, which must not overwrite the box.
    fireEvent.change(box, { target: { value: 'apple' } });
    expect(box).toHaveValue('apple');

    rest();
    expect(box).toHaveValue('apple');
    expect(onApplied).toHaveBeenLastCalledWith('apple');
  });

  it('takes a value it did not send, and sends nothing back for it', () => {
    const onApplied = vi.fn();
    render(<Harness onApplied={onApplied} initial="symbol:aapl" />);
    const box = screen.getByLabelText('Search');
    expect(box).toHaveValue('symbol:aapl');

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(box).toHaveValue('');
    rest();
    expect(onApplied).not.toHaveBeenCalled();
  });

  it('writes a chosen syntax example into the box and applies it', () => {
    const onApplied = vi.fn();
    render(<Harness onApplied={onApplied} />);

    fireEvent.click(screen.getByRole('button', { name: 'Search syntax' }));
    fireEvent.click(screen.getByRole('button', { name: 'has:fees' }));
    expect(screen.getByLabelText('Search')).toHaveValue('has:fees');
    rest();
    expect(onApplied).toHaveBeenLastCalledWith('has:fees');
  });
});
