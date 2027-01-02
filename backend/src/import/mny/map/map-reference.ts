import {
  AccountSubType,
  AccountType,
} from "../../../accounts/entities/account.entity";
import {
  ABBREVIATION_MAX_LENGTH,
  normalizePayeeAbbreviations,
  PAYEE_ABBREVIATIONS_MAX,
} from "../../../common/abbreviation-namespace";
import {
  brokerageSuffix,
  cashSuffix,
} from "../../../accounts/account-name.util";
import {
  MnyAccount,
  MnyCategory,
  MnyCurrency,
  MnyPayee,
} from "../model/mny-rows";
import {
  MappedAccount,
  MappedAccounts,
  MappedCategories,
  MappedCategory,
  MappedPayee,
  MappedPayees,
} from "../model/mny-import-model";
import {
  MNY_ACCOUNT_TYPE,
  isClassificationItem,
  isIncomeCategoryType,
  mapAccountType,
} from "../model/mny-model";
import {
  MnyImportOptions,
  accountSelection,
} from "../model/mny-import-options";
import { MnyFileFormat } from "../model/mny-money99";
import { MnyWarning } from "../model/mny-warnings";
import { MnyReferenceData } from "../tables/read-reference";

/**
 * Money's reference tables (`CRNC`, `ACCT`, `CAT`, `PAY`) mapped onto Monize
 * entities. Pure functions over typed rows: nothing here touches the database,
 * and every judgement call that could lose data produces a warning.
 *
 * Three rules in here exist because of specific PR #192 defects:
 *   - only `fClosed` closes an account (a `'z '` name prefix is one user's
 *     filing convention, not a Money semantic);
 *   - the base currency comes from the file, never from a hardcoded literal;
 *   - degenerate payees (`#`, `*`) are Money's own junk rows and never import.
 */

/** Money names its degenerate payee rows with punctuation, or nothing at all. */
const DEGENERATE_PAYEE = /^[#*.\-_\s]*$/;

/** Money's two category roots, which are structure rather than categories. */
const CATEGORY_ROOT_LEVEL = 0;
/**
 * The income root's name in each language a fixture was written in: English,
 * Spanish (`sample-money99.mny`) and German (issue #2975). Consulted only when
 * no typed category under a root says which side it is (`incomeByRoot`).
 */
const INCOME_ROOT_NAMES: ReadonlySet<string> = new Set([
  "INCOME",
  "INGRESOS",
  "EINNAHMEN",
]);
/**
 * Money's root handles, the same in every file measured whatever its
 * language: INCOME / INGRESOS / EINNAHMEN is `hcat` 130 and EXPENSE / GASTOS /
 * AUSGABEN is 131 (Money 99 to 2008, English, Spanish and German). The last
 * word on a root nothing else decides, and the tie-break when the other
 * signals put both roots on one side.
 */
const ROOT_HANDLE_IS_INCOME: ReadonlyMap<number, boolean> = new Map([
  [130, true],
  [131, false],
]);

// ---------------------------------------------------------------------------
// Currencies
// ---------------------------------------------------------------------------

/**
 * The code Money 99's Brazilian edition writes for the real, whose ISO 4217
 * code is BRL (issue #3519). ISO once gave BRC to the cruzado, retired in 1989,
 * so the row's own name has to say it is the real.
 */
const MONEY_REAL_CODE = "BRC";
const REAL_NAME = /\breal\b/i;

function isoCodeOf(currency: MnyCurrency): string {
  const code = currency.isoCode.toUpperCase();
  return code === MONEY_REAL_CODE && REAL_NAME.test(currency.name)
    ? "BRL"
    : code;
}

/** `CRNC.hcrnc` -> ISO code, for every row carrying a usable code. */
export function currencyCodesByHandle(
  reference: MnyReferenceData,
): ReadonlyMap<number, string> {
  return new Map(
    reference.currencies
      .filter(
        (currency) =>
          currency.handle !== null && /^[A-Za-z]{3}$/.test(currency.isoCode),
      )
      .map((currency) => [currency.handle as number, isoCodeOf(currency)]),
  );
}

/**
 * The file's own base currency (`DHD.hcrncDef`), falling back to the user's
 * preference. PR #192 hardcoded the author's locale here, which silently
 * relabelled every amount for everyone else.
 */
export function resolveBaseCurrency(
  reference: MnyReferenceData,
  userDefaultCurrency: string,
): string {
  return mnyFileCurrencies(reference).base ?? userDefaultCurrency.toUpperCase();
}

/** The currencies the file itself names, before any default or wizard choice. */
export interface MnyFileCurrencies {
  /** `DHD.hcrncDef`, or null when the file names no usable base currency. */
  readonly base: string | null;
  /** Money `hacct` -> the currency the file records the account in. */
  readonly byAccountHandle: ReadonlyMap<number, string>;
}

export function mnyFileCurrencies(
  reference: MnyReferenceData,
): MnyFileCurrencies {
  const codes = currencyCodesByHandle(reference);
  const codeOf = (handle: number | null | undefined): string | null =>
    handle === null || handle === undefined
      ? null
      : (codes.get(handle) ?? null);
  const byAccountHandle = new Map<number, string>();
  for (const account of reference.accounts) {
    const code = codeOf(account.currency);
    if (account.handle !== null && code !== null) {
      byAccountHandle.set(account.handle, code);
    }
  }
  return { base: codeOf(reference.defaults?.defaultCurrency), byAccountHandle };
}

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------

/**
 * Makes a name unique within the import by appending ` (2)`, ` (3)`, ...
 * Comparison is case-insensitive because Monize's own uniqueness checks are.
 */
function uniqueName(name: string, taken: Set<string>): string {
  const base = name === "" ? "Account" : name;
  if (!taken.has(base.toLowerCase())) {
    taken.add(base.toLowerCase());
    return base;
  }
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base} (${suffix})`;
    if (!taken.has(candidate.toLowerCase())) {
      taken.add(candidate.toLowerCase());
      return candidate;
    }
  }
}

/**
 * Handles of the cash accounts that belong to an investment account.
 *
 * Money models an investment account as an `at = 5` row plus an ordinary cash
 * account, cross-referenced through `hacctRel` (confirmed in `money2002.mny`:
 * `hacct` 2 is `at = 5` with `hacctRel` 3, and `hacct` 3 is the `at = 0` row
 * "None Investment (Cash)" pointing back). That is exactly Monize's
 * INVESTMENT_CASH + INVESTMENT_BROKERAGE pair, so the companion must not also
 * become a standalone chequing account.
 */
function investmentCompanionHandles(
  accounts: readonly MnyAccount[],
): ReadonlySet<number> {
  const byHandle = new Map(
    accounts
      .filter((account) => account.handle !== null)
      .map((account) => [account.handle as number, account]),
  );

  return new Set(
    accounts
      .filter((account) => account.type === MNY_ACCOUNT_TYPE.INVESTMENT)
      .map((account) => account.relatedAccount)
      .filter((handle): handle is number => {
        if (handle === null) {
          return false;
        }
        const companion = byHandle.get(handle);
        return (
          companion !== undefined &&
          companion.type !== MNY_ACCOUNT_TYPE.INVESTMENT
        );
      }),
  );
}

interface AccountContext {
  readonly currencyByHandle: ReadonlyMap<number, string>;
  readonly baseCurrency: string;
  readonly warnings: MnyWarning[];
  readonly takenNames: Set<string>;
  readonly format: MnyFileFormat;
}

function accountCurrency(
  account: MnyAccount,
  context: AccountContext,
  override: string | null,
): string {
  if (override) {
    return override.toUpperCase();
  }
  if (account.currency === null) {
    return context.baseCurrency;
  }
  const code = context.currencyByHandle.get(account.currency);
  if (!code) {
    context.warnings.push({
      code: "unknownCurrency",
      subject: account.name,
      detail: `hcrnc=${account.currency}`,
    });
    return context.baseCurrency;
  }
  return code;
}

/** Money records a limit on every account; only credit lines have a real one. */
function creditLimitFor(
  accountType: AccountType,
  limit: number,
): number | null {
  const usesLimit =
    accountType === AccountType.CREDIT_CARD ||
    accountType === AccountType.LINE_OF_CREDIT;
  return usesLimit && limit > 0 ? limit : null;
}

/**
 * The opening cash of an investment account with no cash companion.
 *
 * Money 97-99 keeps the account's estimated opening value in `amtOpen`, not
 * cash: in the one file measured it is the first share lot's quantity times a
 * round price, and the same shares are in the file as an Add Shares row, so
 * importing it as cash counted them twice (issue #3518). It opens at zero and a
 * warning names the amount left out.
 */
function openingCashWithoutCompanion(
  account: MnyAccount,
  currencyCode: string,
  context: AccountContext,
): number {
  if (context.format !== "jet3" || account.openingBalance === 0) {
    return account.openingBalance;
  }
  context.warnings.push({
    code: "investmentOpeningValueNotImported",
    subject: `${account.name.trim()}: ${account.openingBalance} ${currencyCode}`,
    detail: `amtOpen=${account.openingBalance}`,
  });
  return 0;
}

/** The Monize pair for one Money investment account and its cash companion. */
function mapInvestmentPair(
  account: MnyAccount,
  companion: MnyAccount | null,
  context: AccountContext,
  currencyOverride: string | null,
): MappedAccount[] {
  const handle = account.handle as number;
  const currencyCode = accountCurrency(account, context, currencyOverride);
  const base = account.name.trim();
  const cashKey = companion?.handle
    ? `acct-${companion.handle}`
    : `acct-${handle}-cash`;
  const brokerageKey = `acct-${handle}`;
  // Money keeps the cash balance on the companion; Monize does the same, and
  // the brokerage side's value comes entirely from its holdings.
  const openingBalance = companion
    ? companion.openingBalance
    : openingCashWithoutCompanion(account, currencyCode, context);
  const closed = account.closed || (companion?.closed ?? false);
  const closedDate = account.closedOn ?? companion?.closedOn ?? null;

  const shared = {
    accountType: AccountType.INVESTMENT,
    currencyCode,
    creditLimit: null,
    closed,
    closedDate,
    favourite: account.favourite || (companion?.favourite ?? false),
    // A watch account holds no money on either side, so the pair is one
    // net-worth decision: both halves are excluded together.
    excludeFromNetWorth: account.watch || (companion?.watch ?? false),
    description: account.comment,
  };

  return [
    {
      ...shared,
      key: cashKey,
      handle: companion?.handle ?? null,
      name: uniqueName(`${base} - ${cashSuffix()}`, context.takenNames),
      moneyName: companion?.name ?? base,
      accountSubType: AccountSubType.INVESTMENT_CASH,
      openingBalance,
      linkedKey: brokerageKey,
    },
    {
      ...shared,
      key: brokerageKey,
      handle,
      name: uniqueName(`${base} - ${brokerageSuffix()}`, context.takenNames),
      moneyName: base,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      openingBalance: 0,
      linkedKey: cashKey,
    },
  ];
}

/**
 * Maps `ACCT` onto Monize accounts, honouring the wizard's per-account include
 * and currency choices.
 *
 * Ordering matters to the caller: an investment pair's cash side comes first, so
 * a writer that saves in list order can link the pair without a second pass.
 */
export function mapAccounts(
  reference: MnyReferenceData,
  options: MnyImportOptions,
  userDefaultCurrency: string,
  format: MnyFileFormat,
): MappedAccounts {
  const warnings: MnyWarning[] = [];
  const baseCurrency = resolveBaseCurrency(reference, userDefaultCurrency);
  const context: AccountContext = {
    currencyByHandle: currencyCodesByHandle(reference),
    baseCurrency,
    warnings,
    takenNames: new Set<string>(),
    format,
  };

  const companions = investmentCompanionHandles(reference.accounts);
  const byHandle = new Map(
    reference.accounts
      .filter((account) => account.handle !== null)
      .map((account) => [account.handle as number, account]),
  );

  const mapped: MappedAccount[] = [];
  let skipped = 0;

  for (const account of reference.accounts) {
    if (account.handle === null) {
      skipped += 1;
      warnings.push({ code: "unknownAccountType", subject: account.name });
      continue;
    }

    // The cash half of an investment account is created with its pair, not on
    // its own turn.
    if (companions.has(account.handle)) {
      continue;
    }

    const selection = accountSelection(options, account.handle, account.closed);
    if (!selection.include) {
      skipped += 1;
      continue;
    }

    if (account.type === MNY_ACCOUNT_TYPE.INVESTMENT) {
      const companion =
        account.relatedAccount !== null
          ? (byHandle.get(account.relatedAccount) ?? null)
          : null;
      mapped.push(
        ...mapInvestmentPair(
          account,
          companion && companions.has(companion.handle as number)
            ? companion
            : null,
          context,
          selection.currencyOverride,
        ),
      );
      continue;
    }

    const accountType = mapAccountType(account.type);
    if (accountType === null) {
      skipped += 1;
      warnings.push({
        code: "unknownAccountType",
        subject: account.name,
        detail: `at=${account.type}`,
      });
      continue;
    }

    const moneyName = account.name.trim();
    const name = uniqueName(moneyName, context.takenNames);
    if (name !== moneyName) {
      warnings.push({
        code: "duplicateAccountName",
        subject: moneyName,
        detail: name,
      });
    }

    mapped.push({
      key: `acct-${account.handle}`,
      handle: account.handle,
      name,
      moneyName,
      accountType,
      accountSubType: null,
      currencyCode: accountCurrency(
        account,
        context,
        selection.currencyOverride,
      ),
      openingBalance: account.openingBalance,
      creditLimit: creditLimitFor(accountType, account.creditLimit),
      closed: account.closed,
      closedDate: account.closedOn,
      favourite: account.favourite,
      excludeFromNetWorth: account.watch,
      description: account.comment,
      linkedKey: null,
    });
  }

  const withHandles = mapped.filter(
    (account): account is MappedAccount & { handle: number } =>
      account.handle !== null,
  );

  return {
    baseCurrency,
    currencyCodes: [
      ...new Set([baseCurrency, ...mapped.map((a) => a.currencyCode)]),
    ],
    accounts: mapped,
    keyByHandle: new Map(withHandles.map((a) => [a.handle, a.key])),
    currencyByHandle: new Map(
      withHandles.map((a) => [a.handle, a.currencyCode]),
    ),
    skipped,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

/**
 * Ancestors of a category (or classification item), root first, excluding the
 * row itself. Shared with `map-classifications.ts`, which builds an item's path
 * from it.
 */
export function ancestorsOf(
  category: MnyCategory,
  byHandle: ReadonlyMap<number, MnyCategory>,
): MnyCategory[] {
  const chain: MnyCategory[] = [];
  const seen = new Set<number>();
  let current = category.parent === null ? null : byHandle.get(category.parent);

  // `seen` guards against a cyclic parent chain in a damaged file, which would
  // otherwise spin here forever.
  while (current && current.handle !== null && !seen.has(current.handle)) {
    seen.add(current.handle);
    chain.unshift(current);
    current = current.parent === null ? null : byHandle.get(current.parent);
  }

  return chain;
}

/**
 * A root's typed categories decide it only by a clear majority: at least two
 * of them, and twice as many on the winning side, so a few crossovers in a
 * root of mostly untyped categories cannot turn the whole root.
 */
const ROOT_VOTE_MIN = 2;
const ROOT_VOTE_MARGIN = 2;

interface RootVotes {
  income: number;
  expense: number;
}

function voteVerdict({ income, expense }: RootVotes): boolean | null {
  const winner = Math.max(income, expense);
  const loser = Math.min(income, expense);
  if (winner < ROOT_VOTE_MIN || winner < ROOT_VOTE_MARGIN * loser) {
    return null;
  }
  return income > expense;
}

/**
 * Whether each category root is Money's income root, keyed by root handle; a
 * root absent from the map could not be decided.
 *
 * Decided first by the typed categories under it rather than by its name,
 * which is in the file's language (`EINNAHMEN` / `AUSGABEN` in a German file,
 * so comparing with "INCOME" filed every German category with no type of its
 * own as an expense). Each category whose `lType` is income or expense votes
 * for its root and a clear majority decides (`voteVerdict`). A lone crossover
 * is outvoted: German Money 2000 files `Versicherung` (insurance) under
 * Ausgaben with an income `lType`, against 98 expense-typed categories under
 * the same root. A root the votes leave open is settled by its name
 * (`INCOME_ROOT_NAMES`), then by its handle (`ROOT_HANDLE_IS_INCOME`), then, in
 * a file with two roots, as the opposite of the other one when that one is
 * decided. Money has one income root and one expense root, so two roots put on
 * the same side (an expense root pruned down to a few income-typed crossovers)
 * contradict each other: the handles decide both when they can, and otherwise
 * neither root decides and each category's own type answers.
 */
function incomeByRoot(
  categories: readonly MnyCategory[],
  byHandle: ReadonlyMap<number, MnyCategory>,
): ReadonlyMap<number, boolean> {
  const votes = new Map<number, RootVotes>();
  const roots: MnyCategory[] = [];
  for (const category of categories) {
    if (category.handle === null || isClassificationItem(category)) {
      continue;
    }
    if (category.parent === null && category.level <= CATEGORY_ROOT_LEVEL) {
      roots.push(category);
      continue;
    }
    const root = ancestorsOf(category, byHandle)[0];
    const income = isIncomeCategoryType(category.categoryType);
    if (root?.handle == null || income === null) {
      continue;
    }
    const tally = votes.get(root.handle) ?? { income: 0, expense: 0 };
    votes.set(
      root.handle,
      income
        ? { ...tally, income: tally.income + 1 }
        : { ...tally, expense: tally.expense + 1 },
    );
  }

  const decided = new Map<number, boolean>();
  for (const root of roots) {
    const handle = root.handle as number;
    const verdict =
      voteVerdict(votes.get(handle) ?? { income: 0, expense: 0 }) ??
      (INCOME_ROOT_NAMES.has(root.name.trim().toUpperCase()) ? true : null) ??
      ROOT_HANDLE_IS_INCOME.get(handle) ??
      null;
    if (verdict !== null) {
      decided.set(handle, verdict);
    }
  }
  if (roots.length !== 2) {
    return decided;
  }
  const [first, second] = roots.map((root) => root.handle as number);
  if (decided.size === 1) {
    const [settled, open] = decided.has(first)
      ? [first, second]
      : [second, first];
    decided.set(open, !decided.get(settled));
  } else if (decided.size === 2 && decided.get(first) === decided.get(second)) {
    const byHandle1 = ROOT_HANDLE_IS_INCOME.get(first);
    const byHandle2 = ROOT_HANDLE_IS_INCOME.get(second);
    decided.clear();
    if (
      byHandle1 !== undefined &&
      byHandle2 !== undefined &&
      byHandle1 !== byHandle2
    ) {
      decided.set(first, byHandle1);
      decided.set(second, byHandle2);
    }
  }
  return decided;
}

/**
 * The handles of Money's category roots (INCOME / EXPENSE, in the file's
 * language), which `mapCategories` drops: they are structure, so a row filed
 * under one carries no category Monize can hold. Money 2000 files every buy
 * under the expense root and every share transfer under the income root.
 */
export function categoryRootHandles(
  categories: readonly MnyCategory[],
): ReadonlySet<number> {
  return new Set(
    categories
      .filter(
        (category) =>
          category.handle !== null &&
          category.level <= CATEGORY_ROOT_LEVEL &&
          !isClassificationItem(category),
      )
      .map((category) => category.handle as number),
  );
}

/**
 * Maps `CAT` onto Monize's two-level tree.
 *
 * Money's own INCOME and EXPENSE roots are structure, not categories, so they
 * are dropped and their children become Monize's top level. The items of a
 * classification share the table (`hct != 0`) and are not categories either:
 * `mapClassificationTags` turns those into tags. A tree deeper than
 * that flattens: the level-1 ancestor stays the parent and the remaining path is
 * colon-joined into the child name, which keeps the distinction visible instead
 * of merging two subcategories into one.
 *
 * @param referenced Handles worth importing, or null to import the whole tree.
 */
export function mapCategories(
  reference: MnyReferenceData,
  referenced: ReadonlySet<number> | null,
): MappedCategories {
  const warnings: MnyWarning[] = [];
  const byHandle = new Map(
    reference.categories
      .filter((category) => category.handle !== null)
      .map((category) => [category.handle as number, category]),
  );
  const rootIsIncome = incomeByRoot(reference.categories, byHandle);
  /**
   * A category is income when the root it hangs from is: Money's tree is
   * what its register and reports show. Its own `lType` answers only when the
   * root is unreachable or undecided.
   *
   * Money left the category's own type out (German Money 2000 seeds `Zins`
   * with -1), so the tree is all there is to go on: say so. A type that
   * disagrees with the tree (German `Versicherung`, income-typed under
   * Ausgaben) is overruled by it, and that is said too.
   */
  const sideOf = (
    category: MnyCategory,
    root: MnyCategory | undefined,
    subject: string,
  ): boolean => {
    const ownType = isIncomeCategoryType(category.categoryType);
    const treeType = rootIsIncome.get(root?.handle ?? -1);
    if (ownType === null) {
      warnings.push({
        code: "categoryTypeInferred",
        subject,
        detail: `lType=${category.categoryType}`,
      });
    } else if (treeType !== undefined && treeType !== ownType) {
      warnings.push({
        code: "categoryTypeOverridden",
        subject,
        detail: `lType=${category.categoryType}`,
      });
    }
    return treeType ?? ownType ?? false;
  };

  const mappedByHandle = new Map<number, MappedCategory>();
  const unique = new Map<string, MappedCategory>();
  /** Money handle of the level-1 ancestor a mapped child hangs from. */
  const parentHandleByName = new Map<string, number>();
  let skipped = 0;

  // Sorted by level upstream, so a parent is always seen before its children.
  for (const category of reference.categories) {
    if (
      category.handle === null ||
      category.level <= CATEGORY_ROOT_LEVEL ||
      isClassificationItem(category)
    ) {
      continue;
    }
    if (referenced && !referenced.has(category.handle)) {
      skipped += 1;
      continue;
    }

    const name = category.name.trim();
    if (name === "") {
      skipped += 1;
      continue;
    }

    const ancestors = ancestorsOf(category, byHandle);
    // ancestors[0] is Money's INCOME/EXPENSE root; ancestors[1] is what Monize
    // calls the parent.
    const monizeParent = ancestors[1]?.name.trim() ?? null;
    const intermediate = ancestors
      .slice(2)
      .map((ancestor) => ancestor.name.trim())
      .filter((part) => part !== "");
    const childName = [...intermediate, name].join(":");

    if (intermediate.length > 0) {
      warnings.push({
        code: "categoryFlattened",
        subject: [monizeParent, childName].filter(Boolean).join(":"),
      });
    }

    const isIncome = sideOf(category, ancestors[0], name);

    const mappedCategory: MappedCategory = monizeParent
      ? {
          handle: category.handle,
          parentName: monizeParent,
          name: childName,
          fullName: `${monizeParent}:${childName}`,
          isIncome,
        }
      : {
          handle: category.handle,
          parentName: null,
          name: childName,
          fullName: childName,
          isIncome,
        };

    mappedByHandle.set(category.handle, mappedCategory);
    if (!unique.has(mappedCategory.fullName)) {
      unique.set(mappedCategory.fullName, mappedCategory);
    }
    if (monizeParent && ancestors[1]?.handle !== null) {
      parentHandleByName.set(monizeParent, ancestors[1].handle as number);
    }
  }

  // Referenced-only filtering can select a subcategory whose parent no other
  // transaction touches. Add that parent from its own `CAT` row so it is created
  // with its real income flag rather than defaulted by the writer.
  for (const [parentName, parentHandle] of parentHandleByName) {
    if (unique.has(parentName)) {
      continue;
    }
    const row = byHandle.get(parentHandle);
    unique.set(parentName, {
      handle: parentHandle,
      parentName: null,
      name: parentName,
      fullName: parentName,
      isIncome: row
        ? sideOf(row, ancestorsOf(row, byHandle)[0], parentName)
        : false,
    });
  }

  const all = [...unique.values()];

  return {
    // Parents first, unconditionally: the writer creates in list order and a
    // child whose parent came later would be created top-level.
    categories: [
      ...all.filter((category) => category.parentName === null),
      ...all.filter((category) => category.parentName !== null),
    ],
    byHandle: mappedByHandle,
    skipped,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Payees
// ---------------------------------------------------------------------------

/**
 * True for the rows Money keeps that are not really payees: `#`, `*`, and names
 * that are blank or pure punctuation after trimming. Always skipped, whatever
 * the referenced-only option says -- PR #192 imported them and users noticed.
 */
export function isDegeneratePayeeName(name: string): boolean {
  return DEGENERATE_PAYEE.test(name.trim());
}

/**
 * Maps `PAY` onto Monize payees.
 *
 * @param referenced Handles an imported transaction uses, or null for all rows.
 */
export function mapPayees(
  payees: readonly MnyPayee[],
  referenced: ReadonlySet<number> | null,
): MappedPayees {
  const warnings: MnyWarning[] = [];
  const nameByHandle = new Map<number, string>();
  const unique = new Map<string, MappedPayee>();
  /** Lower-cased payee name -> its abbreviations, in `hpay` order. */
  const codesByKey = new Map<string, string[]>();
  let skipped = 0;

  for (const payee of payees) {
    if (payee.handle === null) {
      skipped += 1;
      continue;
    }
    if (isDegeneratePayeeName(payee.name)) {
      skipped += 1;
      warnings.push({
        code: "degeneratePayeeSkipped",
        subject: payee.name.trim() === "" ? "(blank)" : payee.name.trim(),
      });
      continue;
    }
    if (referenced && !referenced.has(payee.handle)) {
      skipped += 1;
      continue;
    }

    const name = payee.name.trim();
    nameByHandle.set(payee.handle, name);
    const key = name.toLowerCase();
    if (!unique.has(key)) {
      unique.set(key, { handle: payee.handle, name });
    }
  }

  // Abbreviations (PAY.szAls) in `hpay` order, so the lowest handle keeps a
  // code two payees share. Two Money payees with one name become one Monize
  // payee and pool their codes.
  const ordered = payees
    .filter(
      (payee): payee is MnyPayee & { handle: number; abbreviation: string } =>
        payee.handle !== null &&
        payee.abbreviation !== null &&
        nameByHandle.has(payee.handle),
    )
    .sort((a, b) => a.handle - b.handle);
  const claimedBy = new Map<string, string>();
  for (const payee of ordered) {
    const name = payee.name.trim();
    const key = name.toLowerCase();
    // Stored as a form would store it (split on commas, angle brackets
    // stripped), so the writer checks holders for the spelling it writes.
    for (const code of normalizePayeeAbbreviations([
      payee.abbreviation,
    ]) as string[]) {
      if (code.length > ABBREVIATION_MAX_LENGTH) {
        warnings.push({
          code: "payeeAbbreviationTooLong",
          subject: name,
          detail: `szAls=${code.slice(0, 40)}`,
        });
        continue;
      }
      const folded = code.toLowerCase();
      const owner = claimedBy.get(folded);
      if (owner === key) continue;
      if (owner !== undefined) {
        warnings.push({
          code: "duplicatePayeeAbbreviation",
          subject: name,
          detail: `szAls=${code}, kept on ${unique.get(owner)?.name ?? owner}`,
        });
        continue;
      }
      const codes = codesByKey.get(key) ?? [];
      if (codes.length >= PAYEE_ABBREVIATIONS_MAX) {
        warnings.push({
          code: "payeeAbbreviationLimit",
          subject: name,
          detail: `szAls=${code}`,
        });
        continue;
      }
      claimedBy.set(folded, key);
      codes.push(code);
      codesByKey.set(key, codes);
    }
  }

  return {
    payees: [...unique.entries()].map(([key, payee]) => {
      const abbreviations = codesByKey.get(key);
      return abbreviations ? { ...payee, abbreviations } : payee;
    }),
    nameByHandle,
    skipped,
    warnings,
  };
}

/**
 * Brokerage account key -> the cash sleeve `mapAccounts` paired it with.
 *
 * Both the transaction mapper and the investment mapper need this: one to route
 * a transfer's investment side into the sleeve, the other to put a trade's cash
 * leg there. Deriving it in one place keeps the two from disagreeing about
 * where a brokerage's cash lives.
 */
export function cashKeyByAccountKey(
  accounts: MappedAccounts,
): ReadonlyMap<string, string> {
  const byKey = new Map<string, string>();
  for (const account of accounts.accounts) {
    if (
      account.accountSubType === AccountSubType.INVESTMENT_BROKERAGE &&
      account.linkedKey
    ) {
      byKey.set(account.key, account.linkedKey);
    }
  }
  return byKey;
}
