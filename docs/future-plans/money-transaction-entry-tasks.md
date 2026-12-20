# Microsoft Money transaction entry: tasks

The plan is [`money-transaction-entry.md`](./money-transaction-entry.md). Each
stage is committed on `feat/ui-style-money` with its tests; run
`npm run lint`, `npm run type-check`, `npm run i18n:check` and the focused
tests per stage, and `npm run test:changed` once per stage.

## Stage 1: one model under the transaction form (no behaviour change)

- [x] Move `TransactionForm.tsx`'s state, validation, derived values and
      `performSubmit` into `useTransactionFormModel`
      (`frontend/src/components/transactions/useTransactionFormModel.ts`);
      `TransactionForm` renders the standard layout over it.
- [x] `TransactionForm.test.tsx` passes without a test being edited.
- [x] `TransactionForm.tsx` and the hook each under the 800-line cap where the
      move allows; report what does not. The form is 748 lines; the hook is
      about 2,100, the old form's logic moved byte for byte. Splitting the
      save out of it is a later, separate change.

## Stage 2: the toggle, the docked Money form and the split dialog

- [x] `frontend/src/store/transactionEntryStore.ts` (`monize-transaction-entry`,
      `'inline' | 'form'`, default `'inline'`) and its line in
      `PERSISTED_STORE_KEYS`.
- [x] The Transaction Form toggle button in `MoneyRegisterViewToggle`.
- [x] `variants/TransactionFormMoney.tsx`: tabs Withdrawal / Deposit /
      Transfer, New, Amount, Date, Pay to, Category + Split, Memo, Account,
      Number, Tags, Status, Attachments, Warranties, Enter, Cancel; tour
      anchors carried over. No More: the layout leaves nothing out.
- [x] `variants/MoneySplitDialog.tsx` over `SplitTransactionFields`.
- [x] The Transactions page docks the Money form at 1536px and up in Form
      mode, and opens it in the dialog below that.
- [x] Tests from plan section 7, stage 2.

## Stage 3: the inline entry row

- [ ] `variants/MoneyInlineEntryRow.tsx` and `inlineEntryUnsupported`.
- [ ] Category picker with accounts as transfers, through `handleModeChange`.
- [ ] One open block, `UnsavedChangesDialog` on switching, new-entry block
      placed where today's date sorts, keyboard (Enter, Escape, Tab order).
- [ ] Tests from plan section 7, stage 3.

## Stage 4: docs, pictures, translations

- [ ] `website/docs/transactions.md`, `website/docs/settings-and-security.md`;
      `npm run docs:build`.
- [ ] Screenshots of both modes through the README capture.
- [ ] Translations of every new string in every locale, last commit.
- [ ] Retire this plan into `docs/specs/` when every box is ticked.
