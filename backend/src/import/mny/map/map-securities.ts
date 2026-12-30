import {
  MnyInvestmentDetail,
  MnyLot,
  MnySecurity,
  MnyTransaction,
} from "../model/mny-rows";
import {
  MappedOptionTerms,
  MappedSecurities,
  MappedSecurity,
} from "../model/mny-import-model";
import { MnyActionCodes, mapInvestmentAction } from "../model/mny-actions";
import {
  OPTION_EVENT_ACTIONS,
  SHARE_MOVING_ACTIONS,
} from "../../../securities/investment-replay.util";
import { InvestmentAction } from "../../../securities/entities/investment-transaction.entity";
import { isCurrencyPseudoSecurity } from "../model/mny-model";
import { MnyWarning } from "../model/mny-warnings";
import type { SecurityType } from "../../../securities/security-enums";

/**
 * `SEC` mapped onto Monize securities.
 *
 * Three PR #192 defects are fixed here, and each one loses data silently when it
 * is not:
 *
 * - **Currency pseudo-securities never become securities**, recognised by the
 *   `/GBPUS` symbol shape alone (design 6.3). Not by `SEC.sct`: the code that
 *   test used to carry, 4, turned out to be Money's money-market fund -- see
 *   `isCurrencyPseudoSecurity`.
 * - **Two securities never collapse into one.** `securities` is unique on
 *   `(user_id, symbol)`; PR #192 wrote `ON CONFLICT ... DO UPDATE`, which merged
 *   two distinct funds that happened to share a ticker. Here the second one is
 *   suffixed (`VOO-2`) and warned about.
 * - **An empty symbol gets a generated placeholder**, not `name.slice(0, 20)`,
 *   which collided for similarly-named funds. Placeholders carry
 *   `skipPriceUpdates`, matching what the QIF importer does for the securities
 *   it auto-creates.
 *
 * **A security the user never traded or held is not imported.** Money's `SEC`
 * doubles as its watch list and its index-quote store, and the two are not
 * distinguishable by `sct` -- the maintainer's file has the Dow, the NASDAQ,
 * the DAX, the FTSE, the Hang Seng, the Nikkei, the TSX and the Straits Times
 * sitting under the same code as two ETFs actually owned. What does separate
 * them is activity: 31 of 98 securities appear in no `TRN` row and no `LOT`,
 * and they carry 17,025 of the file's 69,076 prices. Monize has nowhere to show
 * an index, and a security with no position is a row the user has to clean up,
 * so the whole quarter is left behind. `dedupePrices` keys off the imported
 * securities, so their price history drops out with them.
 *
 * `SEC.sct` is read only through a table measured for the file's version
 * (`securityTypes`): the same Amex index securities are `sct` 6 in Money
 * 2001/2002 and 7 in Money Plus, so one table for every file would mislabel
 * some. Money 2000's is measured (`MONEY2000_SECURITY_TYPE_BY_CODE`); for any
 * other version, or a code its table lacks, the column stays null and the
 * user can set it.
 */

/** `securities.symbol` is `varchar(20)`. */
export const MAX_SECURITY_SYMBOL_LENGTH = 20;

/** Room for the longest suffix a collision realistically needs. */
const COLLISION_SUFFIX_RESERVE = 3;

/**
 * A placeholder symbol for a security Money recorded without one, in the shape
 * the QIF importer already uses: the name's initials, or its first letters when
 * that is too short, marked with a trailing `*` so it is visibly not a ticker.
 */
export function placeholderSymbol(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const initials = words
    .map((word) => word.charAt(0).toUpperCase())
    .join("")
    .replace(/[^A-Z0-9]/g, "");

  const base =
    initials.length >= 2
      ? initials
      : name
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, "")
          .slice(0, 4);

  return `${(base || "SEC").slice(0, 9)}*`;
}

/**
 * Removes the market Money qualifies a symbol with: `US:VTI` is the ticker
 * `VTI` held on a US market, and `$US:INDU` is an index, where the leading `$`
 * is Money's own index marker rather than part of the prefix.
 *
 * The qualifier is Money's bookkeeping, not the ticker. Left on, it costs twice:
 * `writeSecurities` matches existing holdings by symbol, so `US:VTI` creates a
 * second security beside the user's own `VTI` instead of reusing it, and every
 * price lookup for the imported one asks the quote providers for a symbol that
 * does not exist.
 *
 * Only the market segment goes, so an index stays an index (`$US:INDU` ->
 * `$INDU`) and a symbol Money never qualified is untouched. The qualifier is an
 * ISO country code, hence exactly two letters -- `$OSPTX` keeps its shape and a
 * ticker that merely contains a colon is not a market prefix.
 */
export function stripMarketPrefix(symbol: string): string {
  const stripped = symbol.replace(/^(\$?)[A-Za-z]{2}:/, "$1");
  // "US:" with nothing after it is not a ticker worth preferring over what
  // Money actually stored.
  return stripped === "" || stripped === "$" ? symbol : stripped;
}

/**
 * `VOO` as `VOO-2`, staying inside the column width. The base is trimmed back
 * before suffixing so `-2` never pushes the result over the limit and truncates
 * two distinct securities back onto each other.
 */
export function suffixedSymbol(symbol: string, suffix: number): string {
  const stem = symbol.slice(
    0,
    MAX_SECURITY_SYMBOL_LENGTH - COLLISION_SUFFIX_RESERVE,
  );
  return `${stem}-${suffix}`;
}

/** Makes a symbol unique within the import. */
function uniqueSymbol(
  symbol: string,
  taken: Set<string>,
): { symbol: string; collided: boolean } {
  const base = symbol.slice(0, MAX_SECURITY_SYMBOL_LENGTH);
  if (!taken.has(base.toUpperCase())) {
    taken.add(base.toUpperCase());
    return { symbol: base, collided: false };
  }

  for (let suffix = 2; ; suffix += 1) {
    const candidate = suffixedSymbol(base, suffix);
    if (!taken.has(candidate.toUpperCase())) {
      taken.add(candidate.toUpperCase());
      return { symbol: candidate, collided: true };
    }
  }
}

export interface MapSecuritiesInput {
  readonly securities: readonly MnySecurity[];
  /** `CRNC.hcrnc` -> ISO code, from `currencyCodesByHandle`. */
  readonly currencyByHandle: ReadonlyMap<number, string>;
  /** Used when a security names no currency, or one the file does not define. */
  readonly baseCurrency: string;
  /**
   * Handles the user actually traded or held -- every `TRN.hsec` and `LOT.hsec`
   * in the file. Securities outside it are Money's watch list, not holdings.
   */
  readonly activeHandles: ReadonlySet<number>;
  /** `SEC.sct` -> type for this file's version (`securityTypesFor`); absent, none. */
  readonly securityTypes?: ReadonlyMap<number, SecurityType>;
  /**
   * The securities employee stock option events act on, with what the events
   * say about the grant (`employeeOptionFacts`). Each is imported as an
   * EMPLOYEE_OPTION, with the security it links to (`SEC.hsecLink`) as its
   * underlying, when it holds no share-moving row and its measured type is
   * none or an option (`acceptedEmployeeOptions`); otherwise it keeps its
   * type and `mapInvestments` skips its events.
   */
  readonly employeeOptions?: ReadonlyMap<number, MnyEmployeeOptionFacts>;
  /**
   * The securities some row moves shares of (`shareMovingSecurityHandles`).
   * An employee option holds no position, and its type is never valued, so
   * such a security is not typed EMPLOYEE_OPTION.
   */
  readonly shareMovingHandles?: ReadonlySet<number>;
  /**
   * Read Money Plus's traded options: a `SEC.sct` 6 row naming its underlying
   * (`hsecLink`) imports as an OPTION with its terms (`tradedOptionTerms`).
   * Only for a file numbered the Money Plus way, where it is measured (the
   * options sample, issue #3166); `sct` 6 is an index in Money 2001 / 2002,
   * with no link.
   */
  readonly tradedOptions?: boolean;
}

/** `SEC.sct` of a traded option in Money Plus (the options sample). */
export const MNY_TRADED_OPTION_SCT = 6;

/** Units per traded option contract: Money stores units, never a size. */
const TRADED_OPTION_CONTRACT_SIZE = 100;

/** True for a Money Plus traded option row: `sct` 6 naming its underlying. */
function isTradedOption(
  row: MnySecurity,
  input: MapSecuritiesInput,
  employeeOptions: ReadonlyMap<number, MnyEmployeeOptionFacts>,
): boolean {
  return (
    input.tradedOptions === true &&
    row.securityType === MNY_TRADED_OPTION_SCT &&
    row.link !== null &&
    row.handle !== null &&
    !employeeOptions.has(row.handle)
  );
}

/** The measured types an employee option's events may retype from. */
const EMPLOYEE_OPTION_SOURCE_TYPES: ReadonlySet<SecurityType | null> =
  new Set<SecurityType | null>([null, "OPTION", "EMPLOYEE_OPTION"]);

/** `SEC.sct` read through the file version's measured table; null if none. */
function measuredType(
  row: MnySecurity,
  input: MapSecuritiesInput,
): SecurityType | null {
  return input.securityTypes?.get(row.securityType) ?? null;
}

/**
 * The employee options this import writes as EMPLOYEE_OPTION: a security
 * the file's employee option events act on that no row moves shares of and
 * that Money typed as nothing, an option or an employee option. A security
 * with a position, or one Money typed as a stock or a fund, keeps its type;
 * an EMPLOYEE_OPTION holds no position and is never valued (spec decision
 * 3), so typing it so would drop its shares from every total.
 */
function acceptedEmployeeOptions(
  input: MapSecuritiesInput,
): ReadonlyMap<number, MnyEmployeeOptionFacts> {
  const accepted = new Map<number, MnyEmployeeOptionFacts>();
  for (const row of input.securities) {
    if (row.handle === null) continue;
    const facts = input.employeeOptions?.get(row.handle);
    if (
      facts &&
      !(input.shareMovingHandles?.has(row.handle) ?? false) &&
      EMPLOYEE_OPTION_SOURCE_TYPES.has(measuredType(row, input))
    ) {
      accepted.set(row.handle, facts);
    }
  }
  return accepted;
}

/**
 * The securities some `TRN` row moves shares of (`SHARE_MOVING_ACTIONS`,
 * through the file's own action codes).
 */
export function shareMovingSecurityHandles(
  transactions: readonly MnyTransaction[],
  codes: MnyActionCodes,
): ReadonlySet<number> {
  const handles = new Set<number>();
  for (const row of transactions) {
    if (row.security === null) continue;
    const action = mapInvestmentAction(row.action, codes);
    if (action !== null && SHARE_MOVING_ACTIONS.includes(action)) {
      handles.add(row.security);
    }
  }
  return handles;
}

/** What a file's employee stock option events say about one grant. */
export interface MnyEmployeeOptionFacts {
  /** The earliest grant row's date; null when the file has no grant row. */
  readonly grantDate: string | null;
  /** That grant row's `TRN_INV.dPrice`, where Money keeps the strike. */
  readonly strike: number | null;
  /** The latest expiry row's date: Money writes it at grant + term. */
  readonly expirationDate: string | null;
}

const EMPLOYEE_OPTION_EVENTS: ReadonlySet<InvestmentAction> = new Set(
  OPTION_EVENT_ACTIONS,
);

/**
 * The securities this file's employee stock option events act on, by `hsec`.
 * Read from the events rather than `SEC.sct`, whose codes move between
 * releases (the employee option is `sct` 8 in Money Plus and 7 in Money
 * 2000): a security only a grant, vest, exercise or expiry acts on is an
 * employee option in every version.
 */
export function employeeOptionFacts(
  transactions: readonly MnyTransaction[],
  details: readonly MnyInvestmentDetail[],
  codes: MnyActionCodes,
): ReadonlyMap<number, MnyEmployeeOptionFacts> {
  const priceByTransaction = new Map<number, number>();
  for (const detail of details) {
    if (detail.transaction !== null) {
      priceByTransaction.set(detail.transaction, detail.price);
    }
  }

  const facts = new Map<number, MnyEmployeeOptionFacts>();
  for (const row of transactions) {
    if (row.security === null) continue;
    const action = mapInvestmentAction(row.action, codes);
    if (action === null || !EMPLOYEE_OPTION_EVENTS.has(action)) continue;

    const known = facts.get(row.security) ?? {
      grantDate: null,
      strike: null,
      expirationDate: null,
    };
    let next = known;
    if (
      action === InvestmentAction.OPTION_GRANT &&
      row.date !== null &&
      (known.grantDate === null || row.date < known.grantDate)
    ) {
      const price =
        row.handle === null ? undefined : priceByTransaction.get(row.handle);
      next = {
        ...next,
        grantDate: row.date,
        strike:
          price !== undefined && Number.isFinite(price) && price > 0
            ? price
            : null,
      };
    }
    if (
      action === InvestmentAction.OPTION_EXPIRE &&
      row.date !== null &&
      (known.expirationDate === null || row.date > known.expirationDate)
    ) {
      next = { ...next, expirationDate: row.date };
    }
    facts.set(row.security, next);
  }
  return facts;
}

/**
 * The securities the file shows real activity for: transacted (`TRN.hsec`) or
 * still held as a lot (`LOT.hsec`). This is the `activeHandles` every caller
 * should pass -- `LOT` as well as `TRN`, so a position carried in without a
 * transaction of its own still counts as held.
 */
export function tradedSecurityHandles(
  transactions: readonly MnyTransaction[],
  lots: readonly MnyLot[],
): ReadonlySet<number> {
  const handles = new Set<number>();
  for (const row of transactions) {
    if (row.security !== null) {
      handles.add(row.security);
    }
  }
  for (const lot of lots) {
    if (lot.security !== null) {
      handles.add(lot.security);
    }
  }
  return handles;
}

export function mapSecurities(input: MapSecuritiesInput): MappedSecurities {
  const warnings: MnyWarning[] = [];
  const taken = new Set<string>();
  const securities: MappedSecurity[] = [];
  const byHandle = new Map<number, MappedSecurity>();
  let skipped = 0;
  const employeeOptions = acceptedEmployeeOptions(input);
  // A grant's company stock is imported with it even when the file holds no
  // trade of the stock itself (the maintainer's file: three grants on a
  // stock never bought in Money); so is a traded option's underlying.
  const activeHandles = new Set(input.activeHandles);
  for (const row of input.securities) {
    if (
      row.handle !== null &&
      row.link !== null &&
      (employeeOptions.has(row.handle) ||
        isTradedOption(row, input, employeeOptions)) &&
      input.activeHandles.has(row.handle)
    ) {
      activeHandles.add(row.link);
    }
  }

  for (const row of input.securities) {
    if (row.handle === null) {
      skipped += 1;
      continue;
    }

    const moneySymbol = row.symbol.trim();
    if (isCurrencyPseudoSecurity(moneySymbol)) {
      // Money keeps every currency in SEC too. Importing them produces
      // securities the user never held.
      skipped += 1;
      continue;
    }

    if (!activeHandles.has(row.handle)) {
      // Never traded and never held: a watch-list entry or a market index Money
      // was tracking quotes for. See the note above `mapSecurities`.
      skipped += 1;
      continue;
    }

    const name = row.name.trim();
    if (name === "" && moneySymbol === "") {
      skipped += 1;
      continue;
    }

    const generated = moneySymbol === "";
    const requested = generated
      ? placeholderSymbol(name)
      : stripMarketPrefix(moneySymbol);
    const { symbol, collided } = uniqueSymbol(requested, taken);

    if (generated) {
      warnings.push({
        code: "generatedSecuritySymbol",
        subject: name,
        detail: symbol,
      });
    }
    if (collided) {
      warnings.push({
        code: "duplicateSecuritySymbol",
        subject: requested,
        detail: symbol,
      });
    }

    const option = employeeOptions.get(row.handle);
    const traded = !option && isTradedOption(row, input, employeeOptions);
    const optionTerms = option
      ? employeeOptionTerms(option, row.link)
      : traded
        ? tradedOptionTerms(row)
        : undefined;
    const securityType = option
      ? "EMPLOYEE_OPTION"
      : traded
        ? "OPTION"
        : untradedType(row, input);
    const mapped: MappedSecurity = {
      handle: row.handle,
      symbol,
      moneySymbol,
      name: name === "" ? symbol : name,
      currencyCode: securityCurrency(row, input, warnings, name || symbol),
      securityType,
      // An employee option has no quote of its own, whatever symbol Money
      // gave it: the app's grant writes it with no price updates
      // (`docs/specs/stock-options.md` section 8), and so does the import.
      skipPriceUpdates: generated || securityType === "EMPLOYEE_OPTION",
      ...(optionTerms ? { optionTerms } : {}),
    };

    securities.push(mapped);
    byHandle.set(row.handle, mapped);
  }

  return withResolvedUnderlyings(securities, byHandle, skipped, warnings);
}

/**
 * The measured type of a security that is neither an accepted employee
 * option nor a traded one. Money 2000's employee option (`sct` 7) is typed
 * EMPLOYEE_OPTION by its measured code alone, events or none, but not when a
 * row moves its shares: that type is never valued, so the position would
 * fall out of every total. It is then left untyped for the person to set.
 */
function untradedType(
  row: MnySecurity,
  input: MapSecuritiesInput,
): SecurityType | null {
  const type = measuredType(row, input);
  return type === "EMPLOYEE_OPTION" &&
    row.handle !== null &&
    (input.shareMovingHandles?.has(row.handle) ?? false)
    ? null
    : type;
}

function employeeOptionTerms(
  facts: MnyEmployeeOptionFacts,
  link: number | null,
): MappedOptionTerms {
  return {
    underlyingHandle: link,
    optionRight: "CALL",
    strikePrice: facts.strike,
    expirationDate: facts.expirationDate,
    // An employee option is on one share (spec 6.1); Money keeps no size.
    contractSize: 1,
    grantDate: facts.grantDate,
    // Money records no tax kind; NSO is the spec's default (decision 5).
    optionTaxKind: "NSO",
  };
}

/**
 * A Money Plus traded option's terms (`docs/specs/stock-options.md` 6.1),
 * measured on the options sample: `hsecLink` the underlying, `dPriceStrike`
 * the strike, `fCall` set on a call and absent on a put, `dtExpire` the
 * expiry. Money stores units, not contracts, and no contract size, so the
 * spec's default of 100 is written. `SEC.iBaseUnit` is -1 on every security
 * of the sample and of the maintainer's file, options included, so it says
 * nothing measurable and is not read.
 */
function tradedOptionTerms(row: MnySecurity): MappedOptionTerms {
  return {
    underlyingHandle: row.link,
    optionRight: row.call ? "CALL" : "PUT",
    strikePrice:
      Number.isFinite(row.strikePrice) && row.strikePrice > 0
        ? row.strikePrice
        : null,
    expirationDate: row.expirationDate,
    contractSize: TRADED_OPTION_CONTRACT_SIZE,
    grantDate: null,
    optionTaxKind: null,
  };
}

/**
 * Keeps an option's underlying only when it names a security this import
 * writes and that is not itself an option, as the security rules require.
 */
function withResolvedUnderlyings(
  securities: readonly MappedSecurity[],
  byHandle: Map<number, MappedSecurity>,
  skipped: number,
  warnings: MnyWarning[],
): MappedSecurities {
  const resolved = securities.map((security) => {
    const terms = security.optionTerms;
    if (!terms || terms.underlyingHandle === null) return security;
    const underlying = byHandle.get(terms.underlyingHandle);
    if (underlying && !underlying.optionTerms) return security;
    const kept: MappedSecurity = {
      ...security,
      optionTerms: { ...terms, underlyingHandle: null },
    };
    byHandle.set(security.handle, kept);
    return kept;
  });
  return { securities: resolved, byHandle, skipped, warnings };
}

function securityCurrency(
  row: MnySecurity,
  input: MapSecuritiesInput,
  warnings: MnyWarning[],
  subject: string,
): string {
  if (row.currency === null) {
    return input.baseCurrency;
  }
  const code = input.currencyByHandle.get(row.currency);
  if (!code) {
    warnings.push({
      code: "unknownCurrency",
      subject,
      detail: `hcrnc=${row.currency}`,
    });
    return input.baseCurrency;
  }
  return code;
}
