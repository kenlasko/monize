import type { CreateInvestmentTransactionData, InvestmentTransaction } from '@/types/investment';
import { isCashDistribution } from '@/lib/investment-actions';
import type {
  CreateScheduledTransactionData,
  ScheduledTransaction,
} from '@/types/scheduled-transaction';

/**
 * A scheduled trade's template fees and taxes and its income category
 * (`docs/specs/investment-charges.md` section 2.4), in the shapes the
 * investment form's own state (`useInvestmentChargeLines`) reads and writes,
 * so the schedule form edits them by the same rules a posted row is edited by.
 */

/**
 * The template in the shape of a stored row: its lines (none of them marked
 * for review, which only a posted row can be), their sum and its income
 * category. `undefined` for a schedule that is not a trade: its form opens on
 * no lines, as a new entry does.
 */
export function scheduleChargeSource(
  schedule: ScheduledTransaction | null | undefined,
): Pick<InvestmentTransaction, 'charges' | 'commission' | 'incomeCategoryId'> | undefined {
  if (!schedule?.isInvestment) return undefined;
  const charges = schedule.investmentCharges?.map((line) => ({ ...line, needsReview: false }));
  // A commission with no line on a cash distribution (one a previous release
  // or a Money import stored) was never applied by posting, and posting still
  // states no charge for it (`chargesToPost` on the server): it opens as no
  // line, so the form shows what the schedule posts.
  const unappliedDistributionCommission =
    !charges?.length &&
    schedule.investmentAction != null &&
    isCashDistribution(schedule.investmentAction);
  return {
    charges,
    commission: unappliedDistributionCommission ? 0 : Number(schedule.investmentCommission ?? 0),
    incomeCategoryId: schedule.investmentIncomeCategoryId ?? null,
  };
}

/**
 * The schedule request's fields for what the investment form's state says to
 * send: `charges` becomes `investmentCharges` and `incomeCategoryId`
 * `investmentIncomeCategoryId`, each present only when the state states it.
 */
export function scheduleChargesPayload(
  fields: Pick<CreateInvestmentTransactionData, 'charges' | 'incomeCategoryId'>,
): Pick<CreateScheduledTransactionData, 'investmentCharges' | 'investmentIncomeCategoryId'> {
  return {
    ...(fields.charges !== undefined && { investmentCharges: fields.charges }),
    ...(fields.incomeCategoryId !== undefined && {
      investmentIncomeCategoryId: fields.incomeCategoryId,
    }),
  };
}
