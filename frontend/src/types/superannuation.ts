/**
 * Australian superannuation, mirrored from `backend/src/superannuation/`
 * (docs/specs/superannuation.md). Every figure is the server's; nothing here
 * is recomputed on the client.
 */

export const SUPER_ROLES = [
  'employer',
  'salarySacrifice',
  'personalConcessional',
  'nonConcessional',
  'fees',
  'insurance',
  'tax',
] as const;
export type SuperRole = (typeof SUPER_ROLES)[number];

export const CONCESSIONAL_ROLES = ['employer', 'salarySacrifice', 'personalConcessional'] as const;
export const NON_CONCESSIONAL_ROLES = ['nonConcessional'] as const;
export const DEDUCTION_ROLES = ['fees', 'insurance', 'tax'] as const;

export type SuperRoleField = `${SuperRole}CategoryId`;

export const roleField = (role: SuperRole): SuperRoleField => `${role}CategoryId`;

export type SuperannuationSettingsData = {
  concessionalCap: number;
  nonConcessionalCap: number;
  currencyCode: string;
} & Record<SuperRoleField, string | null>;

export type SuperannuationSettings = SuperannuationSettingsData & {
  /** False while the server answers its defaults. */
  saved: boolean;
};

export interface SuperannuationFund {
  id: string;
  accountId: string;
  accountName: string;
  currencyCode: string;
  isClosed: boolean;
  preservationDate: string | null;
}

export interface SuperFundYear {
  fundId: string;
  accountId: string;
  accountName: string;
  currencyCode: string;
  preservationDate: string | null;
  preserved: boolean | null;
  amounts: Record<SuperRole, number>;
  concessionalTotal: number;
  nonConcessionalTotal: number;
  deductionsTotal: number;
  uncategorisedTransfersIn: { count: number; amount: number };
}

export interface SuperCapUsage {
  cap: number;
  /** `null` while a fund in another currency holds part of it. */
  total: number | null;
  knownSubtotal: number;
  remaining: number | null;
  excludedAccountIds: string[];
}

export interface SuperannuationSummary {
  financialYear: number;
  startDate: string;
  endDate: string;
  currencyCode: string;
  unconfiguredRoles: SuperRole[];
  funds: SuperFundYear[];
  concessional: SuperCapUsage;
  nonConcessional: SuperCapUsage;
}
