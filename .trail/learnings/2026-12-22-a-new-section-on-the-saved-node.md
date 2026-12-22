---
title: "A new section on the saved transaction form changes other features' guide screenshots, so retake those too"
author: Node
date: 2026-12-22
branch: claude/issue-3218
cost: { minutes: 1, tokens: 1546 }
id: l-d52ccb14
scope: repo
status: active
src: agent
touches:
  - e2e/docs-screenshots/warranties.spec.ts
  - e2e/docs-screenshots/transactions.spec.ts
  - e2e/docs-screenshots/shared-expenses.spec.ts
---

## Decided
When the shared expense links guide pictures were taken, the warranty form and attachments pictures were retaken as well, because both photograph the whole edit dialog of a saved transaction, which now carries the Shared Expense section. Other shared expense pictures were left alone because they differed only by moving demo dates.

## Watch out
The link pictures seed their own US dollar account, because the demo user's accounts are in Canadian dollars while the sample shared groups settle in US dollars.

In the code: e2e/docs-screenshots/warranties.spec.ts (warranties-transaction-form), e2e/docs-screenshots/transactions.spec.ts (transaction-attachments), e2e/docs-screenshots/shared-expenses.spec.ts (seedLinks).
