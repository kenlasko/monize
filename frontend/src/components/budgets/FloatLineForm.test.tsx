import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@/test/render';
import { FloatLineForm } from './FloatLineForm';
import { getSelectByLabel } from '@/test/icon-select';

describe('FloatLineForm', () => {
  it('pre-selects monthly rollover and saves the amount with it', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<FloatLineForm currencyCode="CAD" onSave={onSave} onCancel={vi.fn()} />);

    expect(getSelectByLabel('Rollover Type')).toHaveValue('MONTHLY');
    const amount = screen.getByLabelText('Float Amount');
    fireEvent.focus(amount);
    fireEvent.change(amount, { target: { value: '1000' } });
    fireEvent.blur(amount);
    fireEvent.click(screen.getByText('Add'));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({ amount: 1000, rolloverType: 'MONTHLY' }),
    );
  });

  it('saves a float that resets each period when rollover is switched off', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<FloatLineForm currencyCode="CAD" onSave={onSave} onCancel={vi.fn()} />);

    fireEvent.change(getSelectByLabel('Rollover Type'), { target: { value: 'NONE' } });
    fireEvent.click(screen.getByText('Add'));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({ amount: 0, rolloverType: 'NONE' }),
    );
  });

  it('takes a percentage of income on an income-linked budget', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <FloatLineForm currencyCode="CAD" incomeLinked onSave={onSave} onCancel={vi.fn()} />,
    );

    expect(screen.queryByLabelText('Float Amount')).not.toBeInTheDocument();
    const percent = screen.getByLabelText('Float (% of income)');
    fireEvent.focus(percent);
    fireEvent.change(percent, { target: { value: '15' } });
    fireEvent.blur(percent);
    fireEvent.click(screen.getByText('Add'));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({ amount: 15, rolloverType: 'MONTHLY' }),
    );
  });

  it('cancels without saving', () => {
    const onSave = vi.fn();
    const onCancel = vi.fn();
    render(<FloatLineForm currencyCode="CAD" onSave={onSave} onCancel={onCancel} />);

    fireEvent.click(screen.getByText('Cancel'));

    expect(onCancel).toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('says an Annual budget float is per year, but not a percentage of income (#2710 M-14)', () => {
    const { unmount } = render(
      <FloatLineForm currencyCode="CAD" budgetType="ANNUAL" onSave={vi.fn()} onCancel={vi.fn()} />,
    );
    expect(screen.getByText('Per year. Each month plans a twelfth of it.')).toBeInTheDocument();
    unmount();

    render(
      <FloatLineForm
        currencyCode="CAD"
        budgetType="ANNUAL"
        incomeLinked
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.queryByText(/^Per year\./)).not.toBeInTheDocument();
  });
});
