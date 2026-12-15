import { EntityManager, EntityTarget, In } from "typeorm";
import { RetirementPlanAccount } from "./entities/retirement-plan-account.entity";
import { RetirementPlanKind } from "./entities/retirement-plan-kind.entity";
import { RetirementPlanLimit } from "./entities/retirement-plan-limit.entity";
import { RetirementPlanLimitYear } from "./entities/retirement-plan-limit-year.entity";
import { RetirementPlanYear } from "./entities/retirement-plan-year.entity";
import { PlanAccountRange } from "./retirement-plan-accounts";

/**
 * The writes of a plan's lists (docs/specs/retirement-accounts.md section
 * 6.7). Called only after every refusal has passed, inside the same
 * transaction. A sent list replaces the stored one; limits and kinds keep
 * their ids where the request names them, so a limit's yearly figures
 * (`retirement_plan_limit_years`, which cascade from the limit) survive an
 * edit of the plan.
 */

/** One limit or kind to store, at its position in the request. */
export interface NamedRowWrite<E> {
  /** The stored row to update in place; absent inserts a new one. */
  id?: string;
  name: string;
  /** Every other column the path owns, `position` included. */
  columns: Partial<E>;
}

/**
 * Replace a plan's limits or kinds with `sent`, returning each row's id in
 * request order. Stored rows not sent are deleted first; a kept row whose name
 * changes passes through a name no request can store (`transitName`) so two
 * kept rows may swap names without tripping the per-plan unique name index
 * between the two updates; then each sent row is updated or inserted.
 */
export async function replaceNamedRows<
  E extends RetirementPlanLimit | RetirementPlanKind,
>(
  m: EntityManager,
  entity: EntityTarget<E>,
  userId: string,
  planId: string,
  stored: readonly E[],
  sent: readonly NamedRowWrite<E>[],
): Promise<string[]> {
  const repo = m.getRepository<RetirementPlanLimit | RetirementPlanKind>(
    entity as EntityTarget<RetirementPlanLimit>,
  );
  const kept = new Set(
    sent.map((row) => row.id).filter((id): id is string => !!id),
  );
  const removed = stored.filter((row) => !kept.has(row.id)).map((r) => r.id);
  if (removed.length > 0) {
    await repo.delete({ id: In(removed), planId, userId });
  }
  const storedName = new Map(stored.map((row) => [row.id, row.name]));
  for (const row of sent) {
    if (row.id && storedName.get(row.id) !== row.name) {
      await repo.update(
        { id: row.id, planId, userId },
        { name: transitName(row.id) },
      );
    }
  }
  const ids: string[] = [];
  for (const row of sent) {
    if (row.id) {
      await repo.update(
        { id: row.id, planId, userId },
        { ...row.columns, name: row.name },
      );
      ids.push(row.id);
      continue;
    }
    const saved = await repo.save(
      repo.create({ ...row.columns, name: row.name, userId, planId }),
    );
    ids.push(saved.id);
  }
  return ids;
}

/**
 * The name a kept row holds between its two updates. The id alone is a name
 * a person can type (a UUID is text), and a kind already named with another
 * kind's id would then collide on the unique index, a 500. The DTO's string
 * sanitizer (`sanitizeHtmlString`, through `sanitizedTrimmed`) strips every
 * `<` and `>`, so a name wrapped in them is one no request can store, and the
 * id inside keeps it unique within the plan. 38 characters, inside the
 * column's 255.
 */
export function transitName(id: string): string {
  return `<${id}>`;
}

/** Replace a plan's account rows with `rows`, wholesale. */
export async function replaceAccounts(
  m: EntityManager,
  userId: string,
  planId: string,
  rows: readonly PlanAccountRange[],
): Promise<void> {
  const repo = m.getRepository(RetirementPlanAccount);
  await repo.delete({ planId, userId });
  if (rows.length === 0) return;
  await repo.insert(
    rows.map((row) => ({
      userId,
      planId,
      accountId: row.accountId,
      validFrom: row.validFrom,
      validTo: row.validTo,
    })),
  );
}

/**
 * A year's own deadline: a null deadline deletes the year's row, so a row
 * exists exactly while the year stores a deadline of its own.
 */
export async function writeYearDeadline(
  m: EntityManager,
  userId: string,
  planId: string,
  taxYear: number,
  deadline: string | null,
): Promise<void> {
  const repo = m.getRepository(RetirementPlanYear);
  if (deadline === null) {
    await repo.delete({ planId, taxYear, userId });
    return;
  }
  const existing = await repo.findOne({ where: { planId, taxYear, userId } });
  if (existing) {
    await repo.update({ id: existing.id }, { deadline });
  } else {
    await repo.insert({ userId, planId, taxYear, deadline });
  }
}

/** Each named limit's figure for the year; a null amount deletes it. */
export async function writeLimitFigures(
  m: EntityManager,
  userId: string,
  taxYear: number,
  figures: readonly { limitId: string; amount: number | null }[],
): Promise<void> {
  if (figures.length === 0) return;
  const repo = m.getRepository(RetirementPlanLimitYear);
  const existing = await repo.find({
    where: {
      limitId: In(figures.map((row) => row.limitId)),
      taxYear,
      userId,
    },
  });
  const existingId = new Map(existing.map((row) => [row.limitId, row.id]));
  for (const { limitId, amount } of figures) {
    const id = existingId.get(limitId);
    if (amount === null) {
      if (id) await repo.delete({ id });
    } else if (id) {
      await repo.update({ id }, { amount });
    } else {
      await repo.insert({ userId, limitId, taxYear, amount });
    }
  }
}
