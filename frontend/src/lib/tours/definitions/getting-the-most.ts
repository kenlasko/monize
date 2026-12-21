import { TOUR_ANCHORS } from '../anchors';
import type { TourDefinition, TourRequirement } from '../types';

/** Quick Add is the owner's, and it records against an account. */
const QUICK_ADD_REQUIREMENTS: readonly TourRequirement[] = ['ownerView', 'transactionEntry'];

/**
 * "Getting the most out of Monize": the features and shortcuts that make the
 * app more useful but are easy to miss -- payee lookup (and its free Google
 * Places allowance), email receipts and delivery tracking, payee and category
 * abbreviations, typed dates and the date-field keys, quick fill and the amount
 * calculator, Quick Add, rules, undo, and the command palette. Listed under
 * "Getting started" in Settings > Tours, next to the introduction.
 *
 * **Show it, then let the reader try it.** Every tip after the welcome is
 * shown where it lives: the Payee Lookup section of Settings, the Email
 * Receipts page, the abbreviation fields of the payee and category forms (the
 * reader opens each form, the field stays usable, and the tour moves on once
 * the form is closed), the Date field of New Transaction, where the reader
 * types a date such as Apr 5 and presses the date keys, the Quick Add dialog,
 * where the reader types a line of their own, the Rules page, the Action
 * History panel behind the header's clock, the command palette opened from
 * the header's search, and the Guided Tours card of Settings. Nothing is saved
 * unless the reader saves it. Where a tip has more to it, a link opens its
 * guide page or its own tour (`TourStep.links`).
 *
 * **Opening Quick Add.** The header's Quick Add button is drawn only from `xl`
 * up; below it the tab bar's + is the way in, and during a tour the + opens
 * New Transaction (this tour walks that form from it too). So the step that
 * opens Quick Add asks for the + to open Quick Add for that step only
 * (`TourStep.plusOpensQuickAdd`). The steps inside the dialog disable its Full
 * Form button, as the Quick Add tour does.
 *
 * **A fresh user still gets every tip they can try.** The transaction form
 * needs an account, so opening it and closing it `require` `transactionEntry`;
 * the steps inside it carry `fallbackWhenMissing`, so a reader with no account,
 * whose form never opens, gets the same tip as a centered card
 * (`steps.<id>.fallbackBody`). Quick Add needs an account too, so its steps
 * are left out for such a reader. The Payee Lookup section is not drawn in the
 * demo, so that step requires `ownerSettings` and is left out there.
 *
 * **Owner-only tips.** Payee Lookup settings, Email Receipts, delivery
 * tracking, Quick Add, Rules and the Action History panel are not offered to
 * an acting delegate, and a delegate may not be able to create a payee or a
 * category, so those steps `require` `ownerView` and the engine omits them for
 * one; a step's `tour` links must be offerable wherever the step shows
 * (`registry.test.ts`). The typed dates, the command palette and the closing
 * card stay open to everyone.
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
      // The demo leaves the section out, so the step is omitted there
      // (`ownerSettings`) rather than waited for; everywhere else the engine's
      // post-navigation wait covers the Settings page's own loading. The
      // section stays usable, so the reader can switch Google Places on while
      // reading.
      id: 'payeeLookup',
      route: '/settings',
      anchorId: TOUR_ANCHORS.settingsPayeeLookup,
      requires: 'ownerSettings',
      placement: 'auto',
      allowInteraction: true,
      links: [{ id: 'setup', kind: 'guide', docs: 'googlePlacesKey' }],
    },
    {
      // The Email Receipts page itself, pointing at its tabs. Unobtrusive and
      // usable, so the reader can open each tab while reading; the demo draws
      // the page too, with a note in place of the mailbox.
      id: 'emailReceipts',
      route: '/email-receipts',
      routeMatch: '/email-receipts',
      anchorId: TOUR_ANCHORS.emailReceiptsTabs,
      requires: 'ownerView',
      placement: 'bottom',
      unobtrusive: true,
      allowInteraction: true,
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
      // Interactive: the header's Quick Add button (the tab bar's + below
      // `xl`, which opens Quick Add for this step) opens the dialog.
      id: 'openQuickAdd',
      route: '/transactions',
      anchorId: TOUR_ANCHORS.quickAddButton,
      requires: QUICK_ADD_REQUIREMENTS,
      placement: 'auto',
      plusOpensQuickAdd: true,
      advance: { type: 'appear', anchorId: TOUR_ANCHORS.quickAddInput },
    },
    {
      // Passive but usable: the reader types a line and watches the chips
      // appear under it while reading.
      id: 'quickAddLine',
      route: '/transactions',
      anchorId: TOUR_ANCHORS.quickAddInput,
      requires: QUICK_ADD_REQUIREMENTS,
      placement: 'bottom',
      allowInteraction: true,
      skipOnBack: true,
      disableQuickAddFullForm: true,
      links: [{ id: 'tour', kind: 'tour', tourId: 'quick-add/basics' }],
    },
    {
      // Waits for Save or Cancel. Usable for the reason the Quick Add tour's
      // own last dialog step is: a missing account is chosen on its chip,
      // above the spotlit buttons, before Save is enabled.
      id: 'closeQuickAdd',
      route: '/transactions',
      anchorId: TOUR_ANCHORS.quickAddFoot,
      requires: QUICK_ADD_REQUIREMENTS,
      placement: 'left',
      allowInteraction: true,
      advance: { type: 'disappear', anchorId: TOUR_ANCHORS.quickAddInput },
      skipOnBack: true,
      disableQuickAddFullForm: true,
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
      // Interactive: the reader clicks the clock. Route-agnostic: the header
      // is on every page, so the tour stays where the reader is.
      id: 'openHistory',
      anchorId: TOUR_ANCHORS.actionHistoryButton,
      requires: 'ownerView',
      placement: 'bottom',
      advance: { type: 'click' },
    },
    {
      // The panel closes on a click outside it, and the card is outside it,
      // so the step holds it open (`openActionHistory`). Its Undo and Redo
      // stay usable.
      id: 'history',
      anchorId: TOUR_ANCHORS.actionHistoryPanel,
      requires: 'ownerView',
      placement: 'auto',
      openActionHistory: true,
      allowInteraction: true,
      links: [{ id: 'guide', kind: 'guide', docs: 'undoRedo' }],
    },
    {
      // Interactive: the header's search (every UI style draws one) or
      // Ctrl/Cmd+K opens the palette; the step advances once its box is up.
      id: 'openSearch',
      anchorId: TOUR_ANCHORS.headerSearch,
      placement: 'bottom',
      advance: { type: 'appear', anchorId: TOUR_ANCHORS.commandPaletteInput },
    },
    {
      // Passive but usable, so the reader can search while reading.
      id: 'searchBox',
      anchorId: TOUR_ANCHORS.commandPaletteInput,
      placement: 'auto',
      allowInteraction: true,
      skipOnBack: true,
      links: [{ id: 'guide', kind: 'guide', docs: 'commandPalette' }],
    },
    {
      id: 'closeSearch',
      anchorId: TOUR_ANCHORS.commandPaletteClose,
      placement: 'auto',
      advance: { type: 'disappear', anchorId: TOUR_ANCHORS.commandPaletteInput },
      skipOnBack: true,
    },
    {
      // Where to take this tour, or any other, again. Passive: the card is a
      // link, and following it would leave the step's page.
      id: 'done',
      route: '/settings',
      anchorId: TOUR_ANCHORS.settingsToursCard,
      placement: 'auto',
    },
  ],
};
