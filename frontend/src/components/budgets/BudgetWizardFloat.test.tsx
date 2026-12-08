import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@/test/render';
import { BudgetWizardFloat } from './BudgetWizardFloat';
import { getSelectByLabel } from '@/test/icon-select';

describe('BudgetWizardFloat', () => {
  it('switches the float on with monthly rollover pre-selected', () => {
    const onChange = vi.fn();
    render(
      <BudgetWizardFloat float={null} currencyCode="CAD" incomeLinked={false} onChange={onChange} />,
    );

    expect(screen.queryByLabelText('Float Amount')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /Add a float/ }));

    expect(onChange).toHaveBeenCalledWith({ amount: 0, rolloverType: 'MONTHLY' });
  });

  it('edits the amount and rollover, and switches the float off', () => {
    const onChange = vi.fn();
    render(
      <BudgetWizardFloat
        float={{ amount: 1000, rolloverType: 'MONTHLY' }}
        currencyCode="CAD"
        incomeLinked={false}
        onChange={onChange}
      />,
    );

    const amount = screen.getByLabelText('Float Amount');
    fireEvent.focus(amount);
    fireEvent.change(amount, { target: { value: '1200' } });
    fireEvent.blur(amount);
    expect(onChange).toHaveBeenLastCalledWith({ amount: 1200, rolloverType: 'MONTHLY' });

    fireEvent.change(getSelectByLabel('Rollover Type'), { target: { value: 'NONE' } });
    expect(onChange).toHaveBeenLastCalledWith({ amount: 1000, rolloverType: 'NONE' });

    fireEvent.click(screen.getByRole('checkbox', { name: /Add a float/ }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('labels the amount as a percentage on an income-linked budget', () => {
    render(
      <BudgetWizardFloat
        float={{ amount: 15, rolloverType: 'MONTHLY' }}
        currencyCode="CAD"
        incomeLinked={true}
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Float (% of income)')).toBeInTheDocument();
  });
});
