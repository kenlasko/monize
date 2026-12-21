import { describe, it, expect } from 'vitest';
import { RELEASE_1_23_MINOR, RELEASE_1_23_TAX_REPORTING_TOUR, RELEASE_1_23_TOURS } from './release-1.23.0';
import { TOUR_ANCHORS } from '../anchors';
import type { TourAnchorId } from '../anchors';
import { getReleaseTours, getTourById } from '../registry';
import { isTourOfferable } from '../requirements';
import { DOCS_LINKS } from '@/lib/docs-links';
import en from '@/i18n/messages/en/tours.json';

const ANCHOR_VALUES = new Set<TourAnchorId>(Object.values(TOUR_ANCHORS));
const tour = RELEASE_1_23_TAX_REPORTING_TOUR;
const step = (id: string) => tour.steps.find((s) => s.id === id);
const allMet = {
  transactionEntry: true,
  accountsExist: true,
  securitiesExist: true,
  ownerView: true,
  ownerSettings: true,
};
const IN_CATEGORY_FORM = ['categoryTax', 'closeCategory'];
const IN_ACCOUNT_FORM = ['taxAdvantaged', 'closeAccount'];

describe('1.23 tax reporting tour', () => {
  it('is registered on the 1.23 line under a stable id', () => {
    expect(RELEASE_1_23_MINOR).toBe('1.23');
    expect(RELEASE_1_23_TOURS.map((t) => t.id)).toEqual(['release-1.23.0/tax-reporting']);
    expect(tour.version).toBe('1.23');
    expect(getTourById(tour.id)).toBe(tour);
    expect(getReleaseTours('1.23.0').map((t) => t.id)).toEqual([tour.id]);
    expect(getReleaseTours('1.22.1').map((t) => t.id)).not.toContain(tour.id);
  });

  it('walks forms and lines, a category, an account, the tax year and the report', () => {
    expect(tour.steps.map((s) => s.id)).toEqual([
      'welcome',
      'taxFormsCard',
      'formsAndLines',
      'suggest',
      'openCategory',
      'categoryTax',
      'closeCategory',
      'openAccount',
      'taxAdvantaged',
      'closeAccount',
      'taxYearStart',
      'summaryToolbar',
      'summaryBody',
      'done',
    ]);
  });

  it('opens route-agnostic, ends on a centered card and links its guide section', () => {
    for (const id of ['welcome', 'done']) {
      expect(step(id)?.route).toBeUndefined();
      expect(step(id)?.anchorId).toBeNull();
    }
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

  it('waits for the reader to open the category form and leaves once it closes', () => {
    expect(step('openCategory')?.anchorId).toBe(TOUR_ANCHORS.categoriesNewButton);
    expect(step('openCategory')?.advance).toEqual({
      type: 'appear',
      anchorId: TOUR_ANCHORS.categoryTaxFields,
    });
    expect(step('categoryTax')?.anchorId).toBe(TOUR_ANCHORS.categoryTaxFields);
    expect(step('categoryTax')?.allowInteraction).toBe(true);
    expect(step('closeCategory')?.anchorId).toBe(TOUR_ANCHORS.categoryFormActions);
    expect(step('closeCategory')?.advance).toEqual({
      type: 'disappear',
      anchorId: TOUR_ANCHORS.categoryTaxFields,
    });
    for (const id of ['openCategory', ...IN_CATEGORY_FORM]) expect(step(id)?.route).toBe('/categories');
    for (const id of IN_CATEGORY_FORM) expect(step(id)?.skipOnBack).toBe(true);
  });

  it('waits for an account form with the switch, clear of the row actions, only when an account exists', () => {
    expect(step('openAccount')?.anchorId).toBeNull();
    expect(step('openAccount')?.unobtrusive).toBe(true);
    expect(step('openAccount')?.placement).toBe('left');
    expect(step('openAccount')?.advance).toEqual({
      type: 'appear',
      anchorId: TOUR_ANCHORS.accountTaxAdvantaged,
    });
    expect(step('taxAdvantaged')?.anchorId).toBe(TOUR_ANCHORS.accountTaxAdvantaged);
    expect(step('closeAccount')?.anchorId).toBe(TOUR_ANCHORS.accountFormActions);
    expect(step('closeAccount')?.advance).toEqual({
      type: 'disappear',
      anchorId: TOUR_ANCHORS.accountTaxAdvantaged,
    });
    for (const id of ['openAccount', ...IN_ACCOUNT_FORM]) {
      expect(step(id)?.route).toBe('/accounts');
      expect(step(id)?.requires).toBe('transactionEntry');
    }
    for (const id of IN_ACCOUNT_FORM) expect(step(id)?.skipOnBack).toBe(true);
  });

  it('points at the tax-year preference and the report on fixed routes', () => {
    expect(step('taxYearStart')?.route).toBe('/settings');
    expect(step('taxYearStart')?.anchorId).toBe(TOUR_ANCHORS.settingsTaxYearStart);
    expect(step('summaryToolbar')?.route).toBe('/reports/tax-summary');
    expect(step('summaryToolbar')?.anchorId).toBe(TOUR_ANCHORS.taxSummaryToolbar);
    expect(step('summaryBody')?.anchorId).toBeNull();
  });

  it('is offered only to the owner', () => {
    expect(tour.requiresData).toBe('ownerView');
    expect(isTourOfferable(tour, allMet)).toBe(true);
    expect(isTourOfferable(tour, { ...allMet, ownerView: false, ownerSettings: false })).toBe(false);
  });

  it('has English copy for its title and every step', () => {
    const copy = en.release.v1_23_0.taxReporting as {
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
