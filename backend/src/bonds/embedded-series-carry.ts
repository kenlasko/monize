import {
  isRecordedPrice,
  type RecordedPrice,
} from "../securities/trade-price-currency.util";
import { EntityManager } from "typeorm";
import { InvestmentChargeKind } from "../securities/entities/investment-transaction-charge.entity";
import type { StoredChargeLine } from "../securities/investment-charges.util";

/**
 * The bond series of the investment rows embedded in a split parent, read
 * before an edit of the parent tears them down and recreates them
 * (`TransactionSplitService.updateSplits`, `TransactionsService.update`).
 *
 * A recreated row is a new row, but not a new decision: when the incoming split
 * does not name a series, the row that is the same split keeps the series (or the
 * NULL) its predecessor had, so a parent-only edit never asks for a series, and
 * never re-infers one, for a row it did not change (INV-BOND-007).
 *
 * The rule, as far as the schema allows. A split stores no position among its
 * parent's splits, so "the same split" is matched on what the row is: the same
 * security, action, quantity and date (the parent's), consumed first come first
 * served in ascending id order, so rows that look alike are paired
 * deterministically and each predecessor is used once. A row with no match (a new
 * split, or one whose security, action, quantity or date changed) is a new
 * decision and is resolved like any write. A series the incoming split names
 * wins; the carried one is only the default.
 *
 * The same predecessor hands on its charge lines, its commission and its income
 * category (`docs/specs/investment-charges.md` section 7.2). A split line
 * states only one `commission`, so the recreated row resolves it against the
 * lines its predecessor held, as an edit of a free-standing row does: resent
 * unchanged, the lines go back as they were, kind, category, memo and review
 * marker included, instead of collapsing into one new fee line.
 *
 * The lines follow a looser rule than the series (`takeCarriedCharges`). A new
 * date or a new quantity makes the series a new decision, because a series is
 * a fact about that purchase; it does not make the row's fees and taxes
 * somebody else's. A recreated row with no strict predecessor therefore takes
 * the lines of the first remaining row of the same security and action. Only a
 * change of the security or the action leaves them behind.
 */
export interface EmbeddedSeriesCarry {
  /**
   * The brokerage account the row sat in. Lines of one split may trade in
   * different ones, so two alike in every other way are paired by it first;
   * a line moved to another account still continues its row.
   */
  readonly accountId?: string | null;
  readonly securityId: string | null;
  readonly action: string;
  readonly quantity: number;
  /** YYYY-MM-DD. */
  readonly transactionDate: string;
  readonly bondInstrumentId: string | null;
  /** The row's stored commission: the sum of `charges` (INV-CHARGE-001). */
  readonly commission: number;
  readonly incomeCategoryId: string | null;
  /** The row's charge lines, in line order. */
  readonly charges: readonly StoredChargeLine[];
  /** What the row's price was entered in, kept while it is not changed. */
  readonly recordedPrice?: RecordedPrice;
}

/**
 * The parent's embedded investment rows with their stored series, in ascending
 * id order. Reads only; call it BEFORE the rows are removed.
 */
export async function readEmbeddedSeriesCarry(
  m: EntityManager,
  userId: string,
  parentTransactionId: string,
): Promise<EmbeddedSeriesCarry[]> {
  const rows: Array<{
    id: string;
    account_id: string;
    security_id: string | null;
    action: string;
    quantity: string | null;
    tx_date: string;
    bond_instrument_id: string | null;
    commission: string | null;
    income_category_id: string | null;
    price: string | null;
    recorded_price_currency: string | null;
  }> = await m.query(
    // includes VOID: a record read -- a VOID parent's embedded rows are rebuilt
    // VOID with the parent, and keep their series too.
    `SELECT it.id,
            it.account_id,
            it.security_id,
            it.action::text AS action,
            it.quantity::text AS quantity,
            TO_CHAR(it.transaction_date, 'YYYY-MM-DD') AS tx_date,
            it.bond_instrument_id,
            it.commission::text AS commission,
            it.income_category_id,
            it.price::text AS price,
            it.recorded_price_currency
       FROM investment_transactions it
       JOIN transaction_splits ts ON ts.id = it.transaction_split_id
      WHERE ts.transaction_id = $1 AND it.user_id = $2
      ORDER BY it.id`,
    [parentTransactionId, userId],
  );
  const chargesByRow = new Map<string, StoredChargeLine[]>();
  if (rows.length > 0) {
    const lines: Array<{
      investment_transaction_id: string;
      kind: string;
      amount: string;
      category_id: string | null;
      memo: string | null;
      needs_review: boolean;
      category_name: string | null;
    }> = await m.query(
      `SELECT c.investment_transaction_id,
              c.kind,
              c.amount::text AS amount,
              c.category_id,
              c.memo,
              c.needs_review,
              cat.name AS category_name
         FROM investment_transaction_charges c
         LEFT JOIN categories cat ON cat.id = c.category_id
        WHERE c.investment_transaction_id = ANY($1::uuid[]) AND c.user_id = $2
        ORDER BY c.sort_order, c.created_at, c.id`,
      [rows.map((r) => r.id), userId],
    );
    for (const line of lines) {
      const list = chargesByRow.get(line.investment_transaction_id) ?? [];
      list.push({
        kind:
          line.kind === InvestmentChargeKind.TAX
            ? InvestmentChargeKind.TAX
            : InvestmentChargeKind.FEE,
        amount: Number(line.amount),
        categoryId: line.category_id,
        memo: line.memo,
        needsReview: line.needs_review,
        categoryName: line.category_name,
      });
      chargesByRow.set(line.investment_transaction_id, list);
    }
  }
  return rows.map((r) => ({
    accountId: r.account_id,
    securityId: r.security_id,
    action: r.action,
    quantity: Number(r.quantity ?? 0),
    transactionDate: r.tx_date,
    bondInstrumentId: r.bond_instrument_id,
    commission: Number(r.commission ?? 0),
    incomeCategoryId: r.income_category_id ?? null,
    charges: chargesByRow.get(r.id) ?? [],
    recordedPrice: {
      securityId: r.security_id,
      price: r.price,
      recordedPriceCurrency: r.recorded_price_currency ?? null,
    },
  }));
}

/**
 * Removes and returns the predecessor of an incoming embedded row from `pool`,
 * or null when none matches (see the rule above). Mutates `pool`, which the
 * caller owns for one rebuild.
 */
export function takeCarriedSeries(
  pool: EmbeddedSeriesCarry[],
  incoming: {
    readonly securityId?: string | null;
    readonly action: string;
    readonly quantity?: number | null;
    readonly transactionDate: string;
  },
): EmbeddedSeriesCarry | null {
  const index = pool.findIndex(
    (c) =>
      (c.securityId ?? null) === (incoming.securityId ?? null) &&
      c.action === incoming.action &&
      c.quantity === Number(incoming.quantity ?? 0) &&
      c.transactionDate === incoming.transactionDate.slice(0, 10),
  );
  return index < 0 ? null : pool.splice(index, 1)[0];
}

/**
 * Removes and returns the predecessor an incoming embedded row takes its
 * charge lines and income category from, when `takeCarriedSeries` found none:
 * the first remaining row of the same security and action. Call it only after
 * every incoming row has had its strict match, so a row whose date or quantity
 * changed never takes the predecessor of one that did not change. Mutates
 * `pool`.
 */
export function takeCarriedCharges(
  pool: EmbeddedSeriesCarry[],
  incoming: {
    readonly securityId?: string | null;
    readonly action: string;
  },
): EmbeddedSeriesCarry | null {
  const index = pool.findIndex(
    (c) =>
      (c.securityId ?? null) === (incoming.securityId ?? null) &&
      c.action === incoming.action,
  );
  return index < 0 ? null : pool.splice(index, 1)[0];
}

/** What an incoming embedded line is matched to its predecessor on. */
export interface IncomingEmbeddedLine {
  readonly accountId: string;
  readonly securityId?: string | null;
  readonly action: string;
  readonly quantity?: number | null;
  readonly price?: number | null;
  readonly transactionDate: string;
}

/**
 * Each incoming line's predecessor, in line order, decided for every line
 * before any row is written: the strict match first, then, for a line left
 * without one, the looser match its charge lines follow. Each of the two asks
 * for a row in the line's own account before one in another, over all the
 * lines, so a line moved to another brokerage never takes the row of a line
 * that stayed. `carried` is not changed.
 *
 * `priceCurrencies` is paired apart, always by the price itself: two lines
 * alike in all the rest differ in it, and a line keeps the currency its
 * unchanged price was entered in whatever else about it the edit changed. Of
 * several at one price it takes its own predecessor, then the row of the same
 * action and quantity, then any.
 */
export function matchCarriedRows(
  carried: readonly EmbeddedSeriesCarry[],
  lines: readonly IncomingEmbeddedLine[],
): {
  readonly series: (EmbeddedSeriesCarry | null)[];
  readonly charges: (EmbeddedSeriesCarry | null)[];
  readonly priceCurrencies: (string | null)[];
} {
  const pool = [...carried];
  const inAccount = (line: IncomingEmbeddedLine) =>
    pool.filter((row) => row.accountId === line.accountId);
  const take = (
    candidates: EmbeddedSeriesCarry[],
    find: (rows: EmbeddedSeriesCarry[]) => EmbeddedSeriesCarry | null,
  ): EmbeddedSeriesCarry | null => {
    const row = find(candidates);
    if (row) pool.splice(pool.indexOf(row), 1);
    return row;
  };
  const strictHere = lines.map((line) =>
    take(inAccount(line), (rows) => takeCarriedSeries(rows, line)),
  );
  const series = lines.map(
    (line, i) =>
      strictHere[i] ?? take([...pool], (rows) => takeCarriedSeries(rows, line)),
  );
  const chargesHere = lines.map((line, i) =>
    series[i]
      ? null
      : take(inAccount(line), (rows) => takeCarriedCharges(rows, line)),
  );
  const charges = lines.map((line, i) =>
    series[i]
      ? null
      : (chargesHere[i] ??
        take([...pool], (rows) => takeCarriedCharges(rows, line))),
  );
  const priced = [...carried];
  const takePriced = (
    line: IncomingEmbeddedLine,
    accepts: (row: EmbeddedSeriesCarry) => boolean,
  ): RecordedPrice | null => {
    const index = priced.findIndex(
      (row) =>
        row.recordedPrice !== undefined &&
        isRecordedPrice(row.recordedPrice, line) &&
        accepts(row),
    );
    return index < 0 ? null : priced.splice(index, 1)[0].recordedPrice!;
  };
  const ownPrice = lines.map((line, i) =>
    takePriced(line, (row) => row === (series[i] ?? charges[i])),
  );
  const alikePrice = lines.map(
    (line, i) =>
      ownPrice[i] ??
      takePriced(
        line,
        (row) =>
          row.action === line.action &&
          row.quantity === Number(line.quantity ?? 0),
      ),
  );
  const priceCurrencies = lines.map(
    (line, i) =>
      (alikePrice[i] ?? takePriced(line, () => true))?.recordedPriceCurrency ??
      null,
  );
  return { series, charges, priceCurrencies };
}
