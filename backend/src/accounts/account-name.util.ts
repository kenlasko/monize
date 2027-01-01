import { escapeRegExp } from "../common/escape-regexp.util";
import { tr } from "../i18n/translate";
import { AccountSubType } from "./entities/account.entity";
import { PAIR_SUFFIX_WORDS } from "./pair-suffix-words";

/**
 * Localized suffix words appended to the two halves of a linked investment
 * account pair (e.g. "TFSA - Cash" / "TFSA - Brokerage"). Resolved against the
 * current request locale so generated names read naturally in the user's
 * language; outside an HTTP context they fall back to English.
 */
export function cashSuffix(): string {
  return tr("common.accountSuffix.cash", "Cash");
}

export function brokerageSuffix(): string {
  return tr("common.accountSuffix.brokerage", "Brokerage");
}

/**
 * Strip a trailing " - <Brokerage>" suffix from a brokerage account name to
 * recover the main account name.
 *
 * The suffix was stored in the language and the release that wrote it, so an
 * account known to be half of a pair (`subType` set) is matched against every
 * word ever shipped (`PAIR_SUFFIX_WORDS`), not only today's translation.
 * Without that evidence only the English word and the current locale's are
 * removed: "Comdirect - Depot" on a standalone account is the user's own name.
 */
export function stripBrokerageSuffix(
  name: string,
  subType?: AccountSubType | null,
): string {
  return stripSuffixes(name, [
    "Brokerage",
    brokerageSuffix(),
    ...(subType ? PAIR_SUFFIX_WORDS.brokerage : []),
  ]);
}

/**
 * The base name of a pair, from the name submitted for it.
 *
 * `storedNames` are the two halves' names before the rename, and they decide
 * first: a base one of them already has is the edit form resending it, and is
 * kept whole even where the user's own name ends in a suffix word ("Comdirect -
 * Depot", stored as "Comdirect - Depot - Depot"); a full stored name sent back
 * is reduced to its base, in whatever language or wording it was written.
 *
 * Anything else is a new name. A client may have suffixed it, so the English
 * words and the current locale's are removed rather than stacked.
 */
export function stripPairSuffix(
  name: string,
  storedNames: readonly string[],
): string {
  const current = ["Brokerage", "Cash", brokerageSuffix(), cashSuffix()];
  const everShipped = [
    ...current,
    ...PAIR_SUFFIX_WORDS.brokerage,
    ...PAIR_SUFFIX_WORDS.cash,
  ];
  const storedBases = storedNames.map((n) => stripSuffixes(n, everShipped));
  if (storedBases.includes(name)) return name;
  return stripSuffixes(
    name,
    storedNames.includes(name) ? everShipped : current,
  );
}

/**
 * The stored name for one half of a pair: the shared base plus that half's
 * suffix. The server owns suffix generation, at creation and at rename, so a
 * client only ever sends the base.
 */
export function pairHalfName(
  baseName: string,
  subType: AccountSubType | null,
): string {
  const suffix =
    subType === AccountSubType.INVESTMENT_CASH
      ? cashSuffix()
      : brokerageSuffix();
  return `${baseName} - ${suffix}`;
}

/**
 * Every name the cash half of a pair called `baseName` can be stored under:
 * English first, then every other word ever shipped. The order is the preference
 * when more than one account matches, so it does not depend on the locale; the
 * current word is appended for the pseudo-locale, which the list leaves out.
 */
export function pairCashHalfNames(baseName: string): string[] {
  const words = new Set([...PAIR_SUFFIX_WORDS.cash, cashSuffix()]);
  return [...words].map((word) => `${baseName} - ${word}`);
}

function stripSuffixes(name: string, words: string[]): string {
  const suffixes = [...new Set(words)].filter(Boolean).map(escapeRegExp);
  return name.replace(new RegExp(` - (${suffixes.join("|")})$`), "");
}
