import { describe, it, expect } from 'vitest';
import { GETTING_THE_MOST_TOUR } from './getting-the-most';
import { ALL_TOURS, getTourById } from '../registry';
import { groupToursByArea } from '../catalog';
import { DOCS_LINKS } from '@/lib/docs-links';
import enTours from '@/i18n/messages/en/tours.json';

const tour = GETTING_THE_MOST_TOUR;
const step = (id: string) => tour.steps.find((s) => s.id === id);
const copy = enTours.intro.gettingTheMost.steps;

describe('getting the most out of Monize tour', () => {
  it('is registered under a stable id in the Getting started area', () => {
    expect(tour.id).toBe('intro/getting-the-most');
    expect(tour.area).toBe('intro');
    expect(tour.version).toBeUndefined();
    expect(tour.requiresData).toBeUndefined();
    expect(getTourById(tour.id)).toBe(tour);
    const intro = groupToursByArea(ALL_TOURS).find((g) => g.area === 'intro');
    // Right after the introduction, ahead of the release tours in the area.
    expect(intro?.tours.slice(0, 2).map((t) => t.id)).toEqual(['intro/basics', tour.id]);
  });

  it('covers the tips the issue asked for, in order', () => {
    expect(tour.steps.map((s) => s.id)).toEqual([
      'welcome',
      'payeeLookup',
      'emailReceipts',
      'abbreviations',
      'typedDates',
      'dateKeys',
      'fasterEntry',
      'quickAdd',
      'rules',
      'undo',
      'search',
      'done',
    ]);
  });

  it('names the Settings section by its title', () => {
    expect(copy.welcome.body).toContain('Settings > Guided Tours');
    expect(copy.done.body).toContain('Settings > Guided Tours');
  });

  it('is all route-agnostic centered cards, so it never navigates', () => {
    for (const s of tour.steps) {
      expect(s.route).toBeUndefined();
      expect(s.anchorId).toBeNull();
    }
  });

  it('links Payee Lookup to the Google Places setup and names the free allowance', () => {
    expect(step('payeeLookup')?.links).toEqual([
      { id: 'setup', kind: 'guide', docs: 'googlePlacesKey' },
    ]);
    expect(DOCS_LINKS.googlePlacesKey).toEqual({
      page: 'settings-and-security',
      section: 'setting-up-google-places',
    });
    expect(copy.payeeLookup.body).toContain('1,000');
  });

  it('links Email Receipts to the receipts and delivery tours', () => {
    const ids = (step('emailReceipts')?.links ?? []).map((l) =>
      l.kind === 'tour' ? l.tourId : l.docs,
    );
    expect(ids).toEqual(['email-receipts/basics', 'release-1.24.0/package-deliveries']);
  });

  it('teaches typing a date such as Feb 4', () => {
    expect(copy.typedDates.body).toContain('Feb 4');
    // The missing year comes from the field's own date, not always this year.
    expect(copy.typedDates.body).not.toContain('current year');
  });

  it('gates the owner-only tips on ownerView and leaves the rest open', () => {
    const gated = tour.steps.filter((s) => s.requires).map((s) => s.id);
    expect(gated).toEqual(['payeeLookup', 'emailReceipts', 'quickAdd', 'rules']);
    for (const id of gated) expect(step(id)?.requires).toBe('ownerView');
    // Open to delegates, so it must not promise the owner-only deleted record.
    expect(copy.undo.body).not.toMatch(/delete/i);
  });
});
