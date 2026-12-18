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
      canChangeTotal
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
    fireEvent.click(screen.getByRole('radio', { name: /uncategorized/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onReturn).toHaveBeenCalledTimes(1);
    expect(onResolve).not.toHaveBeenCalled();
  });

  it.each([
    [/Change the transaction amount/, 'changeTotal'],
    [/Spread/, 'distribute'],
    [/uncategorized/, 'leaveUncategorized'],
  ])('resolves with the chosen option %s', (name, resolution) => {
    const { onResolve } = renderDialog();
    fireEvent.click(screen.getByRole('radio', { name }));
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(onResolve).toHaveBeenCalledWith(resolution);
  });

  it('disables the options that cannot apply, and says why distribution is off', () => {
    renderDialog({ canChangeTotal: false, canDistribute: false });
    expect(screen.getByRole('radio', { name: /Change the transaction amount/ })).toBeDisabled();
    expect(screen.getByRole('radio', { name: /Spread/ })).toBeDisabled();
    expect(screen.getByText(/Not available while a line is an investment/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /uncategorized/ })).toBeEnabled();
  });
});
