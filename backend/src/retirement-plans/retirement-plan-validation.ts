import { HttpException } from "@nestjs/common";
import { EntityManager, In } from "typeorm";
import { Category } from "../categories/entities/category.entity";
import { Currency } from "../currencies/entities/currency.entity";
import { Payee } from "../payees/entities/payee.entity";
import { TaxForm } from "../tax-forms/entities/tax-form.entity";
import { TaxFormLine } from "../tax-forms/entities/tax-form-line.entity";
import {
  taxFormLineNotFound,
  taxFormNotFound,
} from "../tax-forms/tax-form-errors";
import { RetirementPlan } from "./entities/retirement-plan.entity";
import { RetirementPlanKind } from "./entities/retirement-plan-kind.entity";
import { RetirementPlanLimitYear } from "./entities/retirement-plan-limit-year.entity";
import {
  categoryNotFound,
  currencyChangeWithFigures,
  currencyNotFound,
  deadlineNotAfterPrevious,
  deadlineNotBeforeNext,
  idListedTwice,
  kindNothingToMatch,
  kindTaxFieldsNeedTreatment,
  kindTaxLineMismatch,
  kindTaxLineNeedsForm,
  limitIndexOutOfRange,
  payeeNotFound,
  planNameConflict,
} from "./retirement-plan-errors";
import { RetirementPlanKindDto } from "./dto/retirement-plan.dto";
import {
  deadlineOf,
  findDeadlineOrderViolation,
  PlanDeadlineDefaults,
  StoredDeadlines,
} from "./retirement-plan-window";

/**
 * The refusals of a plan write that are not about accounts
 * (docs/specs/retirement-accounts.md section 6.7). Each reads only, so a
 * caller runs them all before its first write, inside the write's
 * transaction and under the owner's retirement-plan lock.
 */

/**
 * The lock a kind's foreign key takes on what it names, taken at the check:
 * it stops a delete (or a key change) of the row and nothing else, so a
 * concurrent non-key update (a payee's default category cleared by a
 * category delete, a category's type change) neither waits for this write
 * nor deadlocks with it, as `FOR SHARE` would. Ascending id order, so two
 * lockers of one set queue rather than cross.
 */
const KEY_SHARE = {
  order: { id: "ASC" },
  lock: { mode: "for_key_share" },
} as const;

/**
 * A plan's currency cannot change once any of its limits stores a yearly
 * figure: the figures are in the plan's currency, so a new code would change
 * what they mean without changing a number (spec section 6.7).
 */
export async function assertCurrencyChangeAllowed(
  m: EntityManager,
  userId: string,
  limitIds: readonly string[],
): Promise<void> {
  if (limitIds.length === 0) return;
  const figure = await m.getRepository(RetirementPlanLimitYear).findOne({
    where: { userId, limitId: In([...limitIds]) },
    select: { id: true },
  });
  if (figure) throw currencyChangeWithFigures();
}

/**
 * The plan currency's `decimal_places`; refused as not found when unknown.
 *
 * Reads the row `FOR KEY SHARE`, held to the commit: a create, and a
 * PATCH that changes `currencyCode`, are about to point the plan row at it,
 * and `CurrenciesService.removeWithin` (the delete) and the kind and
 * decimal-places gates lock it `FOR UPDATE`, which conflicts. A delete that
 * arrives after this read waits for the plan's commit and its reference check
 * (`currency_code_in_use_globally`, which counts `retirement_plans`) then
 * sees the plan; one that committed first leaves no row and this answers the
 * translated 404, never a foreign-key 500 at the write. The lock the account
 * and security writers take on the same row (`assertAccountCurrencyKindIn`,
 * INV-CRYPTO-001).
 *
 * `putYear` takes it too: its figures are money at the plan currency's
 * places (INV-MONEY-001) and `currency_min_decimal_places_in_use` scans
 * `retirement_plan_limit_years.amount`, whose gate takes the row `FOR UPDATE`,
 * so a lowering either waits for the figure's commit and then sees it, or
 * commits first and the figure is refused at the new places.
 */
export async function assertKnownCurrency(
  m: EntityManager,
  code: string,
): Promise<number> {
  const currency = await m.getRepository(Currency).findOne({
    where: { code },
    select: { code: true, decimalPlaces: true },
    lock: { mode: "for_key_share" },
  });
  if (!currency) throw currencyNotFound(code);
  return currency.decimalPlaces;
}

/**
 * The plan name is free for this owner (409 otherwise). Under the owner's
 * retirement-plan lock no other plan write can commit between this read and
 * the write; `uq_retirement_plans_user_name` stays the backstop.
 */
export async function assertPlanNameFree(
  m: EntityManager,
  userId: string,
  name: string,
  exceptPlanId: string | null,
): Promise<void> {
  const existing = await m.getRepository(RetirementPlan).findOne({
    where: { userId, name },
    select: { id: true },
  });
  if (existing && existing.id !== exceptPlanId) throw planNameConflict(name);
}

/** No two of `items` share a name (the per-plan unique index's rule). */
export function assertUniqueNames(
  items: readonly { name: string }[],
  duplicate: (name: string) => HttpException,
): void {
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.name)) throw duplicate(item.name);
    seen.add(item.name);
  }
}

/**
 * Every `id` sent is one of `storedIds` (this plan's rows) and appears once;
 * `notOfPlan` names the refusal. Rows sent without an id are new.
 */
export function assertIdsOfPlan(
  sent: readonly { id?: string }[],
  storedIds: ReadonlySet<string>,
  notOfPlan: (id: string) => HttpException,
): void {
  const seen = new Set<string>();
  for (const { id } of sent) {
    if (id === undefined) continue;
    if (!storedIds.has(id)) throw notOfPlan(id);
    if (seen.has(id)) throw idListedTwice(id);
    seen.add(id);
  }
}

/**
 * Each kind's own rules, then every category, payee, form and line the kinds
 * name, read as the owner's: a kind matches on something, a form, line or
 * copy has a treatment, a line has its form and belongs to it, and
 * `limitIndex` names one of `limitCount` limits.
 *
 * "Matches on something" is asked only of a kind that is new or whose
 * matchers (category, payee, `matchTransfersIn`) differ from its row in
 * `storedKinds`. A kind whose category or payee was deleted matches nothing
 * by design ("Not tracked", spec section 6.4); a form resending it unchanged
 * beside an edit of another field or kind is not a change to its matchers
 * (AGENTS.md: a change is a value difference). Every other rule, and the
 * ownership read below, applies to every kind sent: an unchanged reference
 * was valid when written and a deleted one is already NULL, so reading it
 * again costs one indexed row and takes the `FOR KEY SHARE` lock that keeps
 * it from being deleted under the kind's rewrite.
 *
 * The rows it finds are read `FOR KEY SHARE` (`KEY_SHARE`), categories, then
 * payees, forms and lines, each in ascending id order, and held to the
 * commit: a category delete, a payee merge or a form or line delete that
 * would remove one waits for this write instead of landing between the check
 * and the kind's insert, where the foreign key would answer a 500 for the
 * translated 404 (`docs/concurrency-and-idempotency.md`, the retirement
 * plans row).
 */
export async function assertKindsValid(
  m: EntityManager,
  userId: string,
  kinds: readonly RetirementPlanKindDto[],
  limitCount: number,
  storedKinds: readonly RetirementPlanKind[] = [],
): Promise<void> {
  const stored = new Map(storedKinds.map((row) => [row.id, row]));
  for (const kind of kinds) {
    const row = kind.id === undefined ? undefined : stored.get(kind.id);
    assertKindShape(kind, limitCount, !!row && sameMatchers(kind, row));
  }
  await assertOwned(
    m,
    Category,
    userId,
    kinds.map((k) => k.categoryId),
    categoryNotFound,
  );
  await assertOwned(
    m,
    Payee,
    userId,
    kinds.map((k) => k.payeeId),
    payeeNotFound,
  );
  await assertOwned(
    m,
    TaxForm,
    userId,
    kinds.map((k) => k.taxFormId),
    taxFormNotFound,
  );
  const lineIds = present(kinds.map((k) => k.taxFormLineId));
  if (lineIds.length === 0) return;
  const lines = await m.getRepository(TaxFormLine).find({
    where: { id: In(lineIds), userId },
    select: { id: true, taxFormId: true },
    ...KEY_SHARE,
  });
  const formOfLine = new Map(lines.map((line) => [line.id, line.taxFormId]));
  for (const kind of kinds) {
    if (!kind.taxFormLineId) continue;
    const formId = formOfLine.get(kind.taxFormLineId);
    if (formId === undefined) throw taxFormLineNotFound(kind.taxFormLineId);
    if (formId !== kind.taxFormId) {
      throw kindTaxLineMismatch(kind.taxFormLineId, kind.name);
    }
  }
}

/** The kind's category, payee and `matchTransfersIn` are the stored row's. */
function sameMatchers(
  kind: RetirementPlanKindDto,
  row: RetirementPlanKind,
): boolean {
  return (
    (kind.categoryId ?? null) === row.categoryId &&
    (kind.payeeId ?? null) === row.payeeId &&
    !!kind.matchTransfersIn === row.matchTransfersIn
  );
}

function assertKindShape(
  kind: RetirementPlanKindDto,
  limitCount: number,
  matchersUnchanged: boolean,
) {
  if (
    !matchersUnchanged &&
    !kind.categoryId &&
    !kind.payeeId &&
    !kind.matchTransfersIn
  ) {
    throw kindNothingToMatch(kind.name);
  }
  if (
    !kind.taxTreatment &&
    (kind.taxFormId || kind.taxFormLineId || kind.taxFormCopy)
  ) {
    throw kindTaxFieldsNeedTreatment(kind.name);
  }
  if (kind.taxFormLineId && !kind.taxFormId) {
    throw kindTaxLineNeedsForm(kind.name);
  }
  // `undefined` is a caller past the DTO (the controller requires null or an
  // index): it would write no limit at all, so it is refused like a bad index.
  if (
    kind.limitIndex !== null &&
    (kind.limitIndex === undefined || kind.limitIndex >= limitCount)
  ) {
    throw limitIndexOutOfRange(
      kind.name,
      kind.limitIndex as number,
      limitCount,
    );
  }
}

/** The ids that are set, each once. */
function present(ids: readonly (string | null | undefined)[]): string[] {
  return [...new Set(ids.filter((id): id is string => !!id))];
}

/**
 * Every id is a row of `entity` owned by `userId`. The owner is in the
 * `where` as well as in RLS, so the refusal holds at every `RLS_MODE`.
 */
async function assertOwned(
  m: EntityManager,
  entity: typeof Category | typeof Payee | typeof TaxForm,
  userId: string,
  ids: readonly (string | null | undefined)[],
  notFound: (id: string) => HttpException,
): Promise<void> {
  const wanted = present(ids);
  if (wanted.length === 0) return;
  const found: { id: string }[] = await m.getRepository(entity).find({
    where: { id: In(wanted), userId },
    select: { id: true },
    ...KEY_SHARE,
  });
  const foundIds = new Set(found.map((row) => row.id));
  for (const id of wanted) {
    if (!foundIds.has(id)) throw notFound(id);
  }
}

/**
 * RA-3: every stored deadline is strictly after the previous year's and
 * before the next year's, so the plan's windows never overlap. `stored` is the
 * map as it will be after the write: a PUT's year applied (a removed deadline
 * left out), or a PATCH's new defaults with the stored years. `focusYear`
 * is the year a PUT writes.
 */
export function assertDeadlineOrder(
  defaults: PlanDeadlineDefaults,
  stored: StoredDeadlines,
  focusYear?: number,
): void {
  const violation = findDeadlineOrderViolation(defaults, stored);
  if (!violation) return;
  let { taxYear, neighbour } = violation;
  // A clash between the year being written and a neighbour is reported from
  // the written year's side, which is the date the person just typed.
  if (focusYear === taxYear + 1 && neighbour === "next") {
    taxYear = focusYear;
    neighbour = "previous";
  } else if (focusYear === taxYear - 1 && neighbour === "previous") {
    taxYear = focusYear;
    neighbour = "next";
  }
  const own = deadlineOf(defaults, stored, taxYear);
  if (neighbour === "previous") {
    throw deadlineNotAfterPrevious(
      taxYear,
      own,
      deadlineOf(defaults, stored, taxYear - 1),
    );
  }
  throw deadlineNotBeforeNext(
    taxYear,
    own,
    deadlineOf(defaults, stored, taxYear + 1),
  );
}
