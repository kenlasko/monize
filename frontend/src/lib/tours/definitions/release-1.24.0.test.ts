import { describe, it, expect } from 'vitest';
import {
  RELEASE_1_24_MINOR,
  RELEASE_1_24_RETIREMENT_ACCOUNTS_TOUR,
  RELEASE_1_24_TOURS,
} from './release-1.24.0';
import { TOUR_ANCHORS } from '../anchors';
import type { TourAnchorId } from '../anchors';
import { getReleaseTours, getTourById } from '../registry';
import { isTourOfferable } from '../requirements';
import { DOCS_LINKS } from '@/lib/docs-links';
import en from '@/i18n/messages/en/tours.json';

const ANCHOR_VALUES = new Set<TourAnchorId>(Object.values(TOUR_ANCHORS));
const tour = RELEASE_1_24_RETIREMENT_ACCOUNTS_TOUR;
const step = (id: string) => tour.steps.find((s) => s.id === id);
const allMet = {
  transactionEntry: true,
  accountsExist: true,
  securitiesExist: true,
  ownerView: true,
  ownerSettings: true,
};
const IN_PLAN_FORM = ['accounts', 'deadline', 'limits', 'kinds', 'closePlan'];
const PAGE = '/taxes/retirement-accounts';

describe('1.24 retirement accounts tour', () => {
  it('is registered on the 1.24 line under a stable id', () => {
    expect(RELEASE_1_24_MINOR).toBe('1.24');
    expect(RELEASE_1_24_TOURS.map((t) => t.id)).toEqual([
      'release-1.24.0/retirement-accounts',
      'release-1.24.0/package-deliveries',
    ]);
    expect(tour.version).toBe('1.24');
    expect(getTourById(tour.id)).toBe(tour);
    expect(getReleaseTours('1.24.0').map((t) => t.id)).toContain(tour.id);
    expect(getReleaseTours('1.23.0').map((t) => t.id)).not.toContain(tour.id);
  });

  it('walks the Taxes card, the plan form, the plan cards and the Tax Summary', () => {
    expect(tour.steps.map((s) => s.id)).toEqual([
      'welcome',
      'retirementCard',
      'openPlan',
      ...IN_PLAN_FORM,
      'planCards',
      'taxSummary',
      'done',
    ]);
  });

  it('opens route-agnostic, ends on a centered card and links its guide section', () => {
    for (const id of ['welcome', 'done']) {
      expect(step(id)?.route).toBeUndefined();
      expect(step(id)?.anchorId).toBeNull();
    }
    expect(tour.docs).toBe('retirementAccounts');
    expect(tour.docs && DOCS_LINKS[tour.docs]).toBeTruthy();
  });

  it('references only declared anchors, one per anchored step, and no dynamic route', () => {
    const anchored = tour.steps.filter((s) => s.anchorId !== null);
    for (const s of anchored) expect(ANCHOR_VALUES.has(s.anchorId as TourAnchorId)).toBe(true);
    const ids = anchored.map((s) => s.anchorId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of tour.steps) {
      if (s.advance && 'anchorId' in s.advance) {
        expect(ANCHOR_VALUES.has(s.advance.anchorId)).toBe(true);
      }
      expect(s.routeMatch).toBeUndefined();
    }
  });

  it('points at the Retirement Accounts card on the Taxes page', () => {
    expect(step('retirementCard')?.route).toBe('/taxes');
    expect(step('retirementCard')?.anchorId).toBe(TOUR_ANCHORS.taxesRetirementAccounts);
  });

  it('waits for the reader to open the plan form and leaves once it closes', () => {
    expect(step('openPlan')?.anchorId).toBe(TOUR_ANCHORS.retirementNewPlanButton);
    expect(step('openPlan')?.advance).toEqual({ type: 'appear', anchorId: TOUR_ANCHORS.retirementPlanAccounts });
    expect(step('accounts')?.anchorId).toBe(TOUR_ANCHORS.retirementPlanAccounts);
    expect(step('deadline')?.anchorId).toBe(TOUR_ANCHORS.retirementPlanDeadline);
    expect(step('limits')?.anchorId).toBe(TOUR_ANCHORS.retirementPlanLimits);
    expect(step('kinds')?.anchorId).toBe(TOUR_ANCHORS.retirementPlanKinds);
    for (const id of ['accounts', 'deadline', 'limits', 'kinds']) expect(step(id)?.allowInteraction).toBe(true);
    expect(step('closePlan')?.anchorId).toBe(TOUR_ANCHORS.retirementPlanFormActions);
    expect(step('closePlan')?.advance).toEqual({ type: 'disappear', anchorId: TOUR_ANCHORS.retirementPlanAccounts });
    for (const id of ['openPlan', ...IN_PLAN_FORM]) expect(step(id)?.route).toBe(PAGE);
    for (const id of IN_PLAN_FORM) expect(step(id)?.skipOnBack).toBe(true);
  });

  it('describes the plan cards without anchoring one, since a new reader has none', () => {
    expect(step('planCards')?.route).toBe(PAGE);
    expect(step('planCards')?.anchorId).toBeNull();
    expect(step('planCards')?.unobtrusive).toBe(true);
  });

  it('ends on the Tax Summary toolbar, which renders in every state of the report', () => {
    expect(step('taxSummary')?.route).toBe('/reports/tax-summary');
    expect(step('taxSummary')?.anchorId).toBe(TOUR_ANCHORS.taxSummaryToolbar);
  });

  it('is offered only to the owner', () => {
    expect(tour.requiresData).toBe('ownerView');
    expect(isTourOfferable(tour, allMet)).toBe(true);
    expect(isTourOfferable(tour, { ...allMet, ownerView: false, ownerSettings: false })).toBe(false);
  });

  it('has English copy for its title and every step', () => {
    const copy = en.release.v1_24_0.retirementAccounts as {
      title: string;
      steps: Record<string, { title: string; body: string }>;
    };
    expect(copy.title).toBeTruthy();
    expect(Object.keys(copy.steps)).toEqual(tour.steps.map((s) => s.id));
    for (const s of Object.values(copy.steps)) {
      expect(s.title).toBeTruthy();
      expect(s.body).toBeTruthy();
    }
  });
});
