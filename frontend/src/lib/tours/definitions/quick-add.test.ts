import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createTranslator } from 'use-intl';
import { QUICK_ADD_TOUR, QUICK_ADD_MINOR } from './quick-add';
import { TOUR_ANCHORS } from '../anchors';
import { ALL_TOURS, getTourById } from '../registry';
import { isTourOfferable } from '../requirements';
import { isStepReachable } from '../navigation';
import { DOCS_LINKS } from '@/lib/docs-links';
import { HELP_TOURS } from '@/lib/help-tours';
import type { TourAnchorId } from '../anchors';

const tour = QUICK_ADD_TOUR;
const ANCHOR_VALUES = new Set<TourAnchorId>(Object.values(TOUR_ANCHORS));
const step = (id: string) => tour.steps.find((s) => s.id === id);
const DIALOG_STEPS = ['type', 'chips', 'save'];

describe('quick add tour', () => {
  it('is registered under a stable id', () => {
    expect(tour.id).toBe('quick-add/basics');
    expect(tour.area).toBe('transactions');
    expect(tour.i18nPrefix).toBe('quickAdd.basics');
    expect(tour.version).toBe(QUICK_ADD_MINOR);
    expect(ALL_TOURS).toContain(tour);
    expect(getTourById(tour.id)).toBe(tour);
  });

  it('points at its guide section, which is not a whole-page help mapping', () => {
    expect(tour.docs).toBe('quickAdd');
    expect(tour.docs && tour.docs in DOCS_LINKS).toBe(true);
    // The section lives on the Transactions page: "Show me" there must not offer this tour.
    expect(HELP_TOURS.quickAdd).toBeUndefined();
    expect(Object.values(HELP_TOURS)).not.toContain(tour.id);
  });

  it('opens Quick Add, has the reader try a line, saves, then shows the + setting', () => {
    expect(tour.steps.map((s) => s.id)).toEqual([
      'welcome',
      'open',
      'type',
      'chips',
      'save',
      'plusButton',
      'done',
    ]);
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

  it('makes the + open Quick Add while it runs, so the open step works on a phone', () => {
    expect(tour.plusOpensQuickAdd).toBe(true);
    expect(step('open')?.anchorId).toBe(TOUR_ANCHORS.quickAddButton);
    expect(step('open')?.advance).toEqual({ type: 'appear', anchorId: TOUR_ANCHORS.quickAddInput });
  });

  it('waits for the reader to type a line Quick Add can read', () => {
    expect(step('type')?.anchorId).toBe(TOUR_ANCHORS.quickAddInput);
    expect(step('type')?.advance).toEqual({ type: 'appear', anchorId: TOUR_ANCHORS.quickAddChips });
  });

  it('keeps the chips clickable while it explains them', () => {
    expect(step('chips')?.anchorId).toBe(TOUR_ANCHORS.quickAddChips);
    expect(step('chips')?.allowInteraction).toBe(true);
  });

  it('greys out Full Form on the dialog steps only, whose New Transaction form the move to Settings would drop', () => {
    const disabling = tour.steps.filter((s) => s.disableQuickAddFullForm).map((s) => s.id);
    expect(disabling).toEqual(DIALOG_STEPS);
  });

  it('lets the reader reach the line and the chips while waiting for Save or Cancel', () => {
    // A fresh user's account chip reads "Missing" and Save stays disabled until
    // it is chosen, so the dim above the spotlit buttons must pass clicks through.
    expect(step('save')?.allowInteraction).toBe(true);
    // Above the buttons, the card covered the chips; it is too tall for below.
    expect(step('save')?.placement).toBe('left');
  });

  it('needs an account for the steps that record a transaction, as the introduction does', () => {
    const gated = tour.steps.filter((s) => s.requires === 'transactionEntry').map((s) => s.id);
    expect(gated).toEqual(['open', ...DIALOG_STEPS]);
    // A reader with no account still learns about the + setting.
    for (const id of ['welcome', 'plusButton', 'done']) expect(step(id)?.requires).toBeUndefined();
  });

  it('leaves the Transactions page only once the dialog has closed', () => {
    expect(step('save')?.anchorId).toBe(TOUR_ANCHORS.quickAddFoot);
    expect(step('save')?.advance).toEqual({ type: 'disappear', anchorId: TOUR_ANCHORS.quickAddInput });
  });

  it('keeps the dialog steps on the Transactions page, and Back walks past them once it is closed', () => {
    for (const id of DIALOG_STEPS) {
      expect(step(id)?.route).toBe('/transactions');
      expect(step(id)?.skipOnBack).toBe(true);
      expect(isStepReachable(step(id)!, '/transactions')).toBe(true);
    }
  });

  it('shows what the + opens in Preferences, where it can be changed', () => {
    expect(step('plusButton')?.route).toBe('/settings');
    expect(step('plusButton')?.anchorId).toBe(TOUR_ANCHORS.settingsMobileAddOpens);
    expect(step('plusButton')?.allowInteraction).toBe(true);
  });

  it('needs no skipOnMobile: every step has an anchor drawn on a phone', () => {
    for (const s of tour.steps) expect(s.skipOnMobile).toBeUndefined();
  });

  it('is owner-only, as Quick Add is', () => {
    expect(tour.requiresData).toBe('ownerView');
    const base = { transactionEntry: true, accountsExist: true, securitiesExist: true };
    expect(isTourOfferable(tour, { ...base, ownerView: true, ownerSettings: true })).toBe(true);
    expect(isTourOfferable(tour, { ...base, ownerView: false, ownerSettings: false })).toBe(false);
  });
});

describe('quick add tour copy', () => {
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
      return [`${base}.title`, `${base}.body`];
    }),
  ];

  it.each(locales)('formats every title and body in "%s" without an ICU error', (locale) => {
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
