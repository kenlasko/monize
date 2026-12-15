import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@/test/render';
import { planFixture } from '@/test/retirement-plan-fixtures';
import { RetirementPlanYearForm } from './RetirementPlanYearForm';

const onSubmit = vi.fn();
const onCancel = vi.fn();

function twoLimitPlan(overrides = {}) {
  return planFixture({
    limits: [
      { id: 'lim-1', name: 'RRSP deduction limit', position: 0, roomMode: 'TOTAL', years: [{ taxYear: 2026, amount: 0 }] },
      { id: 'lim-2', name: 'Lifetime room', position: 1, roomMode: 'CUMULATIVE', years: [] },
    ],
    years: [{ taxYear: 2026, deadline: '2027-03-02' }],
    ...overrides,
  });
}

async function renderForm(plan = twoLimitPlan(), taxYear = 2026) {
  await act(async () => {
    render(<RetirementPlanYearForm plan={plan} taxYear={taxYear} onSubmit={onSubmit} onCancel={onCancel} />);
  });
}

async function save() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  });
}

function typeAmount(label: string, value: string) {
  const input = screen.getByLabelText(label);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
}

describe('RetirementPlanYearForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    onSubmit.mockResolvedValue(undefined);
  });

  it('sends only what was changed, so a figure entered elsewhere is not overwritten', async () => {
    await renderForm();
    expect(screen.getByLabelText('RRSP deduction limit (CAD)')).toHaveValue('0.00');
    expect(screen.getByLabelText('Lifetime room (CAD)')).toHaveValue('');
    typeAmount('Lifetime room (CAD)', '7000');
    await save();
    // Neither the stored deadline nor the stored 0 is sent back.
    expect(onSubmit).toHaveBeenCalledWith({ limits: [{ limitId: 'lim-2', amount: 7000 }] });
  });

  it('closes on an unedited save and sends nothing', async () => {
    await renderForm();
    await save();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalled();
  });

  it('sends null for an emptied amount, 0 for a typed zero and the number for a typed figure', async () => {
    await renderForm(twoLimitPlan({ limits: [
      { id: 'lim-1', name: 'RRSP deduction limit', position: 0, roomMode: 'TOTAL', years: [{ taxYear: 2026, amount: 18400 }] },
      { id: 'lim-2', name: 'Lifetime room', position: 1, roomMode: 'CUMULATIVE', years: [] },
    ] }));
    typeAmount('RRSP deduction limit (CAD)', '');
    typeAmount('Lifetime room (CAD)', '0');
    await save();
    expect(onSubmit.mock.calls[0][0].limits).toEqual([
      { limitId: 'lim-1', amount: null },
      { limitId: 'lim-2', amount: 0 },
    ]);
  });

  it('explains total against cumulative beside each field', async () => {
    await renderForm();
    expect(screen.getByText(/All the room this year has/)).toBeInTheDocument();
    expect(screen.getByText(/Only this year's new room/)).toBeInTheDocument();
  });

  it('names the default deadline and sends null for an emptied deadline', async () => {
    await renderForm();
    expect(screen.getByText(/Leave it empty to use the plan's default/)).toBeInTheDocument();
    const deadline = screen.getByLabelText('Deadline');
    fireEvent.change(deadline, { target: { value: '' } });
    fireEvent.blur(deadline);
    await save();
    expect(onSubmit).toHaveBeenCalledWith({ deadline: null, limits: [] });
  });

  it('offers the Monday after a weekend default, fills it only when asked and shows the window it gives', async () => {
    // Plan year 2025: the default deadline, 1 March 2026, is a Sunday.
    await renderForm(twoLimitPlan({ years: [] }), 2025);
    expect(screen.getByText(/falls on a weekend/)).toBeInTheDocument();
    expect(screen.getByTestId('entered-window')).toHaveTextContent(/2026/);
    expect(screen.getByLabelText('Deadline')).toHaveValue('');

    fireEvent.click(screen.getByRole('button', { name: /Use Monday/ }));
    expect(screen.queryByRole('button', { name: /Use Monday/ })).not.toBeInTheDocument();
    await save();
    expect(onSubmit.mock.calls[0][0].deadline).toBe('2026-03-02');
  });

  it('does not offer the suggestion when a deadline is stored or the default is a weekday', async () => {
    await renderForm(twoLimitPlan({ years: [{ taxYear: 2025, deadline: '2026-03-02' }] }), 2025);
    expect(screen.queryByRole('button', { name: /Use Monday/ })).not.toBeInTheDocument();
    await renderForm(twoLimitPlan({ years: [] }), 2026);
    expect(screen.queryByText(/falls on a weekend/)).not.toBeInTheDocument();
  });

  it("shows the server's refusal, keeps the form open and lets the user save again", async () => {
    onSubmit.mockRejectedValueOnce({ response: { data: { message: 'The deadline must be after the previous deadline' } } });
    await renderForm();
    typeAmount('Lifetime room (CAD)', '7000');
    await save();
    expect(await screen.findByRole('alert')).toHaveTextContent('The deadline must be after the previous deadline');
    expect(screen.getByLabelText('RRSP deduction limit (CAD)')).toBeInTheDocument();
    await save();
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('cancels', async () => {
    await renderForm();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
  });
});
