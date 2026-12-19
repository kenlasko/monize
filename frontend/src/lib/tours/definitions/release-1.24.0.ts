import { TOUR_ANCHORS } from '../anchors';
import type { TourDefinition } from '../types';

/** Minor line these tours belong to; matched against the running major.minor. */
export const RELEASE_1_24_MINOR = '1.24';

/**
 * Retirement accounts (docs/specs/retirement-accounts.md): the Taxes card, the
 * plan form's sections, what a plan card shows, and the Tax Summary rows the
 * plans feed.
 *
 * **The reader opens the form.** New Plan is the way in for everyone: a reader
 * with plans can cancel it without saving, and one with none sees what a plan
 * asks for before creating it. The steps inside the form are `skipOnBack`, and
 * its last step advances once the reader closes it with its own buttons; the
 * Esc key would end the tour first, so the copy names them.
 *
 * **The cards are described, not anchored.** A reader with no plan has no card,
 * so the step is an unobtrusive coach mark on the page instead.
 *
 * **Gated on `ownerView`.** Plans are owner-only: a delegate has no
 * Retirement Accounts page to open.
 */
export const RELEASE_1_24_RETIREMENT_ACCOUNTS_TOUR: TourDefinition = {
  id: 'release-1.24.0/retirement-accounts',
  area: 'reports',
  version: RELEASE_1_24_MINOR,
  i18nPrefix: 'release.v1_24_0.retirementAccounts',
  requiresData: 'ownerView',
  docs: 'retirementAccounts',
  steps: [
    {
      // Route-agnostic welcome: shows wherever the tour was launched, so it
      // never fights a closing What's New modal's history.back().
      id: 'welcome',
      anchorId: null,
    },
    {
      id: 'retirementCard',
      route: '/taxes',
      anchorId: TOUR_ANCHORS.taxesRetirementAccounts,
      placement: 'bottom',
    },
    {
      id: 'openPlan',
      route: '/taxes/retirement-accounts',
      anchorId: TOUR_ANCHORS.retirementNewPlanButton,
      placement: 'bottom',
      advance: { type: 'appear', anchorId: TOUR_ANCHORS.retirementPlanAccounts },
    },
    {
      // The modal layers over the page, so the route does not change. Each
      // section stays usable so the reader can fill it in while reading.
      id: 'accounts',
      route: '/taxes/retirement-accounts',
      anchorId: TOUR_ANCHORS.retirementPlanAccounts,
      allowInteraction: true,
      placement: 'auto',
      skipOnBack: true,
    },
    {
      id: 'deadline',
      route: '/taxes/retirement-accounts',
      anchorId: TOUR_ANCHORS.retirementPlanDeadline,
      allowInteraction: true,
      placement: 'auto',
      skipOnBack: true,
    },
    {
      id: 'limits',
      route: '/taxes/retirement-accounts',
      anchorId: TOUR_ANCHORS.retirementPlanLimits,
      allowInteraction: true,
      placement: 'auto',
      skipOnBack: true,
    },
    {
      id: 'kinds',
      route: '/taxes/retirement-accounts',
      anchorId: TOUR_ANCHORS.retirementPlanKinds,
      allowInteraction: true,
      placement: 'auto',
      skipOnBack: true,
    },
    {
      id: 'closePlan',
      route: '/taxes/retirement-accounts',
      anchorId: TOUR_ANCHORS.retirementPlanFormActions,
      placement: 'top',
      advance: { type: 'disappear', anchorId: TOUR_ANCHORS.retirementPlanAccounts },
      skipOnBack: true,
    },
    {
      // A reader with no plan has no card to point at; describe it instead.
      id: 'planCards',
      route: '/taxes/retirement-accounts',
      anchorId: null,
      unobtrusive: true,
    },
    {
      // The toolbar card renders while the report loads, fails or is empty.
      id: 'taxSummary',
      route: '/reports/tax-summary',
      anchorId: TOUR_ANCHORS.taxSummaryToolbar,
      placement: 'bottom',
    },
    {
      id: 'done',
      anchorId: null,
    },
  ],
};

/**
 * Package deliveries (docs/specs/delivery-tracking.md): Monize reads the
 * shipping emails in the Email Receipts mailbox, matches each one to a purchase
 * and tracks the package. The tour covers the dashboard widget, the Deliveries
 * tab of Email Receipts, and the Reference Number field that lets the emails
 * find a purchase.
 *
 * **The dashboard comes before the hub.** The hub steps share
 * `/email-receipts?tab=deliveries` under `routeMatch: '/email-receipts'`, and
 * the engine compares `pathname` only, so a reader who launched the tour on
 * another tab of the hub would never be moved to Deliveries. The dashboard step
 * always navigates, so the first hub step always pushes the Deliveries tab.
 *
 * **No empty views.** The tiles and the donut are drawn only once a package is
 * tracked, so the summary step stands in with a centered card for a new reader
 * (`fallbackWhenMissing`, short timeout: the tab's data has loaded while the
 * reader reads the tabs step). The package list holds its empty state and the
 * unmatched section is drawn in every state, so both are anchored plainly. The
 * transaction form's Delivery section appears only on a purchase with a
 * detected package, so it is described, never anchored.
 *
 * **The reader opens the form.** As in the warranties tour: New Transaction
 * advances once the form appears, the steps inside it are `skipOnBack` and
 * `requires: 'transactionEntry'` (no account, no form), and the last one
 * advances once the reader closes the form with its own buttons.
 *
 * **Gated on `ownerView`.** The Email Receipts page is owner-only
 * (`app/email-receipts/layout.tsx` redirects a delegate), and so is delivery
 * tracking.
 */
export const RELEASE_1_24_PACKAGE_DELIVERIES_TOUR: TourDefinition = {
  id: 'release-1.24.0/package-deliveries',
  area: 'transactions',
  version: RELEASE_1_24_MINOR,
  i18nPrefix: 'release.v1_24_0.packageDeliveries',
  requiresData: 'ownerView',
  docs: 'deliveries',
  steps: [
    {
      // Route-agnostic welcome: shows wherever the tour was launched, so it
      // never fights a closing What's New modal's history.back().
      id: 'welcome',
      anchorId: null,
    },
    {
      // The widget is optional, so the step points at Customize, where it is
      // added, rather than at a card most readers do not have.
      id: 'dashboardWidget',
      route: '/dashboard',
      anchorId: TOUR_ANCHORS.dashboardCustomize,
      placement: 'bottom',
      unobtrusive: true,
    },
    {
      id: 'tab',
      route: '/email-receipts?tab=deliveries',
      routeMatch: '/email-receipts',
      anchorId: TOUR_ANCHORS.emailReceiptsTabs,
      placement: 'bottom',
    },
    {
      // Drawn only once something is tracked; a new reader gets the stand-in.
      id: 'summary',
      route: '/email-receipts?tab=deliveries',
      routeMatch: '/email-receipts',
      anchorId: TOUR_ANCHORS.deliveriesSummary,
      placement: 'bottom',
      fallbackWhenMissing: true,
      anchorTimeoutMs: 2500,
    },
    {
      // Holds the empty state when nothing is tracked, so it is always there.
      id: 'packages',
      route: '/email-receipts?tab=deliveries',
      routeMatch: '/email-receipts',
      anchorId: TOUR_ANCHORS.deliveriesList,
      placement: 'auto',
    },
    {
      id: 'unmatched',
      route: '/email-receipts?tab=deliveries',
      routeMatch: '/email-receipts',
      anchorId: TOUR_ANCHORS.deliveriesUnmatched,
      placement: 'auto',
    },
    {
      // Interactive: clicking New Transaction opens the form; the step advances
      // once the form panel appears.
      id: 'newTransaction',
      requires: 'transactionEntry',
      route: '/transactions',
      anchorId: TOUR_ANCHORS.transactionsNewButton,
      placement: 'bottom',
      advance: { type: 'appear', anchorId: TOUR_ANCHORS.transactionForm },
    },
    {
      // Usable, so the reader can open its help or type an order number.
      id: 'referenceNumber',
      requires: 'transactionEntry',
      route: '/transactions',
      anchorId: TOUR_ANCHORS.transactionReferenceNumber,
      placement: 'auto',
      allowInteraction: true,
      skipOnBack: true,
    },
    {
      // Spotlights the form's own Cancel/Create pair; advance when it closes.
      // The copy also describes the Delivery section a tracked purchase shows.
      id: 'closeForm',
      requires: 'transactionEntry',
      route: '/transactions',
      anchorId: TOUR_ANCHORS.transactionFormActions,
      placement: 'top',
      advance: { type: 'disappear', anchorId: TOUR_ANCHORS.transactionForm },
      skipOnBack: true,
    },
    {
      id: 'done',
      anchorId: null,
    },
  ],
};

export const RELEASE_1_24_TOURS: readonly TourDefinition[] = [
  RELEASE_1_24_RETIREMENT_ACCOUNTS_TOUR,
  RELEASE_1_24_PACKAGE_DELIVERIES_TOUR,
];
