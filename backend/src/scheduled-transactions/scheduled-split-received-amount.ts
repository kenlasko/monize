import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { loadCurrencyPlaces } from "../common/currency-places.util";
import { tr } from "../i18n/translate";
import { statedSplitTransferCounterpart } from "../transactions/split-transfer-stated-amount";

/** The part of a scheduled split line a received amount is decided from. */
export interface ReceivedAmountLine {
  transferAccountId?: string | null;
  investment?: unknown;
  amount: number | string;
  /** What the line says arrives, unsigned, in the target's currency. */
  transferTargetAmount?: number | string | null;
  /** The currency pair the figure was stated for; absent means unknown. */
  transferTargetFromCurrency?: string | null;
  transferTargetToCurrency?: string | null;
}

const isStated = (value: unknown): value is number | string =>
  value !== undefined && value !== null;

/**
 * The received amount that APPLIES to a stored line for the pair its accounts
 * have now, or `null` (INV-SCHEDSPLITFX-002).
 *
 * A stored figure belongs to the pair it was stated for. Once the schedule's
 * account or the line's target is in another currency the figure describes a
 * conversion nobody asked for, so it is ignored and the line converts at the
 * market rate; a figure with no recorded pair is unknown and never trusted, as
 * an investment line's unprovenanced rate is not.
 */
export function applicableReceivedAmount(
  line: ReceivedAmountLine,
  fromCurrency: string | null | undefined,
  toCurrency: string | null | undefined,
): number | null {
  if (!line.transferAccountId || !isStated(line.transferTargetAmount)) {
    return null;
  }
  if (!fromCurrency || !toCurrency || fromCurrency === toCurrency) return null;
  if (
    line.transferTargetFromCurrency !== fromCurrency ||
    line.transferTargetToCurrency !== toCurrency
  ) {
    return null;
  }
  const received = Number(line.transferTargetAmount);
  return Number.isFinite(received) ? received : null;
}

/** The currency of the schedule's account and of each of the named accounts. */
export async function loadReceivedAmountCurrencies(
  m: EntityManager,
  scheduledTransactionId: string,
  transferAccountIds: readonly string[],
): Promise<{ source: string | null; targets: ReadonlyMap<string, string> }> {
  const sourceRows: Array<{ currency_code: string }> = await m.query(
    `SELECT a.currency_code
     FROM scheduled_transactions st
     JOIN accounts a ON a.id = st.account_id
     WHERE st.id = $1`,
    [scheduledTransactionId],
  );
  const targetRows: Array<{ id: string; currency_code: string }> =
    transferAccountIds.length > 0
      ? await m.query(
          `SELECT a.id, a.currency_code
           FROM accounts a
           JOIN scheduled_transactions st
             ON st.id = $2 AND st.user_id = a.user_id
           WHERE a.id = ANY($1::uuid[])
           ORDER BY a.id`,
          [[...transferAccountIds], scheduledTransactionId],
        )
      : [];
  return {
    source: sourceRows[0]?.currency_code ?? null,
    targets: new Map(
      targetRows.map((row) => [row.id.toLowerCase(), row.currency_code]),
    ),
  };
}

/**
 * The override lines as they are stored: each cross-currency transfer line's
 * stated received amount beside the pair it was stated for, derived here from
 * the two accounts and never taken from the request.
 *
 * A line a posting would refuse is refused now, by the posting's own rules
 * (`statedSplitTransferCounterpart`, INV-SPLITFX-001): a figure on a line that
 * is not a transfer, one finer than the target currency, a same-currency
 * figure that differs from the line, zero on one side only. A same-currency
 * line that restates its own amount stores no figure: it has none of its own.
 *
 * Runs inside the override's write transaction, after its transfer accounts
 * are locked, so the pair is the one the accounts have as the row is written.
 */
export async function stampOverrideReceivedAmounts<
  T extends ReceivedAmountLine,
>(
  m: EntityManager,
  scheduledTransactionId: string,
  splits: readonly T[] | null,
): Promise<T[] | null> {
  if (!splits) return null;
  const clear = (line: T): T => {
    const {
      transferTargetAmount: _amount,
      transferTargetFromCurrency: _from,
      transferTargetToCurrency: _to,
      ...rest
    } = line;
    return rest as T;
  };
  if (!splits.some((line) => isStated(line.transferTargetAmount))) {
    return splits.map(clear);
  }
  for (const line of splits) {
    if (!isStated(line.transferTargetAmount)) continue;
    if (!line.transferAccountId || line.investment) {
      throw new BadRequestException(
        tr(
          "errors.transactions.splitTransferTargetAmountRequiresTransfer",
          "Only a transfer split can carry a received amount",
        ),
      );
    }
  }
  const currencies = await loadReceivedAmountCurrencies(
    m,
    scheduledTransactionId,
    [
      ...new Set(
        splits
          .filter((line) => isStated(line.transferTargetAmount))
          .map((line) => line.transferAccountId!.toLowerCase()),
      ),
    ],
  );
  const places = await loadCurrencyPlaces(m, [
    currencies.source,
    ...currencies.targets.values(),
  ]);
  return splits.map((line) => {
    const target = line.transferAccountId
      ? currencies.targets.get(line.transferAccountId.toLowerCase())
      : undefined;
    if (!isStated(line.transferTargetAmount) || !currencies.source || !target) {
      return clear(line);
    }
    statedSplitTransferCounterpart(
      Number(line.amount),
      currencies.source,
      target,
      Number(line.transferTargetAmount),
      places,
    );
    if (currencies.source === target) return clear(line);
    return {
      ...line,
      transferTargetAmount: Number(line.transferTargetAmount),
      transferTargetFromCurrency: currencies.source,
      transferTargetToCurrency: target,
    };
  });
}
