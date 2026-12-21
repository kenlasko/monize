/**
 * Stable DOM anchor ids for guided tours.
 *
 * Each id is attached to the UI with `{...tourAnchor(TOUR_ANCHORS.x)}`, which
 * spreads a single `data-tour-id` attribute (zero behaviour change). Rules:
 *
 *  - Anchor stable containers or buttons, never text nodes -- text moves and
 *    re-wraps far more than the control around it.
 *  - Attach each id in exactly one place. The task-4 anchor-uniqueness test
 *    fails if an id is missing or attached twice, since anchor drift is the
 *    engine's biggest long-term failure mode.
 *
 * The values are the literal attribute strings; keep them stable once shipped
 * so persisted tours keep working across refactors.
 */
export const TOUR_ANCHORS = {
  // Navigation (desktop header links + the Tools dropdown trigger)
  navAccounts: 'nav-accounts',
  navTransactions: 'nav-transactions',
  navBudgets: 'nav-budgets',
  navReports: 'nav-reports',
  navSettings: 'nav-settings',
  navTools: 'nav-tools',
  navToolsMenu: 'nav-tools-menu',
  navRules: 'nav-rules',
  navWarranties: 'nav-warranties',
  navTaxes: 'nav-taxes',
  navSharedExpenses: 'nav-shared-expenses',

  // Shared expenses: stable page/form containers, never one id per group row.
  sharedNewGroup: 'shared-new-group',
  sharedGroupList: 'shared-group-list',
  sharedGroupActions: 'shared-group-actions',
  sharedGroupTabs: 'shared-group-tabs',

  // Dashboard
  dashboardWidgets: 'dashboard-widgets',
  dashboardCustomize: 'dashboard-customize',
  dashboardEditBar: 'dashboard-edit-bar',
  dashboardEditActions: 'dashboard-edit-actions',

  // In-app help: the page title's ?, the header Help menu, the help panel
  pageHelpButton: 'page-help-button',
  helpMenuButton: 'help-menu-button',
  helpPanel: 'help-panel',
  helpPanelToolbar: 'help-panel-toolbar',

  // Header: the search trigger that opens the command palette (every UI
  // style's), and the Action History clock with its panel
  headerSearch: 'header-search',
  actionHistoryButton: 'action-history-button',
  actionHistoryPanel: 'action-history-panel',

  // Command palette (Ctrl/Cmd+K)
  commandPaletteInput: 'command-palette-input',
  commandPaletteResults: 'command-palette-results',
  commandPaletteClose: 'command-palette-close',

  // Accounts
  accountsAddButton: 'accounts-add-button',
  accountFxFeePercent: 'account-fx-fee-percent',
  accountFormActions: 'account-form-actions',
  foreignCurrencyFees: 'account-foreign-currency-fees',

  // Transactions
  transactionsNewButton: 'transactions-new-button',
  transactionForm: 'transaction-form',
  transactionAccountDate: 'transaction-account-date',
  transactionFields: 'transaction-fields',
  transactionSplit: 'transaction-split',
  transactionCurrencyField: 'transaction-currency-field',
  transactionAmountCurrency: 'transaction-amount-currency',
  transactionConvertedAmount: 'transaction-converted-amount',
  transactionFxConversion: 'transaction-fx-conversion',
  transactionFormActions: 'transaction-form-actions',
  transactionWarrantiesLine: 'transaction-warranties-line',
  // The Reference Number field (its label, help and input), shared by the
  // normal and split layouts, which never render together.
  transactionReferenceNumber: 'transaction-reference-number',

  // Securities (the detail page)
  securityDetailSummary: 'security-detail-summary',
  securityDetailChart: 'security-detail-chart',
  securityDetailKeyInfo: 'security-detail-key-info',
  securityDetailTabs: 'security-detail-tabs',

  // Reports
  reportForeignCurrencyFees: 'report-foreign-currency-fees',
  reportGemStrategy: 'report-gem-strategy',
  reportTagBreakdownSelect: 'report-tag-breakdown-select',

  // GEM strategy report (the page, its Overview tab, and its tab bar)
  gemStrategyHeader: 'gem-strategy-header',
  gemStrategyOverviewCards: 'gem-strategy-overview-cards',
  gemStrategyChartAndAction: 'gem-strategy-chart-and-action',
  gemStrategyReasoning: 'gem-strategy-reasoning',
  gemStrategyTabs: 'gem-strategy-tabs',
  gemStrategyEditSettings: 'gem-strategy-edit-settings',

  // GEM strategy settings form. Every one of these is on a container that
  // mounts with the form, never on the conditional "fill the missing roles"
  // box: an anchor that disappears mid-step reads as the tour breaking.
  gemSettingsAccounts: 'gem-settings-accounts',
  gemSettingsTimingAndCosts: 'gem-settings-timing-and-costs',
  gemSettingsAssets: 'gem-settings-assets',
  gemSettingsRoles: 'gem-settings-roles',
  gemSettingsSave: 'gem-settings-save',

  // Notifications (the header bell and the panel it opens)
  notificationBell: 'notification-bell',
  notificationPanel: 'notification-panel',
  notificationPanelFilters: 'notification-panel-filters',

  // Settings
  settingsWhatsNewToggle: 'settings-whats-new-toggle',
  settingsAppVersion: 'settings-app-version',
  // Settings -> Notifications. Each is on a container that renders in every
  // state of its block -- the push panel's heading wrapper is shared by its
  // "administrator has not enabled this" branch too -- so a step never points
  // at something only a configured deployment mounts.
  settingsNotifications: 'settings-notifications',
  notificationChannelMatrix: 'notification-channel-matrix',
  notificationPushDevices: 'notification-push-devices',
  notificationPortfolioAlert: 'notification-portfolio-alert',

  // Transaction rules (the list page, the editor's panels) and the AI review
  // inbox. Each is on a container that renders in every state of its screen:
  // the list card holds the spinner, the error, the empty state or the table.
  rulesList: 'rules-list',
  rulesCreateButton: 'rules-create-button',
  ruleEditorWhen: 'rule-editor-when',
  ruleEditorIf: 'rule-editor-if',
  ruleEditorThen: 'rule-editor-then',
  ruleEditorTest: 'rule-editor-test',
  aiReviewInbox: 'ai-review-inbox',

  // Email receipts (the hub's tabs, the profiles tab) and AI settings
  aiProviderList: 'ai-provider-list',
  emailReceiptsTabs: 'email-receipts-tabs',
  emailReceiptsUncovered: 'email-receipts-uncovered',
  emailReceiptsProfiles: 'email-receipts-profiles',
  emailReceiptsOverviewCharts: 'email-receipts-overview-charts',

  // Deliveries tab of Email Receipts: the stat tiles, the status donut, the
  // package list (Current / Past, or the empty state when nothing is tracked)
  // and the unmatched emails section (drawn in every state).
  deliveriesSummary: 'deliveries-summary',
  deliveriesStatusChart: 'deliveries-status-chart',
  deliveriesList: 'deliveries-list',
  deliveriesUnmatched: 'deliveries-unmatched',

  // Deleted transactions: the Transactions header link, the audit page's
  // filter row, its "show replaced" switch and its results card (drawn in
  // every state: loading, error, empty and rows).
  deletedTransactionsLink: 'deleted-transactions-link',
  deletedTransactionsFilters: 'deleted-transactions-filters',
  deletedTransactionsReplaced: 'deleted-transactions-replaced',
  deletedTransactionsResults: 'deleted-transactions-results',

  // Quick Add: the header button (from `xl` up; below it the tab bar's + carries
  // the same id whenever it opens Quick Add), the dialog's line, its "Read
  // as" chips (drawn once a reading arrives), the balance card and buttons
  // below them, and the Preferences select for what the + opens.
  quickAddButton: 'quick-add-button',
  quickAddInput: 'quick-add-input',
  quickAddChips: 'quick-add-chips',
  quickAddFoot: 'quick-add-foot',
  settingsMobileAddOpens: 'settings-mobile-add-opens',

  // Warranties (the page's status cards and its toolbar buttons). The two
  // buttons render with the list, in its empty state too, and only for the
  // owner, as the tour that points at them is.
  warrantiesSummary: 'warranties-summary',
  warrantiesAddButton: 'warranties-add-button',
  warrantiesImportButton: 'warranties-import-button',

  // Payroll deductions (the payroll bill's way in on Bills, the Taxes card,
  // and the tool's page). The rules card holds the spinner, the empty state
  // or the list, so it renders in every state of the page.
  billsNewButton: 'bills-new-button',
  billsCashFlowForecast: 'bills-cash-flow-forecast',
  taxesPayrollDeductions: 'taxes-payroll-deductions',
  payrollNewRuleButton: 'payroll-new-rule-button',
  payrollRulesList: 'payroll-rules-list',

  // Tax reporting (the Taxes card for forms and lines, that page's two panes
  // and its suggester, the category form's Tax section and buttons, the
  // account form's tax-advantaged switch, the tax-year start preference and
  // the Tax Summary's toolbar). The panes, the toolbar and the Tax section
  // render in every state of their screen, empty or loading included.
  taxesTaxForms: 'taxes-tax-forms',
  taxFormsPanes: 'tax-forms-panes',
  taxFormsSuggest: 'tax-forms-suggest',
  categoriesNewButton: 'categories-new-button',
  categoryTaxFields: 'category-tax-fields',
  categoryFormActions: 'category-form-actions',
  accountTaxAdvantaged: 'account-tax-advantaged',
  settingsTaxYearStart: 'settings-tax-year-start',
  taxSummaryToolbar: 'tax-summary-toolbar',

  // Retirement accounts (the Taxes card, the page's New Plan button, the plan
  // form's sections and buttons). The button and the card render in every
  // state of their page; the form's sections render whether a list is empty
  // or not.
  taxesRetirementAccounts: 'taxes-retirement-accounts',
  retirementNewPlanButton: 'retirement-new-plan-button',
  retirementPlanAccounts: 'retirement-plan-accounts',
  retirementPlanDeadline: 'retirement-plan-deadline',
  retirementPlanLimits: 'retirement-plan-limits',
  retirementPlanKinds: 'retirement-plan-kinds',
  retirementPlanFormActions: 'retirement-plan-form-actions',

  // "Getting the most out of Monize": the Settings page's Payee Lookup section
  // (its wrapper, drawn before the section's settings load, and never in the
  // demo), the Payees page's New Payee button, the payee form's abbreviations
  // field and buttons, and the category form's abbreviation field. The
  // category form's New button and buttons are the tax reporting anchors above.
  // Its last step points at the Settings page's Guided Tours card.
  settingsPayeeLookup: 'settings-payee-lookup',
  settingsToursCard: 'settings-tours-card',
  payeesNewButton: 'payees-new-button',
  payeeAbbreviations: 'payee-abbreviations',
  payeeFormActions: 'payee-form-actions',
  categoryAbbreviation: 'category-abbreviation',
} as const;

export type TourAnchorId = (typeof TOUR_ANCHORS)[keyof typeof TOUR_ANCHORS];

/** Spread onto an element to mark it as a tour anchor: `{...tourAnchor(id)}`. */
export function tourAnchor(id: TourAnchorId): { 'data-tour-id': TourAnchorId } {
  return { 'data-tour-id': id };
}

/** CSS selector matching a tour anchor. */
export function tourAnchorSelector(id: TourAnchorId): string {
  return `[data-tour-id="${id}"]`;
}

/**
 * Find the live element for an anchor id, or null when it is not mounted.
 *
 * A page's header "new" button is not drawn while the mobile tab bar is, and
 * the tab bar's add button carries the same anchor in its place, so where the
 * browser can say which copy is drawn (`checkVisibility`) the drawn one wins and
 * a copy that is mounted but hidden does not count as found.
 */
export function findTourAnchor(id: TourAnchorId): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const matches = Array.from(document.querySelectorAll<HTMLElement>(tourAnchorSelector(id)));
  return (
    matches.find(
      (element) => typeof element.checkVisibility !== 'function' || element.checkVisibility(),
    ) ?? null
  );
}
