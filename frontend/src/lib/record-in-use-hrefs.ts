import type { RecordInUseEntry } from './errors';

// Where the items of one kind that still use a record can be seen, for the
// RECORD_IN_USE refusal of a delete. undefined when no page lists them, so the
// notice renders the kind unlinked. The payee version is `payeeInUseHref`.

const firstOrList = (entry: RecordInUseEntry) =>
  entry.ids?.length === 1 ? `/accounts/${entry.ids[0]}` : '/accounts';

export function categoryInUseHref(categoryId: string, entry: RecordInUseEntry): string | undefined {
  switch (entry.kind) {
    case 'subcategories':
      return `/categories/${categoryId}`;
    case 'transactions':
      return `/transactions?categoryId=${categoryId}`;
    case 'scheduledTransactions':
      return '/bills';
    case 'budgetLines':
    case 'budgetPeriods':
      return '/budgets';
    case 'payrollDeductionRules':
      return '/taxes/payroll-deductions';
    case 'loanFees':
    case 'loanAccounts':
      return firstOrList(entry);
    case 'rules':
      return '/rules';
    case 'customReports':
      return '/reports';
    case 'emailReceiptParsers':
      return '/settings/email-receipts';
    case 'aiReviewProposals':
      return '/ai-reviews';
    case 'sharedPostings':
      return '/shared-expenses';
    default:
      return undefined;
  }
}

export function accountInUseHref(accountId: string, entry: RecordInUseEntry): string | undefined {
  switch (entry.kind) {
    case 'transactions':
      return `/transactions?accountId=${accountId}`;
    case 'holdings':
    case 'investmentTransactions':
      return `/accounts/${accountId}`;
    case 'scheduledTransactions':
      return '/bills';
    case 'loanAccounts':
    case 'linkedAccounts':
      return firstOrList(entry);
    case 'budgetLines':
      return '/budgets';
    case 'rules':
      return '/rules';
    case 'customReports':
      return '/reports';
    case 'gemStrategies':
      return '/reports/gem-strategy';
    case 'monteCarloScenarios':
      return '/reports/monte-carlo-simulation';
    case 'investmentReports':
      return '/reports';
    case 'emailReceiptParsers':
      return '/settings/email-receipts';
    case 'aiReviewProposals':
      return '/ai-reviews';
    default:
      return undefined;
  }
}

/** A tag's delete is refused only for what names it in JSON: a rule or a saved report. */
export function tagInUseHref(_tagId: string, entry: RecordInUseEntry): string | undefined {
  switch (entry.kind) {
    case 'rules':
      return '/rules';
    case 'customReports':
      return '/reports';
    default:
      return undefined;
  }
}

export function securityInUseHref(securityId: string, entry: RecordInUseEntry): string | undefined {
  switch (entry.kind) {
    case 'holdings':
    case 'investmentTransactions':
    case 'securityDocuments':
      return `/securities/${securityId}`;
    case 'scheduledTransactions':
      return '/bills';
    case 'gemStrategies':
      return '/reports/gem-strategy';
    case 'aiReviewProposals':
      return '/ai-reviews';
    default:
      return undefined;
  }
}
