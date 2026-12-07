# Tasks: cross-currency transfer lines in a split

Plan: [`split-cross-currency-transfer.md`](./split-cross-currency-transfer.md). Spec:
[`docs/specs/split-cross-currency-transfer.md`](../specs/split-cross-currency-transfer.md).

- [x] `transferTargetAmount` on a split line: DTO, conversion, refusals.
- [x] Counterpart amount in `findOne` and the register, own rows only.
- [x] Carry a continuing line's recorded received amount on every replacement.
- [x] Undo sees a change to what a line received.
- [x] Split editor: labelled pair, prefill, fee direction, currency precision.
- [x] Received amount tagged with its parent currency; none copied by a duplicate or quick fill.
- [x] User documentation and `docs/financial-semantics.md`.
- [x] Translate the new error message into every locale.
- [x] Screenshot of a split with a cross-currency transfer line (`split-transaction-cross-currency` in
  `e2e/docs-screenshots/transactions.spec.ts`).
- [x] Received amounts on scheduled transaction splits (out of scope of the first spec), to
  [`docs/specs/scheduled-split-received-amount.md`](../specs/scheduled-split-received-amount.md),
  approved on issue #2853: at posting and on an occurrence override, no migration (plan phase 4).
  - [x] Post route and override storage, pair derived on the server.
  - [x] Occurrence read model, balance forecast, delegate mask.
  - [x] Post and override dialogs.
  - [x] `docs/system-invariants.md`, `docs/financial-semantics.md`, user documentation.
