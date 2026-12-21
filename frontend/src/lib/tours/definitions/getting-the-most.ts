import { TOUR_ANCHORS } from '../anchors';
import type { TourDefinition } from '../types';

/**
 * "Getting the most out of Monize": the features and shortcuts that make the
 * app more useful but are easy to miss -- payee lookup (and its free Google
 * Places allowance), email receipts and delivery tracking, payee and category
 * abbreviations, typed dates and the date-field keys, quick fill and the amount
 * calculator, Quick Add, rules, undo, and the command palette. Listed under
 * "Getting started" in Settings > Tours, next to the introduction.
 *
 * **Show it, then let the reader try it.** Where a tip has a place in the app,
 * the tour goes there: the Payee Lookup section of Settings, the abbreviation
 * fields of the payee and category forms (the reader opens each form, the
 * field stays usable, and the tour moves on once the form is closed), the Date
 * field of New Transaction, where the reader types a date such as Apr 5 and
 * presses the date keys, and the Rules page. Nothing is saved unless the
 * reader saves it. Tips with no single place (email receipts, Quick Add, undo,
 * the command palette) stay centered cards and link to their own tour or guide
 * page (`TourStep.links`).
 *
 * **A fresh user still gets every tip.** The transaction form needs an
 * account, so opening it and closing it `require` `transactionEntry`; the
 * steps inside it carry `fallbackWhenMissing`, so a reader with no account,
 * whose form never opens, gets the same tip as a centered card
 * (`steps.<id>.fallbackBody`). The Payee Lookup section is not drawn in the
 * demo, so that step falls back the same way.
 *
 * **Owner-only tips.** Payee Lookup settings, Email Receipts, delivery
 * tracking, Quick Add and Rules are not offered to an acting delegate, and a
 * delegate may not be able to create a payee or a category, so those steps
 * `require` `ownerView` and the engine omits them for one; a step's `tour`
 * links must be offerable wherever the step shows (`registry.test.ts`). The
 * undo tip stays open to everyone: undo and redo work for a delegate, so it
 * does not mention the deleted-transactions record, which is owner-only.
 *
 * Evergreen like the introduction: no `version`, so finishing it once is not
 * undone by a later release.
 */
export const GETTING_THE_MOST_TOUR: TourDefinition = {
  id: 'intro/getting-the-most',
  area: 'intro',
  i18nPrefix: 'intro.gettingTheMost',
  steps: [
    {
      id: 'welcome',
      anchorId: null,
    },
    {
      // The section's wrapper is drawn before its settings load, so the step
      // does not wait on the request; the demo leaves the section out, hence
      // the short wait and the stand-in card. The section stays usable, so the
      // reader can turn Google Places on while reading.
      id: 'payeeLookup',
      route: '/settings',
      anchorId: TOUR_ANCHORS.settingsPayeeLookup,
      requires: 'ownerView',
      placement: 'auto',
      allowInteraction: true,
      fallbackWhenMissing: true,
      anchorTimeoutMs: 4000,
      links: [{ id: 'setup', kind: 'guide', docs: 'googlePlacesKey' }],
    },
    {
      id: 'emailReceipts',
      anchorId: null,
      requires: 'ownerView',
      links: [
        { id: 'receiptsTour', kind: 'tour', tourId: 'email-receipts/basics' },
        {
          id: 'deliveriesTour',
          kind: 'tour',
          tourId: 'release-1.24.0/package-deliveries',
        },
      ],
    },
    {
      // Interactive: New Payee opens the form; the step advances once the
      // abbreviations field is on screen.
      id: 'openPayee',
      route: '/payees',
      anchorId: TOUR_ANCHORS.payeesNewButton,
      requires: 'ownerView',
      placement: 'bottom',
      advance: { type: 'appear', anchorId: TOUR_ANCHORS.payeeAbbreviations },
    },
    {
      // The form is a modal over /payees, so the route does not change.
      id: 'payeeAbbreviations',
      route: '/payees',
      anchorId: TOUR_ANCHORS.payeeAbbreviations,
      requires: 'ownerView',
      placement: 'auto',
      allowInteraction: true,
      skipOnBack: true,
      links: [{ id: 'guide', kind: 'guide', docs: 'payeeAbbreviations' }],
    },
    {
      id: 'closePayee',
      route: '/payees',
      anchorId: TOUR_ANCHORS.payeeFormActions,
      requires: 'ownerView',
      placement: 'top',
      advance: { type: 'disappear', anchorId: TOUR_ANCHORS.payeeAbbreviations },
      skipOnBack: true,
    },
    {
      id: 'openCategory',
      route: '/categories',
      anchorId: TOUR_ANCHORS.categoriesNewButton,
      requires: 'ownerView',
      placement: 'bottom',
      advance: { type: 'appear', anchorId: TOUR_ANCHORS.categoryAbbreviation },
    },
    {
      id: 'categoryAbbreviation',
      route: '/categories',
      anchorId: TOUR_ANCHORS.categoryAbbreviation,
      requires: 'ownerView',
      placement: 'auto',
      allowInteraction: true,
      skipOnBack: true,
    },
    {
      id: 'closeCategory',
      route: '/categories',
      anchorId: TOUR_ANCHORS.categoryFormActions,
      requires: 'ownerView',
      placement: 'top',
      advance: { type: 'disappear', anchorId: TOUR_ANCHORS.categoryAbbreviation },
      skipOnBack: true,
    },
    {
      // Interactive, as in the introduction: New Transaction opens the form.
      id: 'openTransaction',
      route: '/transactions',
      anchorId: TOUR_ANCHORS.transactionsNewButton,
      requires: 'transactionEntry',
      placement: 'bottom',
      advance: { type: 'appear', anchorId: TOUR_ANCHORS.transactionForm },
    },
    {
      // The Date field (ringed with Account, its row) stays usable so the
      // reader types Apr 5 and sees it change on leaving the field. With no
      // form open (no account yet, or the reader went another way) the step
      // is a centered card carrying the same tip.
      id: 'typedDates',
      route: '/transactions',
      anchorId: TOUR_ANCHORS.transactionAccountDate,
      placement: 'auto',
      allowInteraction: true,
      skipOnBack: true,
      fallbackWhenMissing: true,
      anchorTimeoutMs: 3000,
    },
    {
      id: 'dateKeys',
      route: '/transactions',
      anchorId: TOUR_ANCHORS.transactionAccountDate,
      placement: 'auto',
      allowInteraction: true,
      skipOnBack: true,
      fallbackWhenMissing: true,
      anchorTimeoutMs: 3000,
      links: [{ id: 'guide', kind: 'guide', docs: 'dateShortcuts' }],
    },
    {
      // The Payee and Amount fields, with the clock and calculator buttons
      // beside them.
      id: 'fasterEntry',
      route: '/transactions',
      anchorId: TOUR_ANCHORS.transactionFields,
      placement: 'auto',
      allowInteraction: true,
      skipOnBack: true,
      fallbackWhenMissing: true,
      anchorTimeoutMs: 3000,
    },
    {
      id: 'closeTransaction',
      route: '/transactions',
      anchorId: TOUR_ANCHORS.transactionFormActions,
      requires: 'transactionEntry',
      placement: 'top',
      advance: { type: 'disappear', anchorId: TOUR_ANCHORS.transactionForm },
      skipOnBack: true,
    },
    {
      id: 'quickAdd',
      anchorId: null,
      requires: 'ownerView',
      links: [{ id: 'tour', kind: 'tour', tourId: 'quick-add/basics' }],
    },
    {
      // The Rules page itself, pointing at its create button; unobtrusive so
      // the list of rules (or its empty state) stays readable.
      id: 'rules',
      route: '/rules',
      anchorId: TOUR_ANCHORS.rulesCreateButton,
      requires: 'ownerView',
      placement: 'bottom',
      unobtrusive: true,
      links: [{ id: 'guide', kind: 'guide', docs: 'rules' }],
    },
    {
      id: 'undo',
      anchorId: null,
      links: [{ id: 'guide', kind: 'guide', docs: 'undoRedo' }],
    },
    {
      id: 'search',
      anchorId: null,
      links: [{ id: 'guide', kind: 'guide', docs: 'commandPalette' }],
    },
    {
      id: 'done',
      anchorId: null,
    },
  ],
};
