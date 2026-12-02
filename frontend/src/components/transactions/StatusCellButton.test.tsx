import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@/test/render';
import { StatusCellButton } from './StatusCellButton';
import { TransactionStatus } from '@/types/transaction';

describe('StatusCellButton', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const denseCases: Array<[TransactionStatus, string]> = [
    [TransactionStatus.UNRECONCILED, '○'],
    [TransactionStatus.CLEARED, 'C'],
    [TransactionStatus.RECONCILED, 'R'],
    [TransactionStatus.VOID, 'V'],
  ];

  it.each(denseCases)(
    'renders the dense letter for %s when dense',
    (status, letter) => {
      render(<StatusCellButton status={status} dense onCycle={vi.fn()} />);
      expect(screen.getByText(letter)).toBeInTheDocument();
    },
  );

  const fullCases: Array<[TransactionStatus, string]> = [
    [TransactionStatus.UNRECONCILED, 'Pending'],
    [TransactionStatus.CLEARED, 'Cleared'],
    [TransactionStatus.RECONCILED, 'Reconciled'],
    // The full VOID label is upper-cased by the component.
    [TransactionStatus.VOID, 'VOID'],
  ];

  it.each(fullCases)(
    'renders the full label for %s when not dense',
    (status, label) => {
      render(
        <StatusCellButton status={status} dense={false} onCycle={vi.fn()} />,
      );
      expect(screen.getByText(label)).toBeInTheDocument();
    },
  );

  it('carries the cycle title so the click affordance is announced', () => {
    render(
      <StatusCellButton
        status={TransactionStatus.UNRECONCILED}
        dense={false}
        onCycle={vi.fn()}
      />,
    );
    expect(
      screen.getByTitle('Click to cycle status'),
    ).toBeInTheDocument();
  });

  it('calls onCycle when clicked', () => {
    const onCycle = vi.fn();
    render(
      <StatusCellButton
        status={TransactionStatus.UNRECONCILED}
        dense={false}
        onCycle={onCycle}
      />,
    );
    fireEvent.click(screen.getByRole('button'));
    expect(onCycle).toHaveBeenCalledTimes(1);
  });

  it('does not propagate the click to a parent handler (the row must not also fire)', () => {
    const onCycle = vi.fn();
    const parentClick = vi.fn();
    render(
      <div onClick={parentClick}>
        <StatusCellButton
          status={TransactionStatus.CLEARED}
          dense={false}
          onCycle={onCycle}
        />
      </div>,
    );
    fireEvent.click(screen.getByRole('button'));
    expect(onCycle).toHaveBeenCalledTimes(1);
    expect(parentClick).not.toHaveBeenCalled();
  });
  it('keeps the usual label colours off an inked row', () => {
    render(
      <StatusCellButton
        status={TransactionStatus.RECONCILED}
        dense={false}
        onCycle={vi.fn()}
      />,
    );
    expect(screen.getByText('Reconciled')).toHaveClass(
      'text-blue-600',
      'dark:text-blue-400',
    );
  });

  it.each([
    [TransactionStatus.RECONCILED, 'Reconciled', 'text-blue-300', 'dark:text-blue-700'],
    [TransactionStatus.CLEARED, 'Cleared', 'text-green-300', 'dark:text-green-700'],
    [TransactionStatus.VOID, 'VOID', 'text-red-300', 'dark:text-red-700'],
  ])(
    'uses a label colour that reads on the inked fill for %s',
    (status, label, light, dark) => {
      render(
        <StatusCellButton status={status} dense={false} onInk onCycle={vi.fn()} />,
      );
      const el = screen.getByText(label);
      expect(el).toHaveClass(light, dark);
      expect(el).not.toHaveClass('dark:text-blue-400', 'dark:text-green-400');
    },
  );

  // Issue #2681: a closed account's rows keep their status; the server
  // refuses the change, so the cell neither cycles nor invites a click.
  it('does not cycle and says why when the row is in a closed account', () => {
    const onCycle = vi.fn();
    render(
      <StatusCellButton
        status={TransactionStatus.CLEARED}
        dense={false}
        onCycle={onCycle}
        disabled
      />,
    );
    const button = screen.getByRole('button');
    fireEvent.click(button);
    expect(onCycle).not.toHaveBeenCalled();
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAttribute(
      'title',
      "This account is closed. Reopen it to change a transaction's status.",
    );
    expect(screen.getByText('Cleared')).toBeInTheDocument();
  });

  it('cycles when the row is in an open account', () => {
    const onCycle = vi.fn();
    render(
      <StatusCellButton
        status={TransactionStatus.CLEARED}
        dense={false}
        onCycle={onCycle}
      />,
    );
    fireEvent.click(screen.getByRole('button'));
    expect(onCycle).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button')).not.toHaveAttribute('aria-disabled');
  });
});
