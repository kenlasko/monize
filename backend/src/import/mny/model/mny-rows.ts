/**
 * Typed rows read out of a Money file.
 *
 * Field names are descriptive; the Money column each one comes from is named
 * in its comment, so this file doubles as the translation table between the
 * format reference (which speaks `hacct`, `grftt`, `lHpay`) and the mappers.
 * Only the columns the import actually needs appear here -- `ACCT` alone has
 * 124 of them.
 *
 * Handles are `number | null`: Money writes null, 0 or -1 for "no reference"
 * depending on the release. Dates are `YYYY-MM-DD` strings or null, matching
 * the repository's DATE convention. Amounts are numbers already rounded to
 * four decimal places.
 */

/** `DHD` -- one row of file-wide defaults. */
export interface MnyFileDefaults {
  /** `hcrncDef`: the file's base currency. GBP in money2002, USD in money2008. */
  readonly defaultCurrency: number | null;
  /** `hcrncCur`: currency of the active view. Null in every sample file. */
  readonly displayCurrency: number | null;
  /** `lcid`: Windows locale the file was created under. */
  readonly localeId: number;
}

/** `CRNC` -- currencies, including the pseudo-entries Money uses internally. */
export interface MnyCurrency {
  /** `hcrnc` */
  readonly handle: number | null;
  /** `szIsoCode`, e.g. "GBP". */
  readonly isoCode: string;
  /** `szName`, e.g. "British pound". */
  readonly name: string;
  /** `szSymbol`, e.g. "/GBPUS". Money's quote symbol, not a display symbol. */
  readonly quoteSymbol: string;
  /** `fHidden`. Absent before Money Plus, where it reads false. */
  readonly hidden: boolean;
}

/** `CRNC_EXCHG` -- exchange rates, current and historical. */
export interface MnyExchangeRate {
  /** `hcrncFrom` */
  readonly fromCurrency: number | null;
  /** `hcrncTo` */
  readonly toCurrency: number | null;
  /** `rate` */
  readonly rate: number;
  /** `dt` */
  readonly date: string | null;
  /** `fHist`: true for a historical point, false for the live rate. */
  readonly historical: boolean;
}

/** `ACCT` -- accounts of every kind, including closed ones. */
export interface MnyAccount {
  /** `hacct` */
  readonly handle: number | null;
  /** `at`: 0 bank, 1 credit card, 2 cash, 3 asset, 4 loan, 5 investment, 6 mortgage. */
  readonly type: number;
  /** `szFull` */
  readonly name: string;
  /** `hacctRel`: the paired cash/brokerage account of an investment account. */
  readonly relatedAccount: number | null;
  /** `hcrnc` */
  readonly currency: number | null;
  /** `amtOpen` */
  readonly openingBalance: number;
  /** `amtLimit`: credit limit, for card and line-of-credit accounts. */
  readonly creditLimit: number;
  /** `dtOpen` */
  readonly openedOn: string | null;
  /** `dtClose` */
  readonly closedOn: string | null;
  /** `fClosed`. The only closure signal -- account names are not one. */
  readonly closed: boolean;
  /** `fFavorite` */
  readonly favourite: boolean;
  /**
   * `fWatch`: Money's built-in "Investments to Watch" account. It tracks
   * quotes, never money, so Monize imports it excluded from net worth.
   */
  readonly watch: boolean;
  /** `mComment` */
  readonly comment: string | null;
}

/** `PAY` -- payees. */
export interface MnyPayee {
  /** `hpay` */
  readonly handle: number | null;
  /** `szFull` */
  readonly name: string;
  /** `fHidden` */
  readonly hidden: boolean;
  /** `szAls`: the abbreviation, or null when blank or absent. */
  readonly abbreviation: string | null;
}

/**
 * `CT` -- the category "types": one row per tree the `CAT` table holds. Row
 * `hct` 0 is the ordinary category tree; every other row is a user-defined
 * classification (Money's "Classification 1" / "Classification 2"), named by
 * the user (`szFull`), whose items also live in `CAT` with that `hct`.
 */
export interface MnyClassification {
  /** `hct`. 0 is the category tree itself, never a classification. */
  readonly handle: number | null;
  /** `szFull`: the name the user gave the classification, e.g. "Properties". */
  readonly name: string;
}

/**
 * `CAT` -- the category tree, and the items of every classification. Which
 * tree a row belongs to is `classification` (`hct`); only rows of the category
 * tree (`hct` 0) are categories.
 */
export interface MnyCategory {
  /** `hcat` */
  readonly handle: number | null;
  /** `szFull` */
  readonly name: string;
  /**
   * `hcatParent`: null for the two category roots, INCOME and EXPENSE, and for
   * a classification's top-level items.
   */
  readonly parent: number | null;
  /**
   * `nLevel`: 0 for the category roots and for a classification's top-level
   * items. Sort by this so parents precede children.
   */
  readonly level: number;
  /**
   * `hct`: the `CT` row this item belongs to. 0 is the category tree; any other
   * value names a classification, and the row is one of its items.
   */
  readonly classification: number;
  /**
   * `lType`: Money's "Mark as" -- 0 Necessary, 1 Discretionary, 2 Regular
   * income, 3 Irregular income, -1 on the roots. Also the category's own
   * income/expense signal (`isIncomeCategoryType`), which the tree can overrule.
   */
  readonly categoryType: number;
  /** `fTax`: Include on Tax Reports. A tax line can be set with it off (`TXSRC`). */
  readonly taxRelated: boolean;
  /**
   * `lConcept`: the category group id (`model/money-category-groups.ts`). -1
   * and -2 mean no group; -1 when the column is absent.
   */
  readonly concept: number;
  /** `szAls`: the abbreviation, or null when blank. */
  readonly abbreviation: string | null;
  /** `mComment`: the comment, or null when blank. */
  readonly comment: string | null;
}

/**
 * `TXSRC` -- what a tax line is attached to. Only `sourceType` 1 rows link a
 * category (`sourceHandle` is then a `CAT.hcat`); the measured files also hold
 * `srct` 3 rows (money2001, money2008: nine each), whose `lHsrc` is neither a
 * category nor an account, and those are not read as category links. Absent
 * from Money 99 files.
 */
export interface MnyTaxSource {
  /** `htxsrc` */
  readonly handle: number | null;
  /** `srct`: 1 for a category. */
  readonly sourceType: number;
  /** `lHsrc`: a `CAT.hcat` when `sourceType` is 1. */
  readonly sourceHandle: number | null;
  /** `txn`: the tax-line refnum, in the edition's numbering (`money-tax-lines.ts`). */
  readonly refnum: number;
  /** `txcpy`: which copy of the form (1, the default, in every measured row). */
  readonly copy: number;
  /** `txpd`: unmeasured; -1 in every row seen. Read so the inspect harness can show it. */
  readonly txpd: number;
}

/** `SEC` -- securities. `sct` 4 rows are currency pseudo-securities. */
export interface MnySecurity {
  /** `hsec` */
  readonly handle: number | null;
  /** `szSymbol` */
  readonly symbol: string;
  /** `szFull` */
  readonly name: string;
  /** `sct`: security type. 4 is a currency, 7 an index. */
  readonly securityType: number;
  /** `hcrnc` */
  readonly currency: number | null;
  /** `fHidden` */
  readonly hidden: boolean;
  /**
   * `hsecLink`: the security this one is linked to. An employee stock option
   * grant names the company stock it is on (the maintainer's Money Plus file,
   * 2026-12-20), and a traded option names its underlying (the options
   * sample); null for every other security measured.
   */
  readonly link: number | null;
  /**
   * `dPriceStrike`: a traded option's strike, per unit; 0 when the column is
   * empty. Absent before Money Plus (`OPTION_TERM_FIELDS`).
   */
  readonly strikePrice: number;
  /** `fCall`: true on a call; absent (false) on a put. */
  readonly call: boolean;
  /** `dtExpire`: a traded option's expiry; null when Money stores none. */
  readonly expirationDate: string | null;
}

/**
 * `SEC_SPLIT` -- stock splits. The table carries no security handle: rows are
 * reached through `MnySecurityPrice.split`.
 */
export interface MnySecuritySplit {
  /** `hss` */
  readonly handle: number | null;
  /** `cshrPre`: shares before the split. */
  readonly sharesBefore: number;
  /** `cshrPost`: shares after the split. */
  readonly sharesAfter: number;
  /** `dtRecord` */
  readonly recordDate: string | null;
  /** `dPriceSplit` */
  readonly price: number;
}

/** `SP` -- security price history. */
export interface MnySecurityPrice {
  /** `hsp` */
  readonly handle: number | null;
  /** `hsec` */
  readonly security: number | null;
  /** `dt` */
  readonly date: string | null;
  /** `dPrice` */
  readonly price: number;
  /** `hss`: the `SEC_SPLIT` row this price belongs to, when any. */
  readonly split: number | null;
}

/** `TRN` -- every transaction, including split children and bill templates. */
export interface MnyTransaction {
  /** `htrn` */
  readonly handle: number | null;
  /** `hacct` */
  readonly account: number | null;
  /** `hacctLink`: the counterpart account of a transfer. */
  readonly linkedAccount: number | null;
  /** `lHpay` in Money Plus, `hpay` before it. */
  readonly payee: number | null;
  /** `hcat` */
  readonly category: number | null;
  /** `hsec` */
  readonly security: number | null;
  /** `dt` */
  readonly date: string | null;
  /** `amt`, in the account's currency. */
  readonly amount: number;
  /** `cs`: 0 unreconciled, 1 cleared, 2 reconciled. */
  readonly clearedStatus: number;
  /** `grftt`: flag word. 0x100 voided, 0x80 a loan/mortgage row. See `MNY_TRANSACTION_FLAG`. */
  readonly flags: number;
  /** `act`: investment action code. See section 8.4 of the design. */
  readonly action: number;
  /**
   * `frq`: -1 on a real posting. Anything else marks a recurrence template,
   * which is the whole phantom-row rule -- auto-entered rows are real.
   */
  readonly frequency: number;
  /** `szId`: cheque or reference number. */
  readonly reference: string | null;
  /** `mMemo` */
  readonly memo: string | null;
  /** `hbillHead`: the bill series this row was posted from. Money 2002+. */
  readonly billSeries: number | null;
  /**
   * `lHcls1`: the `CAT.hcat` of the classification-1 item this row carries, or
   * null (Money writes -1 for none). Classifications become Monize tags.
   */
  readonly classification1: number | null;
  /** `lHcls2`: the classification-2 item, as `classification1`. */
  readonly classification2: number | null;
  /**
   * `dRateToBase`: base currency for one unit of the account's, as recorded on
   * this row. 0 when the row records none. Money 2002+.
   */
  readonly rateToBase: number;
}

/** `TRN_SPLIT` -- which transactions are children of which. */
export interface MnyTransactionSplit {
  /** `htrn`: the child transaction. */
  readonly child: number | null;
  /** `htrnParent`: the transaction the child belongs to. */
  readonly parent: number | null;
  /** `iSplit`: position within the parent. */
  readonly position: number;
}

/** `TRN_XFER` -- authoritative transfer pairs. No name matching needed. */
export interface MnyTransfer {
  /** `htrnFrom` */
  readonly from: number | null;
  /** `htrnLink` */
  readonly to: number | null;
}

/**
 * `TRN_INV` -- the investment detail of a transaction. Dividends (`act` 4)
 * have no row here at all; their amount lives on the `TRN` row.
 */
export interface MnyInvestmentDetail {
  /** `htrn` */
  readonly transaction: number | null;
  /** `dPrice` */
  readonly price: number;
  /** `qty`: always positive. Direction comes from `act`, never from a sign. */
  readonly quantity: number;
  /** `amtCmn`: commission. */
  readonly commission: number;
  /** `amtInt`: accrued interest. */
  readonly interest: number;
}

/** `LOT` -- open and closed tax lots, the authoritative holdings source. */
export interface MnyLot {
  /** `hlot` */
  readonly handle: number | null;
  /** `hacct` */
  readonly account: number | null;
  /** `hsec` */
  readonly security: number | null;
  /** `qty` */
  readonly quantity: number;
  /** `htrnBuy`: null while a short sale's lot is still open. */
  readonly buyTransaction: number | null;
  /** `htrnSell`: null while a bought lot is still open. */
  readonly sellTransaction: number | null;
  /** `dtBuy` */
  readonly boughtOn: string | null;
  /** `dtSell` */
  readonly soldOn: string | null;
}

/** `BILL` -- scheduled bills and deposits. Absent before Money 2002. */
export interface MnyBill {
  /** `hbill` */
  readonly handle: number | null;
  /** `st`: series status. Active semantics pinned by task M0.6. */
  readonly status: number;
  /**
   * `frq`: the unit the recurrence is counted in -- 0 once, 1 daily, 2 weekly,
   * 3 monthly, 4 quarterly, 5 yearly (`MNY_FREQUENCY`). The cadence is this
   * paired with `occurrencesPerUnit`, never `frq` alone.
   */
  readonly frequency: number;
  /**
   * `cFrqInst`: how many times the bill falls due per one `frequency` unit --
   * a rate, so 2 on a monthly unit is twice a month and 0.5 is every other
   * month. Fractional in real files; never an interval multiplier.
   */
  readonly occurrencesPerUnit: number;
  /** `dt`: next due date. */
  readonly nextDue: string | null;
  /** `lHtrn`: the template `TRN` row this bill posts from. */
  readonly templateTransaction: number | null;
  /** `hbillHead`: the series a row belongs to; the dedupe key. */
  readonly series: number | null;
  /** `iinst`: instance number within the series; -1 when the row has none. */
  readonly instance: number;
  /** `dtMax`: last date the series runs to, when bounded. */
  readonly endsOn: string | null;
  /**
   * `cInstMax`: number of instances the series runs for, when bounded. Money
   * writes -1 for a series with no limit; a file without the column reads 0.
   */
  readonly maxInstances: number;
  /**
   * `iinstNextUnpaid`: the zero-based instance the series will post next, so
   * also how many of its instances have been paid. A bounded series whose
   * count has reached `maxInstances` is finished and Money no longer shows it
   * (issue #3080). -1 when the file does not say.
   */
  readonly nextUnpaidInstance: number;
}
