---
title: "Issue #2955: a liability-type account in credit is held, not owed, on every assets/liabilities split"
author: Node
date: 2026-12-09
branch: claude/issue-2955
cost: { minutes: 25, tokens: 170828 }
touches:
  - docs/financial-semantics.md
  - docs/system-invariants.md
  - docs/verification-contract.md
  - frontend/src/components/reports/AccountBalancesReport.tsx
  - frontend/src/components/reports/account-balances/grouping.test.ts
  - frontend/src/components/reports/account-balances/grouping.ts
  - frontend/src/components/reports/AccountBalancesReport.test.tsx
  - frontend/src/app/accounts/page.test.tsx
  - frontend/src/app/accounts/page.tsx
  - frontend/src/types/account.test.ts
---

## Decided
- A Credit Card / Loan / Mortgage / Line of Credit account with a positive balance goes to ASSETS (the reporter's preferred option), not "negative liabilities". Zero and unknown balances stay on the type's side. Matches the loan spec's existing `max(0, -balance)` debt rule.
- Server: `getMonthlyNetWorth` picks the side from `rawValue`'s sign (not `converted`), so an unconverted credit marks `assetsFxComplete` false, not liabilities. `byAccountType` now just adds every type's signed `converted`.
- Client: one predicate `isOwedBalance(type, balance)` in `frontend/src/types/account.ts`, used by the Accounts page summary and the Account Balances report: totals, row and heading colour, `groupKeyFor('assetLiability')` and `matchesFilters` scope (which now takes the LogicalAccount entry, not an Account).
- Recorded as INV-REPORT-007 (catalog row, section, and verification-contract matrix row: the parity spec needs all three).

## Tried and ruled out
- Fixing only the server series: the Accounts page (`Math.abs` per liability) and Account Balances report (`absoluteTotal` over a type-split) had the same defect, and the report's grouping and scope filter disagreed with its own totals until they used the same predicate.

## Watch out
- Every server consumer (getLatestNetWorth, account summary, dashboard widgets, monthly comparison, AI/MCP) reads `getMonthlyNetWorth`, so the server fix is one place.
- The Net Worth by-type chart still colours a liability type by type (expense ramp) even when its bar is above zero; that was left alone because a per-sign colour would break the legend.
- A mixed group heading on the Account Balances report (e.g. Credit Card type with one card owing, one in credit) now shows a neutral signed net, like institution groups already did.
