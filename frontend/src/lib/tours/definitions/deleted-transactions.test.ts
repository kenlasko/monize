import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createTranslator } from 'use-intl';
import { DELETED_TRANSACTIONS_TOUR, DELETED_TRANSACTIONS_MINOR } from './deleted-transactions';
import { TOUR_ANCHORS } from '../anchors';
import { ALL_TOURS, getTourById } from '../registry';
import { isTourOfferable } from '../requirements';
import { isStepReachable } from '../navigation';
import { DOCS_LINKS } from '@/lib/docs-links';
import { HELP_TOURS } from '@/lib/help-tours';
import type { TourAnchorId } from '../anchors';

const tour = DELETED_TRANSACTIONS_TOUR;
const ANCHOR_VALUES = new Set<TourAnchorId>(Object.values(TOUR_ANCHORS));
const step = (id: string) => tour.steps.find((s) => s.id === id);
const PAGE = '/transactions/deleted';

describe('deleted transactions tour', () => {
  it('is registered under a stable id', () => {
    expect(tour.id).toBe('deleted-transactions/basics');
    expect(tour.area).toBe('transactions');
    expect(tour.i18nPrefix).toBe('deletedTransactions.basics');
    expect(tour.version).toBe(DELETED_TRANSACTIONS_MINOR);
    expect(ALL_TOURS).toContain(tour);
    expect(getTourById(tour.id)).toBe(tour);
  });

  it('points at its guide section, which is not a whole-page help mapping', () => {
    expect(tour.docs).toBe('deletedTransactions');
    expect(tour.docs && tour.docs in DOCS_LINKS).toBe(true);
    // The section lives on the Transactions page: "Show me" there must not offer this tour.
    expect(HELP_TOURS.deletedTransactions).toBeUndefined();
    expect(Object.values(HELP_TOURS)).not.toContain(tour.id);
  });

  it('walks the purpose, the link, the filters, the switch, the table, then the limits', () => {
    expect(tour.steps.map((s) => s.id)).toEqual(['welcome', 'link', 'filters', 'replaced', 'table', 'done']);
  });

  it('references only declared anchors, one per anchored step', () => {
    const anchored = tour.steps.filter((s) => s.anchorId !== null);
    for (const s of anchored) expect(ANCHOR_VALUES.has(s.anchorId as TourAnchorId)).toBe(true);
    const ids = anchored.map((s) => s.anchorId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('opens and closes with route-agnostic cards', () => {
    for (const id of ['welcome', 'done']) {
      expect(step(id)?.route).toBeUndefined();
      expect(step(id)?.anchorId).toBeNull();
    }
  });

  it('advances from the Action History link with a route advance, since the click navigates', () => {
    expect(step('link')?.route).toBe('/transactions');
    expect(step('link')?.anchorId).toBe(TOUR_ANCHORS.deletedTransactionsLink);
    expect(step('link')?.advance).toEqual({ type: 'route', route: PAGE });
  });

  it('holds the Action History panel open on the link step only', () => {
    // The link sits inside the panel, which closes on a click outside itself.
    expect(step('link')?.openActionHistory).toBe(true);
    for (const s of tour.steps.filter((x) => x.id !== 'link')) {
      expect(s.openActionHistory, s.id).toBeUndefined();
    }
  });

  it('keeps the page steps on the audit page, reachable, with no empty-view fallback', () => {
    const anchors = {
      filters: TOUR_ANCHORS.deletedTransactionsFilters,
      replaced: TOUR_ANCHORS.deletedTransactionsReplaced,
      table: TOUR_ANCHORS.deletedTransactionsResults,
    };
    for (const [id, anchor] of Object.entries(anchors)) {
      expect(step(id)?.route).toBe(PAGE);
      expect(step(id)?.anchorId).toBe(anchor);
      expect(step(id)?.fallbackWhenMissing).toBeUndefined();
      expect(isStepReachable(step(id)!, PAGE)).toBe(true);
    }
  });

  it('needs no skipOnMobile: the Action History button is in the header at every width', () => {
    for (const s of tour.steps) expect(s.skipOnMobile).toBeUndefined();
  });

  it('is owner-only', () => {
    expect(tour.requiresData).toBe('ownerView');
    const base = { transactionEntry: true, accountsExist: true, securitiesExist: true };
    expect(isTourOfferable(tour, { ...base, ownerView: true, ownerSettings: true })).toBe(true);
    expect(isTourOfferable(tour, { ...base, ownerView: false, ownerSettings: false })).toBe(false);
  });
});

describe('deleted transactions tour copy', () => {
  const messagesDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'i18n', 'messages');
  const locales = readdirSync(messagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    // A regional variant carries only the leaves that differ from its base.
    .filter((locale) => !['en-GB', 'en-US'].includes(locale));

  const keys = [
    `${tour.i18nPrefix}.title`,
    ...tour.steps.flatMap((s) => {
      const base = `${tour.i18nPrefix}.steps.${s.id}`;
      return [
        `${base}.title`,
        `${base}.body`,
        ...(s.fallbackWhenMissing ? [`${base}.fallbackBody`] : []),
      ];
    }),
  ];

  it.each(locales)('formats every title, body and fallback in "%s" without an ICU error', (locale) => {
    const messages = JSON.parse(readFileSync(join(messagesDir, locale, 'tours.json'), 'utf8'));
    const t = createTranslator({ locale: 'en', messages, namespace: undefined });
    const translate = t as unknown as (key: string) => string;
    for (const key of keys) {
      const text = translate(key);
      expect(text.length, `${locale} ${key}`).toBeGreaterThan(0);
      expect(text, `${locale} ${key}`).not.toContain('--');
    }
  });
});
