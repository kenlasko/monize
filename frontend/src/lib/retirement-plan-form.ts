import type { StripAccountName } from '@/lib/account-utils';
import { textOrNull } from '@/lib/form-text';
import { buildLogicalAccounts, type LogicalAccount } from '@/lib/logical-accounts';
import {
  defaultDeadline,
  type PlanDeadlineDefaults,
  type StoredDeadlines,
} from '@/lib/retirement-plan-window';
import type { Account } from '@/types/account';
import type {
  CreateRetirementPlanData,
  RetirementPlan,
  RetirementPlanAccountInput,
  RetirementPlanKind,
  RetirementPlanRoomMode,
  RetirementPlanTaxTreatment,
} from '@/types/retirement-plan';

/**
 * The retirement plan form's values and their mapping to and from a plan
 * (docs/specs/retirement-accounts.md sections 6.7 and 7), as pure functions.
 * An empty text, id or date is `''` in the form and `null` on the wire.
 */

/** One account of the plan; an investment pair is one row naming its main account. */
export interface PlanAccountValues {
  accountId: string;
  validFrom: string;
  validTo: string;
}

export interface PlanLimitValues {
  /** Names the limit for the form's life: its id when stored, else a client id. */
  key: string;
  /** Empty for a limit not stored yet. */
  storedId: string;
  name: string;
  roomMode: RetirementPlanRoomMode;
}

export interface PlanKindValues {
  /** Empty for a kind not stored yet. */
  storedId: string;
  name: string;
  /** The `key` of the limit this kind uses; empty uses none. */
  limitKey: string;
  categoryId: string;
  payeeId: string;
  matchTransfersIn: boolean;
  taxTreatment: RetirementPlanTaxTreatment | '';
  taxFormId: string;
  taxFormLineId: string;
  taxFormCopy: string;
}

export interface RetirementPlanFormValues {
  name: string;
  holderName: string;
  currencyCode: string;
  deadlineMonth: number;
  deadlineDay: number;
  deadlineYearOffset: 0 | 1;
  accounts: PlanAccountValues[];
  limits: PlanLimitValues[];
  kinds: PlanKindValues[];
}

/** Account id -> the account the user knows, both halves of a pair naming one. */
export type AccountEntities = ReadonlyMap<string, LogicalAccount>;

export function accountEntities(accounts: Account[], stripName: StripAccountName): AccountEntities {
  return new Map(
    buildLogicalAccounts(accounts, stripName).flatMap((entity) =>
      entity.memberIds.map((id) => [id, entity] as const),
    ),
  );
}

export const emptyAccount = (): PlanAccountValues => ({ accountId: '', validFrom: '', validTo: '' });

export const emptyKind = (limitKey: string, name = ''): PlanKindValues => ({
  storedId: '',
  name,
  limitKey,
  categoryId: '',
  payeeId: '',
  matchTransfersIn: false,
  taxTreatment: '',
  taxFormId: '',
  taxFormLineId: '',
  taxFormCopy: '',
});

/** A new plan: the calendar year, one account to choose, one limit and one kind using it. */
export function newPlanValues(defaults: {
  currencyCode: string;
  limitKey: string;
  limitName: string;
  kindName: string;
}): RetirementPlanFormValues {
  return {
    name: '',
    holderName: '',
    currencyCode: defaults.currencyCode,
    deadlineMonth: 12,
    deadlineDay: 31,
    deadlineYearOffset: 0,
    accounts: [emptyAccount()],
    limits: [{ key: defaults.limitKey, storedId: '', name: defaults.limitName, roomMode: 'TOTAL' }],
    kinds: [emptyKind(defaults.limitKey, defaults.kindName)],
  };
}

const sameAccountRow = (a: PlanAccountValues, b: PlanAccountValues) =>
  a.accountId === b.accountId && a.validFrom === b.validFrom && a.validTo === b.validTo;

/** True when both lists hold the same rows in the same order: the list was not edited. */
export const sameAccountRows = (a: readonly PlanAccountValues[], b: readonly PlanAccountValues[]): boolean =>
  a.length === b.length && a.every((row, index) => sameAccountRow(row, b[index]));

/** The stored rows, the two halves of a pair over the same dates folded into one. */
function foldedAccounts(plan: RetirementPlan, entities: AccountEntities): PlanAccountValues[] {
  return plan.accounts
    .map((row) => ({
      accountId: entities.get(row.accountId)?.id ?? row.accountId,
      validFrom: row.validFrom ?? '',
      validTo: row.validTo ?? '',
    }))
    .filter((row, index, rows) => rows.findIndex((other) => sameAccountRow(row, other)) === index);
}

export function planValues(plan: RetirementPlan, entities: AccountEntities): RetirementPlanFormValues {
  return {
    name: plan.name,
    holderName: plan.holderName ?? '',
    currencyCode: plan.currencyCode,
    deadlineMonth: plan.deadlineMonth,
    deadlineDay: plan.deadlineDay,
    deadlineYearOffset: plan.deadlineYearOffset,
    accounts: foldedAccounts(plan, entities),
    limits: plan.limits.map((limit) => ({
      key: limit.id,
      storedId: limit.id,
      name: limit.name,
      roomMode: limit.roomMode,
    })),
    kinds: plan.kinds.map((kind) => ({
      storedId: kind.id,
      name: kind.name,
      limitKey: kind.limitId ?? '',
      categoryId: kind.categoryId ?? '',
      payeeId: kind.payeeId ?? '',
      matchTransfersIn: kind.matchTransfersIn,
      taxTreatment: kind.taxTreatment ?? '',
      taxFormId: kind.taxFormId ?? '',
      taxFormLineId: kind.taxFormLineId ?? '',
      taxFormCopy: kind.taxFormCopy ?? '',
    })),
  };
}

const emptyAsNull = (value: string): string | null => (value === '' ? null : value);

/**
 * One row per account, a pair named by its main account: the server stores
 * both halves. The exception is an unedited list that stores one half alone
 * (the accounts were linked after the plan was saved). Naming that pair would
 * add its other half, so the stored rows go back as they are.
 */
function accountsPayload(
  rows: PlanAccountValues[],
  plan: RetirementPlan | undefined,
  entities: AccountEntities,
): RetirementPlanAccountInput[] {
  if (plan) {
    const loaded = foldedAccounts(plan, entities);
    const expandedCount = loaded.reduce(
      (count, row) => count + (entities.get(row.accountId)?.memberIds.length ?? 1),
      0,
    );
    if (sameAccountRows(loaded, rows) && expandedCount !== plan.accounts.length) {
      return plan.accounts.map(({ accountId, validFrom, validTo }) => ({ accountId, validFrom, validTo }));
    }
  }
  return rows.map((row) => ({
    accountId: row.accountId,
    validFrom: emptyAsNull(row.validFrom),
    validTo: emptyAsNull(row.validTo),
  }));
}

/**
 * The request the form's values make. Kinds name their limit by its place in
 * the `limits` sent, read off the limit's key here and nowhere else, so a
 * limit added, moved or removed cannot hand a kind to another limit.
 */
export function planPayload(
  values: RetirementPlanFormValues,
  plan: RetirementPlan | undefined,
  entities: AccountEntities,
): CreateRetirementPlanData {
  const limitIndexOf = (key: string): number | null => {
    const index = values.limits.findIndex((limit) => limit.key === key);
    return index === -1 ? null : index;
  };
  return {
    name: values.name.trim(),
    holderName: textOrNull(values.holderName),
    currencyCode: values.currencyCode,
    deadlineMonth: values.deadlineMonth,
    deadlineDay: values.deadlineDay,
    deadlineYearOffset: values.deadlineYearOffset,
    accounts: accountsPayload(values.accounts, plan, entities),
    limits: values.limits.map((limit) => ({
      ...(limit.storedId ? { id: limit.storedId } : {}),
      name: limit.name.trim(),
      roomMode: limit.roomMode,
    })),
    kinds: values.kinds.map((kind) => {
      const treated = kind.taxTreatment !== '';
      const taxFormId = treated ? emptyAsNull(kind.taxFormId) : null;
      return {
        ...(kind.storedId ? { id: kind.storedId } : {}),
        name: kind.name.trim(),
        limitIndex: limitIndexOf(kind.limitKey),
        categoryId: emptyAsNull(kind.categoryId),
        payeeId: emptyAsNull(kind.payeeId),
        matchTransfersIn: kind.matchTransfersIn,
        taxTreatment: kind.taxTreatment === '' ? null : kind.taxTreatment,
        taxFormId,
        taxFormLineId: taxFormId === null ? null : emptyAsNull(kind.taxFormLineId),
        taxFormCopy: treated ? textOrNull(kind.taxFormCopy) : null,
      };
    }),
  };
}

/** True when the kind has nothing to match a row on (decision 7). */
export const matchesNothing = (
  kind: Pick<PlanKindValues, 'categoryId' | 'payeeId' | 'matchTransfersIn'>,
): boolean => kind.categoryId === '' && kind.payeeId === '' && !kind.matchTransfersIn;

/**
 * True for a stored kind that already had nothing to match on ("Not
 * tracked"): its category or payee was deleted. The server accepts it resent
 * as stored, so the rest of the plan stays editable (spec section 6.7).
 */
export function isStoredUntracked(kind: PlanKindValues, storedKinds: readonly RetirementPlanKind[]): boolean {
  const stored = storedKinds.find((row) => row.id === kind.storedId);
  return (
    !!stored &&
    matchesNothing(kind) &&
    stored.categoryId === null &&
    stored.payeeId === null &&
    !stored.matchTransfersIn
  );
}

/** True when two account rows share a day; both ends count and an empty one is open. */
export function datesOverlap(
  a: Pick<PlanAccountValues, 'validFrom' | 'validTo'>,
  b: Pick<PlanAccountValues, 'validFrom' | 'validTo'>,
): boolean {
  const endsBefore = (first: typeof a, second: typeof a) =>
    first.validTo !== '' && second.validFrom !== '' && first.validTo < second.validFrom;
  return !endsBefore(a, b) && !endsBefore(b, a);
}

/** True when the limit, as stored, holds at least one yearly figure. */
export function limitHasFigures(plan: RetirementPlan | undefined, storedId: string): boolean {
  return (plan?.limits.find((limit) => limit.id === storedId)?.years.length ?? 0) > 0;
}

/**
 * The plan year whose window holds `date`, as the backend's `planYearOf`
 * (`backend/src/retirement-plans/retirement-plan-window.ts`) finds it.
 */
export function planYearOf(defaults: PlanDeadlineDefaults, stored: StoredDeadlines, date: string): number {
  const deadlineOf = (year: number) => stored.get(year) ?? defaultDeadline(defaults, year);
  let year = Number(date.slice(0, 4)) - defaults.deadlineYearOffset;
  while (date > deadlineOf(year)) year += 1;
  while (date <= deadlineOf(year - 1)) year -= 1;
  return year;
}
