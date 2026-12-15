import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  isPlanYearOpen,
  RETIREMENT_PLAN_YEARS_STORAGE_KEY,
  useRetirementPlanYearsStore,
} from './retirementPlanYearsStore';

/** A fresh copy of the store, which reads localStorage once, when it is created. */
async function reloadStore() {
  vi.resetModules();
  return (await import('./retirementPlanYearsStore')).useRetirementPlanYearsStore;
}

describe('retirementPlanYearsStore', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useRetirementPlanYearsStore.setState({ choices: {} });
  });

  it('opens only the current plan year until a choice is made, and keeps the choice', () => {
    expect(isPlanYearOpen({}, 'p1', 2026, 2026)).toBe(true);
    expect(isPlanYearOpen({}, 'p1', 2025, 2026)).toBe(false);

    const { setYearOpen } = useRetirementPlanYearsStore.getState();
    setYearOpen('p1', 2025, true);
    setYearOpen('p1', 2026, false);

    const { choices } = useRetirementPlanYearsStore.getState();
    expect(isPlanYearOpen(choices, 'p1', 2025, 2026)).toBe(true);
    expect(isPlanYearOpen(choices, 'p1', 2026, 2026)).toBe(false);
    // Another plan, and a plan year that has since begun, follow the rule.
    expect(isPlanYearOpen(choices, 'p2', 2026, 2026)).toBe(true);
    expect(isPlanYearOpen(choices, 'p1', 2027, 2027)).toBe(true);
  });

  it('sets every year of the plans given and forgets a plan that is gone', () => {
    const { setYearOpen, setAllOpen } = useRetirementPlanYearsStore.getState();
    setYearOpen('gone', 2020, true);
    setAllOpen([{ planId: 'p1', years: [2026, 2025] }], true);
    expect(useRetirementPlanYearsStore.getState().choices).toEqual({ p1: { 2025: true, 2026: true } });
    setAllOpen([{ planId: 'p1', years: [2026, 2025] }], false);
    expect(useRetirementPlanYearsStore.getState().choices).toEqual({ p1: { 2025: false, 2026: false } });
  });

  it('survives a reload of the page', async () => {
    useRetirementPlanYearsStore.getState().setYearOpen('p1', 2025, true);
    const reloaded = await reloadStore();
    expect(reloaded.getState().choices).toEqual({ p1: { 2025: true } });
  });

  it.each([
    ['a truncated entry', '{"state":{"choi'],
    ['no choices', '{"state":{},"version":0}'],
    ['a choice that is not a map', '{"state":{"choices":{"p1":7}},"version":0}'],
    ['a year that is not a boolean', '{"state":{"choices":{"p1":{"2025":"yes"}}},"version":0}'],
  ])('falls back to the rule for %s', async (_name, stored) => {
    window.localStorage.setItem(RETIREMENT_PLAN_YEARS_STORAGE_KEY, stored);
    const { choices } = (await reloadStore()).getState();
    expect(isPlanYearOpen(choices, 'p1', 2025, 2026)).toBe(false);
    expect(isPlanYearOpen(choices, 'p1', 2026, 2026)).toBe(true);
  });
});
