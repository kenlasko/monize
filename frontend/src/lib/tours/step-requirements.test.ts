import { describe, it, expect } from 'vitest';
import { stepRequirements, stepRequirementsMet } from './step-requirements';
import type { TourRequirementMap } from './requirements';

const met = (overrides: Partial<TourRequirementMap>): TourRequirementMap => ({
  transactionEntry: true,
  securitiesExist: true,
  accountsExist: true,
  ownerView: true,
  ownerSettings: true,
  ...overrides,
});

describe('step requirements', () => {
  it('reads one requirement or several as a list', () => {
    expect(stepRequirements(undefined)).toEqual([]);
    expect(stepRequirements({})).toEqual([]);
    expect(stepRequirements({ requires: 'ownerView' })).toEqual(['ownerView']);
    expect(stepRequirements({ requires: ['ownerView', 'transactionEntry'] })).toEqual([
      'ownerView',
      'transactionEntry',
    ]);
  });

  it('meets a step only when every requirement it names is met', () => {
    const step = { requires: ['ownerView', 'transactionEntry'] as const };
    expect(stepRequirementsMet(step, met({}))).toBe(true);
    expect(stepRequirementsMet(step, met({ transactionEntry: false }))).toBe(false);
    expect(stepRequirementsMet(step, met({ ownerView: false }))).toBe(false);
  });

  it('waits on an unresolved lookup, except for a step with no requirement', () => {
    expect(stepRequirementsMet({ requires: 'ownerView' }, null)).toBe(false);
    expect(stepRequirementsMet({}, null)).toBe(true);
  });
});
