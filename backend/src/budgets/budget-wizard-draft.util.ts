import { ConflictException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { tr } from "../i18n/translate";
import { BudgetWizardDraft } from "./entities/budget-wizard-draft.entity";

/** What the wizard tells apart: each has its own way out. */
export enum BudgetDraftErrorCode {
  GONE = "BUDGET_DRAFT_GONE",
  CHANGED = "BUDGET_DRAFT_CHANGED",
  EXISTS = "BUDGET_DRAFT_EXISTS",
}

export const draftGone = (): ConflictException =>
  new ConflictException({
    message: tr(
      "errors.budgets.draftGone",
      "This draft no longer exists. It was already used to create a budget, or it was discarded.",
    ),
    errorCode: BudgetDraftErrorCode.GONE,
  });

export const draftChangedElsewhere = (): ConflictException =>
  new ConflictException({
    message: tr(
      "errors.budgets.draftChangedElsewhere",
      "This draft was changed in another tab or on another device since you opened it.",
    ),
    errorCode: BudgetDraftErrorCode.CHANGED,
  });

export const draftExists = (): ConflictException =>
  new ConflictException({
    message: tr(
      "errors.budgets.draftExists",
      "You already have an unfinished budget draft. Resume it or discard it first.",
    ),
    errorCode: BudgetDraftErrorCode.EXISTS,
  });

/** The caller's draft, held `FOR UPDATE` to the end of the transaction. */
export function lockBudgetWizardDraft(
  m: EntityManager,
  userId: string,
  id: string,
): Promise<BudgetWizardDraft | null> {
  return m.getRepository(BudgetWizardDraft).findOne({
    where: { id, userId },
    lock: { mode: "pessimistic_write" },
  });
}

/**
 * Deletes the draft a budget is being created from, in the transaction that
 * creates it (INV-BUDGET-008). A second request naming the draft waits on the
 * row lock, then finds no row and is refused before it writes anything; a
 * rollback keeps the draft.
 */
export async function consumeBudgetWizardDraft(
  m: EntityManager,
  userId: string,
  draft: { id: string; revision: number },
): Promise<void> {
  const row = await lockBudgetWizardDraft(m, userId, draft.id);
  if (!row) throw draftGone();
  if (row.revision !== draft.revision) throw draftChangedElsewhere();
  await m.getRepository(BudgetWizardDraft).delete({ id: draft.id, userId });
}
