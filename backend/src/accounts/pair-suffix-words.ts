/**
 * Every word a release has ever appended to a linked investment pair's stored
 * account names, in every language, by the half it names.
 *
 * APPEND ONLY. The word is written into `accounts.name` in whatever language
 * and whatever release created or renamed the pair, so a name outlives both a
 * language switch and a reworded translation. Changing `common.accountSuffix.*`
 * in a catalog adds the new word here and leaves the old one where it is:
 * removing it strands every account already stored under it.
 *
 * `account-name.util.spec.ts` fails on a catalog word missing from this list,
 * and `frontend/src/lib/pair-suffix-words.contract.test.ts` holds the client's
 * copy equal to it.
 */
export const PAIR_SUFFIX_WORDS: Readonly<
  Record<"cash" | "brokerage", readonly string[]>
> = {
  cash: [
    "Cash",
    "Bargeld",
    "Efectivo",
    "Espèces",
    "नकद",
    "Tunai",
    "Contanti",
    "現金",
    "현금",
    "Contant",
    "Gotówka",
    "Dinheiro",
    "Caixa",
    "Наличные",
    "Nakit",
    "Готівка",
    "Tiền mặt",
    "现金",
  ],
  brokerage: [
    "Brokerage",
    "Depot",
    "Corretaje",
    "Courtage",
    "ब्रोकरेज",
    "Pialang",
    "Intermediazione",
    "証券",
    "증권",
    "Effecten",
    "Maklerskie",
    "Corretagem",
    "Conta de investimento",
    "Брокерский",
    "Aracılık",
    "Брокерський",
    "Môi giới",
    "证券",
    "證券",
  ],
};
