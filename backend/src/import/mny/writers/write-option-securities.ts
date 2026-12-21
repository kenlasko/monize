import { EntityManager, QueryFailedError } from "typeorm";
import { roundMoney } from "../../../common/round.util";
import { Security } from "../../../securities/entities/security.entity";
import {
  EMPLOYEE_OPTION_TYPE,
  typeImportedOptionEventSecurity,
} from "../../../securities/employee-option-write";
import {
  assertNotAnUnderlying,
  assertUnderlyingSecurity,
} from "../../../securities/security-option-terms";
import {
  MappedInvestmentTransaction,
  MappedSecurity,
} from "../model/mny-import-model";
import { investmentWritesOwnCashRow } from "../map/investment-cash";

/**
 * The option half of the investment writer (`docs/specs/stock-options.md`
 * section 8, "The four actions elsewhere"): an option matched by symbol to a
 * security the user already had takes that security over or refuses it
 * (`adoptReusedOption`), and the rows of a refused option are taken out of
 * the write while the cash Money moved for them is kept
 * (`withoutRefusedOptionRows`).
 */

/** The option columns read off a stored security, beside its type. */
export const STORED_TERM_KEYS = [
  "underlyingSecurityId",
  "optionRight",
  "strikePrice",
  "expirationDate",
  "contractSize",
  "grantDate",
  "optionTaxKind",
] as const;

export function isOptionType(type: string | null | undefined): boolean {
  return type === "OPTION" || type === EMPLOYEE_OPTION_TYPE;
}

/**
 * True when `check` refused (a thrown refusal); a database error is not a
 * refusal and still fails the import.
 */
async function refuses(check: () => Promise<unknown>): Promise<boolean> {
  try {
    await check();
    return false;
  } catch (error) {
    if (error instanceof QueryFailedError) throw error;
    return true;
  }
}

/**
 * Give a security the user already had, matched by symbol to an option this
 * import maps, the option's type and the terms it lacks, or answer false when
 * its type cannot take the option's rows.
 *
 * An employee option takes the rule every file importer applies to the
 * security an employee option event lands on, `typeImportedOptionEventSecurity`
 * (an untyped or `OPTION` security becomes `EMPLOYEE_OPTION`, any other type
 * refuses); a traded option takes an untyped security as `OPTION` and refuses
 * any type but `OPTION`. A security that becomes an option must not be the
 * underlying of another (`assertNotAnUnderlying`). Only terms that are NULL on
 * the stored row are filled, never a stored one overwritten, and an
 * underlying only when `assertUnderlyingSecurity` accepts it.
 */
export async function adoptReusedOption(
  manager: EntityManager,
  userId: string,
  security: MappedSecurity,
  stored: Security,
  idByHandle: ReadonlyMap<number, string>,
): Promise<boolean> {
  const storedType = stored.securityType ?? null;
  if (
    storedType === null &&
    (await refuses(() => assertNotAnUnderlying(manager, userId, stored.id)))
  ) {
    return false;
  }
  if (security.securityType === EMPLOYEE_OPTION_TYPE) {
    if (
      await refuses(() =>
        typeImportedOptionEventSecurity(manager, userId, stored.id),
      )
    ) {
      return false;
    }
  } else if (storedType === null) {
    await manager.update(
      Security,
      { id: stored.id, userId },
      { securityType: "OPTION" },
    );
  } else if (storedType !== "OPTION") {
    return false;
  }

  const mapped = optionColumns(security, idByHandle);
  const fill: Record<string, unknown> = {};
  for (const key of STORED_TERM_KEYS) {
    if (key === "underlyingSecurityId") continue;
    if ((stored[key] ?? null) === null && (mapped[key] ?? null) !== null) {
      fill[key] = mapped[key];
    }
  }
  const underlyingId = mapped.underlyingSecurityId ?? null;
  if (
    (stored.underlyingSecurityId ?? null) === null &&
    underlyingId !== null &&
    !(await refuses(() =>
      assertUnderlyingSecurity(manager, userId, stored.id, underlyingId),
    ))
  ) {
    fill.underlyingSecurityId = underlyingId;
  }
  if (Object.keys(fill).length > 0) {
    await manager.update(
      Security,
      { id: stored.id, userId },
      fill as Partial<Security>,
    );
  }
  return true;
}

/**
 * The option columns of a mapped option security
 * (`docs/specs/stock-options.md` 6.1), its underlying resolved from the
 * source handle to the id this import gave it or found it under. Called once
 * every id is assigned.
 */
export function optionColumns(
  security: MappedSecurity,
  idByHandle: ReadonlyMap<number, string>,
): Partial<Security> {
  const terms = security.optionTerms;
  if (!terms) return {};
  return {
    underlyingSecurityId:
      terms.underlyingHandle === null
        ? null
        : (idByHandle.get(terms.underlyingHandle) ?? null),
    optionRight: terms.optionRight,
    strikePrice: terms.strikePrice,
    expirationDate: terms.expirationDate,
    contractSize: terms.contractSize,
    grantDate: terms.grantDate,
    optionTaxKind: terms.optionTaxKind,
  };
}

export interface RefusedOptionRowsInput {
  readonly transactions: readonly MappedInvestmentTransaction[];
  readonly accountIdByKey: ReadonlyMap<string, string>;
  readonly optionRowsRefused?: ReadonlySet<number>;
  readonly writtenSplitIds?: ReadonlySet<string>;
}

export interface RefusedOptionRows {
  /** The rows to write. */
  readonly writable: readonly MappedInvestmentTransaction[];
  /** Each row not written, with the `SEC.hsec` of the option it is named under. */
  readonly skipped: readonly {
    readonly transaction: MappedInvestmentTransaction;
    readonly optionHandle: number;
  }[];
  /**
   * The cash of the skipped rows that would have written their own cash row
   * (`investmentWritesOwnCashRow`), one entry per Money row: the writer
   * inserts each as an ordinary deposit or withdrawal, with no investment
   * row behind it. The mapper dropped Money's own cash row for these, since
   * the trade was to write it, so without this the cash would be lost.
   */
  readonly keptCash: readonly MappedInvestmentTransaction[];
  /**
   * The INVESTMENT split legs a skipped row was embedded in. The writer
   * turns each into a plain line: the leg keeps the cash Money moved, and no
   * longer claims a trade that was never written.
   */
  readonly orphanedSplitIds: readonly string[];
}

/**
 * The rows to write once the options refused at write time are taken out.
 *
 * A row of an option matched to a security whose type cannot take it is
 * skipped and named, never written onto that security. A row on another
 * security linked to one is a leg of a group that no longer stands, and
 * written unlinked it would claim what the group no longer says: a rebuilt
 * exercise's stock leg at the strike alone loses the premium Money carried,
 * and an employee exercise's BUY and SELL lose the spread's basis, so the SELL
 * realizes it again. The stock leg is written back as Money wrote it
 * (`asMoneyWrote`), unlinked; any other such leg is skipped and named with
 * the option it belonged to.
 *
 * The cash Money moved stays (`keptCash`, `orphanedSplitIds`): a skipped
 * trade's own cash row, and the summed cash of an employee exercise's skipped
 * legs (Money's one row for the Exercise & Sell), are written alone, so every
 * account still ends at Money's balance.
 */
export function withoutRefusedOptionRows(
  input: RefusedOptionRowsInput,
): RefusedOptionRows {
  const refused = input.optionRowsRefused;
  const present = input.transactions.filter((transaction) =>
    input.accountIdByKey.has(transaction.accountKey),
  );
  if (refused === undefined || refused.size === 0) {
    return {
      writable: present,
      skipped: [],
      keptCash: [],
      orphanedSplitIds: [],
    };
  }

  const refusedRows = new Map(
    present
      .filter((transaction) => refused.has(transaction.securityHandle))
      .map((transaction) => [transaction.id, transaction]),
  );
  const writable: MappedInvestmentTransaction[] = [];
  const skipped: RefusedOptionRows["skipped"][number][] = [];
  const keptCash: MappedInvestmentTransaction[] = [];
  const orphanedSplitIds: string[] = [];
  // An employee exercise's legs, by the group row they belong to: Money wrote
  // their cash as one row, so it is kept as one.
  const legCash = new Map<string, MappedInvestmentTransaction>();

  for (const transaction of present) {
    if (refusedRows.has(transaction.id)) {
      skipped.push({ transaction, optionHandle: transaction.securityHandle });
      if (investmentWritesOwnCashRow(transaction)) keptCash.push(transaction);
      const splitId = transaction.transactionSplitId;
      if (
        splitId !== null &&
        (input.writtenSplitIds === undefined ||
          input.writtenSplitIds.has(splitId))
      ) {
        orphanedSplitIds.push(splitId);
      }
      continue;
    }
    const group =
      transaction.linkedInvestmentId === null
        ? undefined
        : refusedRows.get(transaction.linkedInvestmentId);
    if (group === undefined) {
      writable.push(transaction);
    } else if (transaction.asMoneyWrote !== undefined) {
      writable.push({
        ...transaction,
        ...transaction.asMoneyWrote,
        linkedInvestmentId: null,
      });
    } else {
      skipped.push({ transaction, optionHandle: group.securityHandle });
      if (investmentWritesOwnCashRow(transaction)) {
        const sum = legCash.get(group.id);
        const cashAmount = roundMoney(
          (sum?.cashAmount ?? 0) + transaction.cashAmount,
        );
        legCash.set(group.id, {
          ...group,
          cashAccountKey: transaction.cashAccountKey,
          cashAmount,
          totalAmount: Math.abs(cashAmount),
          tagHandles: [
            ...new Set([
              ...(sum?.tagHandles ?? group.tagHandles),
              ...transaction.tagHandles,
            ]),
          ],
        });
      }
    }
  }
  for (const row of legCash.values()) {
    if (row.cashAmount !== 0) keptCash.push(row);
  }
  return { writable, skipped, keptCash, orphanedSplitIds };
}
