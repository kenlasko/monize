---
title: "Investment charges phase 4 (issue 2658): the form, the register and what the review passes caught"
author: Node
date: 2026-12-02
branch: claude/issue-2658
cost: { minutes: 57, tokens: 602679 }
touches:
  - frontend/src/components/investments/InvestmentTransactionForm.charges.test.tsx
  - frontend/src/components/investments/InvestmentTransactionForm.tsx
  - frontend/src/components/investments/useInvestmentChargeLines.ts
  - frontend/src/components/investments/InvestmentChargesEditor.tsx
  - frontend/src/components/transactions/SplitLineButtons.tsx
  - frontend/src/i18n/messages/de/investments.json
  - frontend/src/i18n/messages/es/investments.json
  - frontend/src/i18n/messages/fr/investments.json
  - frontend/src/i18n/messages/hi/investments.json
  - frontend/src/i18n/messages/id/investments.json
---

## Decided
- The form never sends `commission`. It sends `charges` only when the lines differ by value (at four places) from what loaded, and `incomeCategoryId` only when changed; an unedited save keeps 8-place stored lines and the review marker as they are.
- The editor is props-only (`lines`, `onChange`, `categories`, `onCreateCategory`, `currencyCode`) so phases 5 and 6 can mount it; the state lives in `useInvestmentChargeLines`.
- Spec 5.2's remainder line is a `ChargeLineDraft` with `auto: true`; the split editor's "add remaining" plus button folds it into a person's line (the issue asked for that control, the spec for the auto line; both kept).
- `CategoryHolder` gained `investmentCharge` (Expense only) and `investmentIncome` (Income only); `createdCategoryTypeFor` decides the type a typed name is created as.
- The register's review notice counts through `GET /investment-transactions?needsChargeReview=true&limit=1` and reads `pagination.total`; no count endpoint.
- The section 10 report disclosures were left for after phase 3: their text says a categorized charge appears in category reports, untrue until the postings query ships.

## Tried and ruled out
- Rebuilding each locale's investments.json in en's key order when merging translations: it reordered hundreds of unrelated lines. Inserting each new key after its en sibling keeps the diff to the new keys.
- Showing a distribution's taxes and fees as negative amounts in the summary: a zero line formats as "-0.00". They show as positive amounts under their labels.
- Adding the section 10 "also appears in category reports" note now: false until phase 3's postings query ships.

## Watch out
- A negative `commission` (import rebate) owns no line. The form carries it in its arithmetic only while the lines are as loaded (`commission`, `rebate`, `rebateFor(lines)` on the hook); a handler that writes or removes a remainder line must ask `rebateFor` of the lines it is about to set, or a typed total is off by the rebate.
- `NumericInput` with `min={0}` clamps a negative value on blur and reports it as an edit: the Net deposited field has no `min`.
- jsdom renders both the `md:hidden` cards and the `hidden md:block` table; tests read controls `within(getByTestId('charges-table'))`.
- `messages.parity.test.ts` needs every key in every locale in the same PR. Merge new keys into the locale files by insertion after their en sibling: rebuilding a file in en's key order reorders hundreds of unrelated lines.
- `ui-conventions.test.ts` fails a new file with an inline `hover:bg-gray-100 dark:hover:bg-gray-700` or `divide-y divide-gray-200 dark:divide-gray-700`; use `HOVER_TOOLBAR_BUTTON` / `TABLE_BODY_CLASS`.
