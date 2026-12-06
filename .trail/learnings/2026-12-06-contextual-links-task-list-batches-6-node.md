---
title: "Contextual-links task list: batches 6-9 had shipped unticked; the gap was newer empty lists"
author: Node
date: 2026-12-06
branch: claude/issue-2850
cost: { minutes: 9, tokens: 126398 }
touches:
  - docs/future-plans/in-app-help-contextual-links-tasks.md
  - "frontend/src/app/shared-expenses/[groupId]/page.test.tsx"
  - "frontend/src/app/shared-expenses/[groupId]/page.tsx"
  - frontend/src/app/shared-expenses/page.test.tsx
  - frontend/src/app/shared-expenses/page.tsx
  - frontend/src/app/taxes/payroll-deductions/page.test.tsx
  - frontend/src/app/taxes/payroll-deductions/page.tsx
  - frontend/src/components/ai-review/AiReviewInbox.test.tsx
  - frontend/src/components/ai-review/AiReviewInbox.tsx
  - frontend/src/components/budgets/BudgetBucketEditor.test.tsx
---

## Decided
- Before implementing an unticked future-plans task, grep `git log --oneline --all` for the plan's area: batches 6-9 of the in-app-help contextual-links list had shipped in #2061 (issue #2055); only the checkboxes were stale.
- What was actually outstanding was drift: empty first-run lists added by later features (shared expenses groups and entries, payroll deductions, connected apps, warranty claims, rule history, budget buckets, AI review inbox, insights). Each got `EmptyState help` with a section-level DOCS_LINKS key; filtered variants stay without it.
- No i18n work is needed to add `EmptyState help`: the "How this works" label is `help.howThisWorks`, already in every locale.

## Tried and ruled out
- Finding EmptyStates without help by a line grep for `^\s*help=`: misses inline and conditional forms. A small node scan of each `<EmptyState ... />` block for `help=` was accurate.
- A python exact-string insert into ConnectedAppsSection.test.tsx: the empty-state assertion line appears twice in the file, so the unique-match assert refused; used a targeted Edit with more context.

## Watch out
- Bonds have no guide section, so their empty states were left without `help` (open item 9a in the task list). Loan settlements do have one, `accounts#payment-matching`: grep the guide for the feature's behaviour, not just its name, before declaring a section missing.
- A component whose empty state renders for both first-run and filtered-empty (shared-expense overview and group page) needs `help` gated on "nothing narrows the list"; the review caught both. The first-run title still shows on a filtered-empty list: pre-existing copy, reported, not fixed.
- Plain `npx tsc --noEmit` in frontend aborted with a heap OOM; `NODE_OPTIONS=--max-old-space-size=4096` made it pass.
