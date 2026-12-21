import { describe, it, expect } from 'vitest';
import {
  RELEASE_1_24_MINOR,
  RELEASE_1_24_PACKAGE_DELIVERIES_TOUR,
  RELEASE_1_24_TOURS,
} from './release-1.24.0';
import { TOUR_ANCHORS } from '../anchors';
import type { TourAnchorId } from '../anchors';
import { getReleaseTours, getTourById } from '../registry';
import { isTourOfferable } from '../requirements';
import { DOCS_LINKS } from '@/lib/docs-links';
import en from '@/i18n/messages/en/tours.json';

const ANCHOR_VALUES = new Set<TourAnchorId>(Object.values(TOUR_ANCHORS));
const tour = RELEASE_1_24_PACKAGE_DELIVERIES_TOUR;
const step = (id: string) => tour.steps.find((s) => s.id === id);
const allMet = {
  transactionEntry: true,
  accountsExist: true,
  securitiesExist: true,
  ownerView: true,
  ownerSettings: true,
};
const HUB_STEPS = ['tab', 'summary', 'packages', 'unmatched'];
const FORM_STEPS = ['newTransaction', 'referenceNumber', 'closeForm'];
const IN_FORM = ['referenceNumber', 'closeForm'];

describe('1.24 package deliveries tour', () => {
  it('is registered on the 1.24 line under a stable id', () => {
    expect(RELEASE_1_24_MINOR).toBe('1.24');
    expect(tour.id).toBe('release-1.24.0/package-deliveries');
    expect(RELEASE_1_24_TOURS).toContain(tour);
    expect(tour.version).toBe('1.24');
    expect(getTourById(tour.id)).toBe(tour);
    expect(getReleaseTours('1.24.0').map((t) => t.id)).toContain(tour.id);
    expect(getReleaseTours('1.23.0').map((t) => t.id)).not.toContain(tour.id);
  });

  it('walks the dashboard, the Deliveries tab and the Reference Number field', () => {
    expect(tour.steps.map((s) => s.id)).toEqual(['welcome', 'dashboardWidget', ...HUB_STEPS, ...FORM_STEPS, 'done']);
  });

  it('opens route-agnostic, ends on a centered card and links the deliveries guide', () => {
    for (const id of ['welcome', 'done']) {
      expect(step(id)?.route).toBeUndefined();
      expect(step(id)?.routeMatch).toBeUndefined();
      expect(step(id)?.anchorId).toBeNull();
    }
    expect(tour.docs).toBe('deliveries');
    expect(tour.docs && DOCS_LINKS[tour.docs]).toBeTruthy();
  });

  it('references only declared anchors, one per anchored step', () => {
    const anchored = tour.steps.filter((s) => s.anchorId !== null);
    for (const s of anchored) expect(ANCHOR_VALUES.has(s.anchorId as TourAnchorId)).toBe(true);
    const ids = anchored.map((s) => s.anchorId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of tour.steps) {
      if (s.advance && 'anchorId' in s.advance) {
        expect(ANCHOR_VALUES.has(s.advance.anchorId)).toBe(true);
      }
    }
  });

  it('leaves the hub for the dashboard first, so the Deliveries tab is always pushed', () => {
    // The engine compares pathname only: from another tab of the hub it would
    // never move to ?tab=deliveries, so the step before the hub must navigate.
    expect(step('dashboardWidget')?.route).toBe('/dashboard');
    expect(step('dashboardWidget')?.anchorId).toBe(TOUR_ANCHORS.dashboardCustomize);
    expect(step('dashboardWidget')?.requires).toBeUndefined();
    const hubIndex = tour.steps.findIndex((s) => s.id === 'tab');
    expect(tour.steps[hubIndex - 1]?.id).toBe('dashboardWidget');
  });

  it('keeps every hub step on the Deliveries tab, matched by the hub pathname', () => {
    for (const id of HUB_STEPS) {
      expect(step(id)?.route).toBe('/email-receipts?tab=deliveries');
      expect(step(id)?.routeMatch).toBe('/email-receipts');
      expect(step(id)?.requires).toBeUndefined();
    }
    expect(step('tab')?.anchorId).toBe(TOUR_ANCHORS.emailReceiptsTabs);
    expect(step('summary')?.anchorId).toBe(TOUR_ANCHORS.deliveriesSummary);
    expect(step('packages')?.anchorId).toBe(TOUR_ANCHORS.deliveriesList);
    expect(step('unmatched')?.anchorId).toBe(TOUR_ANCHORS.deliveriesUnmatched);
  });

  it('stands in for the summary, which a reader with nothing tracked does not have', () => {
    expect(step('summary')?.fallbackWhenMissing).toBe(true);
    expect(step('summary')?.anchorTimeoutMs).toBeLessThanOrEqual(2500);
    // The package list and the unmatched section render in every loaded state.
    for (const id of ['packages', 'unmatched']) expect(step(id)?.fallbackWhenMissing).toBeUndefined();
  });

  it('waits for the reader to open the transaction form and leaves once it closes', () => {
    for (const id of FORM_STEPS) {
      expect(step(id)?.route).toBe('/transactions');
      expect(step(id)?.requires).toBe('transactionEntry');
    }
    expect(step('newTransaction')?.anchorId).toBe(TOUR_ANCHORS.transactionsNewButton);
    expect(step('newTransaction')?.advance).toEqual({ type: 'appear', anchorId: TOUR_ANCHORS.transactionForm });
    expect(step('referenceNumber')?.anchorId).toBe(TOUR_ANCHORS.transactionReferenceNumber);
    expect(step('referenceNumber')?.allowInteraction).toBe(true);
    expect(step('closeForm')?.anchorId).toBe(TOUR_ANCHORS.transactionFormActions);
    expect(step('closeForm')?.advance).toEqual({ type: 'disappear', anchorId: TOUR_ANCHORS.transactionForm });
    for (const id of IN_FORM) expect(step(id)?.skipOnBack).toBe(true);
  });

  it('is offered only to the owner', () => {
    expect(tour.requiresData).toBe('ownerView');
    expect(isTourOfferable(tour, allMet)).toBe(true);
    expect(isTourOfferable(tour, { ...allMet, ownerView: false, ownerSettings: false })).toBe(false);
    // An owner with no account still gets the tour, just without the form.
    expect(isTourOfferable(tour, { ...allMet, transactionEntry: false })).toBe(true);
  });

  it('has English copy for its title, every step and the summary stand-in', () => {
    const copy = en.release.v1_24_0.packageDeliveries as {
      title: string;
      steps: Record<string, { title: string; body: string; fallbackBody?: string }>;
    };
    expect(copy.title).toBeTruthy();
    expect(Object.keys(copy.steps)).toEqual(tour.steps.map((s) => s.id));
    for (const s of Object.values(copy.steps)) {
      expect(s.title).toBeTruthy();
      expect(s.body).toBeTruthy();
    }
    expect(copy.steps.summary.fallbackBody).toBeTruthy();
  });
});
