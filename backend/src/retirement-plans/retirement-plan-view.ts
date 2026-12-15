import { EntityManager } from "typeorm";
import { RetirementPlan } from "./entities/retirement-plan.entity";
import { RetirementPlanTaxTreatment } from "./entities/retirement-plan-kind.entity";
import { RetirementPlanRoomMode } from "./entities/retirement-plan-limit.entity";
import type { PlanKindMatcher } from "./retirement-plan-row";
import type {
  PlanDeadlineDefaults,
  StoredDeadlines,
} from "./retirement-plan-window";

/**
 * A plan as `GET /retirement-plans` answers it (docs/specs/retirement-accounts.md
 * section 6.7): the plan with its accounts, its limits in position order each
 * with its entered yearly figures, its kinds in the order they are tried, and
 * the years that store their own deadline, so the year form can load.
 */
export interface RetirementPlanView {
  id: string;
  name: string;
  holderName: string | null;
  currencyCode: string;
  deadlineMonth: number;
  deadlineDay: number;
  deadlineYearOffset: 0 | 1;
  accounts: {
    id: string;
    accountId: string;
    validFrom: string | null;
    validTo: string | null;
  }[];
  limits: {
    id: string;
    name: string;
    position: number;
    roomMode: RetirementPlanRoomMode;
    years: { taxYear: number; amount: number }[];
  }[];
  kinds: {
    id: string;
    name: string;
    position: number;
    limitId: string | null;
    categoryId: string | null;
    payeeId: string | null;
    matchTransfersIn: boolean;
    taxTreatment: RetirementPlanTaxTreatment | null;
    taxFormId: string | null;
    taxFormLineId: string | null;
    taxFormCopy: string | null;
  }[];
  years: { taxYear: number; deadline: string | null }[];
  createdAt: Date;
  updatedAt: Date;
}

/** What a plan's windows derive from: its default deadline and the stored ones. */
export function planDeadlines(plan: RetirementPlanView): {
  defaults: PlanDeadlineDefaults;
  stored: StoredDeadlines;
} {
  return {
    defaults: {
      deadlineMonth: plan.deadlineMonth,
      deadlineDay: plan.deadlineDay,
      deadlineYearOffset: plan.deadlineYearOffset,
    },
    stored: new Map(
      plan.years.flatMap((y) =>
        y.deadline === null ? [] : [[y.taxYear, y.deadline] as const],
      ),
    ),
  };
}

/** Every kind's matchers in position order, the order the first match is taken in. */
export function planKindMatchers(plan: RetirementPlanView): PlanKindMatcher[] {
  return plan.kinds.map((kind) => ({
    id: kind.id,
    categoryId: kind.categoryId,
    payeeId: kind.payeeId,
    matchTransfersIn: kind.matchTransfersIn,
  }));
}

const PLAN_RELATIONS = {
  accounts: true,
  limits: { years: true },
  kinds: true,
  years: true,
} as const;

/** The owner's plans as views, by name; `id` narrows to one plan. */
export async function loadPlanViews(
  m: EntityManager,
  userId: string,
  id?: string,
): Promise<RetirementPlanView[]> {
  const plans = await m.getRepository(RetirementPlan).find({
    where: id === undefined ? { userId } : { userId, id },
    relations: PLAN_RELATIONS,
    order: { name: "ASC" },
  });
  return plans.map(toView);
}

const byPosition = (
  a: { position: number; id: string },
  b: { position: number; id: string },
) => a.position - b.position || a.id.localeCompare(b.id);

export function toView(plan: RetirementPlan): RetirementPlanView {
  return {
    id: plan.id,
    name: plan.name,
    holderName: plan.holderName,
    currencyCode: plan.currencyCode,
    deadlineMonth: plan.deadlineMonth,
    deadlineDay: plan.deadlineDay,
    deadlineYearOffset: plan.deadlineYearOffset === 1 ? 1 : 0,
    accounts: [...(plan.accounts ?? [])]
      .sort(
        (a, b) =>
          a.accountId.localeCompare(b.accountId) ||
          (a.validFrom ?? "").localeCompare(b.validFrom ?? ""),
      )
      .map((row) => ({
        id: row.id,
        accountId: row.accountId,
        validFrom: row.validFrom,
        validTo: row.validTo,
      })),
    limits: [...(plan.limits ?? [])].sort(byPosition).map((limit) => ({
      id: limit.id,
      name: limit.name,
      position: limit.position,
      roomMode: limit.roomMode,
      years: [...(limit.years ?? [])]
        .sort((a, b) => a.taxYear - b.taxYear)
        .map((year) => ({
          taxYear: year.taxYear,
          amount: Number(year.amount),
        })),
    })),
    kinds: [...(plan.kinds ?? [])].sort(byPosition).map((kind) => ({
      id: kind.id,
      name: kind.name,
      position: kind.position,
      limitId: kind.limitId,
      categoryId: kind.categoryId,
      payeeId: kind.payeeId,
      matchTransfersIn: kind.matchTransfersIn,
      taxTreatment: kind.taxTreatment,
      taxFormId: kind.taxFormId,
      taxFormLineId: kind.taxFormLineId,
      taxFormCopy: kind.taxFormCopy,
    })),
    years: [...(plan.years ?? [])]
      .sort((a, b) => a.taxYear - b.taxYear)
      .map((year) => ({ taxYear: year.taxYear, deadline: year.deadline })),
    createdAt: plan.createdAt,
    updatedAt: plan.updatedAt,
  };
}
