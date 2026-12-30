import type { Security } from "../../../securities/entities/security.entity";
import { suffixedSymbol } from "../map/map-securities";
import type { MappedSecurity } from "../model/mny-import-model";
import type { MnyWarning } from "../model/mny-warnings";

/** A security held under a symbol; `stored` is null for one this import wrote. */
export interface HeldSecurity {
  readonly id: string;
  readonly stored: Security | null;
}

export interface SecurityMatch {
  /** The security the mapped one lands in, or null when it is to be created. */
  readonly held: HeldSecurity | null;
  /** The symbol it is held or created under. */
  readonly symbol: string;
  /** Set when a security of the user's in another currency was passed over. */
  readonly separatedFrom: Security | null;
}

export const symbolKey = (symbol: string): string => symbol.toUpperCase();

/**
 * Finds the user's own security for a mapped one: the same symbol in the same
 * currency.
 *
 * The mapped rows state their prices and totals in the file's currency for the
 * security, and a stored figure is read in `securities.currency_code`, so
 * landing them on a security of another currency relabels every one of them
 * (INV-PRICE-001, issue #3424: a BRL trade exported as USD). Such a security
 * is left alone and the mapped one goes beside it under a suffixed symbol,
 * since symbols are unique per user.
 *
 * A suffixed symbol the user already has is taken only when it is the one an
 * earlier import put there, the same name in the same currency: `VOO-2` may as
 * well be another fund. One another security of this file is mapped to
 * (`fileSymbols`) is never taken.
 */
export function matchSecurity(
  security: MappedSecurity,
  heldBySymbol: ReadonlyMap<string, HeldSecurity>,
  fileSymbols: ReadonlySet<string>,
): SecurityMatch {
  const held = heldBySymbol.get(symbolKey(security.symbol)) ?? null;
  const stored = held?.stored ?? null;
  if (stored === null || stored.currencyCode === security.currencyCode) {
    return { held, symbol: security.symbol, separatedFrom: null };
  }

  for (let suffix = 2; ; suffix += 1) {
    const symbol = suffixedSymbol(security.symbol, suffix);
    if (fileSymbols.has(symbolKey(symbol))) continue;
    const candidate = heldBySymbol.get(symbolKey(symbol)) ?? null;
    if (candidate === null || isEarlierImportOf(security, candidate.stored)) {
      return {
        held: candidate,
        symbol: candidate?.stored?.symbol ?? symbol,
        separatedFrom: stored,
      };
    }
  }
}

function isEarlierImportOf(
  security: MappedSecurity,
  stored: Security | null,
): boolean {
  return (
    stored !== null &&
    stored.currencyCode === security.currencyCode &&
    stored.name === security.name
  );
}

/** Names both securities and their currencies; the report shows the subject. */
export function separatedSecurityWarning(
  security: MappedSecurity,
  symbol: string,
  separatedFrom: Security,
): MnyWarning {
  return {
    code: "securityCurrencyConflict",
    subject: `${separatedFrom.symbol} (${separatedFrom.currencyCode}) -> ${symbol} (${security.currencyCode})`,
  };
}
