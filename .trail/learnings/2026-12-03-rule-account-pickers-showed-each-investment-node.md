---
title: "Rule account pickers showed each investment account twice (#2730)"
author: Node
date: 2026-12-03
branch: claude/issue-2730
cost: { minutes: 5, tokens: 68425 }
touches:
  - frontend/src/components/rules/use-rule-options.ts
  - frontend/src/components/rules/use-run-account-options.ts
  - frontend/src/hooks/useMainAccountName.test.tsx
  - frontend/src/hooks/useMainAccountName.ts
  - frontend/src/lib/logical-accounts.ts
---

## Decided
The shared account option label (`useAccountOptionLabel`) strips the " - Brokerage" / " - Cash" suffix from both halves of an investment pair. A picker that offers both halves therefore shows the same name twice. I added an opt-in `distinguishInvestmentHalves` option, which passes `halfSuffixes` to `formatAccountOptionLabel` in `lib/logical-accounts.ts`. The rule editor's `accounts` list and the run-rule account filter (`use-run-account-options.ts`) use it. The suffix words come from the existing `accounts.nameSuffix.*` keys, so no new strings were needed.

## Tried and ruled out
Changing the default label for every picker. Money pickers offer only the cash half, where the bare name is correct. The transfer and loan lists in `use-rule-options.ts` keep the stripped label, so that file calls the hook twice.

## Watch out
A fresh worktree has no `node_modules`; run `npm ci --ignore-scripts` in `frontend/` first. Any other picker that offers both halves of a pair needs the same option.
