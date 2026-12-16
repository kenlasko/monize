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

export const RELEASE_1_24_TOURS: readonly TourDefinition[] = [RELEASE_1_24_RETIREMENT_ACCOUNTS_TOUR];
