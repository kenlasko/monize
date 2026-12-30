import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ids, override, rent, schedule, TODAY } from '@/test/what-if/fixtures';
import { paymentLines } from './payment-lines';

const api = vi.hoisted(() => ({ getOverrideByDate: vi.fn(), getLoanOccurrences: vi.fn() }));
vi.mock('@/lib/scheduled-transactions', () => ({ scheduledTransactionsApi: api }));
const { projectPayrollOccurrence } = vi.hoisted(() => ({ projectPayrollOccurrence: vi.fn() }));
vi.mock('@/lib/forecast', () => ({ projectPayrollOccurrence }));

const mortgage = schedule(ids.rent, { transferAccount: { accountType: 'MORTGAGE' } as never });
const february = { originalDate: '2031-02-05', dueDate: '2031-02-07', amount: 800, principal: 300, interest: 500 };
const priced = { status: 'priced', loanAccountId: 'loan', occurrences: [{ originalDate: '2031-01-05' }, february] };

describe('paymentLines', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getOverrideByDate.mockResolvedValue(null);
    api.getLoanOccurrences.mockResolvedValue(priced);
    projectPayrollOccurrence.mockReturnValue(null);
  });

  it('finds the loan payment by its slot, on whatever day it now falls', async () => {
    const { loanOccurrence } = await paymentLines([mortgage], mortgage, '2031-02-05', TODAY);
    expect(loanOccurrence).toEqual({ loanAccountId: 'loan', occurrence: february });
  });

  it('says a loan payment further off than the server prices is unknown, never the next one', async () => {
    const { loanOccurrence } = await paymentLines([mortgage], mortgage, '2040-02-05', TODAY);
    expect(loanOccurrence?.occurrence).toMatchObject({
      originalDate: '2040-02-05', amount: null, principal: null, interest: null, complete: false,
    });
  });

  it('asks the server only about a bill that pays a loan', async () => {
    expect((await paymentLines([rent], rent, '2031-01-05', TODAY)).loanOccurrence).toBeNull();
    expect(api.getLoanOccurrences).not.toHaveBeenCalled();
    api.getLoanOccurrences.mockResolvedValue({ status: 'declined', loanAccountId: null, occurrences: [] });
    expect((await paymentLines([mortgage], mortgage, '2031-01-05', TODAY)).loanOccurrence).toBeNull();
  });

  it('takes the deductions of the day the payment now falls on', async () => {
    const edit = override('2031-02-05', { overrideDate: '2031-02-09' });
    api.getOverrideByDate.mockResolvedValue(edit);
    projectPayrollOccurrence.mockReturnValue({ 'cat-ei': 36 });
    expect(await paymentLines([rent], rent, '2031-02-05', TODAY)).toEqual({
      existingOverride: edit, loanOccurrence: null, payrollDeductions: { 'cat-ei': 36 },
    });
    expect(projectPayrollOccurrence).toHaveBeenCalledWith([rent], ids.rent, '2031-02-09', TODAY);
  });

  it('rejects when the loan payments cannot be read', async () => {
    api.getLoanOccurrences.mockRejectedValue(new Error('down'));
    await expect(paymentLines([mortgage], mortgage, '2031-02-05', TODAY)).rejects.toThrow('down');
  });
});
