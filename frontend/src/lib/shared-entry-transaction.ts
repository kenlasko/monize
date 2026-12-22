import type { TransactionFormDraft } from "@/components/transactions/transaction-form-draft";
import type {
  SharedEntry,
  SharedEntryInput,
  SharedEntryLinks,
  SharedEntryType,
  SharedGroupDetail,
} from "@/types/shared-expense";
import type { Transaction } from "@/types/transaction";
import { payeesApi } from "./payees";
import { sharedExpensesApi } from "./shared-expenses";

/** The payee a new transaction opens on. */
export interface SharedEntryPayee {
  id: string;
  name: string;
}

/**
 * What the New Transaction form opens with when it is created from a shared
 * entry (`docs/future-plans/shared-expense-links.md`, section 7).
 *
 * The amount is the reader's own signed amount as the server answered it, never
 * the entry's total: somebody who paid 120 of a 300 dinner moved 120. It is
 * handed over as a figure typed in the entry's currency, so the form fetches a
 * rate when the chosen account holds another one and takes it as the plain
 * amount when it does not.
 */
export function sharedEntryDraft(
  entry: Pick<SharedEntry, "id" | "date" | "title">,
  own: Pick<SharedEntryLinks, "ownAmount" | "currencyCode">,
  payee: SharedEntryPayee | null,
): TransactionFormDraft {
  return {
    mode: "normal",
    originalAmount: Number(own.ownAmount),
    originalCurrencyCode: own.currencyCode,
    date: entry.date,
    description: entry.title,
    sharedEntryId: entry.id,
    ...(payee ? { payeeId: payee.id, payeeName: payee.name } : {}),
  };
}

/**
 * The payee the reader linked, under People, to the person on the other side of
 * a repayment; null for any other entry and for a person with no payee.
 */
export async function repaymentPayee(
  group: Pick<SharedGroupDetail, "id" | "myParticipantId">,
  entry: Pick<SharedEntry, "type" | "fromParticipantId" | "toParticipantId">,
): Promise<SharedEntryPayee | null> {
  if (entry.type !== "REPAYMENT") return null;
  const otherId =
    entry.fromParticipantId === group.myParticipantId
      ? entry.toParticipantId
      : entry.fromParticipantId;
  const people = await sharedExpensesApi.people();
  const person = people.find((candidate) =>
    candidate.groups.some(
      (place) => place.groupId === group.id && place.participantId === otherId,
    ),
  );
  if (!person?.payeeId) return null;
  const payee = await payeesApi.getById(person.payeeId);
  return { id: payee.id, name: payee.name };
}

/** What a transaction may be recorded as, by its direction. */
export function transactionEntryChoices(amount: number): SharedEntryType[] {
  return amount < 0
    ? ["EXPENSE", "REPAYMENT"]
    : ["REPAYMENT", "INCOME", "REFUND"];
}

/** The longest title an entry holds (`SharedEntryDto.title`). */
const TITLE_LIMIT = 120;

/** An amount an entry can hold: at most four decimals, never rounded. */
function entryAmountText(value: number): string | null {
  const text = String(Math.abs(value));
  return /^\d+(?:\.\d{1,4})?$/.test(text) ? text : null;
}

export interface SharedTransactionPrefill {
  values: Partial<SharedEntryInput>;
  /**
   * Why the amount was left empty: more decimals than an entry holds, or a
   * refund in another currency than the expense it refunds.
   */
  amountLeftEmpty: "precision" | "currency" | null;
}

/**
 * What the shared entry editor opens with when an entry is created from a
 * transaction (design section 7). The reader reviews and saves; the payee, or
 * the description when there is none, becomes the title, which the group will
 * see. The description is never the entry's note, and tags, category and
 * attachments are never read.
 */
export function transactionEntryPrefill(
  transaction: Pick<
    Transaction,
    | "amount"
    | "currencyCode"
    | "originalAmount"
    | "originalCurrencyCode"
    | "transactionDate"
    | "payee"
    | "payeeName"
    | "description"
  >,
  type: SharedEntryType,
  group: Pick<SharedGroupDetail, "myParticipantId">,
  refundSource?: Pick<SharedEntry, "currencyCode">,
): SharedTransactionPrefill {
  const foreign =
    !!transaction.originalCurrencyCode && transaction.originalAmount != null;
  const entered = foreign
    ? Number(transaction.originalAmount)
    : Number(transaction.amount);
  const enteredCurrency = foreign
    ? transaction.originalCurrencyCode!
    : transaction.currencyCode;
  // A refund is recorded in the original expense's currency.
  const currencyCode = refundSource?.currencyCode ?? enteredCurrency;
  const text = entryAmountText(entered);
  const amountLeftEmpty =
    currencyCode !== enteredCurrency
      ? "currency"
      : text === null
        ? "precision"
        : null;
  const amount = amountLeftEmpty ? "" : text!;
  const title = (
    transaction.payee?.name ||
    transaction.payeeName ||
    transaction.description ||
    ""
  )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, TITLE_LIMIT)
    // The cut counts UTF-16 units: drop half a character it left behind.
    .replace(/[\uD800-\uDBFF]$/, "")
    .trim();
  const me = group.myParticipantId ?? "";
  const paid = Number(transaction.amount) < 0;
  return {
    amountLeftEmpty,
    values: {
      type,
      amount,
      currencyCode,
      date: transaction.transactionDate,
      ...(title ? { title } : {}),
      ...(type === "REPAYMENT"
        ? {
            fromParticipantId: paid ? me : "",
            toParticipantId: paid ? "" : me,
          }
        : { contributions: [{ participantId: me, value: amount }] }),
    },
  };
}
