/**
 * Microsoft Money's built-in category groups (`CAT.lConcept`), for the `.mny`
 * import (`docs/future-plans/category-tax-groups.md` sections 10.1 and 10.2).
 *
 * A `.mny` file stores only the group id; the names are a string table in
 * Money's `obres.dll`. This table was GENERATED once from the Money Plus
 * install (`MNYCoreFiles/obres.dll`): a run of records, each a u32
 * little-endian length (the 4 header bytes included) and latin-1 text
 * `Name*a*b*c`, starting at "Medical/Dental Expenses"; an empty record marks an
 * unused id. Record *i* is expense group *i* for 0-37 (empty at 5, 16 and 23).
 * Income group 32768+k is record 38+k for k of 0-2 and record 39+k for k of 4
 * and above: one record, Mid-Term or Long-Term Cap Gains, has no id of its own.
 * The middle number `b` is the group's default Mark as, in `CAT.lType` codes
 * (0 Necessary, 1 Discretionary, 2 Regular income, 3 Irregular income).
 *
 * Records after Tax-Exempt Income ("Invalid Concept", "Unassigned",
 * "IRA/401(k) Contribution", the German Datev groups, "Alimony Received") are
 * left out: no measured file uses an id for them, and the index arithmetic
 * above stops being evidence past the last id seen (32782).
 *
 * -1 and -2 mean "no group" (`MONEY_NO_GROUP_IDS`).
 *
 * Names are Money's English source text. The import shows them in the
 * importing user's language through the backend catalogue
 * (`categories.moneyGroups.g<id>` in `src/i18n/locales/<lang>/categories.json`);
 * `money-category-groups.spec.ts` fails if the English catalogue and this table
 * drift apart.
 */

/** `[id, English name, default Mark as]`. */
type GroupRow = readonly [id: number, name: string, defaultMark: number];

const GROUP_ROWS: readonly GroupRow[] = [
  [0, "Medical/Dental Expenses", 0],
  [1, "Real Estate Taxes", 0],
  [2, "State Tax Payments", 0],
  [3, "Other Tax Payments", 0],
  [4, "Federal Taxes", 0],
  [6, "Medicare Taxes", 0],
  [7, "Social Security Taxes", 0],
  [8, "Deductible Interest", 1],
  [9, "Mortgage Interest", 0],
  [10, "Charitable Donations", 1],
  [11, "Non-Reimb. Job Exp.", 0],
  [12, "Alimony Payments", 0],
  [13, "Cable Bill", 0],
  [14, "Gas & Electric Bill", 0],
  [15, "Garbage/Recycle Bill", 0],
  [17, "Rent Bill", 0],
  [18, "Telephone Bill", 0],
  [19, "Water & Sewer Bill", 0],
  [20, "Automobile Insurance", 0],
  [21, "Life Insurance", 0],
  [22, "Home/Rent Insurance", 0],
  [24, "Childcare Expenses", 0],
  [25, "Other Expense", 1],
  [26, "Automobile Expenses", 0],
  [27, "Bank Charges", 1],
  [28, "Cash Withdrawal", 1],
  [29, "Clothing Expenses", 0],
  [30, "Dining Out", 1],
  [31, "Education", 0],
  [32, "Entertainment", 1],
  [33, "Grocery Costs", 0],
  [34, "Household Expenses", 0],
  [35, "Other Bills", 0],
  [36, "Other Interest", 0],
  [37, "Reimbursed Job Exp.", 0],
  [32768, "Salary Income", 2],
  [32769, "Interest & Dividends", 3],
  [32770, "Short-Term Cap Gains", 3],
  // ASSUMPTION (plan section 13 Q6): no measured file settles whether 32771 is
  // Mid-Term or Long-Term Cap Gains (money2002.mny has it on Investment
  // Income : Capital Gains, which does not say); Long-Term is the default.
  [32771, "Long-Term Cap Gains", 3],
  [32772, "State/Local Tax Refund", 3],
  [32773, "Child Support Received", 2],
  [32774, "IRA/Pension Income", 2],
  [32775, "Rental Income", 2],
  [32776, "Unemployment Income", 3],
  [32777, "Social Security Income", 2],
  [32778, "Other Income", 3],
  [32779, "Employer Matching", 2],
  [32780, "Gifts Received", 3],
  [32781, "Periodic Income", 3],
  [32782, "Tax-Exempt Income", 3],
];

/** `lConcept` values that mean the category is in no group. */
export const MONEY_NO_GROUP_IDS: readonly number[] = [-1, -2];

export interface MoneyCategoryGroup {
  /** `CAT.lConcept`. */
  readonly id: number;
  /** Money's English name; translate through `moneyCategoryGroupName`. */
  readonly name: string;
  /** Money's default Mark as for the group, as a `CAT.lType` code. */
  readonly defaultMark: number;
}

const GROUPS: ReadonlyMap<number, MoneyCategoryGroup> = new Map(
  GROUP_ROWS.map(([id, name, defaultMark]) => [id, { id, name, defaultMark }]),
);

/** Every known group, expense ids first. */
export function moneyCategoryGroups(): MoneyCategoryGroup[] {
  return [...GROUPS.values()];
}

/** The group with this `lConcept`, or undefined for no group or an unknown id. */
export function moneyCategoryGroup(id: number): MoneyCategoryGroup | undefined {
  return GROUPS.get(id);
}

/** Whether `lConcept` says the category has no group. */
export function isMoneyNoGroup(id: number): boolean {
  return MONEY_NO_GROUP_IDS.includes(id);
}

/** The backend catalogue key for a group's name. */
export function moneyCategoryGroupNameKey(id: number): string {
  return `categories.moneyGroups.g${id}`;
}

/**
 * Looks a catalogue key up in some language, returning `fallback` (the English
 * source, already interpolated) when the catalogue has no entry. A writer
 * passes `(key, fallback, args) => translateInLocale(i18n, lang, key,
 * fallback, args)`.
 */
export type MoneyTextTranslator = (
  key: string,
  fallback: string,
  args?: Record<string, unknown>,
) => string;

/**
 * The English source text, for callers with no language to translate into.
 * `fallback` arrives already interpolated.
 */
export const ENGLISH_SOURCE: MoneyTextTranslator = (_key, fallback) => fallback;

/**
 * A group's name in the importing user's language, or null when `id` is no
 * group or not a known one.
 */
export function moneyCategoryGroupName(
  id: number,
  translate: MoneyTextTranslator = ENGLISH_SOURCE,
): string | null {
  const group = GROUPS.get(id);
  return group ? translate(moneyCategoryGroupNameKey(id), group.name) : null;
}
