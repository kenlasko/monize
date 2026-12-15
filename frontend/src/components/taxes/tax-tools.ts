import { BanknotesIcon, DocumentTextIcon, ReceiptPercentIcon } from '@heroicons/react/24/outline';

/**
 * The tax tools, in the order the Taxes page lists them
 * (docs/specs/payroll-deductions.md section 1). Read by the landing page's
 * cards and by the caret beside each tool's title, so a new tool is one more
 * entry here and shows up in both. `key` names the tool's strings under
 * `taxes.landing.tools`.
 */
export const TAX_TOOLS = [
  { key: 'payrollDeductions', href: '/taxes/payroll-deductions', Icon: ReceiptPercentIcon },
  { key: 'taxForms', href: '/taxes/forms', Icon: DocumentTextIcon },
  { key: 'retirementAccounts', href: '/taxes/retirement-accounts', Icon: BanknotesIcon },
] as const;

export type TaxToolKey = (typeof TAX_TOOLS)[number]['key'];
