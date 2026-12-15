import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { tr } from "../i18n/translate";

/**
 * The refusals of a retirement plan write (docs/specs/retirement-accounts.md
 * section 6.7), each a translated exception. Every one is raised inside the
 * write's `withScopedDb` transaction, before its first write.
 */

export function planNotFound(id: string): NotFoundException {
  return new NotFoundException(
    tr("errors.retirementPlans.notFound", `Retirement plan ${id} not found`, {
      id,
    }),
  );
}

export function planNameConflict(name: string): ConflictException {
  return new ConflictException(
    tr(
      "errors.retirementPlans.nameConflict",
      `A retirement plan named "${name}" already exists`,
      { name },
    ),
  );
}

export function limitNameDuplicate(name: string): ConflictException {
  return new ConflictException(
    tr(
      "errors.retirementPlans.limitNameDuplicate",
      `This plan has two limits named "${name}"`,
      { name },
    ),
  );
}

export function kindNameDuplicate(name: string): ConflictException {
  return new ConflictException(
    tr(
      "errors.retirementPlans.kindNameDuplicate",
      `This plan has two contribution kinds named "${name}"`,
      { name },
    ),
  );
}

export function currencyChangeWithFigures(): ConflictException {
  return new ConflictException(
    tr(
      "errors.retirementPlans.currencyChangeWithFigures",
      "The currency of a retirement plan cannot change while any of its limits has a yearly figure, because the figures are in the plan's currency",
    ),
  );
}

export function limitRequired(): BadRequestException {
  return new BadRequestException(
    tr(
      "errors.retirementPlans.limitRequired",
      "A retirement plan needs at least one limit",
    ),
  );
}

export function limitNotOfPlan(id: string): NotFoundException {
  return new NotFoundException(
    tr(
      "errors.retirementPlans.limitNotOfPlan",
      `Limit ${id} is not a limit of this plan`,
      { id },
    ),
  );
}

export function kindNotOfPlan(id: string): NotFoundException {
  return new NotFoundException(
    tr(
      "errors.retirementPlans.kindNotOfPlan",
      `Contribution kind ${id} is not a contribution kind of this plan`,
      { id },
    ),
  );
}

export function idListedTwice(id: string): BadRequestException {
  return new BadRequestException(
    tr("errors.retirementPlans.idListedTwice", `${id} is listed twice`, {
      id,
    }),
  );
}

export function limitIndexOutOfRange(
  name: string,
  index: number,
  count: number,
): BadRequestException {
  return new BadRequestException(
    tr(
      "errors.retirementPlans.limitIndexOutOfRange",
      `Contribution kind "${name}" names limit ${index}, but the plan has ${count} limits`,
      { name, index, count },
    ),
  );
}

export function kindNothingToMatch(name: string): BadRequestException {
  return new BadRequestException(
    tr(
      "errors.retirementPlans.kindNothingToMatch",
      `Contribution kind "${name}" needs a category, a payee or transfers in to match on`,
      { name },
    ),
  );
}

export function kindTaxFieldsNeedTreatment(name: string): BadRequestException {
  return new BadRequestException(
    tr(
      "errors.retirementPlans.kindTaxFieldsNeedTreatment",
      `Contribution kind "${name}" has a tax form, line or copy but no tax treatment`,
      { name },
    ),
  );
}

export function kindTaxLineNeedsForm(name: string): BadRequestException {
  return new BadRequestException(
    tr(
      "errors.retirementPlans.kindTaxLineNeedsForm",
      `Contribution kind "${name}" has a tax form line but no tax form`,
      { name },
    ),
  );
}

export function kindTaxLineMismatch(
  id: string,
  name: string,
): BadRequestException {
  return new BadRequestException(
    tr(
      "errors.retirementPlans.kindTaxLineMismatch",
      `Tax form line ${id} does not belong to the tax form of contribution kind "${name}"`,
      { id, name },
    ),
  );
}

export function accountRangeInverted(
  validFrom: string,
  validTo: string,
): BadRequestException {
  return new BadRequestException(
    tr(
      "errors.retirementPlans.accountRangeInverted",
      `An account's start date ${validFrom} is after its end date ${validTo}`,
      { validFrom, validTo },
    ),
  );
}

export function accountOverlapInRequest(account: string): ConflictException {
  return new ConflictException(
    tr(
      "errors.retirementPlans.accountOverlapInRequest",
      `"${account}" is listed twice over overlapping dates`,
      { account },
    ),
  );
}

export function accountOverlapOtherPlan(
  account: string,
  plan: string,
): ConflictException {
  return new ConflictException(
    tr(
      "errors.retirementPlans.accountOverlapOtherPlan",
      `"${account}" is already in the plan "${plan}" over overlapping dates`,
      { account, plan },
    ),
  );
}

/** RA-3: a deadline not strictly after the previous year's. */
export function deadlineNotAfterPrevious(
  taxYear: number,
  deadline: string,
  previousDeadline: string,
): ConflictException {
  const previousYear = taxYear - 1;
  return new ConflictException(
    tr(
      "errors.retirementPlans.deadlineNotAfterPrevious",
      `The deadline of ${taxYear} (${deadline}) must be after the deadline of ${previousYear} (${previousDeadline})`,
      { taxYear, deadline, previousYear, previousDeadline },
    ),
  );
}

/** RA-3: a deadline not strictly before the next year's. */
export function deadlineNotBeforeNext(
  taxYear: number,
  deadline: string,
  nextDeadline: string,
): ConflictException {
  const nextYear = taxYear + 1;
  return new ConflictException(
    tr(
      "errors.retirementPlans.deadlineNotBeforeNext",
      `The deadline of ${taxYear} (${deadline}) must be before the deadline of ${nextYear} (${nextDeadline})`,
      { taxYear, deadline, nextYear, nextDeadline },
    ),
  );
}

export function taxYearOutOfRange(
  min: number,
  max: number,
): BadRequestException {
  return new BadRequestException(
    tr(
      "errors.retirementPlans.taxYearOutOfRange",
      `The tax year must be between ${min} and ${max}`,
      { min, max },
    ),
  );
}

export function limitAmountInvalid(max: number): BadRequestException {
  return new BadRequestException(
    tr(
      "errors.retirementPlans.limitAmountInvalid",
      `A limit's figure must be a number from 0 to ${max}`,
      { max },
    ),
  );
}

// Not found under the caller's id: another user's row is reported exactly as
// a missing one, so an id reveals nothing about whether it exists.

export function accountNotFound(id: string): NotFoundException {
  return new NotFoundException(
    tr(
      "errors.accounts.accountWithIdNotFound",
      `Account with ID ${id} not found`,
      { id },
    ),
  );
}

export function categoryNotFound(id: string): NotFoundException {
  return new NotFoundException(
    tr("errors.categories.notFound", `Category with ID ${id} not found`, {
      id,
    }),
  );
}

export function payeeNotFound(id: string): NotFoundException {
  return new NotFoundException(
    tr("errors.payees.notFound", `Payee with ID ${id} not found`, { id }),
  );
}

export function currencyNotFound(code: string): NotFoundException {
  return new NotFoundException(
    tr("errors.currencies.notFound", `Currency "${code}" not found`, { code }),
  );
}
