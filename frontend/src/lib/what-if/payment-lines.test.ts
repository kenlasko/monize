import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chequing, ids, override, rent, schedule, TODAY } from '@/test/what-if/fixtures';
import { paymentLines as linesOf } from './payment-lines';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';

const api = vi.hoisted(() => ({ getOverrideByDate: vi.fn(), getLoanOccurrences: vi.fn() }));
vi.mock('@/lib/scheduled-transactions', () => ({ scheduledTransactionsApi: api }));
const { projectPayrollOccurrence } = vi.hoisted(() => ({ projectPayrollOccurrence: vi.fn() }));
vi.mock('@/lib/forecast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/forecast')>()),
  projectPayrollOccurrence,
}));

const mortgage = schedule(ids.rent, { transferAccount: { accountType: 'MORTGAGE' } as never });
const priced = (slot: string, fields = {}) => ({ originalDate: slot, dueDate: slot, annualRate: 5, fees: [], amount: 800, ...fields });
const february = priced('2031-02-05', { dueDate: '2031-02-07', principal: 300, interest: 500 });
const loan = (...occurrences: object[]) => ({ status: 'priced', loanAccountId: 'loan', occurrences });

const paymentLines = (bills: ScheduledTransaction[], bill: ScheduledTransaction, slot: string, date: string | null = null) =>
  linesOf(bills, bill, slot, date, [chequing], TODAY);

describe('paymentLines', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getOverrideByDate.mockResolvedValue(null);
    api.getLoanOccurrences.mockResolvedValue(loan(priced('2031-01-05'), february, priced('2031-03-05'), priced('2031-04-05')));
    projectPayrollOccurrence.mockReturnValue(null);
  });

  it('finds the loan payment by its slot, on whatever day it now falls', async () => {
    const { loanOccurrence } = await paymentLines([mortgage], mortgage, '2031-02-05');
    expect(loanOccurrence).toEqual({ loanAccountId: 'loan', occurrence: february });
  });

  it('says a loan payment further off than the server prices is unknown, never the next one', async () => {
    const { loanOccurrence } = await paymentLines([mortgage], mortgage, '2040-02-05');
    expect(loanOccurrence?.occurrence).toMatchObject({
      originalDate: '2040-02-05', amount: null, principal: null, interest: null, complete: false,
    });
  });

  it('asks the server only about a bill that pays a loan', async () => {
    expect((await paymentLines([rent], rent, '2031-01-05')).loanOccurrence).toBeNull();
    expect(api.getLoanOccurrences).not.toHaveBeenCalled();
    api.getLoanOccurrences.mockResolvedValue({ status: 'declined', loanAccountId: null, occurrences: [] });
    expect((await paymentLines([mortgage], mortgage, '2031-01-05')).loanOccurrence).toBeNull();
  });

  it('takes the deductions of the day the payment now falls on', async () => {
    const edit = override('2031-02-05', { overrideDate: '2031-02-09' });
    api.getOverrideByDate.mockResolvedValue(edit);
    projectPayrollOccurrence.mockReturnValue({ 'cat-ei': [-36] });
    expect(await paymentLines([rent], rent, '2031-02-05')).toEqual({
      existingOverride: edit, loanOccurrence: null, payrollDeductions: { 'cat-ei': [-36] },
    });
    expect(projectPayrollOccurrence).toHaveBeenCalledWith([expect.anything()], ids.rent, '2031-02-09', TODAY, '2031-02-05');
  });

  it('takes them on the day the plan moves the payment to', async () => {
    await paymentLines([rent], rent, '2031-02-05', '2032-01-02');
    const [bills, , day] = projectPayrollOccurrence.mock.calls[0];
    expect(day).toBe('2032-01-02');
    expect(bills[0].futureOverrides).toMatchObject([{ originalDate: '2031-02-05', overrideDate: '2032-01-02', amount: null }]);
  });

  it.each<[string, string, object[], boolean]>([
    ['between the same two payments at one rate', '2031-02-20', [], true],
    ['back, over no other payment', '2031-01-20', [], true],
    ['past the next payment', '2031-03-20', [], false],
    ['before the first payment priced', '2031-01-02', [], false],
    ['across a change of rate', '2031-02-20', [priced('2031-01-05'), february, priced('2031-03-05', { annualRate: 6 })], false],
    ['across a change of fees', '2031-02-20', [priced('2031-01-05'), february, priced('2031-03-05', { fees: [{}] })], false],
  ])('of a loan payment moved %s', async (_name, day, occurrences, known) => {
    if (occurrences.length > 0) api.getLoanOccurrences.mockResolvedValue(loan(...occurrences));
    const { loanOccurrence } = await paymentLines([mortgage], mortgage, '2031-02-05', day);
    expect(loanOccurrence?.occurrence.interest).toBe(known ? 500 : null);
  });

  it('rejects when the loan payments cannot be read', async () => {
    api.getLoanOccurrences.mockRejectedValue(new Error('down'));
    await expect(paymentLines([mortgage], mortgage, '2031-02-05')).rejects.toThrow('down');
  });
});
