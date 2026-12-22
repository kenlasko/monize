import type { TransactionFormDraft } from "@/components/transactions/transaction-form-draft";
import type {
  SharedEntry,
  SharedEntryLinks,
  SharedGroupDetail,
} from "@/types/shared-expense";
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
