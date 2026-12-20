# Microsoft Money transaction entry in the Money style

Specification of how the Money UI style enters and edits a transaction the
way Microsoft Money did: straight into the register (Inline), or in a
transaction form docked beside it (Form), with a split's lines in a popup
either way. Agreed with the maintainer in the session that built the Money
style (2026-12-20), under discussion kenlasko/monize#2946, it shipped from
branch `feat/ui-style-money` in stages, one commit each with its tests: the
plan (0b5431ca9), one model under the transaction form (5246ccc92), the
toggle, docked form and split dialog (9ad1a4b0e, the sticky offset in
caab02c81), the inline entry line (7c62614e2), the user guide and its
pictures (2f38fbbe4), the docked form's current row and the split dialog's
first focus (a577be531, 136d5ab8e), and the translations (84a0b1c31).
Frontend only: no endpoint, column or migration changes, and every save goes
through the routes the transaction form calls. The plan is retired and this
document is kept as the specification the code is held to; what it left
open is recorded under Follow-ups at the end.

## 1. What was asked, and what was decided

The maintainer's request, with two reference pictures (Microsoft Money's own
inline entry row, and a docked form with Withdrawal / Deposit / Transfer
tabs). The decisions, in the maintainer's words where they gave them:

| Question | Decision |
|---|---|
| Where the reader chooses | A **Transaction Form** toggle button to the right of Top Line Only / All Details (`MoneyRegisterViewToggle`). Pressed is Form, released is Inline. |
| Remembered? | Yes, per browser: one new persisted store, `monize-transaction-entry`, holding `'inline'` or `'form'`, added to `PERSISTED_STORE_KEYS` in `frontend/src/store/persisted-storage.guard.test.ts` with its reason (agreed 2026-12-20). |
| Scope | Money style, the Transactions page, desktop. Phones, other screens and the other three styles keep today's dialog. |
| Inline row | Microsoft Money's fields (Num, Date, Payee, Payment, Deposit; Category; Tags in Money's "Properties" place; Memo) with Enter, Split, Cancel, and **More**, which opens the full form for whatever the row cannot hold. Rows that need the full form open it directly. |
| Form layout | The Money layout of the second picture, not today's form moved: Withdrawal / Deposit / Transfer tabs, New, Amount and Date, Pay to, Category with Split beside it, Memo, Account and Number, Tags, Attachments, Warranties, Enter and Cancel. |
| Split | In either mode, Split opens a dialog holding the split lines. |
| Delivery | This plan first, then in stages on the branch, each tested and committed. |

## 2. The one rule this rests on: three layouts, one model

`frontend/src/components/transactions/TransactionForm.tsx` is about 2,600
lines and holds every rule a transaction save obeys: the joint-account
refusals in `performSubmit`, transfer routing (`createTransfer`,
`updateTransfer`), converting a row between families in place
(`convertToTransfer`, `convertToTransaction`, `docs/specs/transaction-transfer-conversion.md`),
the transfer amount loaded from the FROM leg whichever leg was opened
(`transferSourceAmount`), a field emptied on an edit sent as `null`, the
unassigned-split dialog, and the reconciliation guards. Those are recorded in
`docs/frontend/forms-and-formatting.md`, "Form Patterns", and
`TransactionForm.test.tsx` pins each one.

A second save path written for the inline row or the Money form would have to
re-derive every one of them and would drift. So the work follows the UI-style
pattern `renderForStyle` already states (`frontend/src/hooks/useUiStyle.ts`):
the component that owns a screen computes its state once and hands it to
whichever renderer is drawing.

- **Stage 1 moves the form's state, validation and save into a model hook**,
  `useTransactionFormModel` (`frontend/src/components/transactions/useTransactionFormModel.ts`),
  with **no behaviour change**. `TransactionForm` becomes the standard layout
  over that model. The proof is `TransactionForm.test.tsx` passing unchanged
  (about 300 tests); a test edited to pass in this stage is a finding to
  report, not a fix.
- The Money docked form (`variants/TransactionFormMoney.tsx`) and the Money
  inline row (`variants/MoneyInlineEntryRow.tsx`) are two more layouts over the
  same model. They draw fields and call the model's handlers; they never build
  a payload or call `transactionsApi`.
- The split dialog (`variants/MoneySplitDialog.tsx`) is a `Modal` holding the
  existing `SplitTransactionFields` bound to the same model, so the split
  arithmetic, the unassigned-amount handling and the shared split editor rules
  (`docs/frontend/forms-and-formatting.md`, "Shared split editor") are the
  ones the form uses today.

If stage 1 shows that a piece of the form cannot move without changing what it
sends, stop and report it; do not route the Money layouts around it.

## 3. The Transaction Form toggle

- `frontend/src/store/transactionEntryStore.ts`: `useTransactionEntryMode()`
  returning `{ mode: 'inline' | 'form', setMode }`, persisted under
  `monize-transaction-entry`. Default `'inline'`, as Microsoft Money's
  register opened without forms.
- `MoneyRegisterViewToggle` gains a third, separate toggle button,
  **Transaction Form** (`aria-pressed`), after the Top Line Only / All Details
  pair, in the same toolbar slot.
- The toggle is drawn only where the register draws Money's own layout
  (`moneyList` in `TransactionList.tsx`): not on a phone, where Money keeps the
  standard register and dialog, and not on the foreign-currency fee surfaces.

## 4. Form mode: the docked Money form

- On the Transactions page, in Money, with Form on and a window at least
  1536px wide (`useMediaQuery('(min-width: 1536px)')`; the Common Tasks pane
  already takes about 180px, and the register below about 950px squeezes the
  payee to nothing, see the learning on the Money register width), the page
  draws the form in a sticky panel to the right of the register instead of
  opening the dialog. Narrower windows open the same Money form in today's
  `Modal`.
- New (the Common Tasks "New transaction", the header button, the tab's New)
  fills the panel with a new entry; a row click or the row's Edit loads that
  row. The panel replaces the dialog's state, not `useFormModal`: dirty
  tracking and `UnsavedChangesDialog` still guard switching rows or leaving.
  With nothing loaded the panel shows a new entry, as Money's form did.
  The register marks the row the panel shows as Money's current row
  (`activeTransactionId` on `TransactionList`, `aria-current` and
  `data-active` on `MoneyRegisterRow`), framed like the inline line.
- Money's split dialog opens on the split editor, whose heading bar carries a
  help icon and the Distribute buttons; the bar is marked
  `data-modal-autofocus-skip` so the dialog's first focus lands on the first
  split line, not on the icon (focus there opens its tooltip).
- Layout (second picture): tabs **Withdrawal / Deposit / Transfer** (the
  model's mode plus the amount's sign: Withdrawal and Deposit are the normal
  mode with a negative or positive amount, Transfer is transfer mode); the
  "Edit Transaction" caption while a row is open (a new entry has no heading
  and the form no New button, at the maintainer's request on 2026-12-20: the
  pane's New transaction and the header's + start one); Amount (with the
  currency control) and Date; **Pay to** (payee); Category with **Split**
  beside it; Memo; Account and Number; Tags; Attachments; Warranties; **Enter**
  and **Cancel**. Enter is the submit; Create & New keeps its keyboard
  shortcut.
- The Money layout leaves nothing of the standard form out, so it needs no
  More button: Status sits beside Tags, the Recent quick-fill beside Pay to,
  the delivery panel under the caption, the converted amount and rate under
  Amount, and the Transfer tab draws the standard transfer fields (its
  cross-currency "Amount Received" included). The save choices keep the
  model's meaning in Money's words: Enter, Enter & New, Save & Share.
- The docked form is the one `TransactionForm` drawn outside a dialog; it is a
  named exception in `frontend/src/components/form-modal-size.guard.test.ts`
  (`DOCKED_HOSTS`), which still requires the page's dialog to use the shared
  size (agreed 2026-12-20).
- The guided tours point at the form (`requires: 'transactionEntry'` in
  `frontend/src/lib/tours/definitions/`). Each anchor is attached in exactly
  one place (`frontend/src/lib/tours/anchors.uniqueness.test.ts`), so the
  Money layouts carry none: while a tour runs, the page opens the standard
  form in the dialog in either Money mode, and the tour walks it as it does
  in every other style.

## 5. Inline mode: the register row

- Clicking a row (or its Edit) in Inline mode turns that row into Money's
  entry line in place (`variants/MoneyInlineEntryRow.tsx`, the form's
  `money-inline` layout): a first line of Number, Date, Payee, Payment,
  Deposit under their own columns (Account first in a register of more than
  one account), then Category, Tags and Memo lines, then Enter, Split, Cancel
  and More. Only one line is open at a time; opening another row, New, the
  Transaction Form toggle, Escape, or paging away from the row being edited,
  while the entry holds changes, asks through `UnsavedChangesDialog`
  (`whenEntryFormFree` on the page, shared with the docked form and the
  dialog). An action held for the answer is dropped when the entry closes.
  An edit whose row a filter, sort or reload takes off the page is drawn
  where a new line goes, never out of sight; a new line stays across paging.
- The docked form stays mounted across an account filter change while it
  holds changes (the filter is its new-entry default and part of its key),
  and follows the filter once clean. A duplicate keeps its own row's account
  over that default: a duplicated incoming transfer's is the other account.
- The line is one full-width cell of its own row, laid out as a grid of the
  header cells' measured widths (`useHeadColumnWidths`, each track
  `minmax(0, width)` so the line can never widen the table it measures).
  Table rows would not do: the form is lazily loaded and its placeholder is a
  `div`. While a line is open, Num, Date, Payment and Deposit take a minimum
  width from the payee column so a date and an amount show whole.
- A new transaction in Inline mode opens an empty line where a row of
  today's date sorts: at the top of a newest-first register, at the bottom of
  a date-ascending one (`newEntryAtBottom`).
- Payment and Deposit are the amount's two signs; typing in one moves the
  amount there, emptying the other leaves it alone.
- Category is one picker of categories and, after them, the reader's accounts
  in the line's own currency as "Transfer : {account}". Picking an account
  switches the model to transfer mode through `handleModeChange`, out of the
  account from a Payment and into it from a Deposit, so an existing row
  converts through `convertToTransfer` as the form's would. A transfer
  between currencies needs the full form's received amount, so those accounts
  are not offered. The payee typed stays the line's payee (the model's
  transfer payee while it is a transfer), and a category picked before the
  account is dropped, since the line no longer shows it; an existing
  transfer keeps its stored category. Moving the line's account to another
  currency than the transfer's makes it a transaction again.
- Keyboard: Enter in a field saves (as the Enter button; a picker's own Enter
  chooses its option first), Escape leaves the line (asking when it holds
  changes; Cancel discards), Tab walks the fields in the order above, then
  the buttons. An Escape that closes something the line opened (the date's
  calendar, a list, the split or calculator dialog) closes only that: the
  line acts on Escape only from its own DOM and while none of its controls
  is `aria-expanded`.
- Split is off on a joint account, as in the other two forms.
- **Opens the full form instead** (one function,
  `inlineEntryRefusal(transaction, accounts)` in `variants/inline-entry.ts`,
  with a test per case): a transfer between accounts in different
  currencies; a split-transfer leg or a leg whose counterpart belongs to
  another owner (`conversionLocked`); a row linked to an investment
  transaction (the page already sends it to the Investments page); a row
  carrying a shared-expense link; a row on a joint account, whose payees and
  categories are the owner's; a row entered in another currency, whose rate
  and converted total the line has no room for. So do a row not on the
  current page, Quick Add's Full Form, the calendar view, an empty register
  and a running tour, which walks the dialog's anchors. In Inline mode the
  full form is today's dialog.
- More moves the entry to that dialog. A new entry, a duplicate's included,
  carries what the line holds as a `TransactionFormDraft` (account, amount or
  a figure typed in another currency, date, payee, category or split lines,
  number, tags, memo); an edit is saved or discarded first and opens afresh.

## 6. Split, in either mode

Split (the form's button beside Category, the inline block's button) opens
`MoneySplitDialog`: a `Modal` titled "Split transaction" with the existing
split lines, their totals and the unassigned-amount handling. OK keeps the
lines in the model (the row or form shows "Split" in Category); Cancel
restores what the model held when the dialog opened. A split row's Category
shows "Split" and opens the dialog when clicked.

## 7. Tests and what should be observed

| Stage | Test | Observed |
|---|---|---|
| 1 | `TransactionForm.test.tsx`, unchanged | Every test passes with the model hook in place; the form's payloads are byte-for-byte the same. |
| 2 | `transactionEntryStore` test; persisted-storage guard | One value persisted under its own key; the guard lists it. |
| 2 | `TransactionFormMoney.test.tsx` | Each tab saves through the model: a Withdrawal posts a negative amount, a Deposit a positive one, Transfer calls `createTransfer`; an unedited save of a cross-currency transfer opened from its receiving leg sends what was loaded (the form's own round-trip case, run through the Money layout). |
| 2 | `MoneySplitDialog.test.tsx` | OK keeps lines, Cancel restores them, an unassigned amount gets the form's dialog. |
| 2 | Transactions page test | Form on at 1536px docks the form and opens no dialog; below 1536px the dialog opens with the Money layout; other styles are unchanged. |
| 3 | `variants/inline-entry.test.ts` | Each `inlineEntryRefusal` case; the grid columns; where a new line sorts. |
| 3 | `TransactionFormMoney.test.tsx`, "Money inline line" | Payment and Deposit sign the amount; Enter saves through the model and Escape leaves through `onDismiss`, but not while a calendar or dialog the line opened is showing; an account in Category makes a transfer out of a Payment and into a Deposit, and converts an existing expense through `convertToTransfer`; a duplicated incoming transfer stays incoming, and a stored transfer re-transferred from a Payment leaves the line's own account; More hands a new entry's draft over with its number, tags, split lines and a foreign figure, and a draft seeds them back; Split opens the split dialog, and is off on a joint account. |
| 3 | `TransactionList.uiStyles.test.tsx` | The line replaces its row across every column; a new line sits where today's date sorts; only the Money register draws it. |
| 3 | Transactions page test | A row and New open as the line with no dialog; a row the line cannot hold opens in the dialog; More moves a new entry to the dialog with its draft, and a duplicate's as what the line holds; another row, New (in the dialog too), the Transaction Form toggle, Escape and paging away from an edited row ask before replacing unsaved changes; a held row is dropped when the entry closes; a half-typed docked entry survives an account filter change. |
| 4 | Docs | `website/docs/transactions.md` and `settings-and-security.md` describe both modes; screenshots of each (`ui-style-money-entry-inline.png`, `ui-style-money-entry-form.png`) through the README capture; translations of every new string as the last commit. |

`docs/system-invariants.md`: no invariant changes; the save routes are today's.
The rules this must keep, and where they are pinned, are in
`docs/frontend/forms-and-formatting.md` "Form Patterns".

## 8. Not in scope

Microsoft Money's "Common Transactions" quick-fill drop-down (Monize's Recent
button covers it through More), the inline block on phones, and inline or
docked entry on any page but Transactions.

## 9. Follow-ups

- `useTransactionFormModel.ts` is about 2,100 lines: stage 1 moved the old
  form's logic byte for byte. Splitting the save out of it is a separate
  change, under the 800-line cap.
- The items in section 8 (Common Transactions quick-fill, the inline line on
  phones, entry on other pages) stay out until asked for.
