---
title: "Issue #2853: split cross-currency screenshot, duplicate input ids, scheduled received amounts assessed"
author: Node
date: 2026-12-07
branch: claude/issue-2853
cost: { minutes: 37, tokens: 174715 }
touches:
  - docs/future-plans/split-cross-currency-transfer-tasks.md
  - docs/specs/scheduled-split-received-amount.md
  - e2e/docs-screenshots/transactions.spec.ts
  - website/docs/images/split-transaction-cross-currency.light.png
  - website/docs/images/split-transaction-cross-currency.png
  - website/docs/transactions.html
  - website/docs/transactions.md
  - frontend/src/components/transactions/SplitAmountFields.test.tsx
  - frontend/src/components/transactions/SplitAmountFields.tsx
---

## Decided
- `CurrencyInput` derives its id from the label text. `SplitEditor` renders every line twice (phone layout and table), so a labelled `CurrencyInput` inside it needs an explicit `id` (`useId`) or the visible copy has no accessible name and `getByLabel` finds nothing.
- The picture types the received amount, so it needs no stored CAD to USD rate; the category line is picked with `pressSequentially` plus `getByText("Food: Groceries")` (the combobox options have no `option` role).
- Scheduled splits: a received amount is proposed at posting and on an override (JSONB, no DDL), not on the template; the spec is proposed, awaiting sign-off.

## Tried and ruled out
- `docker compose up --build` of backend and frontend together: the build daemon died (EOF). Build `backend`, then `frontend`, then `up -d --wait`.
- `getByRole("option", { name: "Groceries" })` in the split category combobox: never matches, the test runs to its 300 s timeout.

## Watch out
- Scope split-row locators to `dialog.locator("tbody tr")`; the phone layout holds controls with the same accessible names.
- Plain scheduled transfers carry no received amount either; `BalanceForecastService` reports a `crossCurrencyTransfer` gap for the receiving account instead of converting.
