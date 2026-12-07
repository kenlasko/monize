---
title: "Issue #2911: budget wizard Skip Analysis builds the line list client-side"
author: Node
date: 2026-12-07
branch: claude/issue-2911
cost: { minutes: 16, tokens: 175220 }
touches:
  - frontend/src/i18n/messages/de/budgets.json
  - frontend/src/i18n/messages/es/budgets.json
  - frontend/src/i18n/messages/fr/budgets.json
  - frontend/src/i18n/messages/hi/budgets.json
  - frontend/src/i18n/messages/id/budgets.json
  - frontend/src/i18n/messages/it/budgets.json
  - frontend/src/i18n/messages/ja/budgets.json
  - frontend/src/i18n/messages/ko/budgets.json
  - frontend/src/i18n/messages/nl/budgets.json
  - frontend/src/i18n/messages/pl/budgets.json
---

## Decided
- Skip Analysis (step 1, beside Analyze My Spending) loads categoriesApi.getAll + accountsApi.getAll and builds a GenerateBudgetResponse-shaped list (`components/budgets/utils/wizard-blank-analysis.ts`), so steps 2-4 keep reading `state.analysisResult` unchanged. No backend change.
- `WizardState.analysisSkipped` drives step 2: nothing ticked, Trend/Median column (`BudgetWizardTableHead showHistory`) and profile buttons hidden, hint shown. baseIncome stays null.
- Accounts offered as transfer lines: open, not INVESTMENT_BROKERAGE, no managedPurpose. Transfers In leaves out LIABILITY_ACCOUNT_TYPES (a loan is no source of income).
- Read "values from a pre-existing budget" as figures the user types in; copying an existing Monize budget was left out of scope.

## Tried and ruled out
- Reusing initCategoriesFromAnalysis as-is: it preselects every income category even at suggested 0, so the skipped path passes `{ skipped: true }` and ticks nothing.
- Regenerating docs screenshots: budget-wizard-step1.png ends above the action row and step2 shows the analysis view, so neither changed.

## Watch out
- The step 2 toggle handlers must set `rolloverType: defaultRolloverType`; on the skip path every line comes from them, and a missing rolloverType is saved as NONE while step 3 shows Monthly (caught in review). `BudgetWizard.skip.test.tsx` drives the real wizard to the apply payload.
- `analysisSkipped` is required on WizardState: every test fixture typed as WizardState needs it (six test files).
- The apply DTO has ArrayMinSize(1) on categories; step 2's Next stays disabled until a line is ticked.
- `src/test/linkified-description.guard.test.ts` fails on main (stale InvestmentReportColumnChooser.tsx entry), unrelated to budgets.
- New describe blocks appended at a test file's end can land inside a later top-level describe that lacks the outer mocks; check `^describe` lines.
