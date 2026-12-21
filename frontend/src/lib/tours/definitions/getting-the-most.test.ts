import { describe, it, expect } from 'vitest';
import { GETTING_THE_MOST_TOUR } from './getting-the-most';
import { ALL_TOURS, getTourById } from '../registry';
import { groupToursByArea } from '../catalog';
import { DOCS_LINKS } from '@/lib/docs-links';
import { TOUR_ANCHORS } from '../anchors';
import enTours from '@/i18n/messages/en/tours.json';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseFlexibleDate } from '@/lib/date-parse';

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

  it('covers the tips, in order', () => {
    expect(tour.steps.map((s) => s.id)).toEqual([
      'welcome',
      'payeeLookup',
      'emailReceipts',
      'openPayee',
      'payeeAbbreviations',
      'closePayee',
      'openCategory',
      'categoryAbbreviation',
      'closeCategory',
      'openTransaction',
      'typedDates',
      'dateKeys',
      'fasterEntry',
      'closeTransaction',
      'openQuickAdd',
      'quickAddLine',
      'closeQuickAdd',
      'rules',
      'openHistory',
      'history',
      'openSearch',
      'searchBox',
      'closeSearch',
      'done',
    ]);
  });

  it('names the Settings section by its title', () => {
    expect(copy.welcome.body).toContain('Settings > Guided Tours');
    // The closing step stands on the Settings page, beside the card.
    expect(copy.done.body).toContain('**Guided Tours**');
  });

  it('takes the reader to each place a tip is about', () => {
    expect(step('payeeLookup')).toMatchObject({
      route: '/settings',
      anchorId: TOUR_ANCHORS.settingsPayeeLookup,
      allowInteraction: true,
    });
    expect(step('openPayee')).toMatchObject({
      route: '/payees',
      anchorId: TOUR_ANCHORS.payeesNewButton,
      advance: { type: 'appear', anchorId: TOUR_ANCHORS.payeeAbbreviations },
    });
    expect(step('payeeAbbreviations')).toMatchObject({
      anchorId: TOUR_ANCHORS.payeeAbbreviations,
      allowInteraction: true,
    });
    expect(step('closePayee')?.advance).toEqual({
      type: 'disappear',
      anchorId: TOUR_ANCHORS.payeeAbbreviations,
    });
    expect(step('openCategory')).toMatchObject({
      route: '/categories',
      anchorId: TOUR_ANCHORS.categoriesNewButton,
      advance: { type: 'appear', anchorId: TOUR_ANCHORS.categoryAbbreviation },
    });
    expect(step('categoryAbbreviation')).toMatchObject({
      anchorId: TOUR_ANCHORS.categoryAbbreviation,
      allowInteraction: true,
    });
    expect(step('closeCategory')?.advance).toEqual({
      type: 'disappear',
      anchorId: TOUR_ANCHORS.categoryAbbreviation,
    });
    expect(step('openTransaction')).toMatchObject({
      route: '/transactions',
      anchorId: TOUR_ANCHORS.transactionsNewButton,
      advance: { type: 'appear', anchorId: TOUR_ANCHORS.transactionForm },
    });
    for (const id of ['typedDates', 'dateKeys']) {
      expect(step(id), id).toMatchObject({
        route: '/transactions',
        anchorId: TOUR_ANCHORS.transactionAccountDate,
        allowInteraction: true,
      });
    }
    expect(step('closeTransaction')?.advance).toEqual({
      type: 'disappear',
      anchorId: TOUR_ANCHORS.transactionForm,
    });
    expect(step('rules')).toMatchObject({
      route: '/rules',
      anchorId: TOUR_ANCHORS.rulesCreateButton,
    });
    expect(step('emailReceipts')).toMatchObject({
      route: '/email-receipts',
      anchorId: TOUR_ANCHORS.emailReceiptsTabs,
      allowInteraction: true,
    });
    expect(step('openQuickAdd')).toMatchObject({
      route: '/transactions',
      anchorId: TOUR_ANCHORS.quickAddButton,
      advance: { type: 'appear', anchorId: TOUR_ANCHORS.quickAddInput },
    });
    expect(step('quickAddLine')).toMatchObject({
      anchorId: TOUR_ANCHORS.quickAddInput,
      allowInteraction: true,
    });
    expect(step('closeQuickAdd')?.advance).toEqual({
      type: 'disappear',
      anchorId: TOUR_ANCHORS.quickAddInput,
    });
    expect(step('openHistory')).toMatchObject({
      anchorId: TOUR_ANCHORS.actionHistoryButton,
      advance: { type: 'click' },
    });
    expect(step('history')).toMatchObject({
      anchorId: TOUR_ANCHORS.actionHistoryPanel,
      openActionHistory: true,
    });
    expect(step('openSearch')).toMatchObject({
      anchorId: TOUR_ANCHORS.headerSearch,
      advance: { type: 'appear', anchorId: TOUR_ANCHORS.commandPaletteInput },
    });
    expect(step('searchBox')).toMatchObject({
      anchorId: TOUR_ANCHORS.commandPaletteInput,
      allowInteraction: true,
    });
    expect(step('closeSearch')?.advance).toEqual({
      type: 'disappear',
      anchorId: TOUR_ANCHORS.commandPaletteInput,
    });
    expect(step('done')).toMatchObject({
      route: '/settings',
      anchorId: TOUR_ANCHORS.settingsToursCard,
    });
  });

  it('leaves only the welcome as a centered card', () => {
    const centered = tour.steps.filter((s) => s.anchorId === null).map((s) => s.id);
    expect(centered).toEqual(['welcome']);
  });

  it('opens Quick Add from the + on a narrow screen, and only on the step that opens it', () => {
    // The tour also walks the New Transaction form from the +, so the flag is
    // the step's, never the tour's.
    expect(tour.plusOpensQuickAdd).toBeUndefined();
    const opening = tour.steps.filter((s) => s.plusOpensQuickAdd).map((s) => s.id);
    expect(opening).toEqual(['openQuickAdd']);
    // Full Form would hand the line to a form the next step does not expect.
    for (const id of ['quickAddLine', 'closeQuickAdd']) {
      expect(step(id)?.disableQuickAddFullForm, id).toBe(true);
    }
  });

  it('never returns to a step inside a form once the form is closed', () => {
    for (const id of [
      'payeeAbbreviations',
      'closePayee',
      'categoryAbbreviation',
      'closeCategory',
      'typedDates',
      'dateKeys',
      'fasterEntry',
      'closeTransaction',
      'quickAddLine',
      'closeQuickAdd',
      'searchBox',
      'closeSearch',
    ]) {
      expect(step(id)?.skipOnBack, id).toBe(true);
    }
  });

  it('still gives a reader with no account the form tips as cards', () => {
    const fallback = tour.steps.filter((s) => s.fallbackWhenMissing).map((s) => s.id);
    expect(fallback).toEqual(['typedDates', 'dateKeys', 'fasterEntry']);
    for (const id of fallback) {
      const s = step(id);
      // Gated on an account, the step would be omitted instead of falling back.
      expect(s?.requires, id).not.toBe('transactionEntry');
      // The stand-in shows only once the wait is over, so the wait is short.
      expect(s?.anchorTimeoutMs, id).toBeLessThanOrEqual(3000);
      const c = copy[id as keyof typeof copy] as { fallbackBody?: string };
      expect(c.fallbackBody, id).toBeTruthy();
    }
  });

  it('does not send the reader to an unsaved-changes prompt the tour would cover', () => {
    // Cancel closes these forms without asking, and the prompt would open under
    // the tour's overlay; the close steps must not promise it.
    for (const id of ['closePayee', 'closeCategory', 'closeTransaction'] as const) {
      expect(copy[id].body, id).not.toMatch(/Discard|unsaved/i);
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

  it('has the reader type a date such as Apr 5', () => {
    expect(copy.typedDates.body).toContain('**Apr 5**');
    expect(copy.typedDates.fallbackBody).toContain('**Apr 5**');
    // The missing year comes from the field's own date, not always this year.
    expect(copy.typedDates.body).not.toContain('current year');
  });

  it('gates the owner-only tips on ownerView and leaves the rest open', () => {
    const gated = tour.steps.filter((s) => s.requires).map((s) => s.id);
    expect(gated).toEqual([
      'payeeLookup',
      'emailReceipts',
      'openPayee',
      'payeeAbbreviations',
      'closePayee',
      'openCategory',
      'categoryAbbreviation',
      'closeCategory',
      'openTransaction',
      'closeTransaction',
      'openQuickAdd',
      'quickAddLine',
      'closeQuickAdd',
      'rules',
      'openHistory',
      'history',
    ]);
    // The transaction form needs an account, Quick Add needs an account and
    // the owner's view, and the Payee Lookup section is drawn for the owner
    // outside the demo; everything else here is owner-only.
    const quickAdd = ['ownerView', 'transactionEntry'];
    const expected: Record<string, unknown> = {
      payeeLookup: 'ownerSettings',
      openTransaction: 'transactionEntry',
      closeTransaction: 'transactionEntry',
      openQuickAdd: quickAdd,
      quickAddLine: quickAdd,
      closeQuickAdd: quickAdd,
    };
    for (const id of gated) {
      expect(step(id)?.requires, id).toEqual(expected[id] ?? 'ownerView');
    }
  });

  it('shows only date examples the date field can read, in every locale', () => {
    // The parser reads English month names only, so a localized month name in
    // the tip would teach an entry the field refuses.
    const dir = join(process.cwd(), 'src/i18n/messages');
    const ref = new Date(2026, 5, 10);
    let checked = 0;
    for (const locale of readdirSync(dir)) {
      const file = join(dir, locale, 'tours.json');
      if (locale === 'xx' || !existsSync(file)) continue;
      const typed = JSON.parse(readFileSync(file, 'utf8'))?.intro?.gettingTheMost?.steps
        ?.typedDates as { body?: string; fallbackBody?: string } | undefined;
      if (!typed?.body) continue;
      const body = `${typed.body} ${typed.fallbackBody ?? ''}`;
      const examples = [...body.matchAll(/\*\*(.+?)\*\*/g)]
        .map((m) => m[1])
        .filter((e) => /\d/.test(e));
      expect(examples.length, locale).toBeGreaterThan(0);
      for (const example of examples) {
        expect(parseFlexibleDate(example, 'YYYY-MM-DD', ref), `${locale}: ${example}`).not.toBeNull();
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(18);
  });
});
