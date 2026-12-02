---
title: "Investment charges phase 3 (issue 2657): category postings in every category reader"
author: Node
date: 2026-12-02
branch: claude/issue-2657
cost: { minutes: 54, tokens: 659533 }
touches:
  - backend/test/integration/investment-category-postings.integration.spec.ts
  - backend/src/common/investment-category-postings.spec.ts
  - backend/src/common/investment-category-postings.ts
  - docs/backend/transactions-and-money.md
  - docs/future-plans/investment-charges-tasks.md
  - docs/specs/investment-charges.md
  - docs/system-invariants.md
  - docs/verification-contract.md
  - frontend/src/components/reports/SpendingByCategoryReport.test.tsx
  - frontend/src/components/reports/SpendingByCategoryReport.tsx
---

## Decided
- `investmentCategoryPostingsSql` (backend/src/common/investment-category-postings.ts) is a parameterless derived table whose columns are named like a `transactions` row (`currency_code`, `transaction_date`, `original_currency_code`, `exchange_rate`, `amount`), so a consumer reads a posting through `rateBasisColumnsSql(param, "p")` and its own converter. Consumers filter it with `postingFilterSql` on their own placeholders and UNION ALL it at the aggregate level beside the ledger query.
- The VOID filter must be spelled `it.status != 'VOID'`: `investment-void-classification.guard.spec.ts` does not accept `<>`.
- The spec 11.4 move is one SQL function, `move_investment_cash_row_income_categories(uuid)`, called by the migration, `LEGACY_NORMALIZATIONS` and, until phase 7, by `writeInvestments` after it writes (the Money/KMyMoney writer still puts a category on the cash row).
- Grouped totals by category: the top-N read is exact only if a category the postings reach has its ledger parts read too (a second read restricted to those category ids), then the groups are re-ranked and cut.
- A posting has no payee or tag: payee, tag, search and amount filters leave the postings out; the income tag-key breakdown puts them in its untagged bucket so the buckets still add up to All.

## Tried and ruled out
- A sentence about `tradingCharges` in the MCP `generate_report` description: `tools-list-budget.spec.ts` had 13 bytes spare. The field travels in the MCP payload; the assistant's definition and summary carry the sentence.
- Asserting the Sankey with its default scope: it holds no investment sleeve (`account_sub_type IS NULL`), for ledger rows and postings alike; name the accounts.

## Watch out
- Unit specs that mock `manager.query` with one `mockResolvedValue` hand that fixture to the postings read too. Route by SQL (`includes("investment_transaction_charges")`); the analytics spec wraps the manager so `managerMock.query` stays the other reads.
- Still open after phase 3: what deleting a category does to a charge line or distribution (`CATEGORY_REFERENCES` says `clear`, reassign does not move them); `tradingCharges` on the figures other than Spending by Category; NULL-amount postings (non-positive rate) are dropped rather than marking a figure incomplete.
