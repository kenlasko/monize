import '@/lib/zodConfig';
import { z } from 'zod';
import {
  datesOverlap,
  isStoredUntracked,
  matchesNothing,
  sameAccountRows,
  type PlanAccountValues,
} from '@/lib/retirement-plan-form';
import {
  RETIREMENT_PLAN_ROOM_MODES,
  RETIREMENT_PLAN_TAX_TREATMENTS,
  type RetirementPlan,
} from '@/types/retirement-plan';

/** The index of every name already used by an earlier row, compared as the server does. */
function repeatedNames(rows: readonly { name: string }[]): number[] {
  const names = rows.map((row) => row.name.trim());
  return names.flatMap((name, index) => (name !== '' && names.indexOf(name) < index ? [index] : []));
}

/**
 * The refusals of `backend/src/retirement-plans/` a form can name on the field.
 * `loadedAccounts` is the list the form opened with: the server takes it back
 * as stored without checking it again, so only an edited list is checked.
 */
export function buildRetirementPlanSchema(
  t: (key: string) => string,
  plan: RetirementPlan | undefined,
  loadedAccounts: readonly PlanAccountValues[],
) {
  const name = z.string().refine((value) => value.trim() !== '', t('validation.nameRequired'));
  return z
    .object({
      name,
      holderName: z.string(),
      currencyCode: z.string().min(1, t('validation.currencyRequired')),
      deadlineMonth: z.number(),
      deadlineDay: z.number(),
      deadlineYearOffset: z.union([z.literal(0), z.literal(1)]),
      accounts: z.array(
        z.object({
          accountId: z.string().min(1, t('validation.accountRequired')),
          validFrom: z.string(),
          validTo: z.string(),
        }),
      ),
      limits: z.array(
        z.object({
          key: z.string(),
          storedId: z.string(),
          name,
          roomMode: z.enum(RETIREMENT_PLAN_ROOM_MODES),
        }),
      ),
      kinds: z.array(
        z.object({
          storedId: z.string(),
          name,
          limitKey: z.string(),
          categoryId: z.string(),
          payeeId: z.string(),
          matchTransfersIn: z.boolean(),
          taxTreatment: z.enum(['', ...RETIREMENT_PLAN_TAX_TREATMENTS]),
          taxFormId: z.string(),
          taxFormLineId: z.string(),
          taxFormCopy: z.string(),
        }),
      ),
    })
    .superRefine((values, ctx) => {
      const refuse = (path: (string | number)[], key: string) =>
        ctx.addIssue({ code: 'custom', path, message: t(`validation.${key}`) });

      const checkedAccounts = sameAccountRows(values.accounts, loadedAccounts) ? [] : values.accounts;
      checkedAccounts.forEach((row, index) => {
        if (row.validFrom !== '' && row.validTo !== '' && row.validTo < row.validFrom) {
          refuse(['accounts', index, 'validTo'], 'datesInverted');
          return;
        }
        const clashes = checkedAccounts
          .slice(0, index)
          .some((other) => other.accountId === row.accountId && datesOverlap(other, row));
        if (row.accountId !== '' && clashes) refuse(['accounts', index, 'accountId'], 'accountOverlap');
      });
      repeatedNames(values.limits).forEach((index) => refuse(['limits', index, 'name'], 'limitNameDuplicate'));
      repeatedNames(values.kinds).forEach((index) => refuse(['kinds', index, 'name'], 'kindNameDuplicate'));
      values.kinds.forEach((kind, index) => {
        if (matchesNothing(kind) && !isStoredUntracked(kind, plan?.kinds ?? [])) {
          refuse(['kinds', index, 'categoryId'], 'nothingToMatch');
        }
      });
    });
}
