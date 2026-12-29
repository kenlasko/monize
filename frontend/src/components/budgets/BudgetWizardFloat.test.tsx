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

    expect(screen.queryByLabelText('Monthly Float Amount')).not.toBeInTheDocument();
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

    const amount = screen.getByLabelText('Monthly Float Amount');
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

  it('starts the float at the suggested amount and names it', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <BudgetWizardFloat
        float={null}
        currencyCode="CAD"
        incomeLinked={false}
        suggestedAmount={280.75}
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole('checkbox', { name: /Add a float/ }));
    expect(onChange).toHaveBeenCalledWith({ amount: 280.75, rolloverType: 'MONTHLY' });

    rerender(
      <BudgetWizardFloat
        float={{ amount: 280.75, rolloverType: 'MONTHLY' }}
        currencyCode="CAD"
        incomeLinked={false}
        suggestedAmount={280.75}
        onChange={onChange}
      />,
    );
    expect(screen.getByText(/^Suggested: \$280\.75, your average monthly spending/)).toBeInTheDocument();
    // Already the suggestion: nothing to apply.
    expect(screen.queryByRole('button', { name: 'Use suggestion' })).not.toBeInTheDocument();
  });

  it('offers the suggestion again once the amount differs', () => {
    const onChange = vi.fn();
    render(
      <BudgetWizardFloat
        float={{ amount: 500, rolloverType: 'NONE' }}
        currencyCode="CAD"
        incomeLinked={false}
        suggestedAmount={280.75}
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Use suggestion' }));
    expect(onChange).toHaveBeenCalledWith({ amount: 280.75, rolloverType: 'NONE' });
  });

  it('suggests a percentage on an income-linked budget', () => {
    render(
      <BudgetWizardFloat
        float={{ amount: 5, rolloverType: 'MONTHLY' }}
        currencyCode="CAD"
        incomeLinked={true}
        suggestedAmount={5.62}
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByText(/^Suggested: 5\.62%/)).toBeInTheDocument();
  });

  it('suggests nothing without a history', () => {
    render(
      <BudgetWizardFloat
        float={{ amount: 0, rolloverType: 'MONTHLY' }}
        currencyCode="CAD"
        incomeLinked={false}
        suggestedAmount={null}
        onChange={vi.fn()}
      />,
    );

    expect(screen.queryByText(/^Suggested:/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use suggestion' })).not.toBeInTheDocument();
  });
});
