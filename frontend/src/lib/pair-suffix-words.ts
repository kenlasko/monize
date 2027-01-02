/**
 * Every word a release has ever appended to a linked investment pair's stored
 * account names, in every language, by the half it names.
 *
 * APPEND ONLY, and the client's copy of
 * `backend/src/accounts/pair-suffix-words.ts`, which has the reasoning. A name
 * is stored in the language and the release that wrote it, so a reworded
 * `accounts.nameSuffix.*` adds its new word to both lists and removes nothing.
 * `pair-suffix-words.contract.test.ts` holds the two lists equal.
 */
export const PAIR_SUFFIX_WORDS: Readonly<
  Record<'cash' | 'brokerage', readonly string[]>
> = {
  cash: [
    'Cash',
    'Bargeld',
    'Efectivo',
    'Espèces',
    'नकद',
    'Tunai',
    'Contanti',
    '現金',
    '현금',
    'Contant',
    'Gotówka',
    'Dinheiro',
    'Caixa',
    'Наличные',
    'Nakit',
    'Готівка',
    'Tiền mặt',
    '现金',
  ],
  brokerage: [
    'Brokerage',
    'Depot',
    'Corretaje',
    'Courtage',
    'ब्रोकरेज',
    'Pialang',
    'Intermediazione',
    '証券',
    '증권',
    'Effecten',
    'Maklerskie',
    'Corretagem',
    'Conta de investimento',
    'Брокерский',
    'Aracılık',
    'Брокерський',
    'Môi giới',
    '证券',
    '證券',
  ],
};
