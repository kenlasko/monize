import { BadRequestException } from "@nestjs/common";
import { EntityManager, In } from "typeorm";
import { Category } from "../categories/entities/category.entity";
import { InvestmentAction } from "../securities/entities/investment-transaction.entity";
import {
  actionTakesIncomeCategory,
  ChargeLineInput,
  ChargeRefusalFormat,
  resolveChargePlan,
  StoredChargeLine,
} from "../securities/investment-charges.util";
import { chargeRefusalFormatFor } from "../securities/investment-charge-lines";
import { roundMoney } from "../common/round.util";
import { SplitKind } from "../transactions/entities/split-kind.enum";
import { ScheduledInvestmentCharge } from "./entities/scheduled-investment-charge.entity";
import { ScheduledTransaction } from "./entities/scheduled-transaction.entity";
import {
  OverrideSplit,
  ScheduledTransactionOverride,
} from "./entities/scheduled-transaction-override.entity";
import { ScheduledTransactionSplit } from "./entities/scheduled-transaction-split.entity";
import {
  chargesToPost,
  chargesTotal,
  resolveTemplateCharges,
  ScheduledChargeResolution,
  ScheduledInvestmentChargeView,
} from "./scheduled-investment-charges";

/**
 * The template charge lines and income category of a scheduled split's
 * investment line (`docs/specs/investment-charges.md` section 2.4): the lines
 * carry the split's id beside the schedule's, and the split's
 * `investment_commission` is their sum. A schedule's split lines are replaced
 * on every save, so a line that states neither carries the template of the
 * split it continues (`sourceSplitId`); the rules are the investment
 * transaction's own (`resolveChargePlan`, `resolveIncomeCategoryId`), as for
 * the schedule's own trade (INV-CHARGE-003).
 *
 * The Post and override dialogs do not edit an occurrence's lines (spec 7.4):
 * their investment lines state a commission alone, which is judged against
 * the template of the split they continue by the legacy rule of spec 7.2, and
 * posts that template's lines and income category.
 */

/** A scheduled split's investment line as its template holds it. */
export interface ScheduledSplitTemplate {
  readonly id: string;
  readonly action: InvestmentAction;
  readonly securityId: string | null;
  readonly commission: number;
  readonly incomeCategoryId: string | null;
  readonly lines: readonly StoredChargeLine[];
}

/** An investment line of a request, as the matching reads it. */
export interface SplitLineIdentity {
  /** The split it says it continues: `sourceSplitId`, or an override line's `id`. */
  readonly sourceId?: string | null;
  readonly action: InvestmentAction | string;
  readonly securityId?: string | null;
}

async function loadSplitTemplateRows(
  manager: EntityManager,
  userId: string,
  splitIds: readonly string[],
): Promise<ScheduledInvestmentCharge[]> {
  if (splitIds.length === 0) return [];
  return manager.getRepository(ScheduledInvestmentCharge).find({
    where: { userId, scheduledTransactionSplitId: In([...splitIds]) },
    relations: { category: true },
    order: { sortOrder: "ASC", createdAt: "ASC", id: "ASC" },
  });
}

function isInvestmentSplit(
  split: Pick<ScheduledTransactionSplit, "kind" | "investmentAction">,
): boolean {
  return split.kind === SplitKind.INVESTMENT && !!split.investmentAction;
}

/**
 * The templates of split lines `attachScheduledSplitCharges` stamped, in line
 * order: one for each investment line.
 */
export function templatesOfSplits(
  splits: readonly ScheduledTransactionSplit[],
): ScheduledSplitTemplate[] {
  return splits.filter(isInvestmentSplit).map((split) => ({
    id: split.id,
    action: split.investmentAction as InvestmentAction,
    securityId: split.investmentSecurityId ?? null,
    commission: Number(split.investmentCommission ?? 0),
    incomeCategoryId: split.investmentIncomeCategoryId ?? null,
    lines: (split.investmentCharges ?? []).map((line) => ({
      kind: line.kind,
      amount: Number(line.amount),
      categoryId: line.categoryId,
      memo: line.memo,
      needsReview: false,
      categoryName: line.category?.name ?? null,
    })),
  }));
}

/** The templates of these scheduled split lines' investment lines, read now. */
export async function loadScheduledSplitTemplates(
  manager: EntityManager,
  userId: string,
  splits: readonly ScheduledTransactionSplit[],
): Promise<ScheduledSplitTemplate[]> {
  await attachScheduledSplitCharges(manager, userId, splits);
  return templatesOfSplits(splits);
}

const templateKey = (line: {
  readonly action: string;
  readonly securityId?: string | null;
}): string => `${line.action}|${line.securityId ?? ""}`;

/**
 * The template each investment line continues, or undefined: the split it
 * names (`sourceSplitId`, or an override line's stored id), when that split is
 * still the same action and security and no earlier line named it. A line
 * naming no split, or one this schedule no longer holds, is new and carries
 * nothing, so it never inherits another line's lines. A schedule's save
 * rewrites its split rows, so an override saved before it posts its
 * commission as a new line would (spec 7.2), never against a template it may
 * not have been written for.
 */
export function matchSplitTemplates(
  templates: readonly ScheduledSplitTemplate[],
  lines: readonly (SplitLineIdentity | null)[],
): (ScheduledSplitTemplate | undefined)[] {
  const byId = new Map(templates.map((template) => [template.id, template]));
  const claimed = new Set<string>();
  return lines.map((line) => {
    const template = line?.sourceId ? byId.get(line.sourceId) : undefined;
    if (!line || !template || claimed.has(template.id)) return undefined;
    claimed.add(template.id);
    return templateKey(template) === templateKey(line) ? template : undefined;
  });
}

/**
 * What a schedule write stores for one investment line of its splits, or the
 * refusal a manual entry of the same line would get: judged against the
 * template the line continues, so an unedited save keeps it. `lines` is what
 * the new split row holds: the plan's, or the template's carried over.
 */
export async function resolveScheduledSplitCharges(
  manager: EntityManager,
  userId: string,
  line: {
    readonly action: InvestmentAction;
    readonly charges?: readonly ChargeLineInput[] | null;
    readonly commission?: number | string | null;
    readonly incomeCategoryId?: string | null;
  },
  template: ScheduledSplitTemplate | undefined,
): Promise<
  ScheduledChargeResolution & { readonly lines: readonly ChargeLineInput[] }
> {
  const resolved = await resolveTemplateCharges(manager, userId, {
    action: line.action,
    storedLines: template?.lines ?? [],
    storedCommission: template?.commission ?? 0,
    storedIncomeCategoryId: template?.incomeCategoryId ?? null,
    charges: line.charges,
    commission: line.commission,
    incomeCategoryId: line.incomeCategoryId,
  });
  return {
    ...resolved,
    lines: resolved.plan.lines ?? template?.lines ?? [],
  };
}

/** What a posting of one investment line states of its charges. */
export interface PostedSplitCharges {
  readonly charges: ChargeLineInput[] | undefined;
  /** The commission the line's cash is worked out from: the sum of `charges`. */
  readonly commission: number;
  /** Undefined when the action takes none. */
  readonly incomeCategoryId: string | null | undefined;
}

/**
 * The lines, commission and income category a posting of a schedule's own
 * split line states: its template's.
 */
export function templateChargesToPost(
  template: ScheduledSplitTemplate,
): PostedSplitCharges {
  const charges = chargesToPost(
    template.action,
    template.lines,
    template.commission,
  );
  return {
    charges,
    commission: charges ? chargesTotal(charges) : template.commission,
    incomeCategoryId: actionTakesIncomeCategory(template.action)
      ? template.incomeCategoryId
      : undefined,
  };
}

/**
 * What a posting of an occurrence's investment line (the Post dialog's, or an
 * override's) states: the commission it carries judged against the template
 * it continues by the legacy rule (unchanged keeps the lines, changed resizes
 * a single line, and across several is refused, naming them), with that
 * template's income category. Undefined without a template: the line posts
 * its commission as a new row would.
 */
export function occurrenceChargesToPost(
  line: {
    readonly action: InvestmentAction | string;
    readonly commission?: number | string | null;
  },
  template: ScheduledSplitTemplate | undefined,
  format: ChargeRefusalFormat,
): PostedSplitCharges | undefined {
  if (!template) return undefined;
  const plan = resolveChargePlan(
    {
      action: line.action,
      storedLines: template.lines,
      storedCommission: template.commission,
      commission: line.commission,
    },
    format,
  );
  return templateChargesToPost({
    ...template,
    commission: plan.commission,
    lines: plan.lines ?? template.lines,
  });
}

/**
 * Stamp each investment split line with its `investmentCharges` and its
 * `investmentIncomeCategory` name, as the schedule's own trade is stamped.
 */
export async function attachScheduledSplitCharges(
  manager: EntityManager,
  userId: string,
  splits: readonly ScheduledTransactionSplit[],
): Promise<void> {
  for (const split of splits) {
    split.investmentCharges = [];
    split.investmentIncomeCategory = null;
  }
  const investments = splits.filter(isInvestmentSplit);
  if (investments.length === 0) return;
  const rows = await loadSplitTemplateRows(
    manager,
    userId,
    investments.map((split) => split.id),
  );
  const byLine = new Map<string, ScheduledInvestmentChargeView[]>();
  for (const row of rows) {
    const id = row.scheduledTransactionSplitId!;
    byLine.set(id, [
      ...(byLine.get(id) ?? []),
      {
        id: row.id,
        kind: row.kind,
        amount: Number(row.amount),
        categoryId: row.categoryId,
        category: row.category
          ? { id: row.category.id, name: row.category.name }
          : null,
        memo: row.memo,
        sortOrder: row.sortOrder,
      },
    ]);
  }
  const incomeIds = [
    ...new Set(
      investments
        .map((split) => split.investmentIncomeCategoryId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const incomeById = new Map(
    (incomeIds.length > 0
      ? await manager.getRepository(Category).find({
          where: { id: In(incomeIds), userId },
          select: ["id", "name"],
        })
      : []
    ).map((category) => [category.id, category]),
  );
  for (const split of investments) {
    split.investmentCharges = byLine.get(split.id) ?? [];
    const income = split.investmentIncomeCategoryId
      ? incomeById.get(split.investmentIncomeCategoryId)
      : undefined;
    split.investmentIncomeCategory = income
      ? { id: income.id, name: income.name }
      : null;
  }
}

/**
 * Whether a schedule request's split lines name a category for an investment
 * line's charges or income: the write takes the category owner's shared lock
 * first (spec 7.5).
 */
export function splitsNameInvestmentCategory(
  splits:
    | readonly {
        readonly investment?: {
          readonly charges?: readonly { categoryId?: string | null }[];
          readonly incomeCategoryId?: string | null;
        } | null;
      }[]
    | null
    | undefined,
): boolean {
  return (splits ?? []).some(
    (split) =>
      Boolean(split.investment?.incomeCategoryId) ||
      (split.investment?.charges ?? []).some((line) =>
        Boolean(line.categoryId),
      ),
  );
}

/** An occurrence's split line as posting reads it. */
export interface OccurrenceSplitLine {
  readonly sourceId?: string | null;
  readonly investment?: {
    readonly action: InvestmentAction;
    readonly securityId?: string | null;
    readonly commission?: number | string | null;
  } | null;
}

/**
 * What posting each of an occurrence's split lines states of its charges
 * (`occurrenceChargesToPost`, against the template of the split it names), in
 * line order; undefined for a line that is not an investment line or names no
 * template.
 */
export function occurrenceSplitCharges(
  templates: readonly ScheduledSplitTemplate[],
  lines: readonly OccurrenceSplitLine[],
  format: ChargeRefusalFormat | null,
): (PostedSplitCharges | undefined)[] {
  const matched = matchSplitTemplates(
    templates,
    lines.map((line) =>
      line.investment
        ? {
            sourceId: line.sourceId,
            action: line.investment.action,
            securityId: line.investment.securityId ?? null,
          }
        : null,
    ),
  );
  return lines.map((line, index) =>
    line.investment && format
      ? occurrenceChargesToPost(line.investment, matched[index], format)
      : undefined,
  );
}

/** An embedded investment payload stating what posting decided of its charges. */
export function withPostedCharges<T extends object>(
  investment: T,
  posted: PostedSplitCharges | undefined,
): T | (T & Partial<PostedSplitCharges>) {
  if (!posted) return investment;
  return {
    ...investment,
    commission: posted.commission,
    charges: posted.charges,
    ...(posted.incomeCategoryId !== undefined
      ? { incomeCategoryId: posted.incomeCategoryId }
      : {}),
  };
}

/**
 * Refuse an override whose investment line a posting would refuse: a changed
 * commission across a template of several lines (spec 7.2), inside the
 * override write's transaction, before it writes. The schedule's split lines
 * are read under the caller's transaction; the owner is the schedule's.
 */
export async function assertOverrideSplitChargesPost(
  manager: EntityManager,
  scheduledTransactionId: string,
  splits:
    | readonly {
        readonly sourceSplitId?: string | null;
        readonly investment?: {
          readonly action: InvestmentAction;
          readonly securityId?: string | null;
          readonly commission?: number | null;
        } | null;
      }[]
    | null
    | undefined,
): Promise<void> {
  const lines = splits ?? [];
  if (!lines.some((line) => line.investment)) return;
  const schedule = await manager.getRepository(ScheduledTransaction).findOne({
    where: { id: scheduledTransactionId },
    select: { id: true, userId: true },
  });
  if (!schedule) return;
  const templates = await loadScheduledSplitTemplates(
    manager,
    schedule.userId,
    await manager.getRepository(ScheduledTransactionSplit).find({
      where: { scheduledTransactionId },
    }),
  );
  if (templates.length === 0) return;
  const matched = matchSplitTemplates(
    templates,
    lines.map((line) =>
      line.investment
        ? {
            // The id the override stores for the line, as its posting reads
            // it; a new line's is minted and names no split.
            sourceId: line.sourceSplitId,
            action: line.investment.action,
            securityId: line.investment.securityId ?? null,
          }
        : null,
    ),
  );
  const format = await chargeRefusalFormatFor(manager, schedule.userId);
  for (const [index, line] of lines.entries()) {
    if (line.investment) {
      occurrenceChargesToPost(line.investment, matched[index], format);
    }
  }
}

/**
 * Follow a schedule save's rewrite of its split rows in the overrides that
 * name them: every save deletes the rows and writes new ones, so an
 * override's split ids (`OverrideSplit.id`, the schedule split it was opened
 * from) would name rows that no longer exist, and its investment lines would
 * post without their template (spec 2.4). Inside the save's transaction,
 * after the new rows are written; `renames` maps each continued row's old id
 * to its new one.
 *
 * An investment line whose commission was the template's sum states no
 * charge of its own, so it follows the new template's sum. One that changed
 * it keeps its figure when the new template can take it (spec 7.2); one the
 * new template would refuse (a changed figure across several lines) keeps
 * its old id and posts its commission as a new line would, rather than an
 * occurrence that can no longer post.
 */
export async function rekeyOverrideSplits(
  manager: EntityManager,
  userId: string,
  scheduledTransactionId: string,
  renames: ReadonlyMap<string, string>,
  oldTemplates: readonly ScheduledSplitTemplate[],
  newTemplates: readonly ScheduledSplitTemplate[],
): Promise<void> {
  if (renames.size === 0) return;
  const overrides = await manager
    .getRepository(ScheduledTransactionOverride)
    .find({ where: { scheduledTransactionId } });
  const oldById = new Map(oldTemplates.map((t) => [t.id, t]));
  const newById = new Map(newTemplates.map((t) => [t.id, t]));
  let format: ChargeRefusalFormat | null = null;
  for (const override of overrides) {
    if (!Array.isArray(override.splits)) continue;
    let changed = false;
    const splits: OverrideSplit[] = [];
    for (const split of override.splits) {
      const newId = split.id ? renames.get(split.id) : undefined;
      if (!newId) {
        splits.push(split);
        continue;
      }
      const investment = split.investment;
      const oldTemplate = oldById.get(split.id!);
      const newTemplate = newById.get(newId);
      if (!investment || !newTemplate) {
        splits.push({ ...split, id: newId });
        changed = true;
        continue;
      }
      // At the money precision a request states (four places) or the
      // stored eight, as `resolveChargePlan` compares a resent commission.
      const commission = roundMoney(Number(investment.commission ?? 0), 8);
      const held = oldTemplate ? roundMoney(oldTemplate.commission, 8) : null;
      if (
        held !== null &&
        (commission === held || commission === roundMoney(held))
      ) {
        splits.push({
          ...split,
          id: newId,
          investment: { ...investment, commission: newTemplate.commission },
        });
        changed = true;
        continue;
      }
      format ??= await chargeRefusalFormatFor(manager, userId);
      try {
        occurrenceChargesToPost(investment, newTemplate, format);
      } catch (error) {
        if (!(error instanceof BadRequestException)) throw error;
        splits.push(split);
        continue;
      }
      splits.push({ ...split, id: newId });
      changed = true;
    }
    if (changed) {
      await manager.update(
        ScheduledTransactionOverride,
        { id: override.id, scheduledTransactionId },
        // category-fit-ok: the override's own lines, their ids renamed
        { splits },
      );
    }
  }
}
