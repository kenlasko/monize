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
  /** True when that is a suffixed symbol rather than the mapped one. */
  readonly separated: boolean;
  /** The user's security passed over because its currency is another one. */
  readonly conflict: Security | null;
}

export const symbolKey = (symbol: string): string => symbol.toUpperCase();

/**
 * Finds the user's own security for a mapped one: the same symbol in the same
 * currency, that no other security of the file is.
 *
 * The mapped rows state their prices and totals in the file's currency for the
 * security, and a stored figure is read in `securities.currency_code`, so
 * landing them on a security of another currency relabels every one of them
 * (INV-PRICE-001, issue #3424: a BRL trade exported as USD). Such a security
 * is left alone and the mapped one goes beside it under a suffixed symbol,
 * since symbols are unique per user.
 *
 * The mapper hands out the same suffixes to the file's own duplicates, so a
 * suffixed symbol may be held by another of them: `claimedIds` are the
 * securities the file's others already are, from a KMyMoney sync's mappings or
 * earlier in this import, and none is matched again. Any other suffixed symbol
 * the user has is taken only when an earlier import put it there, the same name
 * in the same currency. One under a symbol another security of this file is
 * mapped to (`fileSymbols`) is more likely that security's, so it is taken only
 * when there is no other, and a new one never takes such a symbol.
 */
export function matchSecurity(
  security: MappedSecurity,
  heldBySymbol: ReadonlyMap<string, HeldSecurity>,
  fileSymbols: ReadonlySet<string>,
  claimedIds: ReadonlySet<string>,
): SecurityMatch {
  const held = heldBySymbol.get(symbolKey(security.symbol)) ?? null;
  const stored = held?.stored ?? null;
  const conflict =
    stored !== null && stored.currencyCode !== security.currencyCode
      ? stored
      : null;
  if (conflict === null && (held === null || !claimedIds.has(held.id))) {
    return {
      held,
      symbol: security.symbol,
      separated: false,
      conflict,
    };
  }

  const earlier = (candidate: HeldSecurity): SecurityMatch | null =>
    candidate.stored !== null &&
    !claimedIds.has(candidate.id) &&
    candidate.stored.currencyCode === security.currencyCode &&
    candidate.stored.name === security.name
      ? {
          held: candidate,
          symbol: candidate.stored.symbol,
          separated: true,
          conflict,
        }
      : null;
  let underFileSymbol: SecurityMatch | null = null;
  for (let suffix = 2; ; suffix += 1) {
    const symbol = suffixedSymbol(security.symbol, suffix);
    const isFileSymbol = fileSymbols.has(symbolKey(symbol));
    const candidate = heldBySymbol.get(symbolKey(symbol));
    if (candidate) {
      const match = earlier(candidate);
      if (match && !isFileSymbol) return match;
      underFileSymbol ??= match;
    } else if (!isFileSymbol) {
      return (
        underFileSymbol ?? { held: null, symbol, separated: true, conflict }
      );
    }
  }
}

/**
 * Names both securities, as the report shows only the subject: with their
 * currencies, or, where the symbol was taken by another security of the file,
 * as the mapper reports its own duplicates.
 */
export function separatedSecurityWarning(
  security: MappedSecurity,
  symbol: string,
  conflict: Security | null,
): MnyWarning {
  if (conflict === null) {
    return {
      code: "duplicateSecuritySymbol",
      subject: `${security.symbol} -> ${symbol}`,
    };
  }
  return {
    code: "securityCurrencyConflict",
    subject: `${conflict.symbol} (${conflict.currencyCode}) -> ${symbol} (${security.currencyCode})`,
  };
}
