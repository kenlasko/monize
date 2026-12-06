import {
  FIAT_MONEY_DECIMALS,
  roundMoney,
  sumMoney,
} from "../common/round.util";
import { SuperannuationYear } from "./superannuation-year";

/**
 * The kinds of fund row a category can mark (docs/specs/superannuation.md
 * section 3). Each is the settings column `<role>CategoryId`.
 */
export const SUPER_ROLES = [
  "employer",
  "salarySacrifice",
  "personalConcessional",
  "nonConcessional",
  "fees",
  "insurance",
  "tax",
] as const;
export type SuperRole = (typeof SUPER_ROLES)[number];

/** Contributions taxed on the way in: they count towards the concessional cap. */
export const CONCESSIONAL_ROLES = [
  "employer",
  "salarySacrifice",
  "personalConcessional",
] as const satisfies readonly SuperRole[];

/** After-tax contributions: they count towards the non-concessional cap. */
export const NON_CONCESSIONAL_ROLES = [
  "nonConcessional",
] as const satisfies readonly SuperRole[];

/** Money the fund takes out of the balance; never a contribution. */
export const DEDUCTION_ROLES = [
  "fees",
  "insurance",
  "tax",
] as const satisfies readonly SuperRole[];

/** The settings field that holds a role's category. */
export type SuperRoleField = `${SuperRole}CategoryId`;

export function roleField(role: SuperRole): SuperRoleField {
  return `${role}CategoryId`;
}

/** Which category marks each role; `null` when the owner has not chosen one. */
export type SuperRoleCategories = Record<SuperRole, string | null>;

export interface SuperFundInput {
  fundId: string;
  accountId: string;
  accountName: string;
  currencyCode: string;
  preservationDate: string | null;
}

/** One fund's signed sum of the year's rows carrying one category. */
export interface SuperCategoryTotal {
  fundId: string;
  categoryId: string;
  amount: number;
}

/**
 * Money that arrived in a fund by transfer from an account outside every super
 * fund, with no category: it may be a contribution the reader has not said
 * the kind of, so it is reported, never counted towards a cap.
 */
export interface SuperUncategorisedTransfers {
  fundId: string;
  count: number;
  amount: number;
}

export interface SuperFundYear {
  fundId: string;
  accountId: string;
  accountName: string;
  currencyCode: string;
  preservationDate: string | null;
  /** `null` when no preservation date is set. */
  preserved: boolean | null;
  /** Each role's signed total in the fund's currency; a deduction is positive. */
  amounts: Record<SuperRole, number>;
  concessionalTotal: number;
  nonConcessionalTotal: number;
  deductionsTotal: number;
  uncategorisedTransfersIn: { count: number; amount: number };
}

/** A cap set against the year's contributions across every fund. */
export interface SuperCapUsage {
  cap: number;
  /**
   * The year's contributions in the cap's currency; `null` while a fund in
   * another currency holds some, because those cannot be added without a
   * rate. `knownSubtotal` then holds the funds that could be added.
   */
  total: number | null;
  knownSubtotal: number;
  /** `cap - total`, negative once over; `null` while `total` is. */
  remaining: number | null;
  /** The funds whose contributions were left out of `total`, by account id. */
  excludedAccountIds: string[];
}

export interface SuperannuationSummary extends SuperannuationYear {
  currencyCode: string;
  /** The roles no category has been chosen for, so nothing is counted for them. */
  unconfiguredRoles: SuperRole[];
  funds: SuperFundYear[];
  concessional: SuperCapUsage;
  nonConcessional: SuperCapUsage;
}

export interface SummaryInput {
  year: SuperannuationYear;
  today: string;
  currencyCode: string;
  concessionalCap: number;
  nonConcessionalCap: number;
  roles: SuperRoleCategories;
  funds: SuperFundInput[];
  categoryTotals: SuperCategoryTotal[];
  uncategorisedTransfers: SuperUncategorisedTransfers[];
}

const isDeduction = (role: SuperRole): boolean =>
  (DEDUCTION_ROLES as readonly SuperRole[]).includes(role);

function sumRoles(
  amounts: Record<SuperRole, number>,
  roles: readonly SuperRole[],
): number {
  return sumMoney(
    roles.map((r) => amounts[r]),
    FIAT_MONEY_DECIMALS,
  );
}

function fundYear(
  fund: SuperFundInput,
  input: SummaryInput,
  roleOfCategory: Map<string, SuperRole>,
): SuperFundYear {
  const parts = new Map<SuperRole, number[]>(SUPER_ROLES.map((r) => [r, []]));
  for (const row of input.categoryTotals) {
    if (row.fundId !== fund.fundId) continue;
    const role = roleOfCategory.get(row.categoryId);
    if (!role) continue;
    // A deduction is money leaving the fund, so its rows are negative; it is
    // read as the cost it is. A refund in the same category nets against it.
    parts.get(role)!.push(isDeduction(role) ? -row.amount : row.amount);
  }
  const amounts = Object.fromEntries(
    SUPER_ROLES.map((r) => [r, sumMoney(parts.get(r)!, FIAT_MONEY_DECIMALS)]),
  ) as Record<SuperRole, number>;
  const transfers = input.uncategorisedTransfers.find(
    (t) => t.fundId === fund.fundId,
  );
  return {
    ...fund,
    preserved:
      fund.preservationDate === null
        ? null
        : input.today < fund.preservationDate,
    amounts,
    concessionalTotal: sumRoles(amounts, CONCESSIONAL_ROLES),
    nonConcessionalTotal: sumRoles(amounts, NON_CONCESSIONAL_ROLES),
    deductionsTotal: sumRoles(amounts, DEDUCTION_ROLES),
    uncategorisedTransfersIn: {
      count: transfers?.count ?? 0,
      amount: roundMoney(transfers?.amount ?? 0, FIAT_MONEY_DECIMALS),
    },
  };
}

function capUsage(
  funds: SuperFundYear[],
  cap: number,
  currencyCode: string,
  pick: (f: SuperFundYear) => number,
): SuperCapUsage {
  const known: number[] = [];
  const excludedAccountIds: string[] = [];
  for (const fund of funds) {
    const amount = pick(fund);
    if (fund.currencyCode === currencyCode) known.push(amount);
    // Zero needs no rate: a foreign fund with nothing in it does not make
    // the total unknown.
    else if (amount !== 0) excludedAccountIds.push(fund.accountId);
  }
  const knownSubtotal = sumMoney(known, FIAT_MONEY_DECIMALS);
  const total = excludedAccountIds.length === 0 ? knownSubtotal : null;
  return {
    cap,
    total,
    knownSubtotal,
    remaining:
      total === null ? null : roundMoney(cap - total, FIAT_MONEY_DECIMALS),
    excludedAccountIds,
  };
}

/**
 * The year's contributions and deductions per fund, and the caps against the
 * contributions of every fund together (docs/specs/superannuation.md section
 * 5). Pure: the service reads the rows, this decides what they mean.
 */
export function assembleSuperannuationSummary(
  input: SummaryInput,
): SuperannuationSummary {
  const roleOfCategory = new Map<string, SuperRole>();
  for (const role of SUPER_ROLES) {
    const categoryId = input.roles[role];
    if (categoryId) roleOfCategory.set(categoryId, role);
  }
  const funds = input.funds.map((f) => fundYear(f, input, roleOfCategory));
  return {
    ...input.year,
    currencyCode: input.currencyCode,
    unconfiguredRoles: SUPER_ROLES.filter((r) => !input.roles[r]),
    funds,
    concessional: capUsage(
      funds,
      input.concessionalCap,
      input.currencyCode,
      (f) => f.concessionalTotal,
    ),
    nonConcessional: capUsage(
      funds,
      input.nonConcessionalCap,
      input.currencyCode,
      (f) => f.nonConcessionalTotal,
    ),
  };
}
