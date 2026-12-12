import { TOUR_ANCHORS } from '../anchors';
import type { TourDefinition } from '../types';

/** Minor line these tours belong to; matched against the running major.minor. */
export const RELEASE_1_23_MINOR = '1.23';

/**
 * Tax reporting (docs/specs/category-tax-groups.md): tax forms and lines under
 * Taxes, the category form's Tax section, the account's tax-advantaged switch,
 * the tax-year start preference and the Tax Summary built on all of them.
 *
 * **The reader opens both forms.** The category step waits for the Tax section
 * to appear, so New Category and an existing category's Edit both work. The
 * account step is an anchorless coach mark that waits for the tax-advantaged
 * switch, which only types that hold money draw. The steps inside each form are
 * `skipOnBack`, and each form's last step advances once the reader closes it
 * with its own buttons; the Esc key would end the tour first, so the copy names
 * them.
 *
 * **The account steps need an account** (`transactionEntry`): without one there
 * is nothing to open and the coach mark would wait for nothing.
 *
 * **Gated on `ownerView`.** A delegate sees Settings without its preferences,
 * and cannot change the owner's categories, forms or accounts.
 */
export const RELEASE_1_23_TAX_REPORTING_TOUR: TourDefinition = {
  id: 'release-1.23.0/tax-reporting',
  area: 'reports',
  version: RELEASE_1_23_MINOR,
  i18nPrefix: 'release.v1_23_0.taxReporting',
  requiresData: 'ownerView',
  docs: 'taxForms',
  steps: [
    {
      // Route-agnostic welcome: shows wherever the tour was launched, so it
      // never fights a closing What's New modal's history.back().
      id: 'welcome',
      anchorId: null,
    },
    {
      id: 'taxFormsCard',
      route: '/taxes',
      anchorId: TOUR_ANCHORS.taxesTaxForms,
      placement: 'bottom',
    },
    {
      // Both panes render in every state: the lines pane says to pick a form
      // until one is selected.
      id: 'formsAndLines',
      route: '/taxes/forms',
      anchorId: TOUR_ANCHORS.taxFormsPanes,
      placement: 'auto',
      unobtrusive: true,
    },
    {
      id: 'suggest',
      route: '/taxes/forms',
      anchorId: TOUR_ANCHORS.taxFormsSuggest,
      placement: 'bottom',
    },
    {
      id: 'openCategory',
      route: '/categories',
      anchorId: TOUR_ANCHORS.categoriesNewButton,
      placement: 'bottom',
      advance: { type: 'appear', anchorId: TOUR_ANCHORS.categoryTaxFields },
    },
    {
      // The modal layers over /categories, so the route does not change. The
      // section stays usable so the reader can fill it in while reading.
      id: 'categoryTax',
      route: '/categories',
      anchorId: TOUR_ANCHORS.categoryTaxFields,
      allowInteraction: true,
      placement: 'auto',
      skipOnBack: true,
    },
    {
      id: 'closeCategory',
      route: '/categories',
      anchorId: TOUR_ANCHORS.categoryFormActions,
      placement: 'top',
      advance: { type: 'disappear', anchorId: TOUR_ANCHORS.categoryTaxFields },
      skipOnBack: true,
    },
    {
      // Row actions are right-aligned, so the coach mark parks bottom-left.
      id: 'openAccount',
      route: '/accounts',
      anchorId: null,
      unobtrusive: true,
      placement: 'left',
      advance: { type: 'appear', anchorId: TOUR_ANCHORS.accountTaxAdvantaged },
      requires: 'transactionEntry',
    },
    {
      id: 'taxAdvantaged',
      route: '/accounts',
      anchorId: TOUR_ANCHORS.accountTaxAdvantaged,
      allowInteraction: true,
      placement: 'auto',
      skipOnBack: true,
      requires: 'transactionEntry',
    },
    {
      id: 'closeAccount',
      route: '/accounts',
      anchorId: TOUR_ANCHORS.accountFormActions,
      placement: 'top',
      advance: { type: 'disappear', anchorId: TOUR_ANCHORS.accountTaxAdvantaged },
      skipOnBack: true,
      requires: 'transactionEntry',
    },
    {
      id: 'taxYearStart',
      route: '/settings',
      anchorId: TOUR_ANCHORS.settingsTaxYearStart,
      allowInteraction: true,
      placement: 'auto',
    },
    {
      // The toolbar card renders while the report loads, fails or is empty.
      id: 'summaryToolbar',
      route: '/reports/tax-summary',
      anchorId: TOUR_ANCHORS.taxSummaryToolbar,
      placement: 'bottom',
    },
    {
      // The body is a skeleton, an empty state or the sections; describe it
      // rather than anchor any one of them.
      id: 'summaryBody',
      route: '/reports/tax-summary',
      anchorId: null,
      unobtrusive: true,
    },
    {
      id: 'done',
      anchorId: null,
    },
  ],
};

export const RELEASE_1_23_TOURS: readonly TourDefinition[] = [RELEASE_1_23_TAX_REPORTING_TOUR];
