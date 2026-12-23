---
title: "Shared Expense sits last on the transaction form, laid out like Warranties, and the demo data has linked entries"
author: Ken
date: 2026-12-23
branch: main
cost: { minutes: 23, tokens: 27848 }
id: l-400d6b00
scope: repo
status: active
src: agent
touches:
  - website/docs/images/shared-expenses-transaction-section.png
  - website/docs/images/warranties-transaction-form.png
  - website/docs/images/shared-expenses-overview.png
---

## Decided
Ken asked for the Shared Expense section to be the last section of the Edit Transaction form, under Warranties, and for it to stop wasting space. It now has no card of its own: a dividing rule, a small label, and the two link buttons on the label's line, as Warranties does. A linked entry puts its facts and Open/Unlink on one row that wraps when narrow. The demo ledger writes the demo user's own payment for four shared entries and links them; the other entries stay unlinked so both states can be seen.

## Tried and ruled out
Blaming this change for TransactionForm test failures: unmodified main fails the same file intermittently (2 of 4 runs on an idle machine), with a different set of tests each time, mostly ones that depend on the signed-in or acting user.

## Watch out
The screenshot stack can run beside the dev stack: give it its own project name and override the ports. If Playwright says the image is too new, e2e/node_modules is behind its lockfile: run npm ci there.

In the code: SharedExpenseSection.tsx, SharedLinkedEntrySummary.tsx, demo-seed-data/shared-expenses.ts (`ledger`), compose `ports: !override` with 3101 and BASE_URL.
