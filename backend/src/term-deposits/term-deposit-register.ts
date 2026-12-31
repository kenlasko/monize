import type { Account } from "../accounts/entities/account.entity";
import { MONEY_SCALE, roundMoney, sumMoney } from "../common/round.util";
import {
  InvestmentAction,
  type InvestmentTransaction,
} from "../securities/entities/investment-transaction.entity";
import { baseInvestmentAction } from "../securities/investment-replay.util";
import { investmentRowHasEffect } from "../securities/investment-row-effects.util";
import { replayPositionBasis } from "../securities/position-basis-replay";
import type { TermDeposit } from "./entities/term-deposit.entity";
import { termDepositTermsOf } from "./term-deposit-rules";

export type TermDepositStatus = "ACTIVE" | "MATURED" | "CLOSED" | "UNKNOWN";

export function termDepositStatus(
  closed: boolean,
  maturityDate: string | null,
  today: string,
): TermDepositStatus {
  if (closed) return "CLOSED";
  if (!maturityDate) return "UNKNOWN";
  return maturityDate <= today ? "MATURED" : "ACTIVE";
}

interface Principal {
  amount: number | null;
  reason: string | null;
}

interface Cycle {
  account: Account;
  securityId: string;
  quantity: number;
  original: Principal;
  removed: boolean;
  lastMovementDate: string;
}

/** The original acquisition amount is the only state not in the basis replay. */
function cyclesOf(rows: readonly InvestmentTransaction[], today: string) {
  const { positions, steps } = replayPositionBasis(
    rows.filter(
      (row) => investmentRowHasEffect(row) && row.transactionDate <= today,
    ),
    {
      settlement: { own: new Map(), brokerage: new Map() },
      orphanTransferIn: "unknown",
      inSecurityCurrency: true,
    },
  );
  const cycles = new Map<string, Cycle>();

  for (const [row, step] of steps) {
    if (!row.securityId || !row.account) continue;
    const key = `${row.accountId}:${row.securityId}`;
    const cycle = cycles.get(key) ?? {
      account: row.account,
      securityId: row.securityId,
      quantity: 0,
      original: { amount: null, reason: "unknown_acquisition" },
      removed: false,
      lastMovementDate: row.transactionDate,
    };
    const before = cycle.quantity;
    const after = step.quantity;
    if (before === after) continue;

    if (before === 0 && after > 0) {
      cycle.original = {
        amount: step.acquired ?? null,
        reason:
          step.acquired == null
            ? (step.basisGap ?? "unknown_acquisition")
            : null,
      };
      cycle.removed = false;
    } else if (before < 0 || after < 0) {
      cycle.original = { amount: null, reason: "short_position" };
    } else if (baseInvestmentAction(row.action) !== InvestmentAction.SPLIT) {
      if (after < before) {
        cycle.removed = true;
      } else if (cycle.removed) {
        cycle.original = {
          amount: null,
          reason: "acquisition_after_partial_disposal",
        };
      } else if (step.acquired == null) {
        cycle.original = {
          amount: null,
          reason: step.basisGap ?? "unknown_acquisition",
        };
      } else if (cycle.original.amount !== null) {
        cycle.original.amount = sumMoney(
          [cycle.original.amount, step.acquired],
          MONEY_SCALE,
        );
      }
    }
    cycle.quantity = after;
    cycle.lastMovementDate = row.transactionDate;
    cycles.set(key, cycle);
  }

  return { cycles, positions };
}

function registerRow(
  term: TermDeposit,
  account: Account,
  original: Principal,
  remaining: Principal,
  closed: boolean,
  today: string,
) {
  return {
    ...termDepositTermsOf(term),
    positionKey: `${term.id}:${account.id}`,
    id: term.id,
    nextIds: [] as string[],
    source: term.securityId ? ("SECURITY" as const) : ("ACCOUNT" as const),
    securityId: term.securityId,
    securityName: term.security?.name ?? null,
    accountId: account.id,
    accountName: account.name,
    institutionId: account.institutionId,
    institutionName: account.institutionRef?.name ?? account.institution,
    currencyCode: term.security?.currencyCode ?? account.currencyCode,
    originalPrincipal: original.amount,
    originalPrincipalReason: original.reason,
    remainingPrincipal: remaining.amount,
    remainingPrincipalReason: remaining.reason,
    closedOn: term.closedOn,
    status: termDepositStatus(closed, term.maturityDate, today),
  };
}

export type TermDepositRegisterRow = ReturnType<typeof registerRow>;

/**
 * One row per position, from terms and the effective ledger in replay order.
 * No balances, valuations, or interest are written or aggregated.
 */
export function buildTermDepositRegister(
  terms: readonly TermDeposit[],
  transactions: readonly InvestmentTransaction[],
  today: string,
  accountScope?: readonly string[],
): TermDepositRegisterRow[] {
  const allowed =
    accountScope === undefined ? undefined : new Set(accountScope);
  const canRead = (accountId: string) => !allowed || allowed.has(accountId);
  const bySecurity = new Map<string, TermDeposit>();
  const rows: TermDepositRegisterRow[] = [];

  for (const term of terms) {
    if (term.securityId) {
      if (term.security) bySecurity.set(term.securityId, term);
    } else if (term.account && canRead(term.account.id)) {
      const closed = term.closedOn !== null || term.account.isClosed;
      const principal = {
        amount: term.principal,
        reason: term.principal === null ? "unknown_principal" : null,
      };
      rows.push(
        registerRow(
          term,
          term.account,
          principal,
          closed ? { amount: 0, reason: null } : principal,
          closed,
          today,
        ),
      );
    }
  }

  const { cycles, positions } = cyclesOf(
    transactions.filter(
      (tx) =>
        tx.securityId !== null &&
        bySecurity.has(tx.securityId) &&
        canRead(tx.accountId),
    ),
    today,
  );

  for (const [key, cycle] of cycles) {
    const term = bySecurity.get(cycle.securityId)!;
    const closed = cycle.quantity === 0;
    // A security can be reused: a redeemed position from the prior term
    // must not appear as a position of the new term.
    if (closed && term.issueDate && cycle.lastMovementDate < term.issueDate) {
      continue;
    }
    const position = positions.get(key);
    const reason =
      cycle.quantity < 0
        ? "short_position"
        : position
          ? position.basisGap
          : "unknown_basis";
    const remaining: Principal = closed
      ? { amount: 0, reason: null }
      : {
          amount:
            reason === null && position
              ? roundMoney(position.costBasis, MONEY_SCALE)
              : null,
          reason,
        };
    rows.push(
      registerRow(
        term,
        cycle.account,
        cycle.original,
        remaining,
        closed,
        today,
      ),
    );
  }

  // Keep links only among terms with visible positions.
  const visible = new Set(rows.map((row) => row.id));
  const next = new Map<string, Set<string>>();
  for (const row of rows) {
    if (row.previousId && !visible.has(row.previousId)) {
      row.previousId = null;
    }
    if (row.previousId) {
      const ids = next.get(row.previousId) ?? new Set<string>();
      ids.add(row.id);
      next.set(row.previousId, ids);
    }
  }
  for (const row of rows) row.nextIds = [...(next.get(row.id) ?? [])].sort();

  return rows.sort(
    (a, b) =>
      Number(a.maturityDate === null) - Number(b.maturityDate === null) ||
      (a.maturityDate ?? "").localeCompare(b.maturityDate ?? "") ||
      a.positionKey.localeCompare(b.positionKey),
  );
}
