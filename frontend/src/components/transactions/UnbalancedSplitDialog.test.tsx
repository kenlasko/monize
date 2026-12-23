import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@/test/render';
import { UnbalancedSplitDialog } from './UnbalancedSplitDialog';

const renderDialog = (overrides: Partial<Parameters<typeof UnbalancedSplitDialog>[0]> = {}) => {
  const onReturn = vi.fn();
  const onResolve = vi.fn();
  render(
    <UnbalancedSplitDialog
      isOpen
      transactionAmount={100}
      splitsTotal={60}
      remaining={40}
      currencyCode="EUR"
      changeTotalBlocked={null}
      canDistribute
      onReturn={onReturn}
      onResolve={onResolve}
      {...overrides}
    />,
  );
  return { onReturn, onResolve };
};

describe('UnbalancedSplitDialog', () => {
  it('renders nothing while closed', () => {
    renderDialog({ isOpen: false });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('states the total, the lines and the difference', () => {
    renderDialog();
    const dialog = screen.getByRole('dialog', { name: 'Unassigned split amount' });
    expect(dialog).toHaveTextContent(/100\.00/);
    expect(dialog).toHaveTextContent(/60\.00/);
    expect(dialog).toHaveTextContent(/40\.00/);
  });

  it('defaults to going back, and OK then only returns', () => {
    const { onReturn, onResolve } = renderDialog();
    expect(screen.getByRole('radio', { name: /Go back/ })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(onReturn).toHaveBeenCalledTimes(1);
    expect(onResolve).not.toHaveBeenCalled();
  });

  it('Cancel returns without a choice', () => {
    const { onReturn, onResolve } = renderDialog();
    fireEvent.click(screen.getByRole('radio', { name: /Spread/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onReturn).toHaveBeenCalledTimes(1);
    expect(onResolve).not.toHaveBeenCalled();
  });

  it.each([
    [/Change the transaction amount/, 'changeTotal'],
    [/Spread/, 'distribute'],
  ])('resolves with the chosen option %s', (name, resolution) => {
    const { onResolve } = renderDialog();
    fireEvent.click(screen.getByRole('radio', { name }));
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(onResolve).toHaveBeenCalledWith(resolution);
  });

  it('offers no way to save with part of the total unassigned', () => {
    renderDialog();
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    expect(screen.queryByRole('radio', { name: /uncategorized/i })).not.toBeInTheDocument();
  });

  it('disables the options that cannot apply, and says why each is off', () => {
    renderDialog({ changeTotalBlocked: 'foreignEntry', canDistribute: false });
    expect(screen.getByRole('radio', { name: /Change the transaction amount/ })).toBeDisabled();
    expect(screen.getByText(/amount is entered in another currency/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Spread/ })).toBeDisabled();
    expect(screen.getByText(/Not available while a line is a brokerage transaction/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Go back/ })).toBeEnabled();
  });

  it('says why the total cannot change when the lines add up to zero', () => {
    renderDialog({ splitsTotal: 0, remaining: 100, changeTotalBlocked: 'zeroLines' });
    expect(screen.getByRole('radio', { name: /Change the transaction amount/ })).toBeDisabled();
    expect(screen.getByText(/split lines add up to zero/)).toBeInTheDocument();
  });

  it('gives no reason beside an option that is available', () => {
    renderDialog();
    expect(screen.queryByText(/Not available/)).not.toBeInTheDocument();
  });
});
