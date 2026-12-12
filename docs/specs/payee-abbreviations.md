# Payee abbreviations

Status: built on branch `feat/payee-abbreviations` (2026-12-12). Ken made the decisions in section 2 on 2026-12-12 and asked for a single PR, without a separate plan.

## 1. Goal

A person gives a payee one or more short codes and types one to pick the payee quickly: `hd` brings up Home Depot in the transaction form's payee picker and in Quick Add. This is the payee counterpart of a category's abbreviation (`docs/specs/category-tax-groups.md`, CT-5).

## 2. Decisions

1. **A separate list, not import aliases.** Payee aliases are patterns for matching imported names, with wildcards and overlap refusals. An abbreviation is a typing code and never becomes an import rule.
2. **One namespace with category abbreviations.** A code names at most one payee or one category of its owner, never both, so Quick Add never guesses what a code means.
3. **Exact match only** in the picker: the whole code, ignoring case. A partial code lists nothing extra.
4. **One PR**, no plan pair.

## 3. Data

`payees.abbreviations TEXT[] NOT NULL DEFAULT '{}'`, at most ten (`ck_payees_abbreviations_count`). The API splits each value on commas (a comma separates codes, as the form's field reads it), trims each code, strips HTML angle brackets, drops blanks and case-insensitive repeats (keeping the first spelling), and caps each at 20 characters (`normalizePayeeAbbreviations` in `backend/src/common/abbreviation-namespace.ts`). Create and update take the whole list; omitting it on update leaves it alone, `[]` or `null` clears it.

## 4. Invariant

| ID | Rule | Mechanism | Status |
|---|---|---|---|
| PAYEE-ABBR-1 | An abbreviation, compared ignoring case, names at most one payee or one category of its owner. | Category against category: the partial unique index `uq_categories_user_abbreviation`. Every other pair: the `enforce_abbreviation_namespace` trigger on `payees` and `categories`, which takes the per-user advisory lock `LockScope.AbbreviationNamespace` (13) and raises a unique violation named `abbreviation_namespace`. The services pre-check with `findAbbreviationHolder` for a message that names the holder, and map the trigger's refusal to the same 409. | enforced |

The trigger serialises one user's abbreviation writes, so two concurrent writers of one code are ordered and the second sees the first's committed row (each statement in PL/pgSQL takes a fresh snapshot under READ COMMITTED). It fires only when a payee's list or a category's code changes, so other payee and category writes take no lock.

The trigger meets the lock with its row already locked, so every service path that may set an abbreviation takes the same lock as the first statement of its transaction (`lockAbbreviationNamespace`): payee create and update, a merge whose source has codes, category create and update, an undo or redo whose entry is a payee's or a category's (peeked before the locks), a Money import that carries abbreviations, and a restore. The lock comes before `CategoryOwner` and `ActionHistory` (`docs/concurrency-and-idempotency.md`). Codes are compared with PostgreSQL's `lower()` on both sides, in the pre-check as in the trigger.

Refusals carry a stable `errorCode`: `PAYEE_ABBREVIATION_TAKEN` from a payee save, `CATEGORY_ABBREVIATION_TAKEN` from a category save.

## 5. Where it reads and writes

| Surface | Behaviour |
|---|---|
| Payee form | A comma-separated **Abbreviations** field; the submit sends the parsed list (`frontend/src/lib/payee-abbreviations.ts`). A `PAYEE_ABBREVIATION_TAKEN` refusal shows on the field, with the server's message naming the holder, and the page does not also toast it. |
| Payee pickers (`payeePickerOptions`, Quick Add's payee control) | The `Combobox` option's `abbreviation` takes a list; a code typed exactly lists the option first and highlights it, so Enter picks it. The codes show beside the name. |
| Quick Add reader | A word typed exactly as a payee's code names that payee before any name on the same span; the named payee or category is offered among the alternatives. A longer name covering the word still wins. |
| Merge | The source's codes are added to the target's own, target first, up to ten, written after the source row is deleted. |
| Undo | Payee snapshots carry the list; a code someone took since is dropped on replay (`withLivePayeeAbbreviations`), as a category's is. |
| Money import | A payee's `PAY.szAls` becomes one of its codes. In the file, a code two payees share stays on the lowest `hpay` and payees merged by name pool theirs; a code over 20 characters is dropped (`payeeAbbreviationTooLong`), and codes past ten are left out (`payeeAbbreviationLimit`). Codes are normalised as the form's are (angle brackets stripped) before any check. At commit the codes are added after the payee's own under its row lock, up to ten (`payeeAbbreviationLimit` for the rest), and a code another payee or a category holds is skipped (`duplicatePayeeAbbreviation`), including one taken while the import ran, which the trigger refuses inside a savepoint (`write-payee-extras.ts`). A category abbreviation a payee holds is skipped with the `duplicateCategoryAbbreviation` warning. |
| Backup | Exported and restored with the payee; the support backup writes `[]`. |
| Joint accounts | A grantee's picker gets the owner's codes with the owner's payees. |

## 6. Not in scope

- The AI Assistant and MCP payee tools neither set nor resolve abbreviations.
- Payee pickers that build their own options (scheduled transactions, bulk update, warranties, loan payments, the merge dialog) do not match codes; only `payeePickerOptions` and Quick Add do.
- A merge that would give the target more than ten codes drops the source's extra ones without naming them.
- Quick Add folds accents when it matches a typed word, the namespace does not: `cafe` on a payee and `café` on a category may both exist, and Quick Add then reads the category's.
- Repeats within one payee's list are dropped with JavaScript's lower-casing, the trigger compares with PostgreSQL's; on the few letters where they differ (a Greek final sigma) the trigger refuses the save with the generic 409.
