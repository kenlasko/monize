import type { FieldErrors } from 'react-hook-form';
import type { RetirementPlanFormValues } from '@/lib/retirement-plan-form';

const LISTS = ['accounts', 'limits', 'kinds'] as const;

/** Names a field for `revealPlanFormError`: the form field's own path, such as `accounts.0.accountId`. */
export const planFieldProps = (path: string) => ({ 'data-plan-field': path });

/** The path of the first refused field, in the order the form shows them; null when none is refused. */
export function firstPlanErrorPath(errors: FieldErrors<RetirementPlanFormValues>): string | null {
  if (errors.name) return 'name';
  if (errors.currencyCode) return 'currencyCode';
  for (const list of LISTS) {
    const rows = errors[list];
    if (!Array.isArray(rows)) continue;
    const index = rows.findIndex((row) => !!row);
    if (index === -1) continue;
    const field = Object.keys(rows[index] ?? {})[0];
    return field ? `${list}.${index}.${field}` : null;
  }
  return null;
}

/**
 * Brings a refused field into view and focuses it. The dialog is taller than
 * most screens and its pickers are not registered inputs, so react-hook-form's
 * own focus cannot reach them and a refused Save would look like nothing
 * happened.
 */
export function revealPlanFormError(formId: string, path: string): void {
  const form = document.getElementById(formId);
  const field = form?.querySelector<HTMLElement>(`[data-plan-field="${path}"]`);
  if (!field) return;
  field.scrollIntoView?.({ block: 'center' });
  field.querySelector<HTMLElement>('input, select, [role="combobox"]')?.focus({ preventScroll: true });
}
