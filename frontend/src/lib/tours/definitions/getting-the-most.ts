import type { TourDefinition } from '../types';

/**
 * "Getting the most out of Monize": the features and shortcuts that make the
 * app more useful but are easy to miss -- payee lookup (and its free Google
 * Places allowance), email receipts and delivery tracking, payee and category
 * abbreviations, typed dates and the date-field keys, quick fill and the amount
 * calculator, Quick Add, rules, undo, and the command palette. Listed under
 * "Getting started" in Settings > Tours, next to the introduction.
 *
 * **Tips, not a walkthrough.** Every step is a route-agnostic centered card, so
 * the tour shows wherever it was launched, never navigates and works the same
 * for a brand-new user with no data. Where a tip has a fuller explanation the
 * card links to it: a guide page (opened in the help panel) or the tour that
 * walks through the feature (`TourStep.links`).
 *
 * **Owner-only tips.** Payee Lookup settings, Email Receipts, delivery
 * tracking, Quick Add and Rules are not offered to an acting delegate, so
 * those steps `require` `ownerView` and the engine omits them for one; a
 * step's `tour` links must be offerable wherever the step shows
 * (`registry.test.ts`). The undo tip stays open to everyone: undo and redo work for a delegate, so
 * it does not mention the deleted-transactions record, which is owner-only.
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
      id: 'payeeLookup',
      anchorId: null,
      requires: 'ownerView',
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
      id: 'abbreviations',
      anchorId: null,
      links: [{ id: 'guide', kind: 'guide', docs: 'payeeAbbreviations' }],
    },
    {
      id: 'typedDates',
      anchorId: null,
    },
    {
      id: 'dateKeys',
      anchorId: null,
      links: [{ id: 'guide', kind: 'guide', docs: 'dateShortcuts' }],
    },
    {
      id: 'fasterEntry',
      anchorId: null,
    },
    {
      id: 'quickAdd',
      anchorId: null,
      requires: 'ownerView',
      links: [{ id: 'tour', kind: 'tour', tourId: 'quick-add/basics' }],
    },
    {
      id: 'rules',
      anchorId: null,
      requires: 'ownerView',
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
