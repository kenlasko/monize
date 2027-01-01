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
 * Strip either half's trailing suffix from a name submitted for a pair, so a
 * client that sends back the stored name rather than the base does not stack a
 * second suffix onto it.
 *
 * `storedNames` are the pair's names before the rename. Whatever suffix they
 * carry is recognised in any language or wording ever shipped, beside the
 * English words and the current locale's. Another language's word that the pair
 * does not carry stays: a pair stored as "Comdirect - Depot - Brokerage" has
 * the base "Comdirect - Depot", which the edit form resends on every save.
 */
export function stripPairSuffix(
  name: string,
  storedNames: readonly string[],
): string {
  return stripSuffixes(name, [
    "Brokerage",
    "Cash",
    brokerageSuffix(),
    cashSuffix(),
    ...[...PAIR_SUFFIX_WORDS.brokerage, ...PAIR_SUFFIX_WORDS.cash].filter(
      (word) => storedNames.some((stored) => stored.endsWith(` - ${word}`)),
    ),
  ]);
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

function stripSuffixes(name: string, words: string[]): string {
  const suffixes = [...new Set(words)].filter(Boolean).map(escapeRegExp);
  return name.replace(new RegExp(` - (${suffixes.join("|")})$`), "");
}
