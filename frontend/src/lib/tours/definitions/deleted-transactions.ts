import { TOUR_ANCHORS } from '../anchors';
import type { TourDefinition } from '../types';

/** Minor line this tour first shipped in (the last tag was 1.21.0). */
export const DELETED_TRANSACTIONS_MINOR = '1.22';

/**
 * Deleted transactions: what the audit keeps, how to open it, how to filter it
 * and how to read a row. Evergreen like `email-receipts/basics`: its id keeps
 * the `deleted-transactions/basics` shape (ids are never renamed), so saved
 * progress carries no release stamp and the tour is not re-offered with a new
 * release. It is started from Settings > Guided Tours.
 *
 * **Routing.** The first and last cards are route-agnostic. The link step
 * lives on `/transactions` and advances with a `route` advance, because the
 * click on the link navigates; the three page steps share `/transactions/deleted`.
 *
 * **The link is inside Action History.** The record is opened from the foot of
 * the header's Action History panel (and from the toast after a delete, which
 * a tour cannot rely on). The link step carries `openActionHistory` so the
 * panel stays open under it: the panel closes on a click outside itself.
 *
 * **No empty views.** The page answers in four states (loading, error, empty,
 * rows). The filters, the switch and the results card are drawn in all of them,
 * so no step needs a fallback and a user with no records meets no dead end. The
 * table step anchors the results card, not the table.
 *
 * **Phone.** The Action History button is in the header at every width and
 * its panel spans the screen on a phone, so the link step needs no
 * `skipOnMobile`.
 *
 * **Gated on `ownerView`.** The page and `GET /transactions/deleted` are
 * owner-only: an acting delegate gets a 403, and the panel's link is hidden.
 */
export const DELETED_TRANSACTIONS_TOUR: TourDefinition = {
  id: 'deleted-transactions/basics',
  area: 'transactions',
  version: DELETED_TRANSACTIONS_MINOR,
  i18nPrefix: 'deletedTransactions.basics',
  requiresData: 'ownerView',
  docs: 'deletedTransactions',
  steps: [
    {
      id: 'welcome',
      anchorId: null,
    },
    {
      id: 'link',
      route: '/transactions',
      anchorId: TOUR_ANCHORS.deletedTransactionsLink,
      openActionHistory: true,
      placement: 'auto',
      advance: { type: 'route', route: '/transactions/deleted' },
    },
    {
      id: 'filters',
      route: '/transactions/deleted',
      anchorId: TOUR_ANCHORS.deletedTransactionsFilters,
      placement: 'bottom',
    },
    {
      id: 'replaced',
      route: '/transactions/deleted',
      anchorId: TOUR_ANCHORS.deletedTransactionsReplaced,
      placement: 'bottom',
    },
    {
      id: 'table',
      route: '/transactions/deleted',
      anchorId: TOUR_ANCHORS.deletedTransactionsResults,
      placement: 'auto',
    },
    {
      id: 'done',
      anchorId: null,
    },
  ],
};
