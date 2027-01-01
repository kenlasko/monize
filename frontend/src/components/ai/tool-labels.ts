/**
 * The assistant's tool names in the reader's language. The labels live in the
 * `ai` catalog under `toolDetails.tools.<name>`; a tool without one (a new tool,
 * or one this list does not name) is shown by the caller's fallback.
 */
const LABELLED_TOOLS = new Set([
  'list_transactions',
  'list_accounts',
  'list_investment_transactions',
  'compare_periods',
  'get_budget_status',
  'calculate',
  'render_chart',
  'manage_transactions',
  'categorize_transaction',
  'manage_payees',
  'manage_securities',
  'lookup_securities',
  'bank_sync_matches',
]);

/** The `ai` namespace translator, as much of it as the labels need. */
type AiTranslator = (key: string) => string;

export function aiToolLabel(t: AiTranslator, name: string, fallback: string = name): string {
  return LABELLED_TOOLS.has(name) ? t(`toolDetails.tools.${name}`) : fallback;
}
