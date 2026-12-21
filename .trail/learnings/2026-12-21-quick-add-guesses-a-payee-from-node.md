---
title: "Quick Add guesses a payee from the typed category, but the guess fills only the payee"
author: Node
date: 2026-12-21
branch: claude/issue-3192
cost: { minutes: 1, tokens: 1673 }
id: l-b510d567
scope: repo
status: active
src: agent
touches:
  - docs/specs/quick-add.md
---

## Decided
- With a category typed or pinned and no payee, Quick Add guesses the payee of the category's most recent non-void, unsplit, non-transfer row not dated ahead of the reader's date (`inferred`); the category's next recent payees are its alternatives, which the payee chip's combobox floats first, with the current payee itself listed first in `priorityValues` (#3192).
- Ranked by most recent use, not frequency, because the issue asked for "the most recent one". A saved wrong guess then repeats itself; `rankByRecentFrequency` is the alternative if frequency is wanted.
- A guessed payee does not feed `loadPayeeHistory`: the resolution's `payee` is null, so the account and kind stay what they would be with no payee (register account or last used, payment). Otherwise the guess would override the register account (the #2630 order) and could turn an expense into a deposit because of the guessed payee's refunds.

## Tried and ruled out
- Letting the guessed payee's history fill the account and kind like a typed payee: two stacked guesses overriding the register the reader is in.

## Watch out
- A typed word that also names a payee (a collision in `reading.payeeAlternatives`) is not replaced by a guess: the value stays none and the collisions lead the alternatives.
- Only the exact category's rows count, not its subcategories'.

In the code: `suggestPayeeFromCategory` (quick-add-fill-payee.util.ts), `categoryForPayeeSuggestion` (quick-add-fill.util.ts), `loadCategoryPayeeHistory` and `CATEGORY_PAYEE_HISTORY_ROWS` (quick-add-candidates.ts), the call in `QuickAddInterpretService.interpret`; the spec row in docs/specs/quick-add.md "Filling what was not typed".
