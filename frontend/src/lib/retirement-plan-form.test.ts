import { describe, it, expect } from 'vitest';
import type { Account } from '@/types/account';
import type { RetirementPlan } from '@/types/retirement-plan';
import {
  accountEntities,
  datesOverlap,
  emptyAccount,
  emptyKind,
  isStoredUntracked,
  limitHasFigures,
  newPlanValues,
  planPayload,
  planValues,
  planYearOf,
} from './retirement-plan-form';
import { storedDeadlinesOf } from './retirement-plan-window';

const account = (over: Partial<Account>): Account =>
  ({ accountType: 'SAVINGS', accountSubType: null, linkedAccountId: null, isClosed: false, ...over }) as Account;

const BROKERAGE = account({
  id: 'brk',
  name: 'RRSP - Brokerage',
  accountType: 'INVESTMENT',
  accountSubType: 'INVESTMENT_BROKERAGE',
  linkedAccountId: 'csh',
});
const CASH = account({
  id: 'csh',
  name: 'RRSP - Cash',
  accountType: 'INVESTMENT',
  accountSubType: 'INVESTMENT_CASH',
  linkedAccountId: 'brk',
});
const SAVINGS = account({ id: 'sav', name: 'Old RRSP' });
const entities = accountEntities([BROKERAGE, CASH, SAVINGS], (name) => name.replace(/ - (Brokerage|Cash)$/, ''));

const plan: RetirementPlan = {
  id: 'plan',
  name: "Ken's RRSP",
  holderName: 'Ken',
  currencyCode: 'CAD',
  deadlineMonth: 3,
  deadlineDay: 1,
  deadlineYearOffset: 1,
  accounts: [
    { id: 'a1', accountId: 'brk', validFrom: '2022-01-01', validTo: null },
    { id: 'a2', accountId: 'csh', validFrom: '2022-01-01', validTo: null },
    { id: 'a3', accountId: 'sav', validFrom: null, validTo: '2021-12-31' },
  ],
  limits: [
    { id: 'l1', name: 'Own', position: 0, roomMode: 'TOTAL', years: [{ taxYear: 2026, amount: 0 }] },
    { id: 'l2', name: 'Overall', position: 1, roomMode: 'CUMULATIVE', years: [] },
  ],
  kinds: [
    {
      id: 'k1',
      name: 'Personal',
      position: 0,
      limitId: 'l1',
      categoryId: 'cat',
      payeeId: null,
      matchTransfersIn: false,
      taxTreatment: 'DEDUCTIBLE',
      taxFormId: 'form',
      taxFormLineId: 'line',
      taxFormCopy: '2',
    },
    {
      id: 'k2',
      name: 'Employer',
      position: 1,
      limitId: 'l2',
      categoryId: null,
      payeeId: 'payee',
      matchTransfersIn: true,
      // A deleted form leaves the treatment and the copy.
      taxTreatment: 'INFORMATIONAL',
      taxFormId: null,
      taxFormLineId: null,
      taxFormCopy: 'A',
    },
    {
      id: 'k3',
      name: 'Not tracked',
      position: 2,
      limitId: null,
      categoryId: null,
      payeeId: null,
      matchTransfersIn: false,
      taxTreatment: null,
      taxFormId: null,
      taxFormLineId: null,
      taxFormCopy: null,
    },
  ],
  years: [{ taxYear: 2025, deadline: '2026-03-02' }],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

describe('planValues and planPayload', () => {
  it('sends back what is stored for an unedited plan, the pair named once', () => {
    const { id: _id, years: _years, createdAt: _created, updatedAt: _updated, ...scalars } = plan;
    expect(planPayload(planValues(plan, entities), plan, entities)).toEqual({
      ...scalars,
      accounts: [
        { accountId: 'brk', validFrom: '2022-01-01', validTo: null },
        { accountId: 'sav', validFrom: null, validTo: '2021-12-31' },
      ],
      limits: plan.limits.map(({ id, name, roomMode }) => ({ id, name, roomMode })),
      kinds: plan.kinds.map(({ position: _position, limitId: _limitId, ...kind }, index) => ({
        ...kind,
        limitIndex: [0, 1, null][index],
      })),
    });
  });

  it('keeps a pair as two rows where its halves hold different dates', () => {
    const uneven = { ...plan, accounts: [plan.accounts[0], { ...plan.accounts[1], validFrom: null }] };
    expect(planValues(uneven, entities).accounts).toEqual([
      { accountId: 'brk', validFrom: '2022-01-01', validTo: '' },
      { accountId: 'brk', validFrom: '', validTo: '' },
    ]);
    // Naming either row would store both halves for it, so unedited they go back as stored.
    expect(planPayload(planValues(uneven, entities), uneven, entities).accounts).toEqual([
      { accountId: 'brk', validFrom: '2022-01-01', validTo: null },
      { accountId: 'csh', validFrom: null, validTo: null },
    ]);
  });

  it('sends a half stored alone back as it is until the accounts are edited', () => {
    const lone = { ...plan, accounts: [{ ...plan.accounts[1] }] };
    const values = planValues(lone, entities);
    expect(values.accounts).toEqual([{ accountId: 'brk', validFrom: '2022-01-01', validTo: '' }]);
    expect(planPayload(values, lone, entities).accounts).toEqual([
      { accountId: 'csh', validFrom: '2022-01-01', validTo: null },
    ]);
    const edited = { ...values, accounts: [{ ...values.accounts[0], validFrom: '2023-01-01' }] };
    expect(planPayload(edited, lone, entities).accounts).toEqual([
      { accountId: 'brk', validFrom: '2023-01-01', validTo: null },
    ]);
  });

  it('follows each limit by its key when limits are reordered, added or removed', () => {
    const values = planValues(plan, entities);
    const indexes = (limits: typeof values.limits) =>
      planPayload({ ...values, limits }, plan, entities).kinds?.map((kind) => kind.limitIndex);
    const [first, second] = values.limits;
    const added = { key: 'new', storedId: '', name: 'New', roomMode: 'TOTAL' as const };

    expect(indexes([second, first])).toEqual([1, 0, null]);
    expect(indexes([added, first, second])).toEqual([1, 2, null]);
    expect(indexes([second])).toEqual([null, 0, null]);
    expect(planPayload({ ...values, limits: [added] }, plan, entities).limits).toEqual([
      { name: 'New', roomMode: 'TOTAL' },
    ]);
  });

  it('trims text, clears an emptied field with null and drops tax fields with no treatment or form', () => {
    const values = planValues(plan, entities);
    const payload = planPayload(
      {
        ...values,
        name: '  RRSP ',
        holderName: ' ',
        kinds: [
          { ...values.kinds[0], categoryId: '', payeeId: 'p', taxTreatment: '' },
          { ...values.kinds[0], taxFormId: '' },
        ],
      },
      plan,
      entities,
    );
    expect(payload).toMatchObject({ name: 'RRSP', holderName: null });
    expect(payload.kinds?.[0]).toMatchObject({
      categoryId: null,
      payeeId: 'p',
      taxTreatment: null,
      taxFormId: null,
      taxFormLineId: null,
      taxFormCopy: null,
    });
    expect(payload.kinds?.[1]).toMatchObject({ taxTreatment: 'DEDUCTIBLE', taxFormId: null, taxFormLineId: null, taxFormCopy: '2' });
  });

  it('starts a new plan with the calendar year, one account to choose and one kind on one limit', () => {
    const values = newPlanValues({ currencyCode: 'CAD', limitKey: 'k', limitName: 'Limit', kindName: 'Kind' });
    expect(values).toMatchObject({ deadlineMonth: 12, deadlineDay: 31, deadlineYearOffset: 0, accounts: [emptyAccount()] });
    expect(values.limits).toEqual([{ key: 'k', storedId: '', name: 'Limit', roomMode: 'TOTAL' }]);
    expect(values.kinds).toEqual([emptyKind('k', 'Kind')]);
  });
});

describe('the form rules', () => {
  it('accepts only a stored kind that already had nothing to match on', () => {
    const [personal, , untracked] = planValues(plan, entities).kinds;
    expect(isStoredUntracked(untracked, plan.kinds)).toBe(true);
    expect(isStoredUntracked({ ...personal, categoryId: '' }, plan.kinds)).toBe(false);
    expect(isStoredUntracked(emptyKind('l1'), plan.kinds)).toBe(false);
  });

  it('counts both ends of a range and reads an empty end as open', () => {
    const range = (validFrom: string, validTo: string) => ({ validFrom, validTo });
    expect(datesOverlap(range('', '2021-12-31'), range('2022-01-01', ''))).toBe(false);
    expect(datesOverlap(range('', '2022-01-01'), range('2022-01-01', ''))).toBe(true);
    expect(datesOverlap(range('', ''), range('2022-01-01', '2022-02-01'))).toBe(true);
  });

  it('reads a stored figure of zero as a figure', () => {
    expect(limitHasFigures(plan, 'l1')).toBe(true);
    expect(limitHasFigures(plan, 'l2')).toBe(false);
    expect(limitHasFigures(undefined, '')).toBe(false);
  });

  it('names the plan year of a date as spec table B does', () => {
    const stored = storedDeadlinesOf(plan.years);
    const years = ['2026-03-02', '2026-03-03', '2026-12-31', '2027-03-01', '2027-03-02'].map((date) =>
      planYearOf(plan, stored, date),
    );
    expect(years).toEqual([2025, 2026, 2026, 2026, 2027]);
  });
});
