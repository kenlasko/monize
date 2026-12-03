---
title: Investment register search box and multi-symbol picker (issue 2724)
author: Node
date: 2026-12-03
branch: claude/issue-2724
cost: { minutes: 42, tokens: 385784 }
touches:
  - frontend/src/i18n/messages/de/investments.json
  - frontend/src/i18n/messages/de/transactions.json
  - frontend/src/i18n/messages/es/investments.json
  - frontend/src/i18n/messages/es/transactions.json
  - frontend/src/i18n/messages/fr/investments.json
  - frontend/src/i18n/messages/fr/transactions.json
  - frontend/src/i18n/messages/hi/investments.json
  - frontend/src/i18n/messages/hi/transactions.json
  - frontend/src/i18n/messages/id/investments.json
  - frontend/src/i18n/messages/id/transactions.json
---

## Decided
- One grammar, two vocabularies: `parseTransactionSearch(raw, formats, vocabulary)` with `TRANSACTION_SEARCH_VOCABULARY` (default) and `INVESTMENT_SEARCH_VOCABULARY`; `parseInvestmentSearch` wraps it. The investment clause builder `buildInvestmentSearchWhere` lives in `transaction-search.util.ts` (reuses ClauseContext/textMatch) so the INV-SEARCH-001 door set did not grow; the guard regex was extended to the two new names.
- Investment fields: symbol (alias security; symbol OR name), action (text over the code), memo/desc, account, amount (ABS total), quantity/qty/shares, price, date, status, has:fees|taxes|charges|memo. has:fees = a FEE charge line with amount > 0. Bare term never reads the account name (same reason as #1214). `#10` is malformed there.
- `GET /investment-transactions` takes `search` and `securityIds` (CSV), passed to `findAll` as an 11th `narrowing` object; echoes `searchInterpretation`. Filter options gained `securities` (id, symbol, name; sorted symbol then name); `symbols` kept for old clients.
- Frontend: `TransactionFilters.symbol` replaced by `securityIds[]` + `search`; `RegisterSearchField` holds the typed text and debounces 300 ms (info-from-previous-render resync for an external Clear). Both filter bars are `lg:grid-cols-8`: pickers and search span 2, dates span 1.

## Tried and ruled out
- A separate investment builder file: it would have had to join the guard's DOOR allowlist.

## Watch out
- Integration spec: a real ticker on a USD security (VFV) triggers a Yahoo backfill refusal in the log; use made-up symbols and `settlePendingHistoryWrites()` in afterAll.
- Spreading `Array(9).fill(undefined) as []` into a positional call type-checks as zero args; use a `const NINE_UNSET = [...] as const` tuple.
- Tests found the action `<select>` by `getAllByRole('combobox')[1]`; with the Symbol picker now a MultiSelect, use `getByLabelText('Action')`.
