---
title: "Investment charges phase 6 (issue 2660): a scheduled split's investment line template"
author: Node
date: 2026-12-02
branch: claude/issue-2660
cost: { minutes: 45, tokens: 466010 }
touches:
  - backend/src/scheduled-transactions/scheduled-split-investment-charges.spec.ts
  - backend/src/scheduled-transactions/scheduled-split-investment-charges.ts
  - backend/src/scheduled-transactions/scheduled-transactions.service.spec.ts
  - backend/src/scheduled-transactions/scheduled-transactions.service.ts
  - backend/test/integration/scheduled-investment-charges.integration.spec.ts
  - docs/backend/transactions-and-money.md
  - docs/specs/investment-charges.md
  - docs/future-plans/investment-charges-tasks.md
  - docs/future-plans/investment-charges.md
  - docs/system-invariants.md
---

## Decided
- A scheduled split's investment line takes `TransactionInvestmentSplitDto` (charges, incomeCategoryId) on `CreateScheduledTransactionSplitDto` only. The Post dialog's `InlineSplitDto` and the override's `OverrideSplitDto` keep `InvestmentSplitDto`: an occurrence's dialogs do not edit lines (spec 7.4), and a category id in override JSON is held by no foreign key, so a delete or type change could not clear or refuse it. Override JSON stores no `investment.charges`; this departs from spec 2.4's wording and is flagged for the maintainer.
- Split rows are deleted and recreated on every schedule save, so template lines (scheduled_investment_charges with scheduled_transaction_split_id) are read before the delete (`loadScheduledSplitTemplates`) and carried to the new row when the line states neither charges nor a changed commission. Matching is by exact `sourceSplitId`, one line per split (`matchSplitTemplates`).
- An occurrence's investment line (Post dialog, override) states a commission alone, judged against the template by `resolveChargePlan`'s legacy rule (`occurrenceChargesToPost`): unchanged posts the template, changed resizes one line, changed across several is refused, at the override's write (`assertOverrideSplitChargesPost`) and at posting.
- `writeScheduledSplitCharges` lives in scheduled-investment-charges.ts because the template-writer guard in investment-charges.guard.spec.ts allows one file.

## Tried and ruled out
- A fallback to "the one split of the same action and security" for lines naming no split, or a stale id: a new override line inherited a removed line's lines (phase 5 ruled that out too), and an override saved before a schedule edit was judged against a template it was not written for, so the occurrence stopped posting.

## Watch out
- An override saved before the schedule's last save names split ids that no longer exist; it posts its commission as a new line (one uncategorized FEE line), not the template.
- The schedule form's split editor is mocked in ScheduledTransactionForm.test.tsx (toSplitRows/toCreateSplitData too); the real round trip is tested in split-rows.scheduled-charges.test.ts.
- `toOverrideSplits` strips `charges` and `incomeCategoryId` from a row's investment, since `toSplitRows` now puts the template's income category on a scheduled row and the occurrence DTOs refuse it.
